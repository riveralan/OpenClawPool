"""
Database module - SQLite initialization per SPEC.md Section 5.2
"""
import aiosqlite
import os
from pathlib import Path
import config

DATABASE_PATH = config.OPENCLAW_DB_PATH

async def get_db() -> aiosqlite.Connection:
    """Get database connection"""
    db_path = Path(DATABASE_PATH)
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = await aiosqlite.connect(DATABASE_PATH)
    conn.row_factory = aiosqlite.Row
    return conn

async def init_db() -> None:
    """Initialize database with schema per SPEC.md Section 5.2"""
    conn = await get_db()
    cursor = await conn.cursor()

    # instance_metadata table
    await cursor.execute("""
        CREATE TABLE IF NOT EXISTS instance_metadata (
            name TEXT PRIMARY KEY,
            created_at TEXT NOT NULL,
            note TEXT,
            owner TEXT,
            random_code TEXT UNIQUE,
            port INTEGER
        )
    """)

    # settings table
    await cursor.execute("""
        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT
        )
    """)

    # managed_instance_snapshots table
    await cursor.execute("""
        CREATE TABLE IF NOT EXISTS managed_instance_snapshots (
            name TEXT PRIMARY KEY,
            container_id TEXT NOT NULL,
            image TEXT NOT NULL,
            status TEXT NOT NULL,
            port INTEGER,
            relay_port INTEGER,
            access_url TEXT,
            created_at TEXT NOT NULL,
            started_at TEXT,
            uptime TEXT NOT NULL,
            labels_json TEXT NOT NULL,
            owner TEXT,
            random_code TEXT,
            snapshot_at TEXT NOT NULL
        )
    """)

    # docker_snapshot_state table
    await cursor.execute("""
        CREATE TABLE IF NOT EXISTS docker_snapshot_state (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            total_containers INTEGER NOT NULL DEFAULT 0,
            managed_containers INTEGER NOT NULL DEFAULT 0,
            refresh_status TEXT NOT NULL DEFAULT 'idle',
            refreshed_at TEXT,
            refresh_started_at TEXT,
            refresh_finished_at TEXT,
            refresh_error_message TEXT,
            refresh_trigger TEXT
        )
    """)

    # Ensure single docker_snapshot_state row
    await cursor.execute("""
        INSERT OR IGNORE INTO docker_snapshot_state (id, total_containers, managed_containers, refresh_status)
        VALUES (1, 0, 0, 'idle')
    """)

    await conn.commit()
    await conn.close()

async def close_db() -> None:
    """Close database connection - called on shutdown"""
    # aiosqlite doesn't need explicit close in modern versions
    pass
