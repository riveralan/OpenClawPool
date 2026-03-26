"""
Common response models per SPEC.md Section 5.4 and Section 12
"""
from pydantic import BaseModel
from typing import TypeVar, Generic, Optional

T = TypeVar("T")


class ApiResponse(BaseModel, Generic[T]):
    """Standard API response format per SPEC.md Section 5.4"""
    success: bool
    data: Optional[T] = None
    message: Optional[str] = None


class ApiErrorDetail(BaseModel):
    """Error detail structure per SPEC.md Section 12"""
    code: str
    message: str
    details: Optional[dict] = None


class ApiFailure(BaseModel):
    """Failure response per SPEC.md Section 5.4"""
    success: bool = False
    error: ApiErrorDetail


class LoginRequest(BaseModel):
    """Login request per SPEC.md Section 7.1"""
    username: str
    password: str


class LoginResponseData(BaseModel):
    """Login response data"""
    token: str
    user: str
