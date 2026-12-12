"""Private, point-in-time auction answers (054, Q-1, Q-2, Q-7)."""

import re
from datetime import datetime
from typing import Literal

from sqlalchemy import select
from sqlalchemy.orm import Session

from listing.auction_rules import minimum_bid
from listing.models import Bid, Listing, ListingStatus, ListingStatusEvent
from listing.schemas import AuctionAnswer

# Split independent requests before interpreting bare words like "price". A price
# qualified by a part, a repair or the registry is not the auction price.
CLAUSES = re.compile(
    r"[?!,;.&\n]+|\b(?:and|plus|also)\b"
    r"|\s+ו(?=מה|מתי|כמה|האם|איך|למה|איזה|יש|מחיר|המחיר)"
)
PRICE = re.compile(
    r"(?:(?:what(?:'s| is)|tell me|show me|can you tell me) )?(?:the )?"
    r"(?:(?:current|live|opening|starting|start|auction|asking|car) )?price"
    r"(?: (?:of|for) (?:this |the )?(?:car|vehicle|auction|listing|it))?"
    r"(?: (?:right )?now)?"
    r"|how much(?: (?:is (?:it|this|(?:the|this) (?:car|vehicle))"
    r"|does (?:it|this car|this vehicle) cost|for (?:it|this car|this vehicle)))?"
    r"(?: (?:right )?now)?"
    r"|(?:מהו? |מה הוא |אפשר לדעת (?:מה )?)?ה?מחיר"
    r"(?: (?:ה?נוכחי|ה?התחלתי|ה?פתיחה|ה?מכרז|במכרז|של הרכב|הרכב))?(?: (?:כרגע|עכשיו))?"
    r"|כמה(?: (?:זה עולה|עולה (?:הרכב|האוטו)|עולה|זה|ה?מחיר))?(?: (?:עכשיו|כרגע))?"
)
TIME_LEFT = re.compile(
    r"how (?:long|much time) (?:is )?(?:left|remaining)"
    r"(?: (?:to bid|(?:in|on|for) (?:this |the )?auction))?"
    r"|כמה זמן (?:נשאר|נותר)(?: (?:למכרז|במכרז|להציע|עד סיום המכרז))?"
)
ENGLISH_AUCTION = re.compile(
    r"\b(?:(?:last|latest|highest|top|leading|current|minimum|min|next|opening|starting) bid"
    r"|bid (?:amount|time|count|date|history|price|minimum)|bids|bid was (?:placed|made)"
    r"|(?:highest|last|latest|current) offer|minimum (?:next )?offer"
    r"|(?:auction|bidding) (?:is |was )?(?:over|extended)"
    r"|(?:end|start) date of (?:this|the) auction"
    r"|how much (?:can|must|do) i (?:need to )?bid"
    r"|minimum (?:amount )?(?:i (?:can|need to) |to )bid"
    r"|(?:place|submit|make) (?:a |my )?bid|^(?:please )?bid \d+"
    r"|(?:current|opening|starting|auction|live) price(?! (?:of|for) )"
    r"|price (?:now|currently|right now)|(?:what is|what's) (?:the )?bid"
    r"|(?:lowest|smallest) (?:possible |next )?bid|(?:bid|bidding) (?:starts? at|ends? at)"
    r"|(?:auction|bidding|listing) (?:start\w*|open\w*|end\w*|clos\w*|deadline|date\w*|time\w*)"
    r"|(?:start|end|close|opening|closing|beginning) (?:of )?(?:the |this )?auction"
    r"|when (?:does|did|will) (?:it|bidding|this auction|the auction) "
    r"(?:begin|finish|go live|end|start|close))\b"
)
HEBREW_AUCTION = re.compile(
    r"\b(?:ה?הצע(?:ה|ת) (?:ה?אחרונה|ה?גבוהה|ה?מובילה|ה?נוכחית|ה?באה|ה?מינימלית|מחיר|מינימום)"
    r"|ה?הצעה (?:הכי גבוהה|הגבוהה ביותר)|הצעות הוגשו|יש הצעות|היו הצעות"
    r"|מה המינימום (?:להציע|להצעה)|סכום ה?הצעה|מתי (?:הייתה|היתה) ה?הצעה"
    r"|מתי (?:נפתח|נסגר|מתחיל|מסתיים|נגמר|התחיל|יסתיים|ייסגר|ייגמר) ה?מכרז"
    r"|כמה הצעות|מספר (?:ה)?הצעות|ה?ביד (?:ה?אחרון|ה?גבוה|ה?בא)"
    r"|ה?מחיר (?:ה?נוכחי|עכשיו|כרגע|ה?התחלתי|ה?פתיחה)|כמה (?:אפשר|צריך|מותר) להציע"
    r"|(?:תחילת|סיום|סוף|פתיחת|סגירת|מועד|תאריכי) ה?מכרז"
    r"|(?:ה?מכרז|הוא) (?:נפתח|נסגר|מתחיל|מסתיים|נגמר|התחיל|יסתיים|ייסגר|יפתח|ייגמר)"
    r"|תציע(?: לי)? \d+)\b"
)
OTHER = re.compile(
    r"\b(?:registry|list price|msrp|when new|importer|repair\w*|invoice\w*|insurance|service"
    r"|warranty|registration|licen[cs]e|coverage|mileage|claims?"
    r"|accidents?|reserve|maintenance|battery|brakes?|tyres?|tires?)\b"
    r"|אחריות|רישיון|רשיון|מחירון|משרד התחבורה|חשבונית|תיקון|טיפול"
    r"|ביטוח|תאונ|קילומטר|תביע|מחיר שמור"
)


def auction_intent(text: str) -> Literal["auction", "mixed"] | None:
    auction = other = False
    for part in CLAUSES.split(text.casefold().replace("’", "'")):
        words = " ".join(part.split()).removesuffix(" please")
        if not words:
            continue
        auction_terms = ENGLISH_AUCTION.search(words) or HEBREW_AUCTION.search(words)
        if (
            PRICE.fullmatch(words)
            or TIME_LEFT.fullmatch(words)
            or (auction_terms and not OTHER.search(words))
        ):
            auction = True
        else:
            other = True
    if not auction:
        return None
    return "mixed" if other else "auction"


def snapshot(db: Session, listing: Listing, now: datetime, *, mixed: bool) -> AuctionAnswer:
    """The caller holds the same listing lock as bids and deadline changes."""
    last = db.execute(
        select(Bid.amount, Bid.created_at)
        .where(Bid.listing_id == listing.id)
        .order_by(Bid.created_at.desc(), Bid.amount.desc())
        .limit(1)
    ).first()
    started = db.scalar(
        select(ListingStatusEvent.created_at)
        .where(
            ListingStatusEvent.listing_id == listing.id,
            ListingStatusEvent.to_status == ListingStatus.live.value,
        )
        .order_by(ListingStatusEvent.created_at.desc())
        .limit(1)
    )
    return AuctionAnswer(
        status="auction",
        listing_id=listing.id,
        as_of=now,
        starting_price=listing.starting_price,
        current_price=listing.current_price,
        bid_count=listing.bid_count or 0,
        last_bid_amount=last.amount if last else None,
        last_bid_at=last.created_at if last else None,
        minimum_bid=minimum_bid(listing.starting_price, listing.current_price),
        started_at=started,
        ends_at=listing.ends_at,
        mixed=mixed,
    )
