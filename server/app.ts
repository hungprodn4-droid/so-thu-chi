import cookieParser from 'cookie-parser';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {
  getCloudPersistenceStatus,
  scheduleCloudBackup,
} from './db/cloudPersistence.ts';
import { getDb } from './db/schema.ts';
import { adminRouter } from './routes/admin.ts';
import { authRouter } from './routes/auth.ts';
import { debtsRouter } from './routes/debts.ts';
import { financeRouter } from './routes/finance.ts';
import { gmailRouter } from './routes/gmail.ts';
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

  // Trigger debounced cloud snapshot backup after any successful mutating API request
  app.use('/api', (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
      res.on('finish', () => {
        if (res.statusCode < 400) {
          scheduleCloudBackup();
        }
      });
    }
    next();
  });

  const distDir = path.resolve(process.cwd(), 'dist');
  const readBuildVersion = () => {
    try {
      const versionFile = path.join(distDir, 'version.json');
      if (fs.existsSync(versionFile)) {
        const parsed = JSON.parse(fs.readFileSync(versionFile, 'utf8')) as {
          buildId?: string;
          builtAt?: string;
        };
        return {
          buildId: parsed.buildId || 'dev',
          builtAt: parsed.builtAt || null,
        };
      }
    } catch {
      // fallback below
    }
    return { buildId: 'dev', builtAt: null };
  };

  app.get('/api/health', (_req, res) => {
    const ver = readBuildVersion();
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.json({
      status: 'ok',
      service: 'spendguard-pwa',
      buildId: ver.buildId,
      builtAt: ver.builtAt,
      storage: getCloudPersistenceStatus(),
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/admin', adminRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/finance/debts', debtsRouter);
  app.use('/api/finance', financeRouter);
  app.use('/api/gmail', gmailRouter);
  app.use('/api/webhooks', webhooksRouter);

  // Serve built Vite PWA static files in production (single URL for friends on iPhone & Android!)
  if (fs.existsSync(distDir)) {
    app.use(
      express.static(distDir, {
        setHeaders(res, filePath) {
          const base = path.basename(filePath);
          if (
            base === 'index.html' ||
            base === 'sw.js' ||
            base === 'version.json' ||
            base === 'manifest.webmanifest'
          ) {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
            res.setHeader('Pragma', 'no-cache');
            res.setHeader('Expires', '0');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );
    app.get('/{*splat}', (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return app;
}
