import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import morgan from 'morgan';
import { authMiddleware } from './middleware/auth';
import instanceRoutes from './routes/instances';
import systemRoutes from './routes/system';
import settingsRoutes from './routes/settings';
import authRoutes from './routes/auth';
import showImagesRoutes from './routes/showImages';
import createInstanceRoutes from './routes/createInstance';
import skillsRoutes from './routes/skills';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';

export function createApp() {
  const app = express();

  app.use(helmet());
  app.use(cors());
  app.use(morgan('dev'));
  app.use(express.json());

  app.get('/api/ping', (_req, res) => {
    res.json({ success: true, data: { message: 'pong' } });
  });

  app.use('/api', authMiddleware);
  app.use('/api/auth', authRoutes);
  app.use('/api/show_images', showImagesRoutes);
  app.use('/api/create_instance', createInstanceRoutes);
  app.use('/api/skills', skillsRoutes);
  app.use('/api/instances', instanceRoutes);
  app.use('/api/system', systemRoutes);
  app.use('/api/settings', settingsRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
