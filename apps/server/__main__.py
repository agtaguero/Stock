"""Run the same Python authority for the packaged desktop or a bare server."""

import argparse
import asyncio
import json
import os
import socket
import sqlite3
import sys
from pathlib import Path

from apps.server import PROTOCOL, VERSION


def settings(argv: list[str]) -> tuple[argparse.Namespace, str]:
    parser = argparse.ArgumentParser(prog="stock-server")
    parser.add_argument("--version", action="version", version=VERSION)
    parser.add_argument("--desktop", action="store_true", help=argparse.SUPPRESS)
    parser.add_argument("--prepare-desktop", action="store_true", help=argparse.SUPPRESS)
    parser.add_argument("--data-dir", required=True, type=Path)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int)
    parser.add_argument("--token-file", type=Path)
    parser.add_argument("--cert", type=Path)
    parser.add_argument("--key", type=Path)
    maintenance = parser.add_mutually_exclusive_group()
    maintenance.add_argument("--backup-to", type=Path, help="将一致性备份写入新的目录")
    maintenance.add_argument(
        "--restore-from", type=Path, help="校验备份并还原到未使用的 --data-dir"
    )
    args = parser.parse_args(argv)
    if args.prepare_desktop and (not args.desktop or not sys.platform.startswith("linux")):
        parser.error("桌面预备仅支持 Linux 本机桌面")
    if args.backup_to or args.restore_from:
        if (
            args.desktop
            or args.port is not None
            or args.cert
            or args.key
            or args.token_file
            or args.host != "127.0.0.1"
        ):
            parser.error("备份或恢复不能与服务启动参数共用")
        return args, ""
    if args.desktop:
        if (
            args.host != "127.0.0.1"
            or args.port is not None
            or args.token_file
            or args.cert
            or args.key
        ):
            parser.error("桌面进程只能绑定本机临时端口")
        args.port = 0
    elif args.port is None:
        args.port = 9218
    if args.host != "127.0.0.1" and not (args.cert and args.key):
        parser.error("非本机监听需要同时指定 --cert 和 --key")
    if bool(args.cert) != bool(args.key) or not 0 <= args.port <= 65535:
        parser.error("无效端口或证书配置")
    token = os.environ.pop("GUANCHAO_TOKEN", "")
    if args.token_file:
        info = args.token_file.stat()
        if os.name != "nt" and info.st_mode & 0o077:
            parser.error("密钥文件不应允许其他用户访问，请设置权限 600")
        token = args.token_file.read_text(encoding="utf-8").strip()
    if (
        not 32 <= len(token) <= 512
        or not token.isascii()
        or not token.isprintable()
        or " " in token
    ):
        parser.error("请通过 --token-file 或 GUANCHAO_TOKEN 提供 32 至 512 个无空格 ASCII 字符")
    return args, token


async def serve(args: argparse.Namespace, token: str) -> None:
    import uvicorn

    from apps.server.api import build_api

    app = build_api(args.data_dir, token, desktop=args.desktop)
    config = uvicorn.Config(
        app,
        host=args.host,
        port=args.port,
        loop="asyncio",
        http="h11",
        ws="websockets-sansio",
        lifespan="on",
        access_log=False,
        proxy_headers=False,
        server_header=False,
        log_level="warning",
        timeout_graceful_shutdown=6,
        ws_max_size=1024,
        ws_per_message_deflate=False,
        ssl_certfile=str(args.cert) if args.cert else None,
        ssl_keyfile=str(args.key) if args.key else None,
    )
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM, socket.IPPROTO_TCP) as sock:
        # Avoid delayed ACK latency on the small, persistent HTTP/1.1 replay requests.
        sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        if os.name != "nt":
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.bind((args.host, args.port))
        server = uvicorn.Server(config)

        async def ready():
            while not server.started and not server.should_exit:
                await asyncio.sleep(0.01)
            if not server.started:
                return
            print(
                json.dumps(
                    {
                        "protocol": PROTOCOL,
                        "port": sock.getsockname()[1],
                        "instance": app.state.instance,
                        "version": VERSION,
                    }
                ),
                flush=True,
            )
            if args.desktop:
                # Pipe ownership follows the Electron main process, including crash/kill.
                if os.name == "nt":
                    await asyncio.to_thread(sys.stdin.buffer.read, 1)
                    server.should_exit = True
                else:
                    loop = asyncio.get_running_loop()

                    def stop():
                        loop.remove_reader(sys.stdin.fileno())
                        server.should_exit = True

                    loop.add_reader(sys.stdin.fileno(), stop)

        monitor = asyncio.create_task(ready())
        try:
            await server.serve(sockets=[sock])
            if not server.started:
                raise RuntimeError("后台启动失败，未更改客户端连接")
        finally:
            monitor.cancel()
            if args.desktop and os.name != "nt" and server.started:
                asyncio.get_running_loop().remove_reader(sys.stdin.fileno())


def desktop_activated() -> bool:
    # Load code only. Do not acquire the lock, open a database, start a
    # scheduler or bind a socket before the owner has checked its profile.
    import uvicorn  # noqa: F401

    from apps.server.api import build_api  # noqa: F401

    # Bypass buffered IO so a later stdin event still reaches the stop reader.
    return os.read(sys.stdin.fileno(), 1) == b"\x01"


def main() -> None:
    if sys.argv[1:] == ["--impact-core"] and sys.platform == "linux":
        from services.research.p2_impact_child import enter

        enter()
    if sys.argv[1:] == ["--worker"]:
        from apps.server.jobs import worker

        worker()
        return
    if os.name != "nt":
        os.umask(0o077)
    args, token = settings(sys.argv[1:])
    if args.prepare_desktop and not desktop_activated():
        return
    from services.foundation.lock import directory_lock

    try:
        if args.backup_to or args.restore_from:
            from services.foundation.backup import backup, restore

            receipt = (
                backup(args.data_dir, args.backup_to)
                if args.backup_to
                else restore(args.restore_from, args.data_dir)
            )
            print(json.dumps({"schema": receipt["schema"], "batches": receipt["batches"]}))
            return
        with directory_lock(args.data_dir):
            asyncio.run(serve(args, token))
    except (RuntimeError, OSError, ValueError, sqlite3.DatabaseError, KeyError, TypeError) as exc:
        print("操作未完成", exc, file=sys.stderr)
        raise SystemExit(1) from None


if __name__ == "__main__":
    main()
