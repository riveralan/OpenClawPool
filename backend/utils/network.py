"""
Network utilities - Server IP detection per SPEC.md Section 5.3
"""
import socket
import config


def get_server_ip() -> str:
    """Get server public IP"""
    if config.SERVER_IP:
        return config.SERVER_IP

    # Auto-detect
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "127.0.0.1"
