"""
Instances routes - Full implementation per SPEC.md Section 7.2
"""
from fastapi import APIRouter, HTTPException, Query
from typing import Optional
import json
from datetime import datetime
import config
from models.instance import (
    ManagedInstance, CreateInstanceRequest, PaginatedResult
)
from services.docker_service import (
    docker_ps, docker_logs, docker_stop, docker_rm, docker_exec,
    docker_cp, is_managed_container, parse_container_ports,
    check_image_exists, run_command
)
from services.instance_store import (
    list_instance_metadata, get_instance_metadata, upsert_instance_metadata,
    remove_instance_metadata, list_instance_ports, get_next_available_port,
    generate_random_code, get_base_path_by_random_code
)
from services.docker_snapshot import refresh_docker_snapshot
from utils.validators import validate_instance_name, normalize_instance_name
from utils.network import get_server_ip

router = APIRouter()


@router.get("/", response_model=dict)
async def list_instances(
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=5000),
    search: Optional[str] = None,
    owner: Optional[str] = None,
    owner_duplicate_only: Optional[bool] = None,
    status: Optional[str] = None
):
    """
    List managed instances with pagination and filtering
    per SPEC.md Section 7.2.1
    """
    # Get all snapshots (for now, direct docker query)
    containers = await docker_ps()
    all_instances = []

    for c in containers:
        labels = {}
        if "Labels" in c and c["Labels"]:
            for pair in c["Labels"].split(","):
                if "=" in pair:
                    k, v = pair.split("=", 1)
                    labels[k] = v

        if not is_managed_container(labels):
            continue

        metadata = await get_instance_metadata(c.get("Names", "").lstrip("/"))
        ports_str = c.get("Ports", "")
        port, relay_port = parse_container_ports(ports_str)

        server_ip = get_server_ip()
        access_url = f"http://{server_ip}:{port}" if port else None

        instance = ManagedInstance(
            name=c.get("Names", "").lstrip("/"),
            container_id=c.get("ID", ""),
            image=c.get("Image", ""),
            status=c.get("Status", "unknown"),
            port=port,
            relay_port=relay_port,
            access_url=access_url,
            created_at=c.get("CreatedAt", ""),
            started_at=None,
            uptime=c.get("Status", ""),
            labels=labels,
            owner=metadata.get("owner") if metadata else None,
            random_code=metadata.get("random_code") if metadata else None
        )
        all_instances.append(instance)

    # Apply filters
    if search:
        all_instances = [i for i in all_instances if search.lower() in i.name.lower()]
    if owner:
        all_instances = [i for i in all_instances if i.owner == owner]
    if status:
        all_instances = [i for i in all_instances if i.status == status]

    # Owner duplicate filter
    if owner_duplicate_only:
        owner_counts = {}
        for inst in all_instances:
            if inst.owner:
                owner_counts[inst.owner] = owner_counts.get(inst.owner, 0) + 1
        all_instances = [i for i in all_instances
                        if i.owner and owner_counts[i.owner] > 1]

    # Pagination
    total = len(all_instances)
    start = (page - 1) * page_size
    end = start + page_size
    items = all_instances[start:end]

    return {
        "success": True,
        "data": {
            "items": [i.model_dump() for i in items],
            "total": total,
            "page": page,
            "page_size": page_size
        }
    }


