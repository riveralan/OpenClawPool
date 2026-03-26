"""
Instance models per SPEC.md Section 4.1.1
"""
from pydantic import BaseModel
from typing import Optional, List
from datetime import datetime


class InstanceStatus(str):
    """Container status enum"""
    CREATED = "created"
    RUNNING = "running"
    RESTARTING = "restarting"
    REMOVING = "removing"
    PAUSED = "paused"
    EXITED = "exited"
    DEAD = "dead"
    UNKNOWN = "unknown"


class ManagedInstance(BaseModel):
    """Instance entity per SPEC.md Section 4.1.1"""
    name: str
    container_id: str
    image: str
    status: str
    port: Optional[int] = None
    relay_port: Optional[int] = None
    access_url: Optional[str] = None
    created_at: str
    started_at: Optional[str] = None
    uptime: str
    labels: dict = {}
    owner: Optional[str] = None
    random_code: Optional[str] = None


class InstanceMetadata(BaseModel):
    """Instance metadata per SPEC.md Section 4.1.2"""
    name: str
    created_at: str
    note: Optional[str] = None
    owner: Optional[str] = None
    random_code: Optional[str] = None
    port: Optional[int] = None


class CreateInstanceRequest(BaseModel):
    """Create instance request per SPEC.md Section 7.2"""
    name: str
    image: Optional[str] = None
    start_port: Optional[int] = None
    owner: Optional[str] = None
    note: Optional[str] = None
    wecom_bot_id: Optional[str] = None
    wecom_secret: Optional[str] = None
    env_vars: Optional[List[dict]] = None


class EnvVar(BaseModel):
    """Environment variable"""
    name: str
    value: str


class PaginatedResult(BaseModel):
    """Paginated result per SPEC.md Section 4"""
    items: List[ManagedInstance]
    total: int
    page: int
    page_size: int


class InstanceListParams(BaseModel):
    """Query parameters for instance list"""
    page: int = 1
    page_size: int = 20
    search: Optional[str] = None
    owner: Optional[str] = None
    owner_duplicate_only: Optional[bool] = None
    status: Optional[str] = None


class DockerSnapshot(BaseModel):
    """Docker snapshot per SPEC.md Section 4.1.3"""
    name: str
    container_id: str
    image: str
    status: str
    port: Optional[int] = None
    relay_port: Optional[int] = None
    access_url: Optional[str] = None
    created_at: str
    started_at: Optional[str] = None
    uptime: str
    labels_json: str
    owner: Optional[str] = None
    random_code: Optional[str] = None
    snapshot_at: str


class DockerSnapshotState(BaseModel):
    """Snapshot state per SPEC.md Section 4.1.4"""
    id: int = 1
    total_containers: int = 0
    managed_containers: int = 0
    refresh_status: str = "idle"
    refreshed_at: Optional[str] = None
    refresh_started_at: Optional[str] = None
    refresh_finished_at: Optional[str] = None
    refresh_error_message: Optional[str] = None
    refresh_trigger: Optional[str] = None
