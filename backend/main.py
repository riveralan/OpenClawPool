"""
Main FastAPI application entry point per SPEC.md
"""
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from contextlib import asynccontextmanager
import config
from services.db import init_db
from middleware.auth import AuthMiddleware
from routers import auth, system, instances, channel_upgrade, skills, settings, show_images


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application lifespan handler"""
    # Startup
    await init_db()
    from services.docker_snapshot import start_snapshot_scheduler, refresh_docker_snapshot
    start_snapshot_scheduler()
    # Initial snapshot refresh
    await refresh_docker_snapshot("startup")
    yield
    # Shutdown
    from services.docker_snapshot import stop_snapshot_scheduler
    stop_snapshot_scheduler()


app = FastAPI(
    title="OpenClaw Pool Manager",
    version="1.0.0",
    lifespan=lifespan
)

# CORS middleware
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Auth middleware
app.add_middleware(AuthMiddleware)

# Include routers
app.include_router(auth.router, prefix="/api/auth", tags=["auth"])
app.include_router(system.router, prefix="/api/system", tags=["system"])
app.include_router(instances.router, prefix="/api/instances", tags=["instances"])
app.include_router(channel_upgrade.router, prefix="/api/instances/channel-upgrade", tags=["channel-upgrade"])
app.include_router(skills.router, prefix="/api/skills", tags=["skills"])
app.include_router(settings.router, prefix="/api/settings", tags=["settings"])
app.include_router(show_images.router, prefix="/api/show_images", tags=["show_images"])


@app.get("/api/ping")
async def ping():
    """Health ping endpoint (bypasses auth)"""
    return {"status": "ok"}


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=config.PORT, reload=True)
