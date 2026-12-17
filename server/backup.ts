import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { BACKUPS_DIR, ensureDirectories, resolveInside } from './config.ts';
import { db } from './db.ts';
import { getAppVersionInfo } from './version.ts';
import type { BackupFileInfo, BackupListResponse, BackupRestoreResult } from '../src/types/folio.ts';

export const BACKUP_FORMAT = 'folio-metadata-backup';
export const BACKUP_SCHEMA_VERSION = 1;
export const MAX_RETAINED_BACKUPS = 5;
export const AUTO_BACKUP_INTERVAL_MS = 12 * 60 * 60 * 1000;
export const MAX_BACKUP_BYTES = 25 * 1024 * 1024;

export const BACKUP_TABLES_IN_ORDER = [
  'settings',
  'users',
  'tags',
  'badge_definitions',
  'ingest_logs',
  'citation_templates',
  'citation_collections',
  'user_drive_settings',
  'password_reset_requests',
  'password_reset_tokens',
  'rss_feeds',
  'rss_entries',
  'messages',
  'student_profiles',
  'supervision_links',
  'notification_preferences',
  'user_badges',
  'papers',
  'paper_tags',
  'paper_shares',
  'paper_ratings',
  'paper_favourites',
  'paper_reads',
  'paper_dismissals',
  'paper_drive_links',
  'citation_collection_items',
  'comments',
  'pdf_highlights',
  'comment_mentions',
  'groups',
  'group_members',
  'group_messages',
  'group_reads',
  'notifications',
  'supervisor_paper_assignments',
  'supervisor_milestones',
  'milestone_reminder_dispatches',
  'supervision_records',
  'supervision_record_members',
] as const;

export type BackupTableName = (typeof BACKUP_TABLES_IN_ORDER)[number];

export interface MetadataBackupPayload {
  format: typeof BACKUP_FORMAT;
  schemaVersion: number;
  appVersion: string;
  createdAt: string;
  trigger: 'auto' | 'manual';
  excludesPdfBinaries: true;
  counts: {
    users: number;
    papers: number;
    collections: number;
    milestones: number;
    records: number;
  };
  tables: Record<string, Array<Record<string, unknown>>>;
}

const BACKUP_FILENAME_REGEX = /^folio-backup-[a-zA-Z0-9._-]+\.json(?:\.gz)?$/;

export function isValidBackupFilename(filename: string): boolean {
  if (!filename || typeof filename !== 'string') return false;
  if (path.basename(filename) !== filename) return false;
  return BACKUP_FILENAME_REGEX.test(filename);
}

function getExistingTableColumns(table: string): string[] {
  const rows = db.prepare(`PRAGMA table_info("${table}")`).all() as Array<{ name: string }>;
  return rows.map((r) => r.name);
}

function tableExists(table: string): boolean {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(table) as { name?: string } | undefined;
  return Boolean(row?.name);
}

export function createMetadataBackupPayload(
  trigger: 'auto' | 'manual'
): MetadataBackupPayload {
  const createdAt = new Date().toISOString();
  const appVersion = getAppVersionInfo().version;

  const tables: Record<string, Array<Record<string, unknown>>> = {};
  for (const table of BACKUP_TABLES_IN_ORDER) {
    if (!tableExists(table)) {
      tables[table] = [];
      continue;
    }
    tables[table] = db.prepare(`SELECT * FROM "${table}"`).all() as Array<
      Record<string, unknown>
    >;
  }

  return {
    format: BACKUP_FORMAT,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    appVersion,
    createdAt,
    trigger,
    excludesPdfBinaries: true,
    counts: {
      users: tables.users?.length || 0,
      papers: tables.papers?.length || 0,
      collections: tables.citation_collections?.length || 0,
      milestones: tables.supervisor_milestones?.length || 0,
      records: tables.supervision_records?.length || 0,
    },
    tables,
  };
}

