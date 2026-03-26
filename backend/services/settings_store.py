"""
Settings store - Settings persistence per SPEC.md Section 5.2
"""
import aiosqlite
from typing import Optional
from services.db import get_db


async def get_settings() -> dict:
    """Get all settings"""
    conn = await get_db()
    cursor = await conn.cursor()
    await cursor.execute("SELECT key, value FROM settings")
    rows = await cursor.fetchall()
    await conn.close()

    settings = {}
    for row in rows:
        settings[row[0]] = row[1]
    return settings


async def get_setting(key: str) -> Optional[str]:
    """Get a single setting"""
    conn = await get_db()
    cursor = await conn.cursor()
    await cursor.execute("SELECT value FROM settings WHERE key = ?", (key,))
    row = await cursor.fetchone()
    await conn.close()
    return row[0] if row else None


async def update_settings(updates: dict) -> None:
    """Update multiple settings"""
    conn = await get_db()
    cursor = await conn.cursor()

    for key, value in updates.items():
        await cursor.execute("""
            INSERT INTO settings (key, value) VALUES (?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value
        """, (key, str(value)))

    await conn.commit()
    await conn.close()


async def set_setting(key: str, value: str) -> None:
    """Set a single setting"""
    await update_settings({key: value})


async def get_next_port_cursor() -> int:
    """Get the next port allocation cursor"""
    cursor = await get_setting("next_port")
    return int(cursor) if cursor else None


async def set_next_port_cursor(port: int) -> None:
    """Set the next port allocation cursor"""
    await set_setting("next_port", str(port))
