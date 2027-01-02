"""Read the actual Actions jobs, expanding aliases with the YAML parser pinned by the builder."""

import json
import subprocess
from functools import cache
from pathlib import Path


@cache
def application():
    # Use the same pnpm resolver as tests/platform/desktop-archive.mjs.
    script = """
        import { createRequire } from 'node:module'
        import { readFileSync } from 'node:fs'
        const builder = createRequire(import.meta.resolve('electron-builder'))
        const { load } = createRequire(builder.resolve('app-builder-lib'))('js-yaml')
        console.log(JSON.stringify(load(readFileSync('.github/workflows/application.yml', 'utf8'))))
    """
    return json.loads(
        subprocess.check_output(
            ["node", "--input-type=module", "-e", script],
            cwd=Path(__file__).resolve().parents[2],
        )
    )


def steps(job):
    return application()["jobs"][job]["steps"]
