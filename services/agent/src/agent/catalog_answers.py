"""Answers that need no model call (spec 063B).

A simple question about catalog equipment, such as "Does this Polo GTI have a sunroof?", is
answered from the catalog facts listing-service sent, in fixed registry wording with the
field's caveat, through the same quote check and guard as any answer. Anything else goes to
the assistant: a question with other words in it ("actually", "opens", "working"), an
ambiguous or unsupported phrase, a field that is not known, two facts that disagree, or a
field the seller or a document also speaks about, since those must be attributed side by side.

A question that names nothing and only points ("Does it have one?") cannot be answered without
guessing the feature, and is declined without a model call: there is nothing to pass on to the
seller either.
"""

from __future__ import annotations

import re

from sqlalchemy import exists, func, select
from sqlalchemy.orm import Session
from tb_common.vehicle_catalog import CatalogField, normalize_phrase
from tb_common.vehicle_names import name_spellings
from tb_common.vehicle_questions import HEBREW_PREFIX, mentioned_fields

from agent.answer_sources import Source, fact_source
from agent.models import Chunk
from agent.quote_check import ProposedCitation, ProposedSentence, checked_sentences
from agent.retrieval import listing_candidates
from agent.schemas import AnswerIn, AnswerOut, AnswerOutcome, FactIn, FactSource

# The words a simple equipment question may hold besides the field and the car's own name.
QUESTION_WORDS = frozenset(
    {
        "a",
        "an",
        "and",
        "any",
        "are",
        "as",
        "car",
        "come",
        "comes",
        "did",
        "do",
        "does",
        "equipped",
        "got",
        "had",
        "has",
        "have",
        "include",
        "includes",
        "is",
        "it",
        "its",
        "model",
        "please",
        "standard",
        "that",
        "the",
        "there",
        "this",
        "vehicle",
        "with",
        "אין",
        "את",
        "בדגם",
        "בה",
        "בו",
        "ברכב",
        "גם",
        "דגם",
        "האם",
        "הדגם",
        "הזאת",
        "הזה",
        "הזו",
        "הרכב",
        "זה",
        "זו",
        "יש",
        "לה",
        "לו",
        "לרכב",
        "מגיע",
        "מגיעה",
        "מה",
        "מצויד",
        "מצוידת",
        "עם",
        "רכב",
        "של",
    }
)
# A question that only points at something it does not name.
POINTING_WORDS = frozenset(
    {
        "a",
        "actually",
        "any",
        "are",
        "car",
        "come",
        "comes",
        "did",
        "do",
        "does",
        "got",
        "had",
        "has",
        "have",
        "includes",
        "is",
        "it",
        "one",
        "really",
        "that",
        "the",
        "them",
        "this",
        "those",
        "with",
        "אותה",
        "אותו",
        "אחד",
        "אחת",
        "את",
        "באמת",
        "ברכב",
        "האם",
        "זה",
        "יש",
        "כזאת",
        "כזה",
        "כזו",
        "לה",
        "לו",
        "לרכב",
    }
)
POINTERS = frozenset({"one", "it", "that", "them", "those", "this", "זה", "כזה", "כזאת", "כזו"})
HEBREW_PREFIX_LETTERS = "והבלמשכ"
CAR_IDENTITY_FACTS = ("make", "model", "commercial_name", "trim", "year")
_WORD = re.compile(r"[^\W_]+")
_POSIX_SPECIAL = re.compile(r"([\\.^$|?*+()\[\]{}])")


def needs_clarification(text: str) -> bool:
    """True for "Does it have one?" or "יש לו כזה?": no field, only a pointer."""
    mentions = mentioned_fields(text)
    if mentions.fields or mentions.ambiguous or mentions.unsupported:
        return False
    words = set(mentions.other_words)
    return bool(words & POINTERS) and words <= POINTING_WORDS


def _words(text: str) -> set[str]:
    return set(_WORD.findall(normalize_phrase(text)))


