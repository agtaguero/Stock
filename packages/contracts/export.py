"""Export HTTP and stream schemas from the same Pydantic definitions."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory

from pydantic import TypeAdapter

from apps.server.api import build_api
from packages.contracts.schema import Frame, Library, Period
from services.market.demo import replay_marks


def generate():
    with TemporaryDirectory() as tmp:
        api = build_api(Path(tmp), "schema-only" * 3, desktop=True)
        spec = api.openapi()
    stream = Frame.model_json_schema(ref_template="#/components/schemas/{model}")
    models = spec["components"]["schemas"]
    for name, definition in stream.pop("$defs").items():
        if name in models and definition != models[name]:
            raise ValueError("schema conflict for " + name)
        models[name] = definition
    models["Frame"] = stream
    models["Library"] = TypeAdapter(Library).json_schema()
    models["Period"] = TypeAdapter(Period).json_schema()
    spec["components"]["securitySchemes"] = {"Bearer": {"type": "http", "scheme": "bearer"}}
    spec["security"] = [{"Bearer": []}]
    spec["x-stream"] = {
        "path": "/v1/stream",
        "message": {"$ref": "#/components/schemas/Frame"},
        "schema": Frame.model_json_schema(),
    }
    spec["x-demo-times"] = replay_marks()
    return spec


if __name__ == "__main__":
    print(json.dumps(generate(), ensure_ascii=False, indent=2))
