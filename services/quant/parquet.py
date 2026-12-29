"""Read only a pinned, locally approved Parquet file from Core."""

from hashlib import file_digest
from pathlib import Path

from .datasets import CLOSE, Fact


def _verify(path: Path, checksum: str) -> None:
    with path.open("rb") as source:
        if file_digest(source, "sha256").hexdigest() != checksum:
            raise ValueError("batch checksum mismatch")


def read_observations(
    path: str | Path,
    *,
    sha256: str,
    instrument_id: str,
    start: str,
    end: str,
    minute: str | None = None,
) -> list[Fact]:
    """Keep path selection outside the worker. Never expand globs or load extensions."""
    import duckdb

    source = Path(path)
    if source.is_symlink() or source.suffix != ".parquet" or not source.is_file():
        raise ValueError("a committed local Parquet file is required")
    source = source.resolve(strict=True)
    if any(mark in str(source) for mark in "*?[]"):
        raise ValueError("expected a single file")
    _verify(source, sha256)
    location = str(source)
    options: dict[str, str | bool | int | float | list[str]] = {
        "threads": "1",
        "memory_limit": "128MB",
        "temp_directory": "",
        "autoinstall_known_extensions": "false",
        "autoload_known_extensions": "false",
    }
    try:
        with duckdb.connect(":memory:", config=options) as connection:
            connection.execute("SET allowed_paths = ?", [[location]])
            connection.execute("SET enable_external_access = false")
            schema = connection.execute(
                "SELECT * FROM read_parquet(?, hive_partitioning=false) LIMIT 0", [location]
            ).description
            minute_batch = "minute" in {item[0] for item in schema}
            if minute_batch != (minute is not None):
                raise ValueError("daily and minute data are not interchangeable")
            # Only the chosen measurement is read, and all values (including
            # the file name) are bound separately from the query text.
            values = [location, instrument_id, start, end]
            if minute is None:
                query = """
                    SELECT instrument_id, session_date, close_fen, revision, quality,
                           published_at, received_at, available_at
                      FROM read_parquet(?, hive_partitioning=false)
                     WHERE instrument_id = ? AND session_date BETWEEN ? AND ?
                     LIMIT 50001
                """
            else:
                values.append(minute)
                query = """
                    SELECT instrument_id, session_date, volume_shares, revision, quality,
                           published_at, received_at, available_at
                      FROM read_parquet(?, hive_partitioning=false)
                     WHERE instrument_id = ? AND session_date BETWEEN ? AND ? AND minute = ?
                     LIMIT 50001
                """
            rows = connection.execute(query, values).fetchall()
    except duckdb.Error:
        raise ValueError("cannot read the required history columns") from None
    if len(rows) > 50_000:
        raise ValueError("single-instrument verification limit exceeded")
    _verify(source, sha256)
    return [
        Fact(
            instrument_id=identifier,
            session_date=str(day),
            field=CLOSE if minute is None else f"volume_shares@{minute}",
            value=value,
            revision=revision,
            quality=quality,
            published_at=str(published),
            received_at=str(received),
            available_at=str(available),
        )
        for identifier, day, value, revision, quality, published, received, available in rows
    ]
