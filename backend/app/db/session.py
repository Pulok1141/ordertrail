from __future__ import annotations

import asyncio
from collections.abc import AsyncGenerator

from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from app.config import get_settings
from app.db.models import Base

_engine: AsyncEngine | None = None
_session_factory: async_sessionmaker[AsyncSession] | None = None


def get_engine(database_url: str | None = None) -> AsyncEngine:
    global _engine
    if database_url is not None:
        return create_async_engine(database_url, echo=False, future=True)
    if _engine is None:
        settings = get_settings()
        _engine = create_async_engine(settings.database_url, echo=False, future=True)
    return _engine


def get_session_factory(engine: AsyncEngine | None = None) -> async_sessionmaker[AsyncSession]:
    global _session_factory
    if engine is not None:
        return async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)
    if _session_factory is None:
        _session_factory = async_sessionmaker(
            get_engine(), expire_on_commit=False, class_=AsyncSession
        )
    return _session_factory


async def init_db(engine: AsyncEngine | None = None) -> None:
    target = engine or get_engine()
    async with target.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)


_ready = False
_ready_lock = asyncio.Lock()


async def ensure_db_ready() -> None:
    """Create tables and load demo data once per process.

    Called from the app lifespan and from every request, so it also works on
    serverless hosts that skip lifespan events.
    """
    global _ready
    if _ready:
        return
    async with _ready_lock:
        if _ready:
            return
        from app.db.seed import seed_database

        await init_db()
        async with get_session_factory()() as db:
            await seed_database(db)
        _ready = True


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    await ensure_db_ready()
    factory = get_session_factory()
    async with factory() as session:
        yield session
