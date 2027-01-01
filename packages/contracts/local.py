"""Desktop-only daily history and diagnostics. No remote sink or tool parameters."""

from typing import Annotated, Literal

from pydantic import Field, StrictInt

from .schema import Model

type FileSource = Literal["csv", "tushare", "baostock"]
type LocalSymbol = Annotated[str, Field(pattern=r"^[0-9]{6}\.(SH|SZ|BJ)$")]
type Ticket = Annotated[str, Field(pattern=r"^[a-f0-9]{32}$")]
type Hash = Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]


class DailyPrices(Model):
    name: str | None
    openFen: int
    highFen: int
    lowFen: int
    closeFen: int
    volumeShares: int
    amountFen: int | None
    preCloseFen: int | None


class DailyPoint(DailyPrices):
    symbol: LocalSymbol
    date: str
    revision: int
    previous: DailyPrices | None


class ImportSummary(Model):
    source: FileSource
    format: str
    adjustment: str
    fileSha: Hash
    received: str
    checked: str
    first: str
    last: str
    rows: int
    symbols: int
    added: int
    changed: int
    unchanged: int
    duplicates: int
    suspended: int
    warnings: list[str]


class ChangeDifference(Model):
    """Only numeric discrepancies reach the preview, never the stored edition."""

    record: int = Field(ge=1, le=20000)
    symbol: LocalSymbol
    date: str
    closeFen: int
    preCloseFen: int
    amount: str | None
    percent: str | None


class ImportPreview(Model):
    summary: ImportSummary
    sample: list[DailyPoint]
    discrepancies: list[ChangeDifference] = Field(max_length=6)
    discrepancyCount: int = Field(ge=0, le=20000)
    existing: int | None
    ticket: Ticket | None


class ImportCommit(Model, defer_build=False):
    ticket: Ticket
    fileSha: Hash


class LocalEdition(Model):
    id: int
    committed: str
    summary: ImportSummary


class DailyChoice(Model):
    symbol: LocalSymbol
    name: str | None
    count: int


class DailySeries(Model):
    edition: LocalEdition
    choices: list[DailyChoice]
    truncated: bool
    symbol: LocalSymbol | None
    points: list[DailyPoint]
    more: bool


class ProbeCommand(Model, defer_build=False):
    mode: Literal["extract", "locate", "aliases"] = "extract"
    protocol: Literal["llamacpp", "ollama"]
    model: str = Field(
        pattern=r"^[A-Za-z0-9][A-Za-z0-9._-]*(?::[A-Za-z0-9][A-Za-z0-9._-]*)?$",
        max_length=128,
    )
    port: StrictInt = Field(ge=1024, le=65535)
    # A string "true", an integer or an absent field must never start inference.
    enabled: bool = Field(strict=True)


class LocalReceipt(Model):
    label: Literal["本期归属于母公司股东的净利润"] | None = None
    row: Literal["R1", "R2", "R3", "R4"] | None = None
    revision: int
    value_fen: int
    unit: Literal["分"]
    input_tokens: int
    output_tokens: int
    elapsed_ms: int


class LocalProbe(Model):
    mode: Literal["extract", "locate", "aliases"]
    protocol: Literal["llamacpp", "ollama"]
    model: str
    elapsed_ms: int
    receipts: list[LocalReceipt] = Field(min_length=2, max_length=2)


type IssueKind = Literal["different", "incomplete", "onlyA", "onlyB", "conflict"]
type FileCase = Literal["different", "incomplete", "onlyA", "onlyB", "conflict", "halted", "equal"]
type DailyField = Literal[
    "openFen", "highFen", "lowFen", "closeFen", "preCloseFen", "volumeShares", "amountFen"
]
type EntryState = Literal["traded", "suspended", "absent"]


class FileSpan(Model):
    format: str
    first: str
    last: str
    symbols: int
    trades: int
    suspended: int
    duplicates: int
    warnings: list[str]


class FieldCounts(Model):
    field: DailyField
    equal: int
    different: int
    missing: int


class FieldIssue(Model):
    field: DailyField
    a: int | None
    b: int | None


class FileExample(Model):
    symbol: LocalSymbol
    date: str
    a: EntryState
    b: EntryState
    issues: list[FieldIssue]


class FileGroup(Model):
    kind: FileCase
    count: int
    matched: int
    page: int
    examples: list[FileExample]


class FileComparison(Model):
    a: FileSpan
    b: FileSpan
    query: str
    pageSize: int
    identicalBytes: bool
    sameFormatFamily: bool
    union: int
    pairedTrades: int
    fields: list[FieldCounts]
    groups: list[FileGroup]


class IncomeRow(Model):
    profit_unit: Literal["元", "万元", "百万元", "亿元"] | None = None
    eps_unit: Literal["元/股"] | None = None
    line: int
    symbol: LocalSymbol
    period: str
    announced: str | None
    actual: str | None
    report: int
    industry: str | None
    update: str | None
    basic: str | None
    diluted: str | None
    total: str | None
    parent: str | None
    minority: str | None
    residual: str | None


