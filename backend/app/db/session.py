"""SQLAlchemy engine & session management."""
from __future__ import annotations

from collections.abc import Iterator

from sqlalchemy import create_engine, event, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, sessionmaker

from app.config import get_settings

_engine: Engine | None = None
_SessionLocal: sessionmaker[Session] | None = None


def get_engine() -> Engine:
    global _engine, _SessionLocal
    if _engine is None:
        settings = get_settings()
        if not settings.database_url:
            raise RuntimeError("DATABASE_URL is not configured")
        _engine = create_engine(
            settings.database_url,
            pool_size=settings.db_pool_size,
            max_overflow=settings.db_pool_size,
            pool_pre_ping=True,
            future=True,
        )
        timeout = int(settings.db_statement_timeout_ms)

        @event.listens_for(_engine, "connect")
        def _on_connect(dbapi_conn, _record):  # pragma: no cover - trivial
            with dbapi_conn.cursor() as cur:
                cur.execute(f"set statement_timeout = {timeout}")
            dbapi_conn.commit()
            try:  # Supabase defaults to UTC already; some embedded builds lack tzdata (they default to GMT).
                with dbapi_conn.cursor() as cur:
                    cur.execute("set timezone = 'UTC'")
                dbapi_conn.commit()
            except Exception:
                dbapi_conn.rollback()

        _SessionLocal = sessionmaker(bind=_engine, autoflush=False, expire_on_commit=False)
    return _engine


def reset_engine() -> None:
    """Used by tests to point the app at a fresh database."""
    global _engine, _SessionLocal
    if _engine is not None:
        _engine.dispose()
    _engine = None
    _SessionLocal = None


def SessionLocal() -> Session:
    get_engine()
    assert _SessionLocal is not None
    return _SessionLocal()


def get_db() -> Iterator[Session]:
    db = SessionLocal()
    try:
        yield db
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


def act_as_admin(db: Session) -> None:
    """Mark the current DB transaction as an administrator action.

    Integrity triggers only permit moderation outcomes (approve/reject/suspend...)
    when this transaction-local flag is set. Only admin endpoints call this.
    """
    db.execute(text("select set_config('app.actor_role', 'admin', true)"))
