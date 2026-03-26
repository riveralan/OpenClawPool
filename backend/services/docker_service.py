"""
Docker service - CLI wrapper per SPEC.md Section 8
"""
import asyncio
import json
from dataclasses import dataclass
from typing import Optional, List, Tuple
import config

MANAGED_LABELS = config.MANAGED_LABELS


@dataclass
class CommandResult:
    """Result of a command execution"""
    code: int
    stdout: str
    stderr: str


async def run_command(command: str, args: List[str], timeout_ms: int = 30000) -> CommandResult:
    """Execute a command via subprocess"""
    process = await asyncio.create_subprocess_exec(
        command, *args,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE
    )
    try:
        stdout_bytes, stderr_bytes = await asyncio.wait_for(
            process.communicate(), timeout=timeout_ms / 1000
        )
        return CommandResult(
            code=process.returncode or 0,
            stdout=stdout_bytes.decode("utf-8", errors="replace").strip(),
            stderr=stderr_bytes.decode("utf-8", errors="replace").strip()
        )
    except asyncio.TimeoutError:
        process.kill()
        await process.wait()
        raise TimeoutError(f"Command timed out after {timeout_ms}ms")


async def docker_ps() -> List[dict]:
    """Get all containers in JSON format per SPEC.md Section 8"""
    result = await run_command("docker", ["ps", "-a", "--format", "{{json .}}"])
    if not result.stdout:
        return []
    containers = []
    for line in result.stdout.split("\n"):
        line = line.strip()
        if line:
            try:
                containers.append(json.loads(line))
            except json.JSONDecodeError:
                continue
    return containers


async def docker_inspect(container_name: str) -> Optional[dict]:
    """Get container inspect details"""
    result = await run_command("docker", ["inspect", container_name])
    if result.code != 0:
        return None
    try:
        parsed = json.loads(result.stdout)
        return parsed[0] if parsed else None
    except json.JSONDecodeError:
        return None


async def docker_logs(container_name: str, lines: int = 100) -> str:
    """Get container logs per SPEC.md Section 7.2"""
    result = await run_command("docker", ["logs", "--tail", str(lines), container_name])
    return result.stdout


async def docker_stop(name: str) -> bool:
    """Stop a container"""
    result = await run_command("docker", ["stop", name])
    return result.code == 0


async def docker_rm(name: str) -> bool:
    """Remove a container"""
    result = await run_command("docker", ["rm", "-f", name])
    return result.code == 0


async def docker_restart(name: str) -> bool:
    """Restart a container"""
    result = await run_command("docker", ["restart", name])
    return result.code == 0


async def docker_exec(container_name: str, cmd: List[str]) -> Tuple[int, str, str]:
    """Execute command inside container"""
    args = ["exec", container_name] + cmd
    result = await run_command("docker", args)
    return result.code, result.stdout, result.stderr


async def docker_cp(src: str, dest: str) -> bool:
    """Copy files to/from container"""
    result = await run_command("docker", ["cp", src, dest])
    return result.code == 0


async def check_docker_available() -> bool:
    """Check if Docker daemon is running"""
    try:
        result = await run_command("docker", ["info"], timeout_ms=5000)
        return result.code == 0
    except TimeoutError:
        return False


async def check_image_exists(image_name: str = None) -> bool:
    """Check if Docker image exists"""
    image = image_name or config.OPENCLAW_IMAGE
    result = await run_command("docker", ["image", "inspect", image])
    return result.code == 0


def is_managed_container(labels: dict) -> bool:
    """Check if container has managed labels per SPEC.md Section 8.4"""
    return (
        labels.get("app") == MANAGED_LABELS["app"]
        and labels.get("service") == MANAGED_LABELS["service"]
    )


def parse_port_mapping(port_str: str) -> Optional[int]:
    """Parse port mapping like '0.0.0.0:19234->18789/tcp'"""
    if not port_str:
        return None
    try:
        # Format: 0.0.0.0:19234->18789/tcp
        if "->" in port_str:
            host_part = port_str.split("->")[0]
            if ":" in host_part:
                return int(host_part.split(":")[-1])
    except (ValueError, IndexError):
        pass
    return None


def parse_container_ports(ports_str: str) -> Tuple[Optional[int], Optional[int]]:
    """Parse container port mappings"""
    gateway_port = None
    relay_port = None

    if not ports_str:
        return gateway_port, relay_port

    # Format: 0.0.0.0:19234->18789/tcp, 0.0.0.0:19235->18792/tcp
    for mapping in ports_str.split(", "):
        if "->" in mapping:
            try:
                host_part = mapping.split("->")[0]
                container_part = mapping.split("->")[1]
                if ":" in host_part:
                    host_port = int(host_part.split(":")[-1])
                    container_port = int(container_part.split("/")[0])

                    if container_port == config.OPENCLAW_CONTAINER_PORT:
                        gateway_port = host_port
                    elif container_port == config.OPENCLAW_RELAY_PORT:
                        relay_port = host_port
            except (ValueError, IndexError):
                continue

    return gateway_port, relay_port
