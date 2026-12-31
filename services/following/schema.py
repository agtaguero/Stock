"""Create v5 storage without loading the desktop-only research and notice runtime."""

DDL = (
    "CREATE TABLE pilot_authority (singleton INTEGER PRIMARY KEY CHECK(singleton=1), scope TEXT NOT NULL)",
    "INSERT INTO pilot_authority VALUES (1, lower(hex(randomblob(16))))",
    """CREATE TABLE pilot_studies (
        revision INTEGER PRIMARY KEY, result TEXT NOT NULL
    )""",
    """CREATE TABLE pilot_journal (
        revision INTEGER PRIMARY KEY, operation TEXT UNIQUE, command TEXT NOT NULL,
        inbox TEXT NOT NULL, study INTEGER NOT NULL REFERENCES pilot_studies(revision),
        receipt TEXT NOT NULL,
        message TEXT NOT NULL, recorded_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )""",
)
