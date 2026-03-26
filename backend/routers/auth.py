"""
Authentication routes per SPEC.md Section 7.1
"""
from fastapi import APIRouter, HTTPException
from models.common import LoginRequest, ApiResponse, LoginResponseData
from services.auth_service import validate_credentials, create_access_token

router = APIRouter()


@router.post("/login")
async def login(body: LoginRequest) -> ApiResponse[LoginResponseData]:
    """
    Login with username/password per SPEC.md Section 7.1.1
    """
    if not validate_credentials(body.username, body.password):
        return ApiResponse(
            success=False,
            error={
                "code": "INVALID_CREDENTIALS",
                "message": "Invalid username or password"
            }
        )

    token = create_access_token({"sub": body.username})

    return ApiResponse(
        success=True,
        data=LoginResponseData(token=token, user=body.username),
        message="Login successful"
    )


@router.post("/logout")
async def logout() -> ApiResponse[None]:
    """
    Logout endpoint per SPEC.md Section 7.1.2
    Note: JWT tokens are stateless, client should discard the token
    """
    return ApiResponse(success=True, message="Logout successful")
