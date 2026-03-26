"""
System service - System resource collection per SPEC.md Section 10
"""
import asyncio
import psutil
from datetime import datetime
from models.system import SystemResources, CpuMetrics, MemoryMetrics, DiskMetrics, DockerMetrics, SystemHealth
from services.docker_service import check_docker_available, check_image_exists, docker_ps, is_managed_container
import config

# Cache for system resources
_cached_resources: SystemResources | None = None
_cache_timestamp: float = 0
_cache_ttl: float = 5  # 5 seconds


async def get_system_resources() -> SystemResources:
    """Get system resource metrics per SPEC.md Section 10"""
    global _cached_resources, _cache_timestamp

    # Check cache
    import time
    now = time.time()
    if _cached_resources and (now - _cache_timestamp) < _cache_ttl:
        return _cached_resources

    # CPU metrics
    cpu_percent = psutil.cpu_percent(interval=0.1)
    cpu = CpuMetrics(usage_percent=cpu_percent)

    # Memory metrics
    mem = psutil.virtual_memory()
    memory = MemoryMetrics(
        total_bytes=mem.total,
        used_bytes=mem.used,
        free_bytes=mem.free,
        usage_percent=mem.percent
    )

    # Disk metrics
    disk = psutil.disk_usage("/")
    disk_metrics = DiskMetrics(
        total_bytes=disk.total,
        used_bytes=disk.used,
        free_bytes=disk.free,
        usage_percent=disk.percent,
        mount_point="/"
    )

    # Docker metrics
    docker_available = await check_docker_available()
    total_containers = 0
    managed_containers = 0
    snapshot_status = "idle"

    if docker_available:
        try:
            containers = await docker_ps()
            total_containers = len(containers)
            for c in containers:
                labels = {}
                if "Labels" in c and c["Labels"]:
                    # Labels format: "app=openclaw-manager,service=openclaw"
                    label_str = c["Labels"]
                    for pair in label_str.split(","):
                        if "=" in pair:
                            k, v = pair.split("=", 1)
                            labels[k] = v
                if is_managed_container(labels):
                    managed_containers += 1
        except Exception:
            pass

    docker = DockerMetrics(
        total_containers=total_containers,
        managed_containers=managed_containers,
        snapshot_status=snapshot_status
    )

    # Warnings
    warnings = []
    if memory.usage_percent > config.OPENCLAW_MEMORY_THRESHOLD:
        warnings.append(f"Memory usage above {config.OPENCLAW_MEMORY_THRESHOLD}%")
    if disk_metrics.usage_percent > config.OPENCLAW_DISK_THRESHOLD:
        warnings.append(f"Disk usage above {config.OPENCLAW_DISK_THRESHOLD}%")

    _cached_resources = SystemResources(
        cpu=cpu,
        memory=memory,
        disk=disk_metrics,
        docker=docker,
        warnings=warnings
    )
    _cache_timestamp = now

    return _cached_resources


async def get_system_health() -> SystemHealth:
    """System health check per SPEC.md Section 7.4"""
    resources = await get_system_resources()
    can_create = True
    reasons = []

    if not resources.docker.total_containers >= 0:
        # Docker check - containers >= 0 means docker is available
        pass

    docker_available = await check_docker_available()
    if not docker_available:
        can_create = False
        reasons.append("Docker is not available")

    image_available = await check_image_exists()
    if not image_available:
        can_create = False
        reasons.append(f"Image {config.OPENCLAW_IMAGE} is not available")

    if resources.warnings:
        can_create = False
        reasons.extend(resources.warnings)

    return SystemHealth(
        can_create=can_create,
        reasons=reasons,
        docker_available=docker_available,
        image_available=image_available,
        resources=resources
    )


def invalidate_resources_cache() -> None:
    """Force cache refresh"""
    global _cached_resources, _cache_timestamp
    _cached_resources = None
    _cache_timestamp = 0
