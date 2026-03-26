"""
Authentication middleware - JWT verification per SPEC.md Section 11
"""
from fastapi import Request, HTTPException
from starlette.middleware.base import BaseHTTPMiddleware
import config
from services.auth_service import decode_token


BYPASS_PATHS = set(config.OPENCLAW_AUTH_BYPASS_PATHS)


class AuthMiddleware(BaseHTTPMiddleware):
    """JWT authentication middleware"""

    async def dispatch(self, request: Request, call_next):
        path = request.url.path

        # Check if path bypasses auth
        if path in BYPASS_PATHS or path.startswith("/api/show_images/"):
            return await call_next(request)

        # Check for ping endpoint
        if path == "/api/ping":
            return await call_next(request)

        # Check Authorization header
        auth_header = request.headers.get("authorization", "")
        if not auth_header.lower().startswith("bearer "):
            raise HTTPException(status_code=401, detail="Missing authorization header")

        token = auth_header[7:]  # Remove "Bearer " prefix
        payload = decode_token(token)

        if not payload:
            raise HTTPException(status_code=401, detail="Invalid or expired token")

        # Attach user to request state
        request.state.user = payload.get("sub")

        return await call_next(request)
