"""FireGuard Nexus FastAPI application entrypoint."""

from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1.exhibition import ui_router
from app.api.v1.router import api_router
from app.config import get_settings
from app.db.seed import seed_database
from app.db.session import AsyncSessionLocal, init_db
from app.logging_config import get_logger, setup_logging
from app.services.scheduler import start_scheduler, stop_scheduler
from app.services.serial_bridge import get_serial_manager
from app.services.vision import get_detector

settings = get_settings()
setup_logging(settings.LOG_LEVEL)
logger = get_logger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Initialize infrastructure once, then seed demo data and warm optional models.
    logger.info("Starting FireGuard Nexus", extra={"extra_data": {"env": settings.APP_ENV}})
    await init_db()
    async with AsyncSessionLocal() as session:
        await seed_database(session)
    get_detector().load()
    import asyncio
    from app.services.voice_tts import _get_kokoro
    asyncio.create_task(asyncio.to_thread(_get_kokoro))
    start_scheduler()
    try:
        yield
    finally:
        get_serial_manager().disconnect()
        stop_scheduler()
        logger.info("FireGuard Nexus shutdown complete")


app = FastAPI(
    title=settings.APP_NAME,
    version="1.0.0",
    description="Forest-fire early-warning platform for Nepal monitoring 30+ sites with hybrid sensor/online resilience.",
    docs_url="/docs",
    redoc_url="/redoc",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(api_router)
app.include_router(ui_router)