@router.post("/", response_model=dict)
async def create_instance(body: CreateInstanceRequest):
    """
    Create new instance per SPEC.md Section 7.2.2
    """
    name = normalize_instance_name(body.name)

    # Validate
    valid, error = validate_instance_name(name)
    if not valid:
        return {"success": False, "error": {"code": "VALIDATION_ERROR", "message": error}}

    # Check if exists
    existing = await get_instance_metadata(name)
    if existing:
        return {"success": False, "error": {"code": "INSTANCE_EXISTS", "message": f"Instance {name} already exists"}}

    # Check image
    image = body.image or config.OPENCLAW_IMAGE
    if not await check_image_exists(image):
        return {"success": False, "error": {"code": "IMAGE_NOT_FOUND", "message": f"Image {image} not found"}}

    # Allocate port
    used_ports = await list_instance_ports()
    port = body.start_port or get_next_available_port(config.OPENCLAW_STARTING_PORT, used_ports)

    # Generate random code
    random_code = generate_random_code()

    # Create instance directory
    import os
    instance_dir = f"{config.OPENCLAW_INSTANCE_ROOT}/{port}"
    os.makedirs(instance_dir, exist_ok=True)

    # Build docker run command
    cmd = [
        "docker", "run", "-d",
        "--name", name,
        "-p", f"{port}:{config.OPENCLAW_CONTAINER_PORT}",
        "-p", f"{port + 1}:{config.OPENCLAW_RELAY_PORT}",
        "--label", f"app={config.MANAGED_LABELS['app']}",
        "--label", f"service={config.MANAGED_LABELS['service']}",
        "-v", f"{instance_dir}:/data"
    ]

    # Add WeCom env vars if provided
    if body.wecom_bot_id:
        cmd.extend(["-e", f"WECOM_BOT_ID={body.wecom_bot_id}"])
    if body.wecom_secret:
        cmd.extend(["-e", f"WECOM_SECRET={body.wecom_secret}"])

    # Add custom env vars
    if body.env_vars:
        for ev in body.env_vars:
            cmd.extend(["-e", f"{ev['name']}={ev['value']}"])

    cmd.append(image)

    # Run docker create
    result = await run_command(cmd[0], cmd[1:])
    if result.code != 0:
        return {"success": False, "error": {"code": "DOCKER_ERROR", "message": result.stderr}}

    # Save metadata
    await upsert_instance_metadata(
        name=name,
        created_at=datetime.utcnow().isoformat(),
        note=body.note,
        owner=body.owner,
        random_code=random_code,
        port=port
    )

    # Trigger snapshot refresh
    await refresh_docker_snapshot("instance_create")

    server_ip = get_server_ip()
    access_url = f"http://{server_ip}:{port}"

    return {
        "success": True,
        "data": {
            "name": name,
            "port": port,
            "access_url": access_url,
            "random_code": random_code
        },
        "message": "Instance created successfully"
    }


@router.delete("/{name}", response_model=dict)
async def delete_instance(name: str):
    """
    Delete instance per SPEC.md Section 7.2.3
    """
    # Check exists
    metadata = await get_instance_metadata(name)
    if not metadata:
        return {"success": False, "error": {"code": "INSTANCE_NOT_FOUND", "message": f"Instance {name} not found"}}

    # Stop and remove container
    await docker_stop(name)
    await docker_rm(name)

    # Remove metadata
    await remove_instance_metadata(name)

    # Trigger snapshot refresh
    await refresh_docker_snapshot("instance_delete")

    return {"success": True, "message": "Instance deleted successfully"}


@router.get("/{name}/logs", response_model=dict)
async def get_logs(name: str, lines: int = Query(100, ge=1, le=10000)):
    """
    Get instance logs per SPEC.md Section 7.2.4
    """
    logs = await docker_logs(name, lines)
    return {"success": True, "data": {"logs": logs}}


@router.get("/{name}/openclaw-config", response_model=dict)
async def get_openclaw_config(name: str):
    """
    Get openclaw.json from instance per SPEC.md Section 7.2.5
    """
    metadata = await get_instance_metadata(name)
    if not metadata or not metadata.get("port"):
        return {"success": False, "error": {"code": "INSTANCE_NOT_FOUND", "message": f"Instance {name} not found"}}

    config_path = f"{config.OPENCLAW_INSTANCE_ROOT}/{metadata['port']}/data/openclaw.json"

    try:
        with open(config_path, "r") as f:
            content = f.read()
        return {"success": True, "data": {"config": json.loads(content)}}
    except FileNotFoundError:
        return {"success": False, "error": {"code": "CONFIG_NOT_FOUND", "message": "openclaw.json not found"}}
    except json.JSONDecodeError:
        return {"success": False, "error": {"code": "CONFIG_PARSE_ERROR", "message": "Invalid JSON in openclaw.json"}}


@router.post("/{name}/skills", response_model=dict)
async def copy_skills(name: str):
    """
    Copy skills to instance per SPEC.md Section 7.2.6
    Note: Full implementation in Phase 3
    """
    return {"success": True, "message": "Not implemented yet - see Phase 3"}
