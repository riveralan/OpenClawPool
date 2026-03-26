import path from 'node:path';

export const APP_CONFIG = {
  port: Number(process.env.PORT || 3001),
  imageName: process.env.OPENCLAW_IMAGE || 'openclaw:local',
  instanceRoot: process.env.OPENCLAW_INSTANCE_ROOT || '/root/openclaw_instances',
  /** 技能元仓库目录：与后端发布的技能元仓库一致，其下每个子目录为一个技能；用户从该目录选择并复制到各实例的宿主目录 <实例根>/<端口>/.openclaw/skills */
  skillsRoot: process.env.OPENCLAW_SKILLS_ROOT || '/root/openclaw_skills',
  containerPort: 18789,
  relayPort: 18792,
  startingPort: 19234,
  managedLabels: {
    app: 'openclaw-manager',
    service: 'openclaw'
  },
  thresholds: {
    memoryPercent: 85,
    diskPercent: 90
  },
  /** SQLite 数据库路径，替代原 data/instances.json 与 data/settings.json */
  dbPath: path.resolve(process.cwd(), 'data', 'openclaw.db'),
  /** 技能占位符配置表：JSON 文件，位于技能元仓库根目录（OPENCLAW_SKILLS_ROOT）下 */
  skillPlaceholdersPath: path.join(process.env.OPENCLAW_SKILLS_ROOT || '/root/openclaw_skills', 'skill_placeholders.json'),
  /** 简单权限：默认 admin，密码通过 OPENCLAW_ADMIN_PASSWORD 设置 */
  auth: {
    adminUser: process.env.OPENCLAW_ADMIN_USER || 'admin',
    adminPassword: process.env.OPENCLAW_ADMIN_PASSWORD || '12qwaszx!!',
    /** 免鉴权 URI 前缀，逗号分隔，如 /api/auth/login,/api/system/health */
    bypassPaths: (process.env.OPENCLAW_AUTH_BYPASS_PATHS || '/api/auth/login,/api/ping,/api/show_images,/api/create_instance')
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean)
  }
} as const;

export const NAME_RULE = {
  minLength: 3,
  maxLength: 30,
  regex: /^[a-z0-9-]+$/
} as const;
