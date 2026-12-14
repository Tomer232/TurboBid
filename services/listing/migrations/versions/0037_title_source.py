"""Where each language of a listing's title came from (059E AT-3, ADR 013 §4).

Additive. Every existing row becomes `legacy` in both languages, so it keeps spec 026's buyer
display; no stored title is rewritten and no old generated text is guessed to be an edit.
`title_he` and `title_en` keep holding the shown text, so the previous build still reads
every row after this runs, and a downgrade keeps each saved edit in those columns."""

import sqlalchemy as sa
from alembic import op

revision = "0037"
down_revision = "0036"

SOURCES = "'legacy', 'automatic', 'manual'"


def upgrade() -> None:
    for locale in ("he", "en"):
        column = f"title_source_{locale}"
        op.add_column(
            "listings",
            sa.Column(column, sa.String(16), nullable=False, server_default=sa.text("'legacy'")),
            schema="listing",
        )
        op.create_check_constraint(
            op.f(f"ck_listings_{column}"), "listings", f"{column} IN ({SOURCES})", schema="listing"
        )


def downgrade() -> None:
    for locale in ("he", "en"):
        column = f"title_source_{locale}"
        op.drop_constraint(op.f(f"ck_listings_{column}"), "listings", schema="listing", type_="check")
        op.drop_column("listings", column, schema="listing")
