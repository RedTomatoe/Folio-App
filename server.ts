import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { ensureDirectories } from './server/config.ts';
import { db } from './server/db.ts';
import {
  migrateRootPapersToUserSubfolders,
  purgeExpiredBinPapers,
  scanInboxNow,
  startInboxWatcher,
  stopInboxWatcher,
} from './server/ingest.ts';
import { AUTO_BACKUP_INTERVAL_MS, runAutoBackupIfDue } from './server/backup.ts';
import { createApiRouter } from './server/routes.ts';
import { createSecurityHeadersMiddleware } from './server/securityHeaders.ts';

dotenv.config();

async function bootstrap() {
  ensureDirectories();

  try {
    const migrated = migrateRootPapersToUserSubfolders();
    if (migrated > 0) {
      console.log(`Migrated ${migrated} library PDF(s) into per-user subfolders.`);
    }
    const purged = purgeExpiredBinPapers(30);
    if (purged > 0) {
      console.log(`Purged ${purged} expired Bin item(s) older than 30 days.`);
    }
    const initialBackup = runAutoBackupIfDue();
    if (initialBackup) {
      console.log(`Created scheduled metadata backup: ${initialBackup.filename}`);
    }
  } catch (err) {
    console.warn('Startup maintenance warning:', err instanceof Error ? err.message : err);
  }

  const binPurgeTimer = setInterval(() => {
    try {
      purgeExpiredBinPapers(30);
    } catch {
      // Ignore periodic bin purge errors
    }
  }, 6 * 60 * 60 * 1000);
  binPurgeTimer.unref();

  const autoBackupTimer = setInterval(() => {
    runAutoBackupIfDue();
  }, AUTO_BACKUP_INTERVAL_MS);
  autoBackupTimer.unref();

  const isProd = process.env.NODE_ENV === 'production';
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(createSecurityHeadersMiddleware({ isProd }));
  app.use(express.json({ limit: '4mb' }));

  app.use('/api', createApiRouter());
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  // Express error handler for multer/JSON errors
  app.use(
    (
      err: Error,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      res.status(400).json({ error: err.message || 'Bad request' });
    }
  );

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found');
      }
    });
  }

  const port = Number(process.env.PORT) || 3000;
  const server = app.listen(port, '0.0.0.0', () => {
    console.log(`Folio server listening on http://0.0.0.0:${port}`);
    startInboxWatcher();
    // Process any PDFs already waiting in the shared inbox folder on startup
    void scanInboxNow().catch(() => {});
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}, shutting down Folio server...`);
    clearInterval(binPurgeTimer);
    clearInterval(autoBackupTimer);
    stopInboxWatcher();
    server.close(() => {
      try {
        db.close();
      } catch {
        // Ignore close errors
      }
      process.exit(0);
    });
    setTimeout(() => {
      try {
        db.close();
      } catch {
        // Ignore close errors
      }
      process.exit(0);
    }, 5000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

bootstrap().catch((err) => {
  console.error('Failed to start Folio server:', err);
  process.exit(1);
});
