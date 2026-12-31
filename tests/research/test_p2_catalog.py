"""Synthetic responses only. No identity, workspace name, OAuth or model request."""

import json
from dataclasses import replace

import pytest

from services.research.p2_catalog import (
    MAX_BYTES,
    MAX_PAGES,
    MAX_TOTAL,
    Listing,
    Page,
    Scope,
    observe,
    openai_list,
)
from services.research.p2_subscription import visible_slugs
from services.research.pilot_cloud import Blocked

LOCAL = Scope("openai", 1, 1, "local", 1, 1)
QW = replace(LOCAL, provider="qwen")
DS = replace(LOCAL, provider="deepseek")
VISIBLE = dict(slug="offline-review", display_name="复核", visibility="list")
DEEP = dict(object="model", owned_by="deepseek", id="independent")
ROW = dict(provider="qwen", inference_provider="aliyun-bailian", model="q1", name="反方")
RIGHT = dict(model="q1", permissions=dict(inference=True))


def encoded(**obj):
    return json.dumps(obj, ensure_ascii=False).encode()


def catalog(*rows, total=None, at=100, index=1, size=1, grant=False, **metadata):
    key = "permissions" if grant else "models"
    output: dict[str, object] = dict(
        page_no=index, page_size=size, total=total if total is not None else len(rows)
    )
    output.update(metadata)
    output[key] = rows
    return Page(
        QW,
        7,
        at,
        "authorized-inference" if grant else "models",
        encoded(output=output, code=None, success=True, request_id="do not echo"),
    )


def deep(**fields):
    return observe((Page(DS, 1, 100, "models", encoded(object="list", data=[DEEP | fields])),))


def test_preserve_order_even_with_equal_titles_and_skip_invisible():
    data = encoded(
        models=[
            VISIBLE | dict(slug="z.1"),
            dict(slug="hidden", visibility="hide"),
            dict(slug="unknown"),
            VISIBLE | dict(slug="a-1"),
        ],
        account_label="do not echo",
    )
    page = Page(LOCAL, 2, 100, "models", data)
    snap = observe((page,))
    assert "do not echo" not in repr((page, snap))
    assert visible_slugs(data) == ("z.1", "a-1")
    assert snap.entries == (Listing("z.1", "复核"), Listing("a-1", "复核"))
    assert snap.get("z.1") == snap.entries[0] and snap.get("Z.1") is None
    assert snap.get("hidden") is None and not snap.rights_observed
    assert not openai_list(encoded(models=[]))


@pytest.mark.parametrize(
    "data",
    [
        b"[]",
        b"{",
        b"\xff",
        b'{"models":[],"models":[]}',
        b'{"models":[],"x":NaN}',
        b'{"models":[' + b"[" * 1700 + b"]" * 1700 + b"]}",
        b"x" * (MAX_BYTES + 1),
        encoded(models=[], error="do not echo"),
        encoded(models=[], success=1),
        encoded(models=[], next_page=1),
        encoded(models=[], has_more=True),
        encoded(models=None),
        encoded(models=[VISIBLE, VISIBLE | dict(visibility="hide")]),
        encoded(models=[VISIBLE | dict(slug=f"x-{i}") for i in range(513)]),
        *(
            encoded(models=[VISIBLE | dict(slug=s)])
            for s in ("X/Y", " X", "do not echo", None, 123, "a" * 129, "a\n")
        ),
        *(
            encoded(models=[VISIBLE | dict(display_name=t)])
            for t in ("", " ", "x\r", "<b>", "a\u2028b", "a\u202eb", True, "a" * 121)
        ),
    ],
)
def test_bad_data_fail_closed_with_fixed_errors(data):
    with pytest.raises(Blocked) as error:
        visible_slugs(data)
    assert "do not echo" not in str(error.value)


def test_modality_contradictions_override_missing_evidence():
    assert deep().entries == (Listing("independent", "independent"),)
    assert deep(input_modalities=["image"]).entries[0].text is False
    assert deep(input_modalities=["text"]).entries[0].text is None
    assert deep(output_modalities=[]).entries[0].text is False
    record = deep(
        input_modalities=["text", "image"],
        output_modalities=["text"],
        context_window=8192,
        max_output_tokens=2000,
        name="自主",
    )
    assert record.entries == (Listing("independent", "自主", text=True, context=8192, output=2000),)
    assert not record.rights_observed


