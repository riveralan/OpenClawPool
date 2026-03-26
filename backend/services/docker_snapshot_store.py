"""
Docker snapshot store - Snapshot persistence per SPEC.md Section 5.2
"""
import aiosqlite
import json
from datetime import datetime
from typing import Optional, List
from services.db import get_db


async def get_docker_snapshot_state() -> dict:
    """Get current snapshot state"""
    conn = await get_db()
    cursor = await conn.cursor()
    await cursor.execute("SELECT * FROM docker_snapshot_state WHERE id = 1")
    row = await cursor.fetchone()
    await conn.close()
    return dict(row) if row else None


async def list_managed_instance_snapshots() -> List[dict]:
    """List all managed instance snapshots"""
    conn = await get_db()
    cursor = await conn.cursor()
    await cursor.execute("SELECT * FROM managed_instance_snapshots")
    rows = await cursor.fetchall()
    await conn.close()
    return [dict(row) for row in rows]


async def mark_snapshot_refresh_running(trigger: str) -> None:
    """Mark snapshot refresh as running"""
    conn = await get_db()
    cursor = await conn.cursor()
    now = datetime.utcnow().isoformat()
    await cursor.execute("""
        UPDATE docker_snapshot_state SET
            refresh_status = 'running',
            refresh_started_at = ?,
            refresh_trigger = ?,
            refresh_error_message = NULL
        WHERE id = 1
    """, (now, trigger))
    await conn.commit()
    await conn.close()


async def replace_docker_snapshot(
    instances: List[dict],
    total_containers: int,
    trigger: str
) -> None:
    """Replace all snapshots and update state"""
    conn = await get_db()
    cursor = await conn.cursor()
    now = datetime.utcnow().isoformat()

    # Clear old snapshots
    await cursor.execute("DELETE FROM managed_instance_snapshots")

    # Insert new snapshots
    for inst in instances:
        await cursor.execute("""
            INSERT INTO managed_instance_snapshots (
                name, container_id, image, status, port, relay_port, access_url,
                created_at, started_at, uptime, labels_json, owner, random_code, snapshot_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (
            inst.get("name"),
            inst.get("container_id"),
            inst.get("image"),
            inst.get("status"),
            inst.get("port"),
            inst.get("relay_port"),
            inst.get("access_url"),
            inst.get("created_at"),
            inst.get("started_at"),
            inst.get("uptime"),
            inst.get("labels_json", "{}"),
            inst.get("owner"),
            inst.get("random_code"),
            now
        ))

    # Update state
    await cursor.execute("""
        UPDATE docker_snapshot_state SET
            total_containers = ?,
            managed_containers = ?,
            refresh_status = 'success',
            refreshed_at = ?,
            refresh_finished_at = ?,
            refresh_trigger = ?
        WHERE id = 1
    """, (total_containers, len(instances), now, now, trigger))

    await conn.commit()
    await conn.close()


async def mark_snapshot_refresh_failed(trigger: str, error: str) -> None:
    """Mark snapshot refresh as failed"""
    conn = await get_db()
    cursor = await conn.cursor()
    now = datetime.utcnow().isoformat()
    await cursor.execute("""
        UPDATE docker_snapshot_state SET
            refresh_status = 'error',
            refresh_finished_at = ?,
            refresh_error_message = ?,
            refresh_trigger = ?
        WHERE id = 1
    """, (now, error, trigger))
    await conn.commit()
    await conn.close()


async def upsert_managed_instance_snapshot(instance: dict, snapshot_at: str) -> None:
    """Insert or update a single snapshot"""
    conn = await get_db()
    cursor = await conn.cursor()
    await cursor.execute("""
        INSERT INTO managed_instance_snapshots (
            name, container_id, image, status, port, relay_port, access_url,
            created_at, started_at, uptime, labels_json, owner, random_code, snapshot_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(name) DO UPDATE SET
            container_id = excluded.container_id,
            image = excluded.image,
            status = excluded.status,
            port = excluded.port,
            relay_port = excluded.relay_port,
            access_url = excluded.access_url,
            started_at = excluded.started_at,
            uptime = excluded.uptime,
            labels_json = excluded.labels_json,
            owner = excluded.owner,
            random_code = excluded.random_code,
            snapshot_at = excluded.snapshot_at
    """, (
        instance.get("name"),
        instance.get("container_id"),
        instance.get("image"),
        instance.get("status"),
        instance.get("port"),
        instance.get("relay_port"),
        instance.get("access_url"),
        instance.get("created_at"),
        instance.get("started_at"),
        instance.get("uptime"),
        instance.get("labels_json", "{}"),
        instance.get("owner"),
        instance.get("random_code"),
        snapshot_at
    ))
    await conn.commit()
    await conn.close()


async def remove_managed_instance_snapshot(name: str) -> None:
    """Remove a single snapshot"""
    conn = await get_db()
    cursor = await conn.cursor()
    await cursor.execute("DELETE FROM managed_instance_snapshots WHERE name = ?", (name,))
    await conn.commit()
    await conn.close()
