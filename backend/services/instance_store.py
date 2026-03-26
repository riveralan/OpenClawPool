"""
Instance store - Instance metadata persistence per SPEC.md Section 5.2
"""
import aiosqlite
import random
import string
from typing import Optional, List, Tuple
from services.db import get_db


def generate_random_code(length: int = 8) -> str:
    """Generate random alphanumeric code per SPEC.md Section 4.2"""
    chars = string.ascii_lowercase + string.digits
    return ''.join(random.choice(chars) for _ in range(length))


async def list_instance_metadata() -> List[dict]:
    """List all instance metadata"""
    conn = await get_db()
    cursor = await conn.cursor()
    await cursor.execute("SELECT * FROM instance_metadata")
    rows = await cursor.fetchall()
    await conn.close()
    return [dict(row) for row in rows]


async def get_instance_metadata(name: str) -> Optional[dict]:
    """Get instance metadata by name"""
    conn = await get_db()
    cursor = await conn.cursor()
    await cursor.execute("SELECT * FROM instance_metadata WHERE name = ?", (name,))
    row = await cursor.fetchone()
    await conn.close()
    return dict(row) if row else None


async def upsert_instance_metadata(
    name: str,
    created_at: str,
    note: Optional[str] = None,
    owner: Optional[str] = None,
    random_code: Optional[str] = None,
    port: Optional[int] = None
) -> None:
    """Insert or update instance metadata"""
    conn = await get_db()
    cursor = await conn.cursor()
    await cursor.execute("""
        INSERT INTO instance_metadata (name, created_at, note, owner, random_code, port)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(name) DO UPDATE SET
            note = excluded.note,
            owner = excluded.owner,
            random_code = excluded.random_code,
            port = excluded.port
    """, (name, created_at, note, owner, random_code, port))
    await conn.commit()
    await conn.close()


async def remove_instance_metadata(name: str) -> None:
    """Remove instance metadata"""
    conn = await get_db()
    cursor = await conn.cursor()
    await cursor.execute("DELETE FROM instance_metadata WHERE name = ?", (name,))
    await conn.commit()
    await conn.close()


async def list_instance_ports() -> List[int]:
    """List all allocated ports"""
    conn = await get_db()
    cursor = await conn.cursor()
    await cursor.execute("SELECT port FROM instance_metadata WHERE port IS NOT NULL")
    rows = await cursor.fetchall()
    await conn.close()
    return [row[0] for row in rows]


async def get_next_available_port(start_port: int, used_ports: List[int]) -> int:
    """Find next available port starting from start_port"""
    port = start_port
    while port in used_ports:
        port += 2  # Each instance uses 2 ports
    return port


async def has_random_code(code: str) -> bool:
    """Check if random code exists"""
    conn = await get_db()
    cursor = await conn.cursor()
    await cursor.execute(
        "SELECT 1 FROM instance_metadata WHERE random_code = ?",
        (code,)
    )
    row = await cursor.fetchone()
    await conn.close()
    return row is not None


async def get_base_path_by_random_code(code: str) -> Optional[str]:
    """Get instance base path by random code"""
    conn = await get_db()
    cursor = await conn.cursor()
    await cursor.execute(
        "SELECT port FROM instance_metadata WHERE random_code = ?",
        (code,)
    )
    row = await cursor.fetchone()
    await conn.close()
    if row and row[0]:
        import config
        return f"{config.OPENCLAW_INSTANCE_ROOT}/{row[0]}"
    return None
