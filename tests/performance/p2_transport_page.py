"""Build a self-contained clock and address-free mobile test, with .invalid EML examples."""

import argparse
import json
from base64 import b64encode
from email import policy
from email.parser import BytesParser
from pathlib import Path

from services.following.p2_envelopes import encode
from services.following.p2_queue import Handoff, Message, Watch

from .offline_page import with_data
from .p2_transport import OUTPUT, report

PAGE = OUTPUT.with_suffix(".html")
TEMPLATE = Path(__file__).with_name("p2-transport.html")
_SCOPE = "0" * 32  # public synthetic IDs only, independent of every run's random database scope


def example(m: Message | Watch) -> bytes:
    return encode(Handoff(_SCOPE, m, "email", 2 if m is Message.BUY_ORDER else 1)).content


def page() -> str:
    data = report()
    if data != json.loads(OUTPUT.read_bytes()):
        raise ValueError("测试收件端与归档不同")
    cases = {}
    for msg in (*Message, *Watch):
        evidence = data["events"][msg.value]
        recipient = {r["channel"] for r in evidence["entries"] if r["state"] == "confirmed"}
        if "email" not in recipient:
            raise ValueError("此例没有可以展示的确认邮件")
        sample = example(msg)
        mail = BytesParser(policy=policy.default).parsebytes(sample)
        phone = None
        if "phone" in recipient and msg is not Watch.RISK:
            raw = encode(Handoff(_SCOPE, msg, "phone", 1)).content
            phone = json.loads(raw)["message"]
        cases[msg.value] = dict(
            at=msg.start.hour * 3600 + msg.start.minute * 60 + msg.start.second,
            date=msg.start.strftime("%m 月 %d 日"),
            title=str(mail["Subject"]).split(" · ")[-1],
            phone=phone,
            body=mail.get_content().strip().replace("\r\n", "\n"),
            eml=b64encode(sample).decode("ascii"),
            **evidence,
        )
    return with_data(TEMPLATE, "__DELIVERY__", cases)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--write", action="store_true")
    content = page()
    if parser.parse_args().write:
        PAGE.write_text(content, encoding="utf-8")
    if PAGE.read_text(encoding="utf-8") != content:
        raise SystemExit("手机页未更新")
    print("B-RELAY/1 · 8 组记录、14 次交接、8 封离线样品")


if __name__ == "__main__":
    main()