export function exportMetadataBackupBuffer(trigger: 'auto' | 'manual' = 'manual'): {
  filename: string;
  buffer: Buffer;
  payload: MetadataBackupPayload;
} {
  const payload = createMetadataBackupPayload(trigger);
  const stamp = payload.createdAt.replace(/[:.]/g, '-');
  const filename = `folio-backup-${stamp}-${trigger}.json`;
  const buffer = Buffer.from(JSON.stringify(payload), 'utf8');
  return { filename, buffer, payload };
}

export function pruneRetainedBackups(maxRetained = MAX_RETAINED_BACKUPS): string[] {
  ensureDirectories();
  const files = fs
    .readdirSync(BACKUPS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile() && isValidBackupFilename(entry.name))
    .map((entry) => {
      const fullPath = resolveInside(BACKUPS_DIR, entry.name);
      const stat = fs.statSync(fullPath);
      return {
        name: entry.name,
        fullPath,
        mtimeMs: stat.mtimeMs,
      };
    })
    .sort((a, b) => {
      if (b.mtimeMs !== a.mtimeMs) return b.mtimeMs - a.mtimeMs;
      return b.name.localeCompare(a.name);
    });

  const removed: string[] = [];
  for (const oldFile of files.slice(maxRetained)) {
    try {
      fs.unlinkSync(oldFile.fullPath);
      removed.push(oldFile.name);
    } catch {
      // Ignore deletion errors during retention cleanup
    }
  }
  return removed;
}

export function saveBackupSnapshotToDisk(trigger: 'auto' | 'manual'): BackupFileInfo {
  ensureDirectories();
  const payload = createMetadataBackupPayload(trigger);
  const stamp = payload.createdAt.replace(/[:.]/g, '-');
  const filename = `folio-backup-${stamp}-${trigger}.json.gz`;
  const targetPath = resolveInside(BACKUPS_DIR, filename);
  const tempPath = resolveInside(BACKUPS_DIR, `.${filename}.tmp-${process.pid}-${Date.now()}`);

  const compressed = zlib.gzipSync(Buffer.from(JSON.stringify(payload), 'utf8'), { level: 6 });
  fs.writeFileSync(tempPath, compressed);
  fs.renameSync(tempPath, targetPath);

  pruneRetainedBackups(MAX_RETAINED_BACKUPS);
  const stat = fs.statSync(targetPath);

  return {
    filename,
    createdAt: payload.createdAt,
    sizeBytes: stat.size,
    trigger: payload.trigger,
    appVersion: payload.appVersion,
    counts: payload.counts,
  };
}

export function parseAndValidateBackupBuffer(rawBuffer: Buffer): MetadataBackupPayload {
  if (!Buffer.isBuffer(rawBuffer) || rawBuffer.length === 0) {
    throw new Error('Backup file is empty');
  }
  if (rawBuffer.length > MAX_BACKUP_BYTES) {
    throw new Error('Backup file exceeds the 25 MB limit for metadata backups');
  }

  let jsonBuffer = rawBuffer;
  if (rawBuffer.length >= 2 && rawBuffer[0] === 0x1f && rawBuffer[1] === 0x8b) {
    try {
      jsonBuffer = zlib.gunzipSync(rawBuffer);
    } catch {
      throw new Error('Compressed backup archive could not be unpacked');
    }
    if (jsonBuffer.length > MAX_BACKUP_BYTES * 2) {
      throw new Error('Unpacked backup content exceeds safety size limits');
    }
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonBuffer.toString('utf8'));
  } catch {
    throw new Error('Backup file does not contain valid JSON');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Invalid backup structure');
  }

  const candidate = parsed as Partial<MetadataBackupPayload>;
  if (candidate.format !== BACKUP_FORMAT) {
    throw new Error('Unsupported backup format (expected a Folio metadata backup file)');
  }
  if (typeof candidate.schemaVersion !== 'number' || candidate.schemaVersion !== BACKUP_SCHEMA_VERSION) {
    throw new Error(`Unsupported backup schema version (${String(candidate.schemaVersion)})`);
  }
  if (!candidate.tables || typeof candidate.tables !== 'object' || Array.isArray(candidate.tables)) {
    throw new Error('Backup is missing the database tables section');
  }

  const usersRows = candidate.tables.users;
  if (!Array.isArray(usersRows) || usersRows.length === 0) {
    throw new Error('Backup contains no user accounts and cannot be restored');
  }
  const hasActiveAdmin = usersRows.some(
    (u) =>
      u &&
      typeof u === 'object' &&
      (u as Record<string, unknown>).role === 'admin' &&
      Number((u as Record<string, unknown>).is_active ?? 1) === 1
  );
  if (!hasActiveAdmin) {
    throw new Error('Backup must contain at least one active administrator account');
  }

  for (const tableName of Object.keys(candidate.tables)) {
    const tableVal = candidate.tables[tableName];
    if (!Array.isArray(tableVal)) {
      throw new Error(`Invalid row list for table "${tableName}"`);
    }
  }

  return candidate as MetadataBackupPayload;
}

