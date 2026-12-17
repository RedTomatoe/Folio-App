import fs from 'fs';
import path from 'path';

export const DATA_DIR = path.resolve(process.env.FOLIO_DATA_DIR || './data');
export const INBOX_DIR = path.resolve(process.env.FOLIO_INBOX_DIR || path.join(DATA_DIR, 'inbox'));
export const LIBRARY_DIR = path.resolve(process.env.FOLIO_LIBRARY_DIR || path.join(DATA_DIR, 'library'));
export const BACKUPS_DIR = path.resolve(process.env.FOLIO_BACKUPS_DIR || path.join(DATA_DIR, 'backups'));
export const DB_PATH = path.join(DATA_DIR, 'folio.db');

export function ensureDirectories(): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(INBOX_DIR, { recursive: true });
  fs.mkdirSync(LIBRARY_DIR, { recursive: true });
  fs.mkdirSync(BACKUPS_DIR, { recursive: true });
}

export function resolveInside(baseDir: string, relativePath: string): string {
  const normalizedBase = path.resolve(baseDir);
  const resolved = path.resolve(normalizedBase, relativePath);
  if (resolved !== normalizedBase && !resolved.startsWith(normalizedBase + path.sep)) {
    throw new Error('Path escapes allowed base directory');
  }
  return resolved;
}
