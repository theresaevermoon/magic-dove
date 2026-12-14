from collections.abc import AsyncIterator

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from server.config import settings


engine = create_async_engine(settings.database_url, pool_pre_ping=True) if settings.database_url else None
SessionFactory = async_sessionmaker(engine, expire_on_commit=False) if engine else None


async def get_db() -> AsyncIterator[AsyncSession]:
    if SessionFactory is None:
        raise RuntimeError("MAGIC_DOVE_DATABASE_URL belum dikonfigurasi.")
    async with SessionFactory() as session:
        yield session
