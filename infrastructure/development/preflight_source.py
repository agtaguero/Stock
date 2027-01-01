"""Read only receipt names from a successful, trusted integration push. Never download files."""

import json
import os
import re
import subprocess
from pathlib import Path

REPO = "agtaguero/Stock"
BASE = "feature/p1-integration"


def api(path):
    data = subprocess.check_output(
        ["gh", "api", f"repos/{REPO}/actions/{path}"],
        timeout=8,
        stderr=subprocess.DEVNULL,
    )
    return json.loads(data)


def lookup():
    runs = api(
        "workflows/application.yml/runs?branch=feature%2Fp1-integration"
        "&event=push&status=success&per_page=1"
    )["workflow_runs"]
    if not runs:
        return None
    run = runs[0]
    if not (
        type(run["id"]) is int
        and run["repository"]["full_name"] == run["head_repository"]["full_name"] == REPO
        and run["path"] == ".github/workflows/application.yml"
        and run["event"] == "push"
        and run["head_branch"] == BASE
        and run["status"] == "completed"
        and run["conclusion"] == "success"
    ):
        return None
    artifacts = api(f"runs/{run['id']}/artifacts?per_page=100")["artifacts"]
    receipts = [
        item["name"]
        for item in artifacts
        if item["expired"] is False
        and re.fullmatch(r"stock-p0-v1-[0-9a-f]{64}-[0-9a-f]{64}", item["name"])
        and item["workflow_run"]["id"] == run["id"]
        and item["workflow_run"]["head_sha"] == run["head_sha"]
        and item["workflow_run"]["head_branch"] == BASE
    ]
    if len(receipts) == 1:
        print(f"Checking against {BASE} run {run['id']}")
        return receipts[0]
    return None


def main():
    try:
        receipt = lookup()
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError, IndexError):
        receipt = None
    if receipt:
        with Path(os.environ["GITHUB_OUTPUT"]).open("a", encoding="ascii") as output:
            print("receipt=" + receipt, file=output)
    else:
        print("No verified baseline available. Running all checks.")


if __name__ == "__main__":
    main()
