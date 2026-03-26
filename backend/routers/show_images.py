"""
Show images routes - Image file serving per SPEC.md Section 7.7
"""
from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import FileResponse
import os
import config
from services.instance_store import get_base_path_by_random_code

router = APIRouter()


@router.get("/{random_code}")
async def get_image(random_code: str, path: str = Query(...)):
    """
    Serve image files for instances per SPEC.md Section 7.7
    Path traversal protection is critical
    """
    # Get instance base path
    base_path = await get_base_path_by_random_code(random_code)

    if not base_path:
        raise HTTPException(status_code=404, detail="Instance not found")

    # Sanitize path to prevent traversal
    # Only allow safe image extensions
    safe_extensions = {".jpg", ".jpeg", ".png", ".gif", ".webp", ".svg", ".bmp", ".ico"}

    if not any(path.lower().endswith(ext) for ext in safe_extensions):
        raise HTTPException(status_code=403, detail="Invalid file type")

    # Build full path and verify it's within base_path
    full_path = os.path.join(base_path, "data", path)
    real_base = os.path.realpath(base_path)
    real_full = os.path.realpath(os.path.dirname(full_path))

    if not real_full.startswith(real_base):
        raise HTTPException(status_code=403, detail="Path traversal detected")

    if not os.path.exists(full_path):
        raise HTTPException(status_code=404, detail="File not found")

    # Determine media type
    content_types = {
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".png": "image/png",
        ".gif": "image/gif",
        ".webp": "image/webp",
        ".svg": "image/svg+xml",
        ".bmp": "image/bmp",
        ".ico": "image/x-icon"
    }

    ext = os.path.splitext(path)[1].lower()
    content_type = content_types.get(ext, "application/octet-stream")

    return FileResponse(full_path, media_type=content_type)
