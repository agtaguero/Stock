"""Wire types shared by HTTP, the replay stream and the Electron client."""

from typing import Annotated, Any, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, model_validator

type Library = Literal["personal", "demo"]
type Period = Literal["1d", "5d", "day", "week", "month"]
type Symbol = Annotated[str, Field(pattern=r"^DEMO[0-9]{2}$")]
type Clock = Annotated[
    str, Field(pattern=r"^(09:[3-5][0-9]|1[0-6]:[0-5][0-9]|17:[01][0-9]):[0-5][0-9]$|^17:20:00$")
]


class Model(BaseModel):
    # Keep unused responses lazy. Top-level JSON request models override this flag
    # so FastAPI can finish building each field adapter while registering its route.
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False, defer_build=True)


class Group(Model):
    name: str = Field(min_length=1, max_length=30)
    symbols: list[Symbol] = Field(max_length=5000)


class Alert(Model):
    id: str = Field(min_length=1, max_length=100)
    symbol: Symbol
    metric: Literal["price", "change", "volume"]
    direction: Literal["above", "below"]
    value: float = Field(ge=-1e14, le=1e14)
    enabled: bool
    once: bool = True


class Preferences(Model, defer_build=False):
    revision: int = Field(ge=0, le=2**53 - 1)
    groups: list[Group] = Field(min_length=1, max_length=50)
    alerts: list[Alert] = Field(max_length=200)

    @model_validator(mode="after")
    def check_unique(self) -> Self:
        names = {group.name.strip() for group in self.groups}
        if "" in names or len(names) != len(self.groups):
            raise ValueError("分组名称为空或重复")
        for group in self.groups:
            if len(group.symbols) != len(set(group.symbols)):
                raise ValueError("同一分组内的证券重复")
        if len({alert.id for alert in self.alerts}) != len(self.alerts):
            raise ValueError("提醒标识重复")
        for alert in self.alerts:
            if alert.metric != "change" and alert.value < 0:
                raise ValueError("价格和成交量不能为负")
        return self


class Quote(Model):
    symbol: str
    name: str
    price: float
    prevClose: float
    spark: list[float]
    time: str


class Bar(Model):
    time: str
    open: float
    high: float
    low: float
    close: float
    volume: int
    average: float
    complete: bool


class Level(Model):
    price: float
    volume: int


class Trade(Level):
    time: str
    side: Literal["buy", "sell", "neutral"]


class Catalogue(Model):
    publishedDate: str
    received: str


class MarketEvent(Model):
    eventId: str
    catalogue: Catalogue | None
    time: str
    title: str
    description: str
    kind: Literal["announcement", "alert", "research", "order"]


class Correction(Model):
    previous: str
    revision: int = Field(ge=2)
    published: str
    received: str
    available: str


class Financial(Model):
    correction: Correction | None
    label: str
    value: str
    date: str


class ComparisonBase(Model):
    """Completed sessions only. Prices in yuan and volume in shares."""

    close5: float | None
    close20: float | None
    averageVolume5: float | None


class SearchEvent(Model):
    symbol: Symbol
    event: MarketEvent


class TrialRecord(Model):
    """One frozen demo result. BP fields are integer basis points."""

    eventId: str
    strategy: str
    grossBp: int
    slippageBp: int
    commissionBp: int
    stampBp: int
    netBp: int
    benchmarkBp: int
    drawdownBp: int
    maxDrawdownBp: int
    heldOut: int
    unseen: int
    seen: int
    quarantined: int
    required: int

    @model_validator(mode="after")
    def reconcile(self) -> Self:
        if self.grossBp - self.slippageBp - self.commissionBp - self.stampBp != self.netBp:
            raise ValueError("成本与净收益未对齐")
        if self.unseen + self.seen + self.quarantined != self.heldOut:
            raise ValueError("留出样本分类未对齐")
        return self


class CurvePoint(Model):
    """Values in thousandths of a percentage point, per archived design 4.1.1."""

    day: str
    netMilli: int
    benchmarkMilli: int


class TrialSample(Model):
    id: str = Field(pattern=r"^L[0-9]{3}$")
    name: str
    day: str
    point: int = Field(ge=0, le=240)
    cohort: Literal["seen", "unseen", "pending"]
    grossBp: int
    netBp: int


class TrialArchive(Model):
    eventId: str
    strategy: str
    frozen: str
    sealed: str
    curve: list[CurvePoint] = Field(min_length=241, max_length=241)
    samples: list[TrialSample] = Field(min_length=86, max_length=86)

    @model_validator(mode="after")
    def reconcile(self) -> Self:
        if len({row.id for row in self.samples}) != len(self.samples):
            raise ValueError("样本编号重复")
        if any(row.day != self.curve[row.point].day for row in self.samples):
            raise ValueError("样本与曲线日期不符")
        return self


