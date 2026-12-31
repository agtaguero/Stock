"""AI05. Exercise existing seat, budget and static-tool rules with fictional roles."""

from services.research.pilot_resources import DailyQueue, Rejected, Request
from services.research.pilot_teams import T1, Board, Seat
from services.research.pilot_tools import Refused, require_operator


def _blocked_read(board: Board, seat: Seat) -> bool:
    try:
        board.read(seat, "A", "notes")
    except PermissionError:
        return True
    return False


def _independent_c(board: Board, c: Seat, queue: DailyQueue) -> bool:
    # Only C's own observations may enter its decision. No challenger or reviewer text.
    board.challenge(c, "缺少完整四例时不形成结论。")
    request = Request(3, "C", "loss_share", comparison=True)
    queue.submit(request)
    active = queue.dispatch()
    if not active or active.request != request:
        return False
    observation = queue.execute(request)
    if observation.result_bp is None:
        return False
    board.seal(c, f"低于基准的比例为 {observation.result_bp} 个基点，继续观察。")
    return c.provider != "openai" and board.independent(c)


def role_checks() -> dict[str, bool]:
    a, b, c = Seat("A", "A-1", "openai"), Seat("B", "B-1", "openai"), Seat("C", "C-1", "deepseek")
    board = Board((a, b, c))
    # The reviewer does not hold A's manager seat, even with the same provider.
    reviewer = Seat("A", "Astra-review", "openai")
    critic = Seat("A", "A-counter", "openai")
    opposition = Board((critic,))
    opposition.challenge(critic, "注意相对收益为负的样本。")
    opposition.seal(critic, "若只保留正例，须重查原始样本。")
    board.challenge(a, "反方已在独立席位完成首次封存。")
    queue = DailyQueue()
    original = Request(1, "A", "loss_share", comparison=True)
    review = Request(2, "institution", "mean_excess")
    queue.submit(original)
    before = queue.available("A"), queue.available("institution")
    queue.submit(review)
    queue.submit(review)
    reserved = before == (14, 10) and (queue.available("A"), queue.available("institution")) == (
        14,
        9,
    )
    queue.dispatch()
    queue.dispatch()
    lead = queue.execute(original)
    extra = queue.execute(review)
    try:
        board.seal(reviewer, "尝试代签")
    except PermissionError:
        denied = True
    else:
        raise RuntimeError("加审获得了经理签署权")
    board.seal(a, "主审与加审均已完成，保留观察。")
    private = all(_blocked_read(board, other) for other in (reviewer, critic, b, c)) and all(
        _blocked_read(opposition, other) for other in (a, reviewer)
    )

    # B has no write operator. Reject at the same allowlist used for queue admission.
    before_b = queue.available("B")
    try:
        require_operator("write")
    except Refused as exc:
        blocked = exc.code == "write" and queue.available("B") == before_b
    else:
        raise RuntimeError("越权写入未被拒绝")

    # Disable every simulated GPT seat and the institution's extra-review allocation.
    for owner in ("A", "B", "D", "institution"):
        queue.disable(owner)
    try:
        queue.submit(Request(4, "A", "loss_share", comparison=True))
    except Rejected:
        independent = _independent_c(board, c, queue)
    else:
        raise RuntimeError("停用的通道仍被派工")
    board.advance(T1)
    sealed = board.publish()
    return dict(
        separateReview=reserved and lead.result_bp == 2_500 and extra.result_bp == 45,
        reviewCannotSign=denied and sealed["A"] is not None,
        writeBlocked=blocked,
        privateReadBlocked=private,
        cIndependent=independent and sealed["C"] is not None,
    )
