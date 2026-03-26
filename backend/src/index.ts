import { APP_CONFIG } from './config';
import { createApp } from './app';
import { initDb } from './services/db';
import { initDockerSnapshotScheduler } from './services/dockerSnapshotService';

async function bootstrap() {
  initDb();
  // 后端启动后立即接管 Docker 快照定时刷新，避免页面请求时再同步打 Docker。
  initDockerSnapshotScheduler();

  const app = createApp();
  app.listen(APP_CONFIG.port, '0.0.0.0', () => {
    // eslint-disable-next-line no-console
    console.log(`OpenClaw manager backend is listening on port ${APP_CONFIG.port} (0.0.0.0)`);
  });
}

bootstrap().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('Failed to start backend:', err);
  process.exit(1);
});
