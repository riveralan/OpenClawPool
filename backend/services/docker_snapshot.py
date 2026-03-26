"""
Docker snapshot service - Background refresh scheduler per SPEC.md Section 7.5
"""
import asyncio
from datetime import datetime
from services.docker_service import docker_ps, is_managed_container, parse_container_ports
from services.docker_snapshot_store import (
    mark_snapshot_refresh_running,
    replace_docker_snapshot,
    mark_snapshot_refresh_failed,
    list_managed_instance_snapshots,
    get_docker_snapshot_state
)
from services.instance_store import get_instance_metadata
import config

_snapshot_task: asyncio.Task | None = None


async def refresh_docker_snapshot(trigger: str = "manual") -> None:
    """Refresh Docker snapshot per SPEC.md Section 7.5"""
    await mark_snapshot_refresh_running(trigger)

    try:
        containers = await docker_ps()
        total = len(containers)
        managed = []

        for c in containers:
            labels = {}
            if "Labels" in c and c["Labels"]:
                label_str = c["Labels"]
                for pair in label_str.split(","):
                    if "=" in pair:
                        k, v = pair.split("=", 1)
                        labels[k] = v

            if not is_managed_container(labels):
                continue

            # Get instance metadata for owner, random_code
            metadata = await get_instance_metadata(c.get("Names", "").lstrip("/"))
            owner = metadata.get("owner") if metadata else None
            random_code = metadata.get("random_code") if metadata else None

            # Parse ports
            ports_str = c.get("Ports", "")
            port, relay_port = parse_container_ports(ports_str)

            # Build access URL if port is available
            access_url = None
            if port:
                server_ip = config.SERVER_IP or "localhost"
                access_url = f"http://{server_ip}:{port}"

            managed.append({
                "name": c.get("Names", "").lstrip("/"),
                "container_id": c.get("ID", ""),
                "image": c.get("Image", ""),
                "status": c.get("Status", "unknown"),
                "port": port,
                "relay_port": relay_port,
                "access_url": access_url,
                "created_at": c.get("CreatedAt", ""),
                "started_at": None,  # Will be filled from inspect if running
                "uptime": c.get("Status", ""),
                "labels_json": str(labels),
                "owner": owner,
                "random_code": random_code
            })

        await replace_docker_snapshot(managed, total, trigger)

    except Exception as e:
        await mark_snapshot_refresh_failed(trigger, str(e))


async def _snapshot_scheduler() -> None:
    """Background scheduler - runs every 30 minutes"""
    while True:
        await asyncio.sleep(config.SNAPSHOT_REFRESH_INTERVAL_MS / 1000)
        try:
            await refresh_docker_snapshot("scheduled")
        except Exception:
            pass  # Log error but continue


def start_snapshot_scheduler() -> None:
    """Start the background snapshot scheduler"""
    global _snapshot_task
    if _snapshot_task is None:
        _snapshot_task = asyncio.create_task(_snapshot_scheduler())


def stop_snapshot_scheduler() -> None:
    """Stop the background scheduler"""
    global _snapshot_task
    if _snapshot_task:
        _snapshot_task.cancel()
        _snapshot_task = None


async def get_managed_instances_from_snapshot() -> list:
    """Get cached managed instances from snapshot"""
    return await list_managed_instance_snapshots()


async def get_snapshot_state() -> dict:
    """Get current snapshot state"""
    return await get_docker_snapshot_state()
