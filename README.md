# OpenClaw 多实例管理后台

> 在一台 Linux 服务器上，集中管理多个 Docker 运行的 OpenClaw 实例。
> 支持创建、删除、状态监控、日志查看、系统资源告警与创建前健康检查。

---

## 项目亮点

- **全新架构**：`Python + FastAPI` 后端 + `Vue 3 + Element Plus` 前端
- **安全可控**：后端强校验容器名、参数化命令执行，防误删非托管容器
- **端口智能分配**：从 `19234` 开始，自动补洞 + 系统占用探测
- **多实例可视化**：状态、端口、访问地址、运行时长、日志一屏管理
- **资源守护**：CPU / 内存 / 磁盘实时监控，超阈值告警并阻止继续创建
- **批量升级**：支持渠道升级与 npm 缓存清理

---

## 适用场景

- 在同一台服务器上运行多个 OpenClaw 实例
- 需要统一分配端口与可视化管理容器生命周期
- 需要避免误删其他业务容器
- 需要在资源紧张时进行风险拦截

---

## 技术栈

| 层级 | 技术 | 说明 |
|---|---|---|
| 前端 | Vue 3 + Element Plus + Vite | 管理后台 UI、状态轮询、交互反馈 |
| 后端 | Python + FastAPI | REST API、Docker 调用、资源监控 |
| 持久化 | SQLite | 保存实例元数据与 Docker 快照 |
| 容器管理 | Docker CLI (`asyncio.subprocess`) | 异步命令执行，避免命令注入 |
| 认证 | JWT (HS256) | 12小时 token 过期 |

---

## 系统架构

```text
┌─────────────────────────────────────────────────────────────────────┐
│                        Frontend (Vue 3)                            │
│  资源卡片 / 创建表单 / 实例表格 / 日志弹窗 / 搜索筛选 / 渠道升级    │
└───────────────────────────────┬─────────────────────────────────────┘
                                │ HTTP REST API
┌───────────────────────────────▼─────────────────────────────────────┐
│                       Backend (FastAPI)                            │
│ routers -> services -> models                                        │
│ - 实例管理（create/delete/list/logs/skills）                        │
│ - 渠道升级（batch upgrade jobs）                                    │
│ - 系统监控（cpu/mem/disk/health/snapshot）                          │
│ - 统一错误响应                                                       │
└───────────────┬───────────────────────────────────────────┬─────────┘
                │                                           │
      ┌─────────▼─────────┐                       ┌────────▼────────┐
      │ Docker Engine     │                       │ SQLite (openclaw.db) │
      │ openclaw:local    │                       │ instance_metadata    │
      └────────────────────┘                       │ docker_snapshot      │
                                                  └──────────────────┘
```

---

## 容器托管识别规则（防误删关键）

系统只管理带以下标签的容器：

- `app=openclaw-manager`
- `service=openclaw`

创建时自动附加：

```bash
--label app=openclaw-manager
--label service=openclaw
```

因此，服务器上其他业务容器不会被本系统误操作。

---

## 核心功能清单

### 1) 创建实例

- 输入"专属小龙虾名字"，自动转小写
- 名称规则：`[a-z0-9-]`，长度 `3~30`
- 自动查找下一组可用端口（gateway + relay 连续两个端口，起始 `19234`）
- 每实例独立目录：`OPENCLAW_INSTANCE_ROOT/<端口>/data`
- 创建命令示例（由后端自动执行）：

```bash
docker run -d \
  --name claw001 \
  --label app=openclaw-manager \
  --label service=openclaw \
  -p 19234:18789 -p 19235:18792 \
  -v /root/openclaw_instances/19234:/data \
  openclaw:local
```

### 2) 删除实例

- 前端二次确认（显示实例名称，防误删）
- 后端执行：

```bash
docker stop {name}
docker rm {name}
```

### 3) 实例监控

- 列表展示：名称、状态、容器 ID、镜像、端口、归属、运行时长
- 支持手动刷新
- 支持查看日志
- 支持按状态/名称/归属筛选

### 4) 系统资源监控

- CPU 使用率
- 内存总量/已用/剩余/使用率
- 磁盘总量/已用/剩余/使用率
- Docker 容器总数 + 受管实例数
- Docker 快照状态与刷新时间
- 阈值告警：
  - 内存使用率 `> 85%`
  - 磁盘使用率 `> 90%`

### 5) 渠道升级

- 批量升级多个实例的渠道/插件
- 或批量清理 npm 缓存
- 支持并行数配置（1-50）
- 详细日志开关
- 进度轮询与结果展示

### 6) 安全性

- 后端严格校验实例名称
- Docker 命令使用参数数组，禁止 shell 拼接
- 创建前检查 Docker 可用性和镜像存在性
- JWT 认证，12小时过期
- 统一 JSON 响应结构

