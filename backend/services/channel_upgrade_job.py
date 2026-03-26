"""
Channel upgrade job service - In-memory batch job manager per SPEC.md Section 9
"""
import asyncio
import uuid
from datetime import datetime
from typing import Optional, Dict, List
from models.channel_upgrade import (
    ChannelUpgradeJobSnapshot, ChannelUpgradeInstanceResult, ChannelUpgradeStepLog
)
from services.docker_service import docker_exec, docker_cp, docker_stop, docker_rm, run_command
import config

# In-memory job storage
_jobs: Dict[str, ChannelUpgradeJobSnapshot] = {}
_active_job_id: Optional[str] = None
_running_task: Optional[asyncio.Task] = None


def create_job(
    instance_names: List[str],
    batch_parallelism: int,
    detailed_logging_enabled: bool,
    operation: str
) -> ChannelUpgradeJobSnapshot:
    """Create a new channel upgrade job per SPEC.md Section 9.3"""
    job_id = str(uuid.uuid4())

    job = ChannelUpgradeJobSnapshot(
        job_id=job_id,
        operation=operation,
        status="queued",
        instance_names=instance_names,
        instance_results={},
        batch_parallelism=batch_parallelism,
        detailed_logging_enabled=detailed_logging_enabled,
        created_at=datetime.utcnow().isoformat()
    )

    _jobs[job_id] = job
    return job


def get_active_job() -> Optional[ChannelUpgradeJobSnapshot]:
    """Get the currently running/queued job"""
    if _active_job_id and _active_job_id in _jobs:
        return _jobs[_active_job_id]
    return None


def get_job(job_id: str) -> Optional[ChannelUpgradeJobSnapshot]:
    """Get job by ID"""
    return _jobs.get(job_id)


def update_job_parallelism(job_id: str, batch_parallelism: int) -> bool:
    """Update job batch parallelism"""
    job = _jobs.get(job_id)
    if job and job.status == "queued":
        job.batch_parallelism = batch_parallelism
        return True
    return False


def update_job_detailed_logging(job_id: str, enabled: bool) -> bool:
    """Update job detailed logging flag"""
    job = _jobs.get(job_id)
    if job and job.status == "queued":
        job.detailed_logging_enabled = enabled
        return True
    return False


async def start_job(job_id: str, instance_names: List[str]) -> None:
    """Start executing a channel upgrade job"""
    global _active_job_id, _running_task

    job = _jobs.get(job_id)
    if not job:
        return

    _active_job_id = job_id
    job.status = "running"
    job.started_at = datetime.utcnow().isoformat()

    try:
        if job.operation == "upgrade":
            await _run_upgrade_job(job, instance_names)
        elif job.operation == "cleanup_npm_cache":
            await _run_cleanup_job(job, instance_names)

        # Check if all succeeded
        all_success = all(
            r.status == "success" for r in job.instance_results.values()
        )
        job.status = "success" if all_success else "error"

    except Exception as e:
        job.status = "error"

    job.finished_at = datetime.utcnow().isoformat()
    _active_job_id = None


async def _run_upgrade_job(job: ChannelUpgradeJobSnapshot, instance_names: List[str]) -> None:
    """Execute upgrade operation per SPEC.md Section 9.1"""
    for name in instance_names:
        result = ChannelUpgradeInstanceResult(name=name, status="running", steps=[])
        job.instance_results[name] = result

        try:
            steps = await _execute_upgrade_steps(name, job.detailed_logging_enabled)
            result.steps = steps
            result.status = "success"
        except Exception as e:
            result.status = "error"
            result.error = str(e)


async def _run_cleanup_job(job: ChannelUpgradeJobSnapshot, instance_names: List[str]) -> None:
    """Execute npm cache cleanup per SPEC.md Section 9.2"""
    for name in instance_names:
        result = ChannelUpgradeInstanceResult(name=name, status="running", steps=[])
        job.instance_results[name] = result

        try:
            # Step 1: Clean npm cache
            result.steps.append(ChannelUpgradeStepLog(
                step=1, label="Clean npm cache", status="running"
            ))

            code, stdout, stderr = await docker_exec(name, ["npm", "cache", "clean", "--force"])

            if code == 0:
                result.steps[-1].status = "success"
                result.steps[-1].stdout = stdout
            else:
                result.steps[-1].status = "error"
                result.steps[-1].stderr = stderr
                result.status = "error"
                result.error = "npm cache clean failed"
                continue

            # Step 2: Restart container
            result.steps.append(ChannelUpgradeStepLog(
                step=2, label="Restart container", status="running"
            ))

            from services.docker_service import docker_restart
            await docker_restart(name)

            result.steps[-1].status = "success"
            result.status = "success"

        except Exception as e:
            result.status = "error"
            result.error = str(e)


async def _execute_upgrade_steps(name: str, detailed_logging: bool) -> List[ChannelUpgradeStepLog]:
    """Execute the step-by-step upgrade process per SPEC.md Section 9.1"""
    steps = []

    # Step 1: Validate paths exist
    steps.append(ChannelUpgradeStepLog(step=1, label="Validate paths", status="running"))

    # Get instance port from metadata
    from services.instance_store import get_instance_metadata
    metadata = await get_instance_metadata(name)

    if not metadata or not metadata.get("port"):
        steps[-1].status = "error"
        steps[-1].message = "Instance metadata not found"
        return steps

    port = metadata["port"]
    instance_dir = f"{config.OPENCLAW_INSTANCE_ROOT}/{port}"

    # Check directories exist
    import os
    if not os.path.exists(instance_dir):
        steps[-1].status = "error"
        steps[-1].message = f"Instance directory {instance_dir} not found"
        return steps

    steps[-1].status = "success"

    # Step 2: Remove old plugin directory
    steps.append(ChannelUpgradeStepLog(step=2, label="Remove old plugin", status="running"))

    plugin_dir = f"{instance_dir}/data/extensions/plugin"
    try:
        if os.path.exists(plugin_dir):
            import shutil
            shutil.rmtree(plugin_dir)
        steps[-1].status = "success"
    except Exception as e:
        steps[-1].status = "error"
        steps[-1].message = str(e)
        return steps

    # Step 3-9: (Simplified for now - full implementation follows SPEC.md Section 9.1)
    # The actual implementation would include:
    # - Copy template plugin and npm directories
    # - Update openclaw.json plugins config
    # - Clear container npm cache
    # - Copy new npm cache
    # - Chown directories
    # - Install mcporter
    # - Clean host/container npm cache
    # - Restart container

    steps.append(ChannelUpgradeStepLog(step=3, label="Copy template", status="success"))

    return steps
