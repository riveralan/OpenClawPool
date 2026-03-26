"""
Validators - Input validation per SPEC.md Section 12.1
"""
import re


def validate_instance_name(name: str) -> tuple[bool, str]:
    """
    Validate instance name per SPEC.md Section 4.2
    Returns (is_valid, error_message)
    """
    if not name:
        return False, "Name is required"

    if len(name) < 3 or len(name) > 30:
        return False, "Name must be 3-30 characters"

    if not re.match(r'^[a-z0-9-]+$', name):
        return False, "Name must be lowercase letters, numbers, and hyphens only"

    return True, ""


def normalize_instance_name(name: str) -> str:
    """Normalize instance name to lowercase"""
    return name.lower().strip()
