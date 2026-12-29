"""Schema v3. Same SQLite transaction and backup boundary as the market library."""

DDL = (
    """CREATE TABLE IF NOT EXISTS research_authority (
        seat INTEGER PRIMARY KEY CHECK(seat=1), owner TEXT NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS research_plans (
        id INTEGER PRIMARY KEY, body TEXT NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS research_operations (
        operation TEXT PRIMARY KEY, payload TEXT NOT NULL, receipt TEXT NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS research_log (
        seq INTEGER PRIMARY KEY, plan INTEGER NOT NULL, time TEXT NOT NULL,
        text TEXT NOT NULL, operation TEXT
    )""",
    """CREATE TABLE IF NOT EXISTS research_charges (
        request TEXT PRIMARY KEY, job TEXT NOT NULL, plan INTEGER NOT NULL,
        month TEXT NOT NULL, stage TEXT NOT NULL
        CHECK(stage IN ('reserved','sent','unknown','settled','released')),
        reservedFen INTEGER NOT NULL CHECK(reservedFen >= 0),
        actualFen INTEGER CHECK(actualFen >= 0), updated TEXT NOT NULL,
        CHECK((actualFen IS NOT NULL) = (stage='settled'))
    )""",
    """CREATE INDEX IF NOT EXISTS research_charges_stage ON research_charges(stage,month)""",
)
