"""
Channel upgrade routes - Full implementation per SPEC.md Section 7.3
"""
from fastapi import APIRouter, HTTPException
from models.channel_upgrade import CreateChannelUpgradeRequest
from services.channel_upgrade_job import (
    create_job, get_active_job, get_job,
    update_job_parallelism, update_job_detailed_logging, start_job
)

router = APIRouter()


@router.post("", response_model=dict)
async def start_upgrade(body: CreateChannelUpgradeRequest):
    """
    Start batch channel upgrade job per SPEC.md Section 7.3.1
    """
    # Check if job already running
    active = get_active_job()
    if active and active.status == "running":
        return {
            "success": False,
            "error": {
                "code": "JOB_ALREADY_RUNNING",
                "message": "A job is already running"
            }
        }

    # Validate operation
    if body.operation not in ["upgrade", "cleanup_npm_cache"]:
        return {
            "success": False,
            "error": {
                "code": "INVALID_OPERATION",
                "message": "Operation must be 'upgrade' or 'cleanup_npm_cache'"
            }
        }

    # Create job
    job = create_job(
        instance_names=body.instance_names,
        batch_parallelism=body.batch_parallelism or 5,
        detailed_logging_enabled=body.detailed_logging_enabled or False,
        operation=body.operation
    )

    # Start job in background
    import asyncio
    asyncio.create_task(start_job(job.job_id, body.instance_names))

    return {
        "success": True,
        "data": {
            "job_id": job.job_id,
            "status": job.status
        },
        "message": "Channel upgrade job started"
    }


@router.get("/active", response_model=dict)
async def get_active():
    """
    Get currently running/queued job per SPEC.md Section 7.3.2
    """
    job = get_active_job()
    if not job:
        return {"success": True, "data": None}

    return {
        "success": True,
        "data": job.model_dump()
    }


@router.get("/{job_id}", response_model=dict)
async def get_job_status(job_id: str):
    """
    Get specific job status per SPEC.md Section 7.3.3
    """
    job = get_job(job_id)
    if not job:
        return {
            "success": False,
            "error": {
                "code": "JOB_NOT_FOUND",
                "message": f"Job {job_id} not found"
            }
        }

    return {
        "success": True,
        "data": job.model_dump()
    }


@router.patch("/{job_id}/parallelism", response_model=dict)
async def update_parallelism(job_id: str, parallelism: int):
    """
    Update batch parallelism per SPEC.md Section 7.3.4
    """
    if parallelism < 1 or parallelism > 50:
        return {
            "success": False,
            "error": {
                "code": "INVALID_PARALLELISM",
                "message": "Parallelism must be between 1 and 50"
            }
        }

    if not update_job_parallelism(job_id, parallelism):
        return {
            "success": False,
            "error": {
                "code": "JOB_NOT_FOUND",
                "message": f"Job {job_id} not found or not modifiable"
            }
        }

    return {"success": True, "message": "Parallelism updated"}


@router.patch("/{job_id}/detailed-logging", response_model=dict)
async def update_logging(job_id: str, enabled: bool):
    """
    Toggle detailed logging per SPEC.md Section 7.3.5
    """
    if not update_job_detailed_logging(job_id, enabled):
        return {
            "success": False,
            "error": {
                "code": "JOB_NOT_FOUND",
                "message": f"Job {job_id} not found or not modifiable"
            }
        }

    return {"success": True, "message": "Detailed logging updated"}
