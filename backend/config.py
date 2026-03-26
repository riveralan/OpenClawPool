"""
Configuration module - Environment variables per SPEC.md Section 5.3
"""
import os
from typing import Set

# Server
PORT = int(os.getenv("PORT", "3001"))

# Docker Image
OPENCLAW_IMAGE = os.getenv("OPENCLAW_IMAGE", "openclaw:local")

# Paths
OPENCLAW_INSTANCE_ROOT = os.getenv("OPENCLAW_INSTANCE_ROOT", "/root/openclaw_instances")
OPENCLAW_SKILLS_ROOT = os.getenv("OPENCLAW_SKILLS_ROOT", "/root/openclaw_skills")

# Auth credentials
OPENCLAW_ADMIN_USER = os.getenv("OPENCLAW_ADMIN_USER", "admin")
OPENCLAW_ADMIN_PASSWORD = os.getenv("OPENCLAW_ADMIN_PASSWORD", "123456")

# Auth bypass paths
OPENCLAW_AUTH_BYPASS_PATHS = os.getenv(
    "OPENCLAW_AUTH_BYPASS_PATHS",
    "/api/auth/login,/api/ping,/api/show_images"
).split(",")

# Server IP
SERVER_IP = os.getenv("SERVER_IP", "")

# Port allocation
OPENCLAW_STARTING_PORT = int(os.getenv("OPENCLAW_STARTING_PORT", "19234"))
OPENCLAW_CONTAINER_PORT = int(os.getenv("OPENCLAW_CONTAINER_PORT", "18789"))
OPENCLAW_RELAY_PORT = int(os.getenv("OPENCLAW_RELAY_PORT", "18792"))

# Thresholds
OPENCLAW_MEMORY_THRESHOLD = int(os.getenv("OPENCLAW_MEMORY_THRESHOLD", "85"))
OPENCLAW_DISK_THRESHOLD = int(os.getenv("OPENCLAW_DISK_THRESHOLD", "90"))

# Database
OPENCLAW_DB_PATH = os.getenv("OPENCLAW_DB_PATH", "data/openclaw.db")

# Managed labels (per SPEC.md Section 4.2)
MANAGED_LABELS = {"app": "openclaw-manager", "service": "openclaw"}

# JWT settings
JWT_SECRET_KEY = os.getenv("JWT_SECRET_KEY", "change-me-in-production-please")
JWT_ALGORITHM = "HS256"
JWT_EXPIRATION_HOURS = 12

# Snapshot refresh interval (milliseconds)
SNAPSHOT_REFRESH_INTERVAL_MS = int(os.getenv("SNAPSHOT_REFRESH_INTERVAL_MS", "1800000"))  # 30 minutes
