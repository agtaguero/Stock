"""Narrow only the Ubuntu 24.04 development X11 run. Ambiguous changes run everything."""

import argparse
import json
import os
import re
import subprocess
from pathlib import Path

REPO = "agtaguero/Stock"
# Entry points and modules also consumed outside their own section must stay full.
SHARED = {
    "quotes/FirstQuote.tsx",
    "quotes/QuoteSheet.tsx",
    "quotes/WatchDesk.tsx",
    "quotes/barFile.ts",
    "quotes/dailyRows.ts",
    "quotes/symbols.ts",
    "pilot/PilotSheet.tsx",
    "pilot/QuickDelay.tsx",
    "pilot/entry.css",
    "pilot/navigation.ts",
}
# Playwright matches [project, file, titles, tags] separated by spaces. Only exclude
# known files, and never exclude a tagged check. Additional files run by default.
REDUCE = {"quotes": "pilot19", "pilot": "quotes", "core": "(?:quotes|pilot19)"}
MAX_FILES = 64
LABEL = {
    "full": "全量",
    "quotes": "行情全量、投研保留关键用例",
    "pilot": "投研全量、行情保留关键用例",
    "core": "仅说明、截图、独立测试或性能报告变更，行情和投研各保留关键用例",
}


def select(paths):
    areas = set()
    for path in paths:
        # Some files in docs/evidence are read directly by desktop tests (e.g. CSV).
        if re.fullmatch(
            r"(?:README|CHANGELOG|docs/[\w./-]+|tests/(?:platform|performance)/[\w-]+)\.md|"
            r"docs/evidence/[\w./-]+\.png|"
            r"tests/performance/[\w-]+\.(?:py|html)|"
            r"tests/performance/(?:desktop|drawer-resize|file-lifetime|history|mixed|"
            r"mixed-research|picker-probe|scale|soak)\.mjs|"
            r"tests/e2e/(?:as-of|charts14|income-pair|intake|local|replay-input|"
            r"research|review|tracks)\.spec\.ts|"
            r"tests/(?:contracts/[\w-]+\.test\.ts|"
            r"(?:market|research|quant|simulation|following|evaluation)/test_\w+\.py)",
            path,
        ):
            areas.add("core")
        elif path in {"tests/e2e/quotes.spec.ts", "tests/e2e/quote-fixture.ts"}:
            areas.add("quotes")
        elif path == "tests/e2e/pilot19.spec.ts":
            areas.add("pilot")
        elif match := re.fullmatch(
            r"apps/desktop/renderer/((quotes|pilot)/[\w-]+\.(?:tsx?|css))", path
        ):
            if match[1] in SHARED:
                return "full"
            areas.add(match[2])
        else:
            return "full"
    if len(areas) > 1:
        areas.discard("core")
    return areas.pop() if len(areas) == 1 else "full"


def git(*args):
    return subprocess.check_output(["git", *args], stderr=subprocess.DEVNULL, timeout=10).decode(
        "utf-8"
    )


def compare(base, head):
    # No rename detection: removals (including the old side of a move), symlinks,
    # executable bits and submodules all require the complete run.
    raw = git("diff", "--raw", "-z", "--no-renames", "--no-ext-diff", base, head, "--")
    entries = raw.split("\0")
    if entries[-1] or len(entries) > 2 * MAX_FILES + 1:
        return "full"
    paths = []
    for meta, path in zip(entries[:-1:2], entries[1::2], strict=True):
        if not re.fullmatch(r":(?:000000|100644) 100644 [a-f0-9]+ [a-f0-9]+ [AM]", meta):
            return "full"
        paths.append(path)
    return select(paths)


def plan(env):
    if env["GITHUB_REPOSITORY"] != REPO:
        return "full"
    event = env["GITHUB_EVENT_NAME"]
    ref = env["GITHUB_REF"]
    if event not in {"push", "pull_request"}:
        return "full"
    data = json.loads(Path(env["GITHUB_EVENT_PATH"]).read_bytes())
    head, *parents = git("show", "-s", "--format=%H %P", "HEAD").split()
    if head != env["GITHUB_SHA"] or not parents:
        return "full"
    if event == "pull_request":
        # Compare the tested merge tree to its exact base, even for a multi-commit PR.
        pr = data["pull_request"]
        base, source = pr["base"], pr["head"]
        if not (
            ref == f"refs/pull/{data['number']}/merge"
            and base["repo"]["full_name"] == source["repo"]["full_name"] == REPO
            and base["ref"].startswith(("feature/", "ci/"))
            and source["ref"] != "main"
            and not source["ref"].startswith("release/")
            and parents == [base["sha"], source["sha"]]
        ):
            return "full"
        return compare(parents[0], head)
    if not (
        ref.startswith("refs/heads/feature/")
        and data["ref"] == ref
        and data["forced"] is False
        and data["created"] is False
        and data["deleted"] is False
        and data["after"] == head
    ):
        return "full"
    # A push can bundle several commits. Never infer the range from HEAD^ alone.
    history = git("rev-list", "--first-parent", "--max-count=4", "HEAD").splitlines()
    if data["before"] not in history[1:]:
        return "full"
    return compare(data["before"], head)


def arguments(mode):
    args = ["node", "node_modules/@playwright/test/cli.js", "test", "--max-failures=1"]
    if mode in REDUCE:
        args += ["--grep-invert", rf"^ *{REDUCE[mode]}\.spec\.ts (?!.*@ci-core\b)"]
    return args


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ci", action="store_true", help="plan from the checked-out Actions event")
    parser.add_argument("--run", action="store_true", help="execute the selected X11 run")
    parser.add_argument("base", nargs="?")
    parser.add_argument("head", nargs="?", default="HEAD")
    args = parser.parse_args()
    if args.run:
        return subprocess.call(arguments(os.getenv("STOCK_X11_SCOPE")))
    if not args.ci:
        if not args.base:
            parser.error("provide BASE [HEAD] for a local preview")
        try:
            base, head = (
                git("rev-parse", "--verify", "--end-of-options", f"{ref}^{{commit}}").strip()
                for ref in (args.base, args.head)
            )
            mode = compare(base, head)
        except (ValueError, OSError, subprocess.SubprocessError):
            parser.error("无法比较指定的本地提交，请检查提交号与检出深度。")
        print(f"{mode} · {LABEL[mode]}")
        return 0

    try:
        mode = plan(os.environ)
    except (KeyError, ValueError, TypeError, AttributeError, OSError, subprocess.SubprocessError):
        print("无法核对变更范围，执行全量桌面检查。")
        mode = "full"
    summary = f"Ubuntu 24.04 X11 · {LABEL[mode]}（{mode}）。其他桌面套件全部保留。"
    print(summary)
    with Path(os.environ["GITHUB_STEP_SUMMARY"]).open("a") as stream:
        print(summary, file=stream)
    # Missing output is the full path, including when the planner could not start.
    if mode in REDUCE:
        with Path(os.environ["GITHUB_OUTPUT"]).open("a") as stream:
            print(f"selection={mode}", file=stream)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
