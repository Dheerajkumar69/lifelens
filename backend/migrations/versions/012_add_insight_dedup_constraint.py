"""add_insight_dedup_constraint

Revision ID: 012_add_insight_dedup_constraint
Revises: 011_add_user_onboarding_and_budget
Create Date: 2026-11-28

Adds a database-level unique constraint on `insights(user_id, date, insight_type, title)`
after deduplicating any pre-existing duplicate rows.
"""
from alembic import op

revision = "012_add_insight_dedup_constraint"
down_revision = "011_add_user_onboarding_and_budget"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    is_postgres = bind.dialect.name == "postgresql"

    if is_postgres:
        op.execute(
            """
            DELETE FROM insights i
            USING insights dup
            WHERE i.ctid > dup.ctid
              AND i.user_id = dup.user_id
              AND i.date = dup.date
              AND i.insight_type = dup.insight_type
              AND i.title = dup.title
            """
        )
        op.create_unique_constraint(
            "uq_insights_user_date_type_title",
            "insights",
            ["user_id", "date", "insight_type", "title"],
        )
    else:
        op.execute(
            """
            DELETE FROM insights
            WHERE rowid NOT IN (
                SELECT MIN(rowid)
                FROM insights
                GROUP BY user_id, date, insight_type, title
            )
            """
        )
        with op.batch_alter_table("insights") as batch_op:
            batch_op.create_unique_constraint(
                "uq_insights_user_date_type_title",
                ["user_id", "date", "insight_type", "title"],
            )


def downgrade() -> None:
    bind = op.get_bind()
    is_postgres = bind.dialect.name == "postgresql"

    if is_postgres:
        op.drop_constraint(
            "uq_insights_user_date_type_title",
            "insights",
            type_="unique",
        )
    else:
        with op.batch_alter_table("insights") as batch_op:
            batch_op.drop_constraint(
                "uq_insights_user_date_type_title",
                type_="unique",
            )
