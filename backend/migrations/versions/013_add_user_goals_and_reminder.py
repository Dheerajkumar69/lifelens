"""add_user_goals_and_reminder

Revision ID: 013_add_user_goals_and_reminder
Revises: 012_add_insight_dedup_constraint
Create Date: 2026-11-28

Adds `sleep_target_hours`, `step_goal`, `daily_reminder_enabled`, and
`daily_reminder_time` columns to `users`.
"""
from alembic import op
import sqlalchemy as sa

revision = "013_add_user_goals_and_reminder"
down_revision = "012_add_insight_dedup_constraint"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    is_postgres = bind.dialect.name == "postgresql"

    if is_postgres:
        op.add_column(
            "users",
            sa.Column(
                "sleep_target_hours",
                sa.Float(),
                nullable=False,
                server_default=sa.text("8.0"),
            ),
        )
        op.add_column(
            "users",
            sa.Column(
                "step_goal",
                sa.Integer(),
                nullable=False,
                server_default=sa.text("8000"),
            ),
        )
        op.add_column(
            "users",
            sa.Column(
                "daily_reminder_enabled",
                sa.Boolean(),
                nullable=False,
                server_default=sa.text("true"),
            ),
        )
        op.add_column(
            "users",
            sa.Column(
                "daily_reminder_time",
                sa.String(length=5),
                nullable=False,
                server_default=sa.text("'21:00'"),
            ),
        )
    else:
        with op.batch_alter_table("users") as batch_op:
            batch_op.add_column(
                sa.Column(
                    "sleep_target_hours",
                    sa.Float(),
                    nullable=False,
                    server_default=sa.text("8.0"),
                )
            )
            batch_op.add_column(
                sa.Column(
                    "step_goal",
                    sa.Integer(),
                    nullable=False,
                    server_default=sa.text("8000"),
                )
            )
            batch_op.add_column(
                sa.Column(
                    "daily_reminder_enabled",
                    sa.Boolean(),
                    nullable=False,
                    server_default=sa.text("1"),
                )
            )
            batch_op.add_column(
                sa.Column(
                    "daily_reminder_time",
                    sa.String(length=5),
                    nullable=False,
                    server_default=sa.text("'21:00'"),
                )
            )


def downgrade() -> None:
    bind = op.get_bind()
    is_postgres = bind.dialect.name == "postgresql"

    if is_postgres:
        op.drop_column("users", "daily_reminder_time")
        op.drop_column("users", "daily_reminder_enabled")
        op.drop_column("users", "step_goal")
        op.drop_column("users", "sleep_target_hours")
    else:
        with op.batch_alter_table("users") as batch_op:
            batch_op.drop_column("daily_reminder_time")
            batch_op.drop_column("daily_reminder_enabled")
            batch_op.drop_column("step_goal")
            batch_op.drop_column("sleep_target_hours")
