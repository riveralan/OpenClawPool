"""
System routes - Full implementation per SPEC.md Section 7.4
"""
from fastapi import APIRouter
from models.system import SystemResources, SystemHealth
from services.system_service import get_system_resources, get_system_health
from services.docker_snapshot import refresh_docker_snapshot

router = APIRouter()


@router.get("/resources", response_model=dict)
async def get_resources():
    """Get system resource metrics per SPEC.md Section 7.4.1"""
    resources = await get_system_resources()
    return {
        "success": True,
        "data": resources.model_dump()
    }


@router.get("/health", response_model=dict)
async def get_health():
    """Get system health check per SPEC.md Section 7.4.2"""
    health = await get_system_health()
    return {
        "success": True,
        "data": health.model_dump()
    }


@router.post("/docker-refresh", response_model=dict)
async def docker_refresh():
    """Trigger immediate Docker snapshot refresh per SPEC.md Section 7.4.3"""
    await refresh_docker_snapshot("manual")
    return {
        "success": True,
        "message": "Docker snapshot refresh triggered"
    }
