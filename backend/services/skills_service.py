"""
Skills service - Skills listing and copy per SPEC.md Section 7.5
"""
import os
import json
from typing import List, Optional, Dict
import config


class Skill:
    """Skill definition"""
    def __init__(self, name: str, path: str, placeholders: List[dict], load_timing: str):
        self.name = name
        self.path = path
        self.placeholders = placeholders
        self.load_timing = load_timing

    def to_dict(self) -> dict:
        return {
            "name": self.name,
            "placeholders": self.placeholders,
            "load_timing": self.load_timing
        }


async def list_skills() -> List[Skill]:
    """
    List all available skills per SPEC.md Section 7.5.1
    """
    skills_root = config.OPENCLAW_SKILLS_ROOT
    skills = []

    if not os.path.exists(skills_root):
        return skills

    for item in os.listdir(skills_root):
        item_path = os.path.join(skills_root, item)
        if not os.path.isdir(item_path):
            continue

        # Check for skill.json metadata
        skill_json_path = os.path.join(item_path, "skill.json")
        placeholders = []
        load_timing = "select"

        if os.path.exists(skill_json_path):
            try:
                with open(skill_json_path, "r") as f:
                    meta = json.load(f)
                    placeholders = meta.get("placeholders", [])
                    load_timing = meta.get("load_timing", "select")
            except (json.JSONDecodeError, IOError):
                pass

        skills.append(Skill(
            name=item,
            path=item_path,
            placeholders=placeholders,
            load_timing=load_timing
        ))

    return skills


async def copy_skills_to_instance(
    instance_name: str,
    skill_names: List[str],
    replacements: Dict[str, str]
) -> bool:
    """
    Copy skills to instance directory per SPEC.md Section 7.2.6
    """
    # Get instance metadata
    from services.instance_store import get_instance_metadata
    metadata = await get_instance_metadata(instance_name)

    if not metadata or not metadata.get("port"):
        return False

    port = metadata["port"]
    instance_dir = f"{config.OPENCLAW_INSTANCE_ROOT}/{port}/data"
    skills_dest = os.path.join(instance_dir, "skills")

    # Create skills directory
    os.makedirs(skills_dest, exist_ok=True)

    skills_root = config.OPENCLAW_SKILLS_ROOT

    for skill_name in skill_names:
        skill_src = os.path.join(skills_root, skill_name)
        if not os.path.exists(skill_src):
            continue

        skill_dest = os.path.join(skills_dest, skill_name)

        # Copy skill files
        import shutil
        if os.path.exists(skill_dest):
            shutil.rmtree(skill_dest)
        shutil.copytree(skill_src, skill_dest)

        # Apply replacements to config files
        config_path = os.path.join(skill_dest, "skill.json")
        if os.path.exists(config_path):
            try:
                with open(config_path, "r") as f:
                    content = f.read()

                for key, value in replacements.items():
                    content = content.replace(f"{{{key}}}", value)

                with open(config_path, "w") as f:
                    f.write(content)
            except (json.JSONDecodeError, IOError):
                pass

    return True
