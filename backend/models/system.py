"""
System models per SPEC.md Section 4.1.7
"""
from pydantic import BaseModel
from typing import Optional, List


class CpuMetrics(BaseModel):
    """CPU metrics"""
    usage_percent: float


class MemoryMetrics(BaseModel):
    """Memory metrics"""
    total_bytes: int
    used_bytes: int
    free_bytes: int
    usage_percent: float


class DiskMetrics(BaseModel):
    """Disk metrics"""
    total_bytes: int
    used_bytes: int
    free_bytes: int
    usage_percent: float
    mount_point: str


class DockerMetrics(BaseModel):
    """Docker metrics"""
    total_containers: int
    managed_containers: int
    snapshot_status: str
    snapshot_refreshed_at: Optional[str] = None
    snapshot_started_at: Optional[str] = None
    snapshot_finished_at: Optional[str] = None
    snapshot_error_message: Optional[str] = None
    snapshot_trigger: Optional[str] = None


class SystemResources(BaseModel):
    """System resources per SPEC.md Section 4.1.7"""
    cpu: CpuMetrics
    memory: MemoryMetrics
    disk: DiskMetrics
    docker: DockerMetrics
    warnings: List[str] = []


class SystemHealth(BaseModel):
    """System health per SPEC.md Section 7.4"""
    can_create: bool
    reasons: List[str]
    docker_available: bool
    image_available: bool
    resources: Optional[SystemResources] = None
