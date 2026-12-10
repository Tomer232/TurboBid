"""The buyer guard in listing-service (spec 043 GD-4d, GD-5, D-17).

listing-service holds no private terms, so it guards with the patterns and labels of
tb_common.private_text, plus the listing's own VIN. The plate is never masked, nor the money
the listing shows from sources other than its documents (GD-7). Text a seller types
(replies, title, description) is shown as written and does not pass through here.
"""

from __future__ import annotations

from typing import Any

from tb_common.private_text import guard_text

from listing.models import Listing

# GD-5: buyers never see a VIN; the seller and the badge rules still read these facts.
VIN_FACT_NAMES = frozenset({"vin", "vin_ending"})


class BuyerGuard:
    def __init__(self, listing: Listing) -> None:
        car = listing.car or {}
        self._terms = [str(car["vin"])] if car.get("vin") else []
        public_prices = (
            (car.get("list_price") or {}).get("price_nis"),
            listing.starting_price,
            listing.current_price,
        )
        self._kept = [listing.plate] + [str(price) for price in public_prices if price is not None]

    def text(self, text: str) -> str:
        return guard_text(text, self._terms, self._kept)

    def value(self, value: Any) -> Any:
        return self.text(value) if isinstance(value, str) else value

    def sentences(self, sentences: list[dict[str, Any]] | None) -> list[dict[str, Any]] | None:
        """An AI answer's sentences and their quotes (GD-4d)."""
        if sentences is None:
            return None
        return [
            {
                **sentence,
                "text": self.text(sentence["text"]),
                "citations": [
                    {**citation, "quote": self.text(citation["quote"])}
                    for citation in sentence["citations"]
                ],
            }
            for sentence in sentences
        ]