class IncomeReview(Model):
    format: Literal["csv", "json", "disclosure"]
    duplicates: int
    entries: list[IncomeRow]


class QuoteEvidence(Model):
    file_received_at: str
    file_checked_at: str
    rows: int
    sources: int
    symbols: int
    complete_rows: int
    issues: list[tuple[str, int]]
    examples: list[tuple[int, list[str]]]
    max_reported_delay_us: int | None


class AgeSummary(Model):
    count: StrictInt = Field(ge=1, le=20_000)
    p50: StrictInt = Field(ge=0)
    p95: StrictInt = Field(ge=0)
    p99: StrictInt = Field(ge=0)
    maximum: StrictInt = Field(ge=0)


class TimingSlice(Model):
    due: StrictInt = Field(ge=1, le=14_220)
    fresh: StrictInt = Field(ge=0)
    absent: StrictInt = Field(ge=0)
    incomplete: StrictInt = Field(ge=0)
    halted: StrictInt = Field(ge=0)
    conflict: StrictInt = Field(ge=0)
    stale: StrictInt = Field(ge=0)
    longest: StrictInt = Field(ge=0)
    age_us: AgeSummary | None


class TimingProfile(Model):
    step: Literal[1, 5, 30]
    limit: Literal[5, 10, 30]
    total: TimingSlice
    spans: list[TimingSlice] = Field(min_length=16, max_length=16)


class QuoteFreshness(Model):
    mode: Literal["synthetic", "local"]
    rows: StrictInt = Field(ge=1, le=20_000)
    placed: StrictInt = Field(ge=0)
    outside: StrictInt = Field(ge=0)
    undated: StrictInt = Field(ge=0)
    late: StrictInt = Field(ge=0)
    tied: StrictInt = Field(ge=0)
    reference_conflict: bool
    receipt_us: AgeSummary | None
    profiles: list[TimingProfile] = Field(min_length=3, max_length=3)
    permission_granted: Literal[False]
    observation_days: Literal[0]


class JointSlice(Model):
    neither: StrictInt = Field(ge=0)
    left_only: StrictInt = Field(ge=0)
    right_only: StrictInt = Field(ge=0)
    different_reference: StrictInt = Field(ge=0)
    left_newer: StrictInt = Field(ge=0)
    right_newer: StrictInt = Field(ge=0)
    price_difference: StrictInt = Field(ge=0)
    equal: StrictInt = Field(ge=0)
    longest: StrictInt = Field(ge=0)


class JointProfile(Model):
    step: Literal[1, 5, 30]
    total: JointSlice
    spans: list[JointSlice] = Field(min_length=16, max_length=16)


class JointClocks(Model):
    left: QuoteFreshness
    right: QuoteFreshness
    profiles: list[JointProfile] = Field(min_length=3, max_length=3)


class QuoteFileStats(Model):
    rows: StrictInt = Field(ge=1, le=20_000)
    events: StrictInt = Field(ge=0, le=20_000)
    issues: list[tuple[str, StrictInt]]
    examples: list[tuple[StrictInt, list[str]]] = Field(max_length=6)


class QuotePairReport(Model):
    mode: Literal["synthetic", "local"]
    cutoff: str
    left: QuoteFileStats
    right: QuoteFileStats
    aligned: StrictInt
    only_left: StrictInt
    only_right: StrictInt
    price_matches: StrictInt
    price_conflicts: StrictInt
    incomparable: StrictInt
    issues: list[tuple[str, StrictInt]]
    examples: list[tuple[StrictInt | None, StrictInt | None, list[str]]] = Field(max_length=6)
    independent_sources_verified: Literal[False]
    permission_granted: Literal[False]
    observation_days: Literal[0]


class FileReview(Model):
    ticket: Ticket
    result: FileComparison


class ReviewPage(Model, defer_build=False):
    ticket: Ticket
    query: str = Field(pattern=r"^([0-9]{0,6}|[0-9]{6}\.(SH|SZ|BJ))$")
    kind: IssueKind
    page: StrictInt = Field(ge=1, le=1000)


class EndReview(Model, defer_build=False):
    ticket: Ticket


class AsOfQuery(Model, defer_build=False):
    version: StrictInt = Field(ge=1, le=2**53 - 1)
    symbol: LocalSymbol
    start: str = Field(pattern=r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$")
    end: str = Field(pattern=r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$")
    # A selected receipt pins an edition even when another commit has the same time.
    knownAt: str | None = Field(
        default=None,
        pattern=r"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?\+08:00$",
    )


class AsOfDay(Model):
    day: str
    version: int
    closeFen: int
    referenceFen: int | None
    reference: Literal["missing", "unpaired", "matches", "different"]
    status: Literal["file-trading", "unknown"]
    committed: str
    received: str
    checked: str
    basis: Literal["declared-raw", "daily-schema"]


class AsOfReport(Model):
    source: FileSource
    symbol: LocalSymbol
    start: str
    end: str
    asOf: str
    version: int | None
    digest: Hash
    gaps: list[str]
    days: list[AsOfDay]
    scope: Literal["local-review"]
