"""Local exports have separate keys from the demo catalogue and Parquet batches."""

DDL = (
    """CREATE TABLE daily_editions(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        source TEXT NOT NULL CHECK(source IN ('tushare','baostock','csv')),
        fingerprint TEXT NOT NULL,
        committed TEXT NOT NULL,
        summary TEXT NOT NULL,
        UNIQUE(source, fingerprint),
        UNIQUE(source, id)
    )""",
    """CREATE TABLE daily_points(
        source TEXT NOT NULL, symbol TEXT NOT NULL, day TEXT NOT NULL, edition INTEGER NOT NULL,
        name TEXT, opening INTEGER NOT NULL, high INTEGER NOT NULL, low INTEGER NOT NULL,
        closing INTEGER NOT NULL, volume INTEGER NOT NULL, amount INTEGER, pre_close INTEGER,
        PRIMARY KEY(source,symbol,day,edition),
        FOREIGN KEY(source,edition) REFERENCES daily_editions(source,id),
        CHECK(low>0 AND opening BETWEEN low AND high AND closing BETWEEN low AND high),
        CHECK(volume > 0 AND (amount IS NULL OR amount > 0) AND (pre_close IS NULL OR pre_close > 0))
    ) WITHOUT ROWID""",
    "CREATE INDEX daily_by_edition ON daily_points(edition,symbol,day)",
)
