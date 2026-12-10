import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { ensureDirectories } from './server/config.ts';
import './server/db.ts';
import { scanInboxNow, startInboxWatcher } from './server/ingest.ts';
import { createApiRouter } from './server/routes.ts';

dotenv.config();

async function bootstrap() {
  ensureDirectories();

  const app = express();
  app.use(express.json({ limit: '4mb' }));

  app.use('/api', createApiRouter());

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

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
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
  app.listen(port, '0.0.0.0', () => {
    console.log(`Folio server listening on http://0.0.0.0:${port}`);
    startInboxWatcher();
    // Process any PDFs already waiting in the shared inbox folder on startup
    void scanInboxNow().catch(() => {});
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start Folio server:', err);
  process.exit(1);
});
