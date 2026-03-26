"""
Channel upgrade models per SPEC.md Section 4.1.5 and 4.1.6
"""
from pydantic import BaseModel
from typing import Optional, List, Dict


class ChannelUpgradeStepLog(BaseModel):
    """Step execution log per SPEC.md Section 4.1.6"""
    step: int
    label: str
    status: str
    message: Optional[str] = None
    stdout: Optional[str] = None
    stderr: Optional[str] = None


class ChannelUpgradeInstanceResult(BaseModel):
    """Per-instance upgrade result per SPEC.md Section 4.1.5"""
    name: str
    status: str  # success, error
    steps: List[ChannelUpgradeStepLog] = []
    error: Optional[str] = None


class ChannelUpgradeJobSnapshot(BaseModel):
    """Full job snapshot per SPEC.md Section 4.1.5"""
    job_id: str
    operation: str  # upgrade, cleanup_npm_cache
    status: str  # queued, running, success, error
    instance_names: List[str]
    instance_results: Dict[str, ChannelUpgradeInstanceResult]
    batch_parallelism: int
    detailed_logging_enabled: bool
    created_at: str
    started_at: Optional[str] = None
    finished_at: Optional[str] = None


class CreateChannelUpgradeRequest(BaseModel):
    """Create channel upgrade job per SPEC.md Section 7.3"""
    instance_names: List[str]
    batch_parallelism: Optional[int] = 5
    detailed_logging_enabled: Optional[bool] = False
    operation: str = "upgrade"  # upgrade, cleanup_npm_cache
