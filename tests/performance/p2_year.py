"""Check the recorded B-YEAR/1 archive. Rechecking historical data is not a new holdout."""

import argparse
import sqlite3
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory

from services.quant.p2_year import REGISTRATION, as_files, digest, sample, stable
from services.quant.p2_year_store import SNAPSHOT, disclose, reserve
from services.quant.pilot_holdout import AlreadySeen

OUTPUT = Path(__file__).resolve().parents[2] / "docs" / "evidence" / "p2"
OP = "year-review-1"


def archived(root: Path) -> dict:
    db_path = root / "exercise.sqlite"
    with closing(sqlite3.connect(db_path)) as db:
        reserve(db, OP, "B")
    with closing(sqlite3.connect(db_path)) as db:
        outcome = disclose(db, OP, "B")
    with closing(sqlite3.connect(db_path)) as db:
        if outcome != disclose(db, OP, "B"):
            raise ValueError("重开后取得不同结果")
        try:
            disclose(db, "other", "B-copy")
        except AlreadySeen:
            pass
        else:
            raise ValueError("改号重复占用")
        claim = db.execute("SELECT count(*) FROM year_claim").fetchone()
        result = db.execute("SELECT count(*) FROM year_result").fetchone()
        if claim != (1,) or result != (1,):
            raise ValueError("登记数量异常")
    return dict(
        registration=REGISTRATION, snapshot=SNAPSHOT, result=digest(outcome), report=outcome
    )


def files(record: dict) -> dict[str, str]:
    inputs = as_files(sample())
    if digest(inputs) != SNAPSHOT:
        raise ValueError("模板与登记不符")
    return {
        **{"year-" + k + ".csv": v for k, v in inputs.items()},
        "year-review.json": stable(record) + "\n",
    }


def main() -> None:
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--write", action="store_true", help="仅补齐尚不存在的登记文件")
    args = cli.parse_args()
    with TemporaryDirectory() as folder:
        record = archived(Path(folder))
    for name, value in files(record).items():
        target = OUTPUT / name
        if args.write and not target.exists():
            with target.open("xb") as stream:
                stream.write(value.encode())
        if target.read_bytes() != value.encode():
            raise ValueError("复算与封存不符")
    print(record["result"])
    for row in record["report"]["stages"]:
        data = row["all"]
        print(
            row["stage"],
            data["valid"],
            "/",
            data["groups"],
            [(r["edge"], r["status"]) for r in data["checks"]],
        )


if __name__ == "__main__":
    main()
