"""Build the portable, exercises-only ZIP. No application installation or secrets."""

import argparse
import hashlib
from io import BytesIO
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from . import preview, trial_guide


def bundle() -> bytes:
    # The same manifest and page as the full Ubuntu kit. Never scan local folders.
    entries = {trial_guide.FILENAME: preview.trial_guide_html().encode("utf-8")}
    for _, slug, *_ in trial_guide.PAGES:
        name = trial_guide.destination(slug)
        entries[name] = preview.regular(preview.DOCS / preview.ASSETS[name]).read_bytes()
    for sample, source in preview.trial_samples().items():
        entries[f"examples/{sample}"] = preview.regular(source).read_bytes()
    entries["SHA256SUMS"] = "".join(
        f"{hashlib.sha256(data).hexdigest()}  {name}\n" for name, data in sorted(entries.items())
    ).encode("ascii")
    output = BytesIO()
    with ZipFile(output, "w") as archive:
        for name, data in sorted(entries.items()):
            info = ZipInfo(name)
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            archive.writestr(info, data, compress_type=ZIP_DEFLATED)
    return output.getvalue()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    payload = bundle()
    with args.output.open("xb") as stream:
        stream.write(payload)
    print(hashlib.sha256(payload).hexdigest(), args.output.name)
