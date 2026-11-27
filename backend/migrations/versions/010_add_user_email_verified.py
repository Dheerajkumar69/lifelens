"""add_user_email_verified

Revision ID: 010_add_user_email_verified
Revises: 009_add_ingestion_dedup
Create Date: 2026-11-28

Adds `is_verified` boolean column to `users` for signup email verification.
"""
from alembic import op
import sqlalchemy as sa

revision = "010_add_user_email_verified"
down_revision = "009_add_ingestion_dedup"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    is_postgres = bind.dialect.name == "postgresql"

    if is_postgres:
        op.add_column(
            "users",
            sa.Column(
                "is_verified",
                sa.Boolean(),
                nullable=False,
                server_default=sa.text("false"),
            ),
        )
    else:
        with op.batch_alter_table("users") as batch_op:
            batch_op.add_column(
                sa.Column(
                    "is_verified",
                    sa.Boolean(),
                    nullable=False,
                    server_default=sa.text("0"),
                )
            )


def downgrade() -> None:
    bind = op.get_bind()
    is_postgres = bind.dialect.name == "postgresql"

    if is_postgres:
        op.drop_column("users", "is_verified")
    else:
        with op.batch_alter_table("users") as batch_op:
            batch_op.drop_column("is_verified")