def _identity_words(facts: list[FactIn]) -> set[str]:
    """The words of the car's own registry names, and the other-language spellings of the
    make and model they name: a Hebrew make allows "Volkswagen", a Latin "POLO" allows
    "פולו". A name the car does not carry, such as "גולף" on a Polo, is not allowed."""
    words: set[str] = set()
    for fact in facts:
        if fact.name in CAR_IDENTITY_FACTS and fact.catalog is None:
            words |= _words(str(fact.value))
    for spellings in name_spellings():
        if any(_words(spelling) <= words for spelling in spellings):
            words.update(word for spelling in spellings for word in _words(spelling))
    return words


def _readings(word: str) -> set[str]:
    """The word, and the word without one or two Hebrew prefix letters ("לפולו": "פולו")."""
    readings = {word}
    for length in (1, 2):
        if len(word) > length and all(letter in HEBREW_PREFIX_LETTERS for letter in word[:length]):
            readings.add(word[length:])
    return readings


def _only_question_words(words: tuple[str, ...], identity: set[str]) -> bool:
    allowed = QUESTION_WORDS | identity
    return all(_readings(word) & allowed for word in words)


def _posix_escape(text: str) -> str:
    return _POSIX_SPECIAL.sub(r"\\\1", text)


def _names(field: CatalogField) -> list[str]:
    return [
        normalize_phrase(name)
        for language in ("en", "he")
        for name in (field.label.text(language), *getattr(field.aliases, language))
    ]


def _spoken_about_elsewhere(db: Session, question: AnswerIn, fields: list[CatalogField]) -> bool:
    """A seller reply, a document fact or a document passage of this listing that names one
    of the fields: its words must be weighed beside the catalog, so the assistant answers. A
    reply is read with the question it answers, as "No, it was removed" names no field itself."""
    keys = {field.key for field in fields}
    replies = [f"{s.question_text}\n{s.reply_text}" for s in question.statements]
    texts = replies + [f.quote or "" for f in question.facts if f.source == FactSource.document]
    if any(keys & {f.key for f in mentioned_fields(text).fields} for text in texts):
        return True
    names = sorted({name for field in fields for name in _names(field)}, key=len, reverse=True)
    pattern = (
        rf"(^|[^[:alnum:]]){HEBREW_PREFIX}"
        rf"({'|'.join(_posix_escape(name) for name in names)})($|[^[:alnum:]])"
    )
    listing = question.listing
    candidates = listing_candidates(listing.id, None, listing.document_revisions)
    named = select(Chunk.id).where(candidates, func.lower(Chunk.text).regexp_match(pattern))
    with db.begin():
        return bool(db.scalar(select(exists(named))))


def _catalog_sources(question: AnswerIn, fields: list[CatalogField]) -> list[Source] | None:
    """One known catalog fact per field, and no other fact of the same name, or None."""
    sources = []
    for field in fields:
        facts = [fact for fact in question.facts if fact.name == field.key]
        if len(facts) != 1 or facts[0].catalog is None or not facts[0].catalog.explicit:
            return None
        sources.append(fact_source(facts[0], question.language))
    return sources


def direct_catalog_answer(db: Session, question: AnswerIn) -> AnswerOut | None:
    """The answer of a simple catalog question, or None when the assistant must answer."""
    mentions = mentioned_fields(question.text)
    fields = list(mentions.fields)
    if not fields or mentions.ambiguous or mentions.unsupported:
        return None
    if not _only_question_words(mentions.other_words, _identity_words(question.facts)):
        return None
    sources = _catalog_sources(question, fields)
    if sources is None or _spoken_about_elsewhere(db, question, fields):
        return None
    proposed: list[ProposedSentence] = []
    for source in sources:
        for line in source.text.splitlines():
            if all(sentence.text != line for sentence in proposed):
                proposed.append(ProposedSentence(line, [ProposedCitation(source.id, line)]))
    checked = checked_sentences(proposed, {source.id: source for source in sources})
    if len(checked.sentences) != len(proposed):
        return None
    return AnswerOut(
        outcome=AnswerOutcome.answered,
        sentences=checked.sentences,
        suggested_document_type=None,
    )
