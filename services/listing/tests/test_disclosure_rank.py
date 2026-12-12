"""051d C-16, NF-40, AC-15. Compare the same keys used by the SQL index."""

import pytest
from listing.trust_rank import disclosure_rank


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
