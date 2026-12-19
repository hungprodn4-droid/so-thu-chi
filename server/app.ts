import cookieParser from 'cookie-parser';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { getDb } from './db/schema.ts';
import { authRouter } from './routes/auth.ts';
import { debtsRouter } from './routes/debts.ts';
import { financeRouter } from './routes/finance.ts';
import { webhooksRouter } from './routes/webhooks.ts';

export function createApp() {
  // Ensure DB schema is initialized
  getDb();

  const app = express();

  app.set('trust proxy', 1);
  app.use(cookieParser());
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use(express.text({ type: 'text/plain', limit: '512kb' }));

  if (process.env.NODE_ENV !== 'test') {
    app.use((req, _res, next) => {
      console.log(`[HTTP] ${req.method} ${req.originalUrl}`);
      next();
    });
  }

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'spendguard-pwa',
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/finance/debts', debtsRouter);
  app.use('/api/finance', financeRouter);
  app.use('/api/webhooks', webhooksRouter);

  // Serve built Vite PWA static files in production (single URL for friends on iPhone & Android!)
  const distDir = path.resolve(process.cwd(), 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('/{*splat}', (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return app;
}
