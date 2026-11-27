"""add_user_onboarding_and_budget

Revision ID: 011_add_user_onboarding_and_budget
Revises: 010_add_user_email_verified
Create Date: 2026-11-28

Adds `has_completed_onboarding`, `monthly_budget`, and `currency` columns to `users`.
"""
from alembic import op
import sqlalchemy as sa

revision = "011_add_user_onboarding_and_budget"
down_revision = "010_add_user_email_verified"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    is_postgres = bind.dialect.name == "postgresql"

    if is_postgres:
        op.add_column(
            "users",
            sa.Column(
                "has_completed_onboarding",
                sa.Boolean(),
                nullable=False,
                server_default=sa.text("false"),
            ),
        )
        op.add_column(
            "users",
            sa.Column(
                "monthly_budget",
                sa.Float(),
                nullable=False,
                server_default=sa.text("35000.0"),
            ),
        )
        op.add_column(
            "users",
            sa.Column(
                "currency",
                sa.String(length=10),
                nullable=False,
                server_default=sa.text("'INR'"),
            ),
        )
    else:
        with op.batch_alter_table("users") as batch_op:
            batch_op.add_column(
                sa.Column(
                    "has_completed_onboarding",
                    sa.Boolean(),
                    nullable=False,
                    server_default=sa.text("0"),
                )
            )
            batch_op.add_column(
                sa.Column(
                    "monthly_budget",
                    sa.Float(),
                    nullable=False,
                    server_default=sa.text("35000.0"),
                )
            )
            batch_op.add_column(
                sa.Column(
                    "currency",
                    sa.String(length=10),
                    nullable=False,
                    server_default=sa.text("'INR'"),
                )
            )


def downgrade() -> None:
    bind = op.get_bind()
    is_postgres = bind.dialect.name == "postgresql"

    if is_postgres:
        op.drop_column("users", "currency")
        op.drop_column("users", "monthly_budget")
        op.drop_column("users", "has_completed_onboarding")
    else:
        with op.batch_alter_table("users") as batch_op:
            batch_op.drop_column("currency")
            batch_op.drop_column("monthly_budget")
            batch_op.drop_column("has_completed_onboarding")
