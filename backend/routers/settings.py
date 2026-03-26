"""
Settings routes - Full implementation per SPEC.md Section 7.6
"""
from fastapi import APIRouter
from pydantic import BaseModel
from services.settings_store import get_settings, update_settings

router = APIRouter()


class UpdateSettingsRequest(BaseModel):
    """Update settings request per SPEC.md Section 7.6.2"""
    default_image: str | None = None


@router.get("/", response_model=dict)
async def get_settings_endpoint():
    """
    Get platform settings per SPEC.md Section 7.6.1
    """
    settings = await get_settings()
    return {
        "success": True,
        "data": settings
    }


@router.patch("/", response_model=dict)
async def update_settings_endpoint(body: UpdateSettingsRequest):
    """
    Update platform settings per SPEC.md Section 7.6.2
    """
    updates = {}
    if body.default_image is not None:
        updates["default_image"] = body.default_image

    if updates:
        await update_settings(updates)

    return {
        "success": True,
        "message": "Settings updated"
    }
