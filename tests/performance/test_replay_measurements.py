"""Archive verification with small, local test inputs only."""

from hashlib import sha256
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

import pytest

from . import replay_measurements as r


def sample(tmp_path, record="models/06/item.json", *, root=r.LATEST, alter=False, mode=0o100644):
    file = tmp_path / "test.zip"
    entries = {"README.txt": b"sample\n", record: b'{"count":1}\n'}
    manifest = "".join(f"{sha256(entries[k]).hexdigest()}  {k}\n" for k in sorted(entries)).encode()
    if alter:
        entries[record] = b"changed\n"
    entries["SHA256SUMS"] = manifest
    with ZipFile(file, "x") as z:
        for key, data in entries.items():
            info = ZipInfo(root + "/" + key)
            info.external_attr = mode << 16
            z.writestr(info, data, compress_type=ZIP_DEFLATED)
    return file, sha256(file.read_bytes()).hexdigest()


def test_nested_measurement_folders_and_versioned_public_counts(tmp_path):
    f, d = sample(tmp_path)
    assert r.unpack(f, tmp_path, d, r.LATEST) == 2
    assert (tmp_path / r.LATEST / "models/06/item.json").read_text() == '{"count":1}\n'
    with pytest.raises(FileExistsError):
        r.unpack(f, tmp_path, d, r.LATEST)
    cases = list(r.tasks())
    assert len(cases) == len({name for name, _ in cases}) == 75
    assert sum(name.startswith("pressure/") for name, _ in cases) == 8


def test_compare_bundle_before_opening_and_ignore_sibling_checksum(tmp_path):
    f, d = sample(tmp_path)
    f.with_suffix(".zip.sha256").write_text(d + "  " + f.name + "\n")
    with pytest.raises(ValueError, match="published"):
        r.unpack(f, tmp_path, "0" * 64, r.LATEST)
    assert not (tmp_path / r.LATEST).exists()


@pytest.mark.parametrize(
    "record",
    ["../x", "/log", "a/b/../../x", r"sub\bad", "models//x", "d/./q", "dump:run", "a/b/c/d/file"],
)
def test_unsupported_member_names(tmp_path, record):
    f, d = sample(tmp_path, record)
    with pytest.raises(ValueError, match="entry"):
        r.unpack(f, tmp_path, d, r.LATEST)
    assert not (tmp_path / "x").exists()


@pytest.mark.parametrize("change", [dict(root=r.HISTORY[0]), dict(alter=True), dict(mode=0o120777)])
def test_wrong_contents_even_when_the_fixture_digest_is_valid(tmp_path, change):
    f, d = sample(tmp_path, **change)
    with pytest.raises(ValueError):
        r.unpack(f, tmp_path, d, r.LATEST)


def test_only_the_four_declared_versions_are_accepted(tmp_path):
    pin = tmp_path / "pinned.txt"
    entries = ["a" * 64 + "  " + name + ".zip\n" for name in (*r.HISTORY, r.LATEST)]
    pin.write_text("".join(entries))
    assert len(r.pins(pin)) == 4
    for invalid in [
        entries[:3],
        entries + entries[:1],
        [s.replace("P1.4", "P1.3") for s in entries],
    ]:
        pin.write_text("".join(invalid))
        with pytest.raises(ValueError):
            r.pins(pin)


def test_byte_equality_includes_csv_encoding_and_line_endings(tmp_path):
    def write(_, out):
        out.write("甲,乙\n1,2\n")

    b = r.table(write, None, bom=True)
    (tmp_path / "a.csv").write_bytes(b)
    assert r.compare(tmp_path, [("a.csv", b)]) == ["a.csv"]
    for wrong in (b[3:], b.replace(b"\n", b"\r\n"), b[:-3]):
        with pytest.raises(ValueError):
            r.compare(tmp_path, [("a.csv", wrong)])


def test_endurance_uses_distinct_summary_name(tmp_path):
    folder = tmp_path / "endurance"
    folder.mkdir()
    (folder / "soak.jsonl").write_bytes(b'{"n":2}\n')
    (folder / "p17-soak.json").write_bytes(b'{"completed_8h":true,"n":2}')
    r.check_summary(tmp_path, "endurance/soak", lambda rows: dict(completed_8h=True, **rows[0]))
    with pytest.raises(ValueError):
        r.check_summary(tmp_path, "endurance/soak", lambda _: dict(completed_8h=True, n=1))
    (folder / "p17-soak.json").write_bytes(b'{"completed_8h":false}')
    with pytest.raises(ValueError):
        r.check_summary(tmp_path, "endurance/soak", lambda _: dict(completed_8h=False))


def test_collect_only_pinned_archives_and_reject_changed_siblings(tmp_path):
    source = tmp_path / "archives"
    source.mkdir()
    payloads = {name + ".zip": name.encode() for name in (*r.HISTORY, r.LATEST)}
    pins = []
    for name, data in payloads.items():
        (source / name).write_bytes(data)
        pins.append(f"{sha256(data).hexdigest()}  {name}\n")
    (tmp_path / "measurements.sha256").write_text("".join(pins))
    latest = source / (r.LATEST + ".zip")
    latest = latest.rename(source / "download.zip")
    (source / "unrelated.zip").write_bytes(b"unexpected")
    out = tmp_path / "test.zip"
    r.bundle(latest, source, out, tmp_path)
    with ZipFile(out) as z:
        prefix = "Stock-P1.7-replay/"
        assert set(z.namelist()) == {prefix + k for k in (*payloads, "README.txt", "SHA256SUMS")}
        for name, data in payloads.items():
            assert z.read(prefix + name) == data
        for line in z.read(prefix + "SHA256SUMS").decode().splitlines():
            digest, name = line.split("  ")
            assert sha256(z.read(prefix + name)).hexdigest() == digest
    other = tmp_path / "other.zip"
    r.bundle(latest, source, other, tmp_path)
    assert out.read_bytes() == other.read_bytes()
    with pytest.raises(FileExistsError):
        r.bundle(latest, source, out, tmp_path)
    changed = tmp_path / "bad.zip"
    for name in (source / (r.HISTORY[1] + ".zip"), latest):
        data = name.read_bytes()
        name.write_bytes(b"different")
        with pytest.raises(ValueError, match="published"):
            r.bundle(latest, source, changed, tmp_path)
        assert not changed.exists()
        name.write_bytes(data)
