"""Query only this isolated Electron PID. Never emit text or other applications."""

import json
import sys
import time

import pyatspi


def probe(pid: int) -> tuple[bool, bool]:
    quote = volume = False
    todo = []
    for app in pyatspi.Registry.getDesktop(0):
        try:
            if app.get_process_id() == pid:
                todo.append(app)
        except Exception:
            continue  # An application may exit during enumeration.
    for _ in range(2000):
        if not todo or (quote and volume):
            break
        node = todo.pop()
        try:
            name = node.name or ""
            quote |= all(word in name for word in ("澄远动力", "35.37", "元", "10:32:59"))
            volume |= "5,598" in name and "手" in name
            todo.extend(child for child in node if child is not None)
        except Exception:
            continue  # Repaint can invalidate nodes. Retry the whole check below.
    return quote, volume


if __name__ == "__main__":
    target = int(sys.argv[1])
    for _ in range(10):
        price, shares = probe(target)
        if price and shares:
            break
        time.sleep(0.2)
    print(json.dumps({"quote": price, "volume": shares}))