export function listRetainedBackups(): BackupListResponse {
  ensureDirectories();
  const entries = fs
    .readdirSync(BACKUPS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile() && isValidBackupFilename(entry.name));

  const backups: BackupFileInfo[] = [];
  for (const entry of entries) {
    try {
      const fullPath = resolveInside(BACKUPS_DIR, entry.name);
      const stat = fs.statSync(fullPath);
      const buf = fs.readFileSync(fullPath);
      const payload = parseAndValidateBackupBuffer(buf);
      backups.push({
        filename: entry.name,
        createdAt: payload.createdAt || stat.mtime.toISOString(),
        sizeBytes: stat.size,
        trigger: payload.trigger === 'auto' ? 'auto' : 'manual',
        appVersion: String(payload.appVersion || 'unknown'),
        counts: {
          users: payload.counts?.users ?? payload.tables.users?.length ?? 0,
          papers: payload.counts?.papers ?? payload.tables.papers?.length ?? 0,
          collections: payload.counts?.collections ?? payload.tables.citation_collections?.length ?? 0,
          milestones: payload.counts?.milestones ?? payload.tables.supervisor_milestones?.length ?? 0,
          records: payload.counts?.records ?? payload.tables.supervision_records?.length ?? 0,
        },
      });
    } catch {
      // Skip unreadable or partial files
    }
  }

  backups.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  return {
    backups,
    maxRetained: MAX_RETAINED_BACKUPS,
    autoBackupIntervalHours: Math.round(AUTO_BACKUP_INTERVAL_MS / (60 * 60 * 1000)),
    excludesPdfBinaries: true,
  };
}

export function readRetainedBackupFile(filename: string): { fullPath: string; buffer: Buffer } {
  if (!isValidBackupFilename(filename)) {
    throw new Error('Invalid backup filename');
  }
  const fullPath = resolveInside(BACKUPS_DIR, filename);
  if (!fs.existsSync(fullPath)) {
    throw new Error('Backup file not found');
  }
  const buffer = fs.readFileSync(fullPath);
  return { fullPath, buffer };
}

export function deleteRetainedBackupFile(filename: string): void {
  if (!isValidBackupFilename(filename)) {
    throw new Error('Invalid backup filename');
  }
  const fullPath = resolveInside(BACKUPS_DIR, filename);
  if (!fs.existsSync(fullPath)) {
    throw new Error('Backup file not found');
  }
  fs.unlinkSync(fullPath);
}

