"""Construct older layouts only inside the disposable SQLite test databases."""

import sqlite3
from typing import Literal


def legacy_layout(db: sqlite3.Connection, version: Literal[1, 2, 3, 4]) -> None:
    assert db.execute("PRAGMA user_version").fetchone() == (5,)
    db.execute("DROP TABLE pilot_journal")
    db.execute("DROP TABLE pilot_studies")
    db.execute("DROP TABLE pilot_authority")
    if version < 4:
        db.execute("DROP TABLE daily_points")
        db.execute("DROP TABLE daily_editions")
    if version < 3:
        for table in (
            "research_charges",
            "research_log",
            "research_operations",
            "research_plans",
            "research_authority",
        ):
            db.execute(f"DROP TABLE {table}")
    if version < 2:
        db.execute("DROP TABLE runs")
    db.execute(f"PRAGMA user_version={version}")
    db.commit()