---

## REST API

### 响应格式

成功：

```json
{
  "success": true,
  "data": {}
}
```

失败：

```json
{
  "success": false,
  "error": {
    "code": "ERROR_CODE",
    "message": "错误信息",
    "details": {}
  }
}
```

### 接口列表

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/auth/login` | 登录 |
| POST | `/api/auth/logout` | 登出 |
| GET | `/api/instances/` | 获取实例列表（分页、筛选） |
| POST | `/api/instances/` | 创建实例 |
| DELETE | `/api/instances/:name` | 删除实例 |
| GET | `/api/instances/:name/logs` | 获取日志 |
| GET | `/api/instances/:name/openclaw-config` | 获取 openclaw.json |
| POST | `/api/instances/:name/skills` | 复制技能 |
| POST | `/api/instances/channel-upgrade` | 开始批量升级任务 |
| GET | `/api/instances/channel-upgrade/active` | 获取运行中的任务 |
| GET | `/api/instances/channel-upgrade/:jobId` | 获取任务状态 |
| PATCH | `/api/instances/channel-upgrade/:jobId/parallelism` | 更新并行数 |
| PATCH | `/api/instances/channel-upgrade/:jobId/detailed-logging` | 切换详细日志 |
| GET | `/api/system/resources` | 获取系统资源 |
| GET | `/api/system/health` | 获取健康状态 |
| POST | `/api/system/docker-refresh` | 触发快照刷新 |
| GET | `/api/skills/` | 获取技能列表 |
| GET | `/api/settings/` | 获取设置 |
| PATCH | `/api/settings/` | 更新设置 |
| GET | `/api/show_images/:randomCode` | 获取实例图片 |

---

## 快速开始

> 前提：已安装 Docker，且镜像 `openclaw:local` 已存在。

### 1) 环境要求

| 依赖 | 版本要求 |
|---|---|
| Python | 3.11+ |
| Node.js | 18+ |
| Docker | 最新版 |

### 2) 启动后端

```bash
# 进入后端目录
cd backend

# 安装 Python 依赖
pip install -r requirements.txt

# 创建数据目录
mkdir -p data

# 启动后端（开发模式，热重载）
uvicorn main:app --reload --port 3001

# 或使用 Python 直接运行
python main.py
```

后端启动后：
- API 服务：`http://localhost:3001`
- API 文档：`http://localhost:3001/docs`
- 健康检查：`GET /api/ping`

### 3) 启动前端

```bash
# 新开一个终端，进入前端目录
cd frontend

# 安装 Node.js 依赖
npm install

# 启动开发服务器
npm run dev
```

前端启动后访问：`http://localhost:5173`

### 4) 登录使用

1. 打开浏览器访问 `http://localhost:5173`
2. 使用默认账号登录：
   - 用户名：`admin`
   - 密码：`123456`
3. 登录后可创建、管理 OpenClaw 实例

### 5) 生产部署

```bash
# 前端构建
cd frontend
npm run build

# 构建产物在 dist/ 目录
# 使用 Nginx 托管静态文件并反向代理 API
```

---

## 环境变量

| 变量名 | 默认值 | 说明 |
|---|---|---|
| `PORT` | `3001` | 后端服务端口 |
| `OPENCLAW_IMAGE` | `openclaw:local` | OpenClaw 镜像名 |
| `OPENCLAW_INSTANCE_ROOT` | `/root/openclaw_instances` | 实例根目录 |
| `OPENCLAW_SKILLS_ROOT` | `/root/openclaw_skills` | 技能元仓库目录 |
| `OPENCLAW_ADMIN_USER` | `admin` | 管理后台登录用户名 |
| `OPENCLAW_ADMIN_PASSWORD` | `123456` | 管理后台登录密码 |
| `OPENCLAW_STARTING_PORT` | `19234` | 起始端口号 |
| `OPENCLAW_MEMORY_THRESHOLD` | `85` | 内存告警阈值 |
| `OPENCLAW_DISK_THRESHOLD` | `90` | 磁盘告警阈值 |

---

## 生产部署建议

### 推荐方案

1. 后端使用 `pm2` 或 `systemd` 守护
2. 前端执行 `npm run build` 后由 Nginx 托管静态资源
3. Nginx 反向代理 `/api` 到后端
4. 启用 HTTPS + 身份认证

### Nginx 反向代理示例

```nginx
server {
  listen 80;
  server_name your-domain-or-ip;

  root /var/www/openclaw-manager/frontend/dist;
  index index.html;

  location / {
    try_files $uri $uri/ /index.html;
  }

  location /api/ {
    proxy_pass http://127.0.0.1:3001/api/;
    proxy_set_header Host $host;
  }
}
```

---

## License

本项目用于 OpenClaw 多实例运维管理示例。
