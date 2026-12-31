"""Separate private documents, traces and audit reports by account."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

revision = "0002_accounts"
down_revision = "0001_initial_schema"


def upgrade() -> None:
    op.create_table(
        "accounts",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("name", sa.String(48), nullable=False, unique=True),
        sa.Column("password_hash", sa.Text(), nullable=False),
        sa.Column("workspace", JSONB(), nullable=False),
        sa.Column("reviews", JSONB(), nullable=False),
        sa.Column("reports", JSONB(), nullable=False),
        sa.Column("monitor", sa.Boolean(), nullable=False),
    )
    op.create_table(
        "login_sessions",
        sa.Column("digest", sa.String(64), primary_key=True),
        sa.Column(
            "owner_id", sa.Uuid(), sa.ForeignKey("accounts.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("expires", sa.DateTime(timezone=True), nullable=False),
    )
    for table in ["documents", "query_traces"]:
        op.add_column(table, sa.Column("owner_id", sa.Uuid(), sa.ForeignKey("accounts.id")))
        op.create_index(f"ix_{table}_owner_id", table, ["owner_id"])
    op.add_column("documents", sa.Column("original", sa.LargeBinary()))
    for name, col in [("hash", "content_hash"), ("slug", "doc_slug")]:
        op.drop_index(f"ix_documents_{col}", table_name="documents")
        op.create_index(f"ix_documents_owner_{name}", "documents", ["owner_id", col], unique=True)


def downgrade() -> None:
    if op.get_bind().scalar(sa.text("SELECT count(*) FROM accounts")):
        raise RuntimeError("Refusing to expose private data to the legacy API")
    for name, col in [("hash", "content_hash"), ("slug", "doc_slug")]:
        op.drop_index(f"ix_documents_owner_{name}", table_name="documents")
        op.create_index(f"ix_documents_{col}", "documents", [col], unique=True)
    op.drop_column("documents", "original")
    for table in ["documents", "query_traces"]:
        op.drop_column(table, "owner_id")
    op.drop_table("login_sessions")
    op.drop_table("accounts")
