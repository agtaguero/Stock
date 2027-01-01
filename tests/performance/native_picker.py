"""Operate only the GTK file dialog owned by a disposable Linux desktop test."""

import ctypes as c
import os
import re
import subprocess
import sys
from pathlib import Path
from time import monotonic, sleep


def picker(pid: int) -> int | None:
    # GTK creates short-lived helper windows as it populates the dialog.
    # The root traversal may cross one of those windows during destruction.
    for _ in range(3):
        scan = subprocess.run(["xwininfo", "-root", "-tree"], capture_output=True, encoding="utf-8")
        if scan.returncode == 0:
            break
        sleep(0.04)
    else:
        raise RuntimeError("Could not identify test picker")
    tree = scan.stdout
    windows = re.findall(r'^\s+(0x[0-9a-f]+) "(?:打开文件|Open File)"', tree, re.MULTILINE)
    for window in windows:
        properties = subprocess.check_output(
            ["xprop", "-id", window, "_NET_WM_PID", "_NET_WM_WINDOW_TYPE", "WM_TRANSIENT_FOR"],
            encoding="utf-8",
        )
        if (
            f"_NET_WM_PID(CARDINAL) = {pid}\n" in properties
            and "_NET_WM_WINDOW_TYPE(ATOM) = _NET_WM_WINDOW_TYPE_DIALOG" in properties
            and "WM_TRANSIENT_FOR(WINDOW): window id # 0x" in properties
        ):
            return int(window, 16)
    return None


def _listed(x, display, root, dialog: int) -> bool:
    # Closing a window invalidates its properties. Query the root instead of
    # issuing X requests to a window that may have disappeared while waiting.
    screen, parent, count = c.c_ulong(), c.c_ulong(), c.c_uint()
    children = c.POINTER(c.c_ulong)()
    if not x.XQueryTree(
        display, root, c.byref(screen), c.byref(parent), c.byref(children), c.byref(count)
    ):
        raise RuntimeError("Could not inspect test display")
    try:
        return any(children[i] == dialog for i in range(count.value))
    finally:
        if children:
            x.XFree(children)


def choose(pid: int, path: str) -> int:
    fixture = Path(path)
    hosted = (
        os.getenv("GITHUB_ACTIONS") == "true"
        and os.getenv("RUNNER_ENVIRONMENT") == "github-hosted"
        and os.getenv("GITHUB_REPOSITORY") == "agtaguero/Stock"
        and os.getenv("GUANCHAO_XVFB_COMPARISON") == "1"
        and os.getuid() != 0
    )
    if not (
        (os.getenv("GUANCHAO_TEST_CONTAINER") == "1" or hosted)
        and os.getenv("GUANCHAO_NATIVE_DISPLAY") == os.environ["DISPLAY"]
        and re.fullmatch(r":[1-9][0-9]{1,3}", os.environ["DISPLAY"])
        and re.fullmatch(r"/tmp/pilot19-file-[a-zA-Z0-9]{6}/fixture.csv", path)
        and fixture.resolve(strict=True) == fixture
        and fixture.is_file()
        and fixture.stat().st_uid == os.getuid()
        and fixture.parent.stat().st_mode & 0o077 == 0
        and Path(f"/proc/{pid}/exe").resolve(strict=True)
        == Path(os.environ["GUANCHAO_APP"]).resolve()
    ):
        raise RuntimeError("An isolated test display, application and fixture are required")
    deadline = monotonic() + 6
    while not (dialog := picker(pid)):
        if monotonic() >= deadline:
            raise TimeoutError("GTK dialog did not appear")
        sleep(0.05)

    x = c.CDLL("libX11.so.6")
    xt = c.CDLL("libXtst.so.6")
    x.XOpenDisplay.restype = c.c_void_p
    display = c.c_void_p(x.XOpenDisplay(None))
    if not display:
        raise RuntimeError("No test display")
    focus, revert = c.c_ulong(), c.c_int()

    def verify() -> None:
        x.XGetInputFocus(display, c.byref(focus), c.byref(revert))
        if focus.value != dialog:
            raise RuntimeError("Lost focus on test picker")

    def key(symbol: int, modifier: int = 0) -> None:
        verify()
        code = x.XKeysymToKeycode(display, symbol)
        mod = x.XKeysymToKeycode(display, modifier) if modifier else 0
        if not code or (modifier and not mod):
            raise ValueError("Missing X11 key")
        if mod:
            xt.XTestFakeKeyEvent(display, mod, 1, 0)
        xt.XTestFakeKeyEvent(display, code, 1, 0)
        xt.XTestFakeKeyEvent(display, code, 0, 0)
        if mod:
            xt.XTestFakeKeyEvent(display, mod, 0, 0)
        x.XSync(display, 0)

    try:
        sleep(0.3)
        x.XSetInputFocus(display, c.c_ulong(dialog), 2, 0)
        x.XSync(display, 0)
        key(ord("l"), 0xFFE3)  # Ctrl+L
        sleep(0.18)
        for char in path:
            key(ord(char.lower()), 0xFFE1 if char.isupper() else 0)
        sleep(0.36)
        # GTK may route Return to Cancel when the chooser opened on Recent.
        # Use its lower-right Open control, and require a trusted change in the driver.
        verify()
        values = [c.c_uint() for _ in range(6)]
        window = c.c_ulong(dialog)
        root = c.c_ulong()
        if not x.XGetGeometry(display, window, c.byref(root), *(c.byref(v) for v in values)):
            raise RuntimeError("Closed test picker")
        width, height = (v.value for v in values[2:4])
        if width < 460 or height < 240:
            raise RuntimeError("Unexpected picker layout")
        x.XWarpPointer(display, 0, window, 0, 0, 0, 0, width - 47, height - 24)
        x.XSync(display, 0)
        sleep(0.08)
        # A GtkEntryCompletion popup can consume the outside click. Do not
        # re-open a picker or type the path a second time. Only confirm again
        # if the very same dialog is still present, focused and under the pointer.
        for attempt in (1, 2):
            if picker(pid) != dialog:
                raise RuntimeError("Test dialog changed during selection")
            child = c.c_ulong()
            coords = [c.c_int() for _ in range(4)]
            mask = c.c_uint()
            if (
                not x.XQueryPointer(
                    display,
                    root,
                    c.byref(root),
                    c.byref(child),
                    *(c.byref(v) for v in coords),
                    c.byref(mask),
                )
                or child.value != dialog
            ):
                raise RuntimeError("Pointer outside the test picker")
            verify()
            xt.XTestFakeButtonEvent(display, 1, 1, 0)
            xt.XTestFakeButtonEvent(display, 1, 0, 0)
            x.XSync(display, 0)
            deadline = monotonic() + (0.75 if attempt == 1 else 2.0)
            while monotonic() < deadline:
                sleep(0.05)
                if not _listed(x, display, root, dialog):
                    return attempt
        raise TimeoutError("Test picker did not close")
    finally:
        x.XCloseDisplay(display)


if __name__ == "__main__":
    print(choose(int(sys.argv[1]), sys.argv[2]))
