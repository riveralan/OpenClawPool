import path from 'node:path';
import fs from 'node:fs';
import { APP_CONFIG } from '../config';
import { getInstancePortByName } from './dockerService';
import { normalizeInstanceName } from '../utils/validators';
import { AppError } from '../utils/errors';

const SKILL_MD = 'SKILL.md';
const PLACEHOLDER_REG = /\{\{(\w+)\}\}/g;

export interface PlaceholderMeta {
  key: string;
  label: string;
  required: boolean;
  default?: string;
  /** 实例创建时自动复制时，从当前实例上下文取值。如 `$.instance.random_code` 表示取当前实例的 random_code */
  valueFrom?: string;
}

export type LoadTiming = 'select' | 'instance';

export interface SkillMeta {
  placeholders: PlaceholderMeta[];
  loadTiming?: LoadTiming;
}

export interface SkillWithMeta {
  name: string;
  placeholders?: PlaceholderMeta[];
  loadTiming?: LoadTiming;
}

function loadSkillPlaceholders(): Record<string, SkillMeta> {
  const p = APP_CONFIG.skillPlaceholdersPath;
  if (!fs.existsSync(p)) {
    return {};
  }
  try {
    const raw = fs.readFileSync(p, 'utf-8');
    const data = JSON.parse(raw) as Record<string, { placeholders?: PlaceholderMeta[]; loadTiming?: string }>;
    const out: Record<string, SkillMeta> = {};
    for (const [name, entry] of Object.entries(data)) {
      if (entry?.placeholders && Array.isArray(entry.placeholders)) {
        const loadTiming = entry.loadTiming === 'instance' ? 'instance' : 'select';
        out[name] = { placeholders: entry.placeholders, loadTiming };
      }
    }
    return out;
  } catch {
    return {};
  }
}

/** 列出技能目录下所有技能，并附带占位符元数据（来自 skill_placeholders 表） */
export function listSkills(): SkillWithMeta[] {
  const root = APP_CONFIG.skillsRoot;
  const placeholdersMap = loadSkillPlaceholders();
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    return [];
  }
  const names = fs.readdirSync(root, { withFileTypes: true });
  const dirs = names.filter((d) => d.isDirectory()).map((d) => d.name).sort();
  return dirs.map((name) => {
    const meta = placeholdersMap[name];
    return meta ? { name, placeholders: meta.placeholders, loadTiming: meta.loadTiming } : { name };
  });
}

function replacePlaceholders(content: string, replacements: Record<string, string>): string {
  return content.replace(PLACEHOLDER_REG, (_, key: string) => replacements[key] ?? `{{${key}}}`);
}

export interface InstanceContext {
  name: string;
  random_code?: string;
  port?: number;
  owner?: string;
}

/** 从 valueFrom 路径取值，如 $.instance.random_code -> context.instance.random_code */
function resolveValueFrom(valueFrom: string, context: { instance: InstanceContext }): string {
  if (!valueFrom || typeof valueFrom !== 'string' || !valueFrom.startsWith('$.')) {
    return '';
  }
  const parts = valueFrom.slice(2).split('.');
  let obj: unknown = context;
  for (const p of parts) {
    if (obj == null || typeof obj !== 'object') return '';
    obj = (obj as Record<string, unknown>)[p];
  }
  return obj != null ? String(obj) : '';
}

/** 获取指定复制加载时机的技能名列表 */
export function getSkillsForLoadTiming(timing: LoadTiming): string[] {
  const placeholdersMap = loadSkillPlaceholders();
  return Object.entries(placeholdersMap)
    .filter(([, meta]) => meta.loadTiming === timing)
    .map(([name]) => name);
}

/** 根据技能占位符的 valueFrom 与实例上下文生成 replacements。
 * 优先级：valueFrom > default。有 valueFrom 时用上下文解析结果（即使为空）；仅当无 valueFrom 时用 default 替换 md。 */
export function buildInstanceReplacements(
  skillName: string,
  instanceContext: InstanceContext
): Record<string, string> {
  const meta = loadSkillPlaceholders()[skillName];
  if (!meta) return {};
  const context = { instance: instanceContext };
  const replacements: Record<string, string> = {};
  for (const p of meta.placeholders) {
    if (p.valueFrom != null && p.valueFrom !== '') {
      const value = resolveValueFrom(p.valueFrom, context);
      replacements[p.key] = value;
    } else if (p.default !== undefined) {
      replacements[p.key] = p.default;
    }
  }
  return replacements;
}

/** 实例创建时自动复制 loadTiming 为 instance 的技能到该实例，并用实例上下文解析 valueFrom */
export async function copyInstanceTimingSkillsToInstance(
  instanceName: string,
  instanceContext: InstanceContext
): Promise<void> {
  const names = getSkillsForLoadTiming('instance');
  if (names.length === 0) return;

  const skills = names.map((name) => {
    const replacements = buildInstanceReplacements(name, instanceContext);
    return { name, replacements };
  });
  await copySkillsToInstance(instanceName, skills);
}

/** 将选中的技能批量复制到指定实例的 .openclaw/skills 下；若提供 replacements 则对 SKILL.md 做占位符替换后写入目标（不修改元仓库） */
export async function copySkillsToInstance(
  instanceName: string,
  skills: Array<{ name: string; replacements?: Record<string, string> }>
): Promise<void> {
  if (!Array.isArray(skills) || skills.length === 0) {
    throw new AppError(400, 'INVALID_BODY', 'skills 须为非空数组');
  }

  const normalizedName = normalizeInstanceName(instanceName);
  const port = await getInstancePortByName(normalizedName);
  if (port == null) {
    throw new AppError(404, 'INSTANCE_NOT_FOUND', `实例不存在或非管理实例: ${normalizedName}`);
  }

  const skillsRoot = APP_CONFIG.skillsRoot;
  const targetBase = path.join(APP_CONFIG.instanceRoot, String(port), '.openclaw', 'skills');

  if (!fs.existsSync(skillsRoot) || !fs.statSync(skillsRoot).isDirectory()) {
    throw new AppError(500, 'SKILLS_ROOT_MISSING', `技能目录不存在或不可读: ${skillsRoot}`);
  }

  if (!fs.existsSync(targetBase)) {
    fs.mkdirSync(targetBase, { recursive: true });
  }

  const resolvedRoot = path.resolve(skillsRoot);

  for (const item of skills) {
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    if (!name || name.includes('..') || path.isAbsolute(name) || name.includes(path.sep)) {
      throw new AppError(400, 'INVALID_SKILL_NAME', `非法技能名: ${item.name}`);
    }
    const source = path.join(skillsRoot, name);
    const resolvedSource = path.resolve(source);
    if (!resolvedSource.startsWith(resolvedRoot)) {
      throw new AppError(400, 'INVALID_SKILL_NAME', `非法技能名: ${name}`);
    }
    if (!fs.existsSync(source) || !fs.statSync(source).isDirectory()) {
      throw new AppError(404, 'SKILL_NOT_FOUND', `技能不存在: ${name}`);
    }

    const dest = path.join(targetBase, name);
    fs.cpSync(source, dest, { recursive: true });

    const replacements = item.replacements;
    if (replacements && Object.keys(replacements).length > 0) {
      const skillMdPath = path.join(source, SKILL_MD);
      if (!fs.existsSync(skillMdPath) || !fs.statSync(skillMdPath).isFile()) {
        continue;
      }
      const rawContent = fs.readFileSync(skillMdPath, 'utf-8');
      const replaced = replacePlaceholders(rawContent, replacements);
      fs.writeFileSync(path.join(dest, SKILL_MD), replaced, 'utf-8');
    }
  }
}
