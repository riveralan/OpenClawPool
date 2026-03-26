-- 一次性执行：创建 file_manager_path_override 表并写入测试映射 abcdef -> D:\lyj\.openclaw
-- 用法：sqlite3 data/openclaw.db < scripts/seed-file-manager-override.sql
-- 或在 SQLite 客户端中执行以下语句（注意路径中的反斜杠已转义）

CREATE TABLE IF NOT EXISTS file_manager_path_override (
  random_code TEXT PRIMARY KEY,
  base_path TEXT NOT NULL
);

INSERT OR REPLACE INTO file_manager_path_override (random_code, base_path) VALUES ('abcdef', 'D:\lyj\.openclaw');