export function restoreMetadataBackup(
  payload: MetadataBackupPayload,
  preserveSessionTokenHash?: string
): BackupRestoreResult {
  let sessionRow:
    | { token_hash: string; user_id: string; expires_at: string; created_at: string }
    | undefined;
  if (preserveSessionTokenHash) {
    sessionRow = db
      .prepare('SELECT token_hash, user_id, expires_at, created_at FROM sessions WHERE token_hash = ?')
      .get(preserveSessionTokenHash) as
      | { token_hash: string; user_id: string; expires_at: string; created_at: string }
      | undefined;
  }

  const restoredCounts: Record<string, number> = {};
  let sessionPreserved = false;

  db.pragma('foreign_keys = OFF');
  try {
    db.transaction(() => {
      db.prepare('DELETE FROM sessions').run();

      for (let i = BACKUP_TABLES_IN_ORDER.length - 1; i >= 0; i -= 1) {
        const table = BACKUP_TABLES_IN_ORDER[i];
        if (tableExists(table)) {
          db.prepare(`DELETE FROM "${table}"`).run();
        }
      }

      for (const table of BACKUP_TABLES_IN_ORDER) {
        if (!tableExists(table)) continue;
        const rows = payload.tables[table];
        if (!Array.isArray(rows) || rows.length === 0) {
          restoredCounts[table] = 0;
          continue;
        }

        const existingCols = new Set(getExistingTableColumns(table));
        let inserted = 0;

        for (const rawRow of rows) {
          if (!rawRow || typeof rawRow !== 'object' || Array.isArray(rawRow)) continue;
          const record = rawRow as Record<string, unknown>;
          const cols = Object.keys(record).filter((col) => existingCols.has(col));
          if (cols.length === 0) continue;

          const placeholders = cols.map(() => '?').join(', ');
          const quotedCols = cols.map((c) => `"${c}"`).join(', ');
          const stmt = db.prepare(
            `INSERT INTO "${table}" (${quotedCols}) VALUES (${placeholders})`
          );
          const values = cols.map((c) => {
            const val = record[c];
            return val === undefined ? null : val;
          });
          stmt.run(...values);
          inserted += 1;
        }

        restoredCounts[table] = inserted;
      }

      // Ensure core default settings keys remain populated if restoring an older backup
      const insertDefaultSetting = db.prepare(
        'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)'
      );
      const requiredDefaults: Array<[string, string]> = [
        ['folderStructure', 'flat_author_year_title'],
        ['namingPattern', 'author_year_title'],
        ['enableCrossref', 'true'],
        ['enableGeminiFallback', 'true'],
        ['autoWatchInbox', 'true'],
        ['defaultLibraryProxyUrl', ''],
      ];
      for (const [k, v] of requiredDefaults) {
        insertDefaultSetting.run(k, v);
      }

      if (sessionRow) {
        const matchingActiveUser = db
          .prepare('SELECT id FROM users WHERE id = ? AND is_active = 1')
          .get(sessionRow.user_id) as { id?: string } | undefined;
        if (matchingActiveUser?.id) {
          db.prepare(
            'INSERT OR REPLACE INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)'
          ).run(
            sessionRow.token_hash,
            sessionRow.user_id,
            sessionRow.expires_at,
            sessionRow.created_at
          );
          sessionPreserved = true;
        }
      }
    })();
  } finally {
    db.pragma('foreign_keys = ON');
  }

  return {
    ok: true,
    restoredAt: new Date().toISOString(),
    sourceVersion: String(payload.appVersion || 'unknown'),
    counts: restoredCounts,
    sessionPreserved,
  };
}

export function runAutoBackupIfDue(): BackupFileInfo | null {
  try {
    const userCountRow = db
      .prepare('SELECT COUNT(*) AS cnt FROM users WHERE is_active = 1')
      .get() as { cnt: number } | undefined;
    if (!userCountRow || userCountRow.cnt === 0) {
      return null;
    }

    const { backups } = listRetainedBackups();
    const latestAuto = backups.find((b) => b.trigger === 'auto');
    if (latestAuto) {
      const ageMs = Date.now() - new Date(latestAuto.createdAt).getTime();
      if (Number.isFinite(ageMs) && ageMs < AUTO_BACKUP_INTERVAL_MS) {
        return null;
      }
    }

    return saveBackupSnapshotToDisk('auto');
  } catch (err) {
    console.warn('Automatic backup skipped:', err instanceof Error ? err.message : err);
    return null;
  }
}
