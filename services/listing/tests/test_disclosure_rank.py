"""051d C-16, NF-40, AC-15. Compare the same keys used by the SQL index."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest
from listing.trust_rank import disclosure_rank
from sqlalchemy import Engine, text


def rank(level: int | None, visits: int, days: int, window: int = 100, *, red: bool = False) -> int:
    return disclosure_rank(
        red=red, seller_level=level, visits=visits, covered=days, requested=window
    )


def test_disclosure_order() -> None:
    most = 2**31 - 1
    assert 2**63 > rank(3, most, 1096, 1096) > rank(3, 0, 0) > rank(2, most, 100)
    assert rank(2, 3, 90) > rank(2, 3, 40) > rank(2, 2, 90)
    assert rank(1, 0, 0) > rank(None, 0, 0) > rank(3, most, 100, red=True)
    assert rank(None, 0, 0, red=True) == 0


def test_exact_shares_and_unknown_windows() -> None:
    assert rank(2, 1, 1095, 1096) > rank(2, 1, 1094, 1095)
    assert rank(2, 1, 4, 10) == rank(2, 1, 40)
    assert rank(2, 1, 0, 0) == rank(2, 1, 0) < rank(2, 1, 1, 1096)


@pytest.mark.parametrize("values", [(0, 0, 0, 0), (3, 2**31, 0, 0), (2, 1, 1, 0), (1, 1, 1, 1097)])
def test_reject_out_of_range_digits(values: tuple[int, int, int, int]) -> None:
    with pytest.raises(ValueError):
        rank(*values)


def test_postgres_order_at_demo_scale(engine: Engine) -> None:
    """051d AC-15. Exercise BIGINT ordering and stable ties on 20 concurrent reads."""
    rows = [
        (1, rank(2, 2, 90), 0),
        (2, rank(2, 3, 40), 0),
        (3, rank(2, 3, 90), 1),
        (4, rank(2, 3, 90), 0),
        (5, rank(2, 3, 90), 0),
        (6, rank(3, 0, 0), 0),
        (7, rank(None, 0, 0), 0),
    ]
    rows.extend((i, rank(3, 2**31 - 1, 100, red=True), 0) for i in range(8, 201))
    expected = [6, 4, 5, 3, 2, 1, *range(7, 201)]
    ready = Barrier(20, timeout=30)

    query = text(
        "SELECT id FROM unnest(CAST(:ids AS integer[]), CAST(:scores AS bigint[]), "
        "CAST(:ends AS integer[])) AS candidates(id, score, ends_at) "
        "ORDER BY score DESC, ends_at, id"
    )
    ids, scores, ends = map(list, zip(*rows, strict=True))

    def read_order(_: int) -> list[int]:
        ready.wait()
        with engine.connect() as connection:
            return list(connection.scalars(query, {"ids": ids, "scores": scores, "ends": ends}))

    with ThreadPoolExecutor(max_workers=20) as pool:
        assert all(ids == expected for ids in pool.map(read_order, range(20)))
