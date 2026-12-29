"""One explicit, bounded loopback check. Never called by the research scheduler."""

import json
import re
from contextlib import suppress
from dataclasses import dataclass
from http.client import HTTPConnection, HTTPException, HTTPResponse
from socket import SHUT_RDWR
from threading import Timer
from time import monotonic
from typing import Any

from services.research.model_protocol import (
    MAX_BYTES,
    LocalProtocol,
    ProbeError,
    ProbeMode,
    ProbeSession,
    Receipt,
    as_object,
    parse_object,
)

DEFAULT_PORTS: dict[LocalProtocol, int] = {"llamacpp": 18090, "ollama": 11434}
_PATHS = {"llamacpp": "/v1/chat/completions", "ollama": "/api/chat"}


@dataclass(frozen=True, slots=True)
class ProbeResult:
    protocol: LocalProtocol
    model: str
    elapsed_ms: int
    receipts: tuple[Receipt, Receipt]
    mode: ProbeMode = "extract"


def _remaining(deadline: float) -> float:
    remaining = deadline - monotonic()
    if remaining <= 0:
        raise ProbeError("timeout")
    return remaining


def _read(response: HTTPResponse) -> bytes:
    if 300 <= response.status < 400:
        raise ProbeError("redirect")
    if response.status in (401, 403):
        raise ProbeError("denied")
    if response.status != 200:
        raise ProbeError("unavailable")
    headers = response.headers
    size = headers.get("Content-Length")
    transfer = headers.get("Transfer-Encoding", "").lower()
    if (
        headers.get_content_type() != "application/json"
        or headers.get("Content-Encoding", "identity").lower() != "identity"
        or transfer not in ("", "chunked")
        or (transfer and size is not None)
        or any(
            len(headers.get_all(name, [])) > 1
            for name in ("Content-Length", "Content-Encoding", "Transfer-Encoding", "Content-Type")
        )
    ):
        raise ProbeError("malformed")
    if size is not None:
        if not re.fullmatch("[0-9]{1,12}", size):
            raise ProbeError("malformed")
        if int(size) > MAX_BYTES:
            raise ProbeError("oversize")
    raw = response.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise ProbeError("oversize")
    if size is not None and int(size) != len(raw):
        raise ProbeError("incomplete")
    return raw


def _exchange(port: int, deadline: float, path: str, body: dict[str, Any] | None = None) -> bytes:
    # http.client does not load proxy settings, cookies or credentials and does not
    # follow redirects. No URL, hostname, header or path is supplied by the UI.
    connection = HTTPConnection("127.0.0.1", port, timeout=_remaining(deadline))
    try:
        connection.connect()
        channel = connection.sock
        if channel is None:
            raise ProbeError("unavailable")

        def expire() -> None:
            # A socket read timeout alone restarts whenever a peer drips a byte.
            with suppress(OSError):
                channel.shutdown(SHUT_RDWR)

        timer = Timer(_remaining(deadline), expire)
        timer.start()
        try:
            if body is None:
                connection.request("GET", path)
            else:
                connection.request(
                    "POST",
                    path,
                    json.dumps(body, ensure_ascii=False).encode("utf-8"),
                    {"Content-Type": "application/json"},
                )
            with connection.getresponse() as response:
                result = _read(response)
        finally:
            timer.cancel()
            timer.join()
        _remaining(deadline)
        return result
    except ProbeError:
        _remaining(deadline)
        raise
    except TimeoutError:
        raise ProbeError("timeout") from None
    except (OSError, HTTPException, ValueError, OverflowError):
        _remaining(deadline)
        raise ProbeError("unavailable") from None
    finally:
        connection.close()


def _inventory(port: int, deadline: float, path: str) -> dict[str, Any]:
    response = parse_object(_exchange(port, deadline, path))
    if response.get("error") is not None:
        raise ProbeError("unavailable")
    if response.get("remote_host") or response.get("remote_model"):
        raise ProbeError("local_only")
    return response


def _identify(protocol: LocalProtocol, model: str, port: int, deadline: float) -> str:
    """Pin the local installation across both calls, before any prompt is sent."""
    if protocol == "llamacpp":
        document = _inventory(port, deadline, "/v1/models")
        models = document.get("data")
        if document.get("object") != "list" or not isinstance(models, list) or len(models) != 1:
            raise ProbeError("model")
        row = as_object(models[0])
        meta = row.get("meta")
        if (
            row.get("id") != model
            or row.get("owned_by") != "llamacpp"
            or row.get("object") != "model"
            or row.get("remote_host")
            or row.get("remote_model")
            or not isinstance(meta, dict)
            or type(meta.get("n_params")) is not int
            or meta["n_params"] <= 0
            or type(meta.get("size")) is not int
            or meta["size"] <= 0
        ):
            raise ProbeError("model")
        return f"{meta['n_params']}/{meta['size']}"
    status = _inventory(port, deadline, "/api/status")
    cloud = status.get("cloud")
    if not isinstance(cloud, dict) or cloud.get("disabled") is not True:
        raise ProbeError("local_only")
    inventory = _inventory(port, deadline, "/api/tags").get("models")
    if not isinstance(inventory, list):
        raise ProbeError("model")
    matches = [item for item in inventory if as_object(item).get("name") == model]
    if len(matches) != 1:
        raise ProbeError("model")
    row = as_object(matches[0])
    digest = row.get("digest")
    if (
        row.get("remote_host")
        or row.get("remote_model")
        or row.get("model") != model
        or as_object(row.get("details", {})).get("format") != "gguf"
        or type(row.get("size")) is not int
        or row["size"] <= 0
        or not isinstance(digest, str)
        or not re.fullmatch("(?:sha256:)?[0-9a-f]{64}", digest)
    ):
        raise ProbeError("local_only")
    return digest


def probe_local(
    protocol: LocalProtocol,
    model: str,
    *,
    enabled: bool = False,
    mode: ProbeMode = "extract",
    port: int | None = None,
    timeout_s: float = 45,
) -> ProbeResult:
    """Run two synthetic extractions or raise ProbeError with a safe message.

    This is a blocking function. The owner must call it off the UI and server
    event loops, once per manual action and only on the local device.
    """
    if enabled is not True:
        raise ProbeError("disabled")
    if protocol not in ("llamacpp", "ollama"):
        raise ProbeError("local_only")
    if port is None:
        port = DEFAULT_PORTS[protocol]
    if (
        type(port) is not int
        or not 1024 <= port <= 65535
        or type(timeout_s) not in (float, int)
        or not 0 < timeout_s <= 120
    ):
        raise ProbeError("config")
    session = ProbeSession(protocol, model, mode=mode)
    started = monotonic()
    deadline = started + timeout_s
    receipts: list[Receipt] = []
    identity = None
    for _ in range(2):
        observed = _identify(protocol, model, port, deadline)
        if identity is not None and observed != identity:
            raise ProbeError("model")
        identity = observed
        sent = monotonic()
        raw = _exchange(port, deadline, _PATHS[protocol], session.request())
        receipts.append(session.accept(raw, elapsed_ms=round((monotonic() - sent) * 1000)))
        _remaining(deadline)
    return ProbeResult(
        protocol,
        model,
        round((monotonic() - started) * 1000),
        (receipts[0], receipts[1]),
        mode,
    )