@pytest.mark.parametrize(
    "fields",
    [
        dict(owned_by="qwen"),
        dict(object="not-model"),
        dict(id=""),
        dict(context_window=True),
        dict(max_output_tokens=0),
        dict(context_window=2, max_output_tokens=3),
        dict(context_window=1 << 31),
        dict(input_modalities="text"),
        dict(output_modalities=["text", "text"]),
        dict(input_modalities=[True]),
    ],
)
def test_deepseek_list_format(fields):
    with pytest.raises(Blocked):
        deep(**fields)


def test_multi_page_rights_join_by_exact_id_independent_of_order():
    p1 = catalog(
        ROW | dict(capabilities=["TG"], features=["function-calling"]),
        ROW | dict(model="other", provider="else"),
        total=4,
        size=2,
    )
    p2 = catalog(
        ROW | dict(model="q2", capabilities=["TI"], features=[]),
        ROW | dict(model="q3"),
        total=4,
        size=2,
        index=2,
        at=101,
    )
    r1 = catalog(dict(model="q2", permissions={"inference": False}), total=2, grant=True, at=102)
    r2 = catalog(RIGHT, total=2, index=2, grant=True, at=103)
    assert not observe((p1, p2)).rights_observed
    assert observe((p1, p2)).entries[0].inference is None
    snap = observe((p1, p2, r1, r2))
    assert snap.rights_observed and (snap.started, snap.observed) == (100, 103)
    assert snap.entries == (
        Listing("q1", "反方", True, True, True),
        Listing("q2", "反方", False, False, False),
        Listing("q3", "反方"),
    )
    assert observe((catalog(), catalog(grant=True))).entries == ()
    assert observe((catalog(ROW), catalog(grant=True))).entries == (Listing("q1", "反方"),)


FIRST = catalog(ROW, total=2)
LAST = catalog(ROW | dict(model="q2"), total=2, index=2)
RIGHTS = catalog(RIGHT, grant=True)


@pytest.mark.parametrize(
    "pages",
    [
        (),
        (RIGHTS,),
        (FIRST,),
        (LAST, FIRST),
        (FIRST, FIRST),
        (FIRST, LAST, LAST),
        (FIRST, catalog(ROW, total=2, index=2)),
        (FIRST, catalog(ROW, total=3, index=2)),
        (FIRST, catalog(ROW, total=2, index=2, size=2)),
        (FIRST, replace(LAST, at=99)),
        (catalog(ROW, total=True),),
        (catalog(ROW, size=0),),
        (catalog(ROW, size=201),),
        (catalog(ROW, index=True),),
        (catalog(ROW, total=1025),),
        (catalog(), catalog(index=2)),
        (catalog(ROW, total=2, size=2),),
        (catalog(ROW), catalog(dict(model="q1", permissions=dict(inference=1)), grant=True)),
        (catalog(ROW), catalog(RIGHT, RIGHT, size=2, grant=True)),
        (catalog(ROW), catalog(RIGHT, grant=True, total=2)),
        (catalog(ROW), catalog(RIGHT, grant=True, authorization_scope="AUTHORIZABLE")),
        (catalog(ROW), catalog(RIGHT, grant=True, action="ALL")),
        (replace(FIRST, body=encoded(output=dict(total=0, page_no=1, page_size=10, models=[]))),),
        (FIRST, replace(LAST, batch=8)),
        (FIRST,) * (MAX_PAGES + 1),
        (replace(FIRST, body=b"x" * MAX_BYTES),) * (1 + MAX_TOTAL // MAX_BYTES),
        *(
            (catalog(ROW), replace(RIGHTS, scope=replace(QW, **choice)))
            for choice in [
                dict(location="server"),
                dict(account=2),
                dict(workspace=2),
                dict(revision=2),
                dict(host=2),
            ]
        ),
    ],
)
def test_never_mix_identities_batches_or_accept_incomplete_lists(pages):
    with pytest.raises(Blocked) as error:
        observe(pages)
    assert "do not echo" not in str(error.value)


def test_local_metadata_is_strict_and_cross_provider_confusion_is_rejected():
    for field in ("account", "workspace", "host", "revision"):
        for invalid in (True, 1.0, 0, -2, 2**53):
            with pytest.raises(Blocked):
                replace(LOCAL, **{field: invalid})
    for invalid in (dict(scope=LOCAL), dict(batch=False), dict(at=0.0), dict(body=bytearray(b"x"))):
        with pytest.raises(Blocked):
            replace(RIGHTS, **invalid)
    for provider in (LOCAL, DS):
        p = replace(FIRST, scope=provider)
        with pytest.raises(Blocked):
            observe((p,))
        with pytest.raises(Blocked):
            observe((p, p))
