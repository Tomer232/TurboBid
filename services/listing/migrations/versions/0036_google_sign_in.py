"""Google sign-in and the return to a protected action (056 Demo B).

A user may now have no local password: a Google-only account. Each provider identity maps
to exactly one user. Sign-in challenges and return intents are short-lived and bound to one
browser by the hash of an HttpOnly cookie."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0036"
down_revision = "0035"

# Downgrade only: a value argon2 can never verify, so a Google-only account stays unusable
# with a password after a rollback instead of gaining a known one.
UNUSABLE_PASSWORD = "!"


def upgrade() -> None:
    op.alter_column("users", "password_hash", nullable=True, schema="listing")
    op.create_table(
        "user_identities",
        sa.Column("provider", sa.String(16), nullable=False),
        sa.Column("subject", sa.String(255), nullable=False),
        sa.Column(
            "user_id",
            sa.UUID(),
            sa.ForeignKey(
                "listing.users.id", name="fk_user_identities_user_id_users", ondelete="CASCADE"
            ),
            nullable=False,
        ),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("provider", "subject", name="pk_user_identities"),
        sa.UniqueConstraint("user_id", "provider", name="uq_user_identities_user_id_provider"),
        sa.CheckConstraint("provider IN ('google')", name=op.f("ck_user_identities_provider")),
        schema="listing",
    )
    op.create_table(
        "sign_in_challenges",
        sa.Column("id", sa.UUID(), primary_key=True),
        sa.Column("purpose", sa.String(8), nullable=False),
        sa.Column("browser_key", sa.String(64), nullable=False),
        sa.Column("nonce_hash", sa.String(64), nullable=False),
        sa.Column("locale", sa.String(2), nullable=False),
        sa.Column(
            "user_id",
            sa.UUID(),
            sa.ForeignKey(
                "listing.users.id", name="fk_sign_in_challenges_user_id_users", ondelete="CASCADE"
            ),
            nullable=True,
        ),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "purpose IN ('sign_in', 'link')", name=op.f("ck_sign_in_challenges_purpose")
        ),
        sa.CheckConstraint("locale IN ('he', 'en')", name=op.f("ck_sign_in_challenges_locale")),
        schema="listing",
    )
    op.create_index(
        "ix_sign_in_challenges_expires_at", "sign_in_challenges", ["expires_at"], schema="listing"
    )
    op.create_table(
        "return_intents",
        sa.Column("handle_hash", sa.String(64), primary_key=True),
        sa.Column("browser_key", sa.String(64), nullable=False),
        sa.Column(
            "user_id",
            sa.UUID(),
            sa.ForeignKey(
                "listing.users.id", name="fk_return_intents_user_id_users", ondelete="CASCADE"
            ),
            nullable=True,
        ),
        sa.Column("action", sa.String(24), nullable=False),
        sa.Column("payload", JSONB(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "action IN ('sell', 'bid', 'publish_question', 'contact_seller')",
            name=op.f("ck_return_intents_action"),
        ),
        sa.UniqueConstraint("browser_key", name="uq_return_intents_browser_key"),
        schema="listing",
    )
    op.create_index(
        "ix_return_intents_expires_at", "return_intents", ["expires_at"], schema="listing"
    )


def downgrade() -> None:
    op.drop_table("return_intents", schema="listing")
    op.drop_table("sign_in_challenges", schema="listing")
    op.drop_table("user_identities", schema="listing")
    op.execute(
        sa.text(
            "UPDATE listing.users SET password_hash = :unusable WHERE password_hash IS NULL"
        ).bindparams(unusable=UNUSABLE_PASSWORD)
    )
    op.alter_column("users", "password_hash", nullable=False, schema="listing")
