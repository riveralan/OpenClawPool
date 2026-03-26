"""
Skills routes - Full implementation per SPEC.md Section 7.5
"""
from fastapi import APIRouter
from services.skills_service import list_skills

router = APIRouter()


@router.get("/", response_model=dict)
async def list_skills_endpoint():
    """
    List available skills per SPEC.md Section 7.5.1
    """
    skills = await list_skills()
    return {
        "success": True,
        "data": [s.to_dict() for s in skills]
    }
