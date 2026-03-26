/**
 * 一次性脚本：在 openclaw.db 中创建 file_manager_path_override 表并写入测试映射。
 * 供 file_management 服务使用：random_code abcdef -> 本地路径 D:\lyj\.openclaw
 * 用法：在 openclaw-management/backend 目录下执行 node scripts/seed-file-manager-override.js
 */
const path = require('path');
const Database = require('better-sqlite3');

const dbPath = process.env.OPENCLAW_DB_PATH || path.resolve(__dirname, '..', 'data', 'openclaw.db');
const db = new Database(dbPath);

db.exec(`
  CREATE TABLE IF NOT EXISTS file_manager_path_override (
    random_code TEXT PRIMARY KEY,
    base_path TEXT NOT NULL
  )
`);
db.prepare(
  'INSERT OR REPLACE INTO file_manager_path_override (random_code, base_path) VALUES (?, ?)'
).run('abcdef', 'D:\\lyj\\.openclaw');

console.log('OK: file_manager_path_override 已写入 abcdef -> D:\\lyj\\.openclaw');
db.close();