class Holding(Model):
    symbol: Symbol
    team: Literal["A", "B", "C"]
    targetBp: int
    shares: int


class Portfolio(Model):
    cashFen: int
    previousFen: int
    initialFen: int
    positions: list[Holding]


class TargetTrace(Model):
    kind: Literal["target"]
    eventId: str
    intentBp: int
    allocationBp: int
    proposedBp: int
    effectiveBp: int

    @model_validator(mode="after")
    def reconcile(self) -> Self:
        if self.intentBp * self.allocationBp != self.proposedBp * 10_000:
            raise ValueError("队内意向与主账户折算不符")
        return self


class OrderTrace(Model):
    """Submitted quantities, never an inference about holdings from a quote."""

    kind: Literal["order"]
    eventId: str
    limitFen: int = Field(gt=0)
    requested: int = Field(gt=0)
    filled: int = Field(ge=0)

    @model_validator(mode="after")
    def reconcile(self) -> Self:
        if self.filled > self.requested:
            raise ValueError("已成交超过委托股数")
        return self


class DetailState(Model):
    quote: Quote
    open: float
    high: float
    low: float
    amount: float
    volume: int
    average: float
    turnover: float
    limitUp: float
    limitDown: float
    bids: list[Level]
    asks: list[Level]
    trades: list[Trade]
    events: list[MarketEvent]
    profile: str
    industry: str
    financials: list[Financial]
    reason: str
    evidence: list[str]
    comparison: ComparisonBase | None = None
    trial: TrialRecord | None = None
    orderTrace: OrderTrace | TargetTrace | None = None


class Detail(DetailState):
    bars: list[Bar]


class FocusUpdate(DetailState):
    """One forming bar plus the preceding interval that may just have closed."""

    period: Period
    total: int = Field(ge=0)
    recent: list[Bar] = Field(max_length=2)


class Delta(Model):
    at: Clock
    sequence: int
    dataset: str
    quotes: list[Quote]
    indices: list[Quote]
    discoveries: list[SearchEvent] | None = None
    portfolio: Portfolio | None = None


class Snapshot(Delta):
    date: str


class TestNotice(Model):
    id: str
    title: str
    at: str


class LastTrigger(Model):
    ruleId: str
    at: Clock


class AlertActivity(Model):
    library: Library
    at: Clock
    revision: int
    latest: list[LastTrigger] = Field(max_length=200)
    recent: list[TestNotice] = Field(max_length=50)


class Frame(Model):
    delta: Delta
    notices: list[TestNotice]
    focus: list[FocusUpdate] = Field(default_factory=list, max_length=4)


type BatchPeriod = Literal["day", "minute"]


class Batch(Model):
    id: str
    period: BatchPeriod
    path: str
    sha256: str
    count: int
    first: str
    last: str


class Health(Model):
    protocol: int
    instance: str
    database: str
    version: str
    dataset: str
    symbols: int
    source: Literal["fixture"]
    ai: Literal[False]
    trading: Literal[False]
    busy: bool
    research: Literal["foreground", "background", "idle"] = "idle"
    subscriptions: int = Field(ge=0)
    daily: Batch | None
    minutes: Batch | None


class Page(Snapshot):
    snapshotId: str
    nextOffset: int | None
    total: int


class BackupReceipt(Model):
    folder: str
    batches: int
    created: str


class LoadSample(Model):
    quotes: list[Quote]
    history: dict[str, list[Bar]]


class LoadTick(Model):
    """Standalone price vector ordered by TEST0001 … TEST5000. No bars or names."""

    dataset: Literal["p0-load/v1"]
    sequence: int = Field(ge=1, le=600)
    at: Clock
    pricesFen: list[Annotated[int, Field(ge=1)]] = Field(min_length=5000, max_length=5000)


class SourceCheck(Model):
    """Single independent fault replay step. Prices are yuan and clocks are local."""

    step: int = Field(ge=0)
    steps: int = Field(gt=0)
    at: Clock
    source: Literal["A", "B"]
    active: Literal["A", "B"] | None
    eventAt: Clock | None
    price: float | None
    hasName: bool
    outcome: Literal[
        "ok",
        "out_of_order",
        "rate_limit",
        "timeout",
        "probing",
        "backfill",
        "missing_price",
        "unknown",
        "suspended",
    ]
    accepted: bool
    lastAt: Clock
    lastPrice: float
    lastSource: Literal["A", "B"]
    usable: bool


class Diagnostic(Model):
    category: str
    title: str
    reason: str
    effect: str


type CheckKind = Literal["fixture", "stress", "history", "minute"]


class Run(Model):
    id: str
    kind: CheckKind
    created: str
    report: dict[str, Any]


class Calculation(Model, defer_build=False):
    kind: CheckKind
    batchId: str | None = Field(default=None, max_length=150)
    symbol: Symbol = "DEMO01"
