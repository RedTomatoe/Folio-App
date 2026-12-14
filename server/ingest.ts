import chokidar, { type FSWatcher } from 'chokidar';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { INBOX_DIR, LIBRARY_DIR, resolveInside } from './config.ts';
import {
  db,
  getSettings,
  getUserGeminiApiKey,
  getUserOrganizationSettings,
  logIngest,
} from './db.ts';
import { getFirstAdminId } from './auth.ts';
import { extractMetadataFromPdf } from './metadata.ts';
import {
  cleanupEmptyParentDirs,
  moveFileSafely,
  placeFileInLibrary,
  sanitizeUserSubfolder,
} from './organizer.ts';
import type { Author, PaperVisibility } from '../src/types/folio.ts';

let watcher: FSWatcher | null = null;
let fallbackPollTimer: NodeJS.Timeout | null = null;
let pollingFallbackActive = false;
let pollScanInFlight = false;
const processingPaths = new Set<string>();

function computeSha256(filePath: string): string {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function getOwnerUsername(ownerId: string): string {
  const row = db.prepare('SELECT username FROM users WHERE id = ?').get(ownerId) as
    | { username: string }
    | undefined;
  return row ? sanitizeUserSubfolder(row.username) : 'user';
}

export interface ScholarMetadataOverride {
  title?: string;
  authors?: Author[];
  year?: number | null;
  venue?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  doi?: string;
  abstract?: string;
}

export interface IngestResult {
  status: 'ingested' | 'duplicate' | 'error';
  paperId?: string;
  title?: string;
  filePath?: string;
  message: string;
}

export async function ingestPdfFile(
  sourceAbsPath: string,
  originalFilename: string,
  ownerId: string,
  visibility: PaperVisibility = 'private',
  removeSourceIfDuplicate = true,
  metadataOverride?: ScholarMetadataOverride
): Promise<IngestResult> {
  if (processingPaths.has(sourceAbsPath)) {
    return { status: 'error', message: 'File is currently being processed' };
  }
  processingPaths.add(sourceAbsPath);

  try {
    if (!fs.existsSync(sourceAbsPath)) {
      return { status: 'error', message: 'File not found on disk' };
    }
    const stat = fs.statSync(sourceAbsPath);
    if (stat.size < 100) {
      logIngest(originalFilename, 'error', 'File is empty or invalid PDF');
      return { status: 'error', message: 'File is empty or invalid PDF' };
    }

    const fileHash = computeSha256(sourceAbsPath);
    const existing = db
      .prepare(
        'SELECT id, title, file_path FROM papers WHERE owner_id = ? AND file_hash = ? AND deleted_at IS NULL'
      )
      .get(ownerId, fileHash) as { id: string; title: string; file_path: string } | undefined;

    if (existing) {
      if (removeSourceIfDuplicate && fs.existsSync(sourceAbsPath)) {
        try {
          fs.unlinkSync(sourceAbsPath);
        } catch {
          // Ignore cleanup error
        }
      }
      const msg = `Duplicate of "${existing.title}" (${existing.file_path})`;
      logIngest(originalFilename, 'duplicate', msg, existing.id);
      return {
        status: 'duplicate',
        paperId: existing.id,
        title: existing.title,
        filePath: existing.file_path,
        message: msg,
      };
    }

    const userSettings = getUserOrganizationSettings(ownerId);
    const ownerFolder = getOwnerUsername(ownerId);
    const ownerGeminiKey = getUserGeminiApiKey(ownerId);
    const extracted = await extractMetadataFromPdf(sourceAbsPath, originalFilename, userSettings, {
      geminiApiKey: ownerGeminiKey,
    });

    if (metadataOverride) {
      if (metadataOverride.title && metadataOverride.title.trim()) {
        extracted.title = metadataOverride.title.trim().slice(0, 300);
      }
      if (Array.isArray(metadataOverride.authors) && metadataOverride.authors.length > 0) {
        extracted.authors = metadataOverride.authors;
      }
      if (typeof metadataOverride.year === 'number' && metadataOverride.year > 1800) {
        extracted.year = metadataOverride.year;
      }
      if (metadataOverride.venue && metadataOverride.venue.trim()) {
        extracted.venue = metadataOverride.venue.trim().slice(0, 200);
      }
      if (metadataOverride.volume && metadataOverride.volume.trim()) {
        extracted.volume = metadataOverride.volume.trim().slice(0, 50);
      }
      if (metadataOverride.issue && metadataOverride.issue.trim()) {
        extracted.issue = metadataOverride.issue.trim().slice(0, 50);
      }
      if (metadataOverride.pages && metadataOverride.pages.trim()) {
        extracted.pages = metadataOverride.pages.trim().slice(0, 50);
      }
      if (metadataOverride.doi && metadataOverride.doi.trim()) {
        extracted.doi = metadataOverride.doi.trim().slice(0, 200);
      }
      if (metadataOverride.abstract && metadataOverride.abstract.trim()) {
        extracted.abstract = metadataOverride.abstract.trim().slice(0, 2500);
      }
      if (extracted.title && extracted.authors.length > 0) {
        extracted.needsReview = false;
      }
    }

    const structuredRelPath = placeFileInLibrary(
      sourceAbsPath,
      extracted,
      userSettings,
      undefined,
      ownerFolder
    );

    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO papers (
        id, owner_id, visibility, file_hash, file_path, original_filename,
        title, authors_json, year, venue, volume, issue, pages, doi, abstract,
        full_text_excerpt, page_count, extraction_source, needs_review, added_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      ownerId,
      visibility,
      fileHash,
      structuredRelPath,
      originalFilename,
      extracted.title,
      JSON.stringify(extracted.authors),
      extracted.year,
      extracted.venue,
      extracted.volume,
      extracted.issue,
      extracted.pages,
      extracted.doi,
      extracted.abstract,
      extracted.fullTextExcerpt,
      extracted.pageCount,
      extracted.extractionSource,
      extracted.needsReview ? 1 : 0,
      now,
      now
    );

    const msg = `Organized as ${structuredRelPath} via ${extracted.extractionSource}`;
    logIngest(originalFilename, 'ingested', msg, id);

    return {
      status: 'ingested',
      paperId: id,
      title: extracted.title,
      filePath: structuredRelPath,
      message: msg,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to ingest PDF';
    logIngest(originalFilename, 'error', msg);
    return { status: 'error', message: msg };
  } finally {
    processingPaths.delete(sourceAbsPath);
  }
}

export async function scanInboxNow(fallbackOwnerId?: string): Promise<IngestResult[]> {
  const ownerId = fallbackOwnerId || getFirstAdminId();
  if (!ownerId) {
    return [];
  }

  const entries = fs.readdirSync(INBOX_DIR, { withFileTypes: true });
  const pdfFiles = entries.filter(
    (e) => e.isFile() && e.name.toLowerCase().endsWith('.pdf') && !e.name.startsWith('.')
  );

  const results: IngestResult[] = [];
  for (const entry of pdfFiles) {
    const abs = resolveInside(INBOX_DIR, entry.name);
    const res = await ingestPdfFile(abs, entry.name, ownerId, 'private', true);
    results.push(res);
  }
  return results;
}

function startPollingFallback(): void {
  if (fallbackPollTimer) return;
  fallbackPollTimer = setInterval(() => {
    if (pollScanInFlight) return;
    const settings = getSettings();
    if (!settings.autoWatchInbox) return;
    pollScanInFlight = true;
    void scanInboxNow()
      .catch(() => {})
      .finally(() => {
        pollScanInFlight = false;
      });
  }, 5000);
  fallbackPollTimer.unref();
}

function attachWatcher(usePolling: boolean): void {
  if (watcher) return;
  const activeWatcher = chokidar.watch(INBOX_DIR, {
    ignoreInitial: true,
    depth: 0,
    usePolling,
    interval: usePolling ? 4000 : undefined,
    binaryInterval: usePolling ? 4000 : undefined,
    awaitWriteFinish: {
      stabilityThreshold: 1200,
      pollInterval: 250,
    },
  });
  watcher = activeWatcher;

  activeWatcher.on('add', async (filePath) => {
    const settings = getSettings();
    if (!settings.autoWatchInbox) return;
    if (!filePath.toLowerCase().endsWith('.pdf')) return;
    const base = path.basename(filePath);
    if (base.startsWith('.')) return;
    const adminId = getFirstAdminId();
    if (!adminId) return;
    await ingestPdfFile(filePath, base, adminId, 'private', true);
  });

  activeWatcher.on('error', (err) => {
    const code = (err as NodeJS.ErrnoException)?.code;
    const message = err instanceof Error ? err.message : String(err);
    console.warn(`Inbox watcher error (${code || 'UNKNOWN'}: ${message})`);

    if (watcher === activeWatcher) {
      watcher = null;
    }
    void activeWatcher.close().catch(() => {});

    if (!usePolling && !pollingFallbackActive) {
      pollingFallbackActive = true;
      console.warn(
        'Falling back to polling mode for inbox directory (no native file watchers required).'
      );
      try {
        attachWatcher(true);
      } catch {
        startPollingFallback();
      }
      return;
    }

    startPollingFallback();
  });
}

export function startInboxWatcher(): void {
  if (watcher || fallbackPollTimer) return;
  const forcePolling = process.env.FOLIO_INBOX_POLLING === 'true';
  try {
    attachWatcher(forcePolling);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(`Failed to initialize inbox watcher (${message}); using polling fallback.`);
    startPollingFallback();
  }
}

export function stopInboxWatcher(): void {
  if (watcher) {
    void watcher.close().catch(() => {});
    watcher = null;
  }
  if (fallbackPollTimer) {
    clearInterval(fallbackPollTimer);
    fallbackPollTimer = null;
  }
  pollingFallbackActive = false;
}

export function reorganizeLibraryOnDisk(targetOwnerId?: string): number {
  const query = targetOwnerId
    ? `SELECT p.id, p.owner_id, u.username AS owner_username, p.file_path, p.title, p.authors_json, p.year
       FROM papers p
       JOIN users u ON u.id = p.owner_id
       WHERE p.deleted_at IS NULL AND p.owner_id = ?`
    : `SELECT p.id, p.owner_id, u.username AS owner_username, p.file_path, p.title, p.authors_json, p.year
       FROM papers p
       JOIN users u ON u.id = p.owner_id
       WHERE p.deleted_at IS NULL`;

  const rows = (
    targetOwnerId ? db.prepare(query).all(targetOwnerId) : db.prepare(query).all()
  ) as Array<{
    id: string;
    owner_id: string;
    owner_username: string;
    file_path: string;
    title: string;
    authors_json: string;
    year: number | null;
  }>;

  let movedCount = 0;
  const updateStmt = db.prepare('UPDATE papers SET file_path = ?, updated_at = ? WHERE id = ?');

  for (const row of rows) {
    try {
      const currentAbs = resolveInside(LIBRARY_DIR, row.file_path);
      if (!fs.existsSync(currentAbs)) continue;
      const authors = JSON.parse(row.authors_json || '[]');
      const ownerSettings = getUserOrganizationSettings(row.owner_id);
      const newRel = placeFileInLibrary(
        currentAbs,
        { authors, year: row.year, title: row.title },
        ownerSettings,
        row.file_path,
        row.owner_username
      );
      if (newRel !== row.file_path) {
        updateStmt.run(newRel, new Date().toISOString(), row.id);
        movedCount++;
      }
    } catch {
      // Skip files that cannot be moved
    }
  }
  return movedCount;
}

export function migrateRootPapersToUserSubfolders(): number {
  const rows = db
    .prepare(
      `SELECT p.id, p.owner_id, u.username AS owner_username, p.file_path, p.title, p.authors_json, p.year
       FROM papers p
       JOIN users u ON u.id = p.owner_id`
    )
    .all() as Array<{
    id: string;
    owner_id: string;
    owner_username: string;
    file_path: string;
    title: string;
    authors_json: string;
    year: number | null;
  }>;

  let movedCount = 0;
  const updateStmt = db.prepare('UPDATE papers SET file_path = ? WHERE id = ?');

  for (const row of rows) {
    const expectedPrefix = `${sanitizeUserSubfolder(row.owner_username)}/`;
    if (row.file_path.startsWith(expectedPrefix)) continue;

    try {
      const currentAbs = resolveInside(LIBRARY_DIR, row.file_path);
      if (!fs.existsSync(currentAbs)) continue;
      const authors = JSON.parse(row.authors_json || '[]');
      const ownerSettings = getUserOrganizationSettings(row.owner_id);
      const newRel = placeFileInLibrary(
        currentAbs,
        { authors, year: row.year, title: row.title },
        ownerSettings,
        row.file_path,
        row.owner_username
      );
      if (newRel !== row.file_path) {
        updateStmt.run(newRel, row.id);
        movedCount++;
      }
    } catch {
      // Skip files that cannot be moved
    }
  }

  return movedCount;
}

export function renameOwnerLibraryFiles(
  ownerId: string,
  oldUsername: string,
  newUsername: string
): number {
  const oldPrefix = sanitizeUserSubfolder(oldUsername);
  const newPrefix = sanitizeUserSubfolder(newUsername);
  if (oldPrefix === newPrefix) return 0;

  const rows = db
    .prepare('SELECT id, file_path FROM papers WHERE owner_id = ?')
    .all(ownerId) as Array<{ id: string; file_path: string }>;

  let moved = 0;
  const updateStmt = db.prepare('UPDATE papers SET file_path = ? WHERE id = ?');

  for (const row of rows) {
    const cleanRel = row.file_path.replace(/^\/+/, '');
    const suffix = cleanRel.startsWith(`${oldPrefix}/`)
      ? cleanRel.slice(oldPrefix.length + 1)
      : cleanRel;
    let targetRel = path.posix.join(newPrefix, suffix);
    const parsed = path.posix.parse(targetRel);

    try {
      const srcAbs = resolveInside(LIBRARY_DIR, row.file_path);
      let counter = 2;
      let destAbs = resolveInside(LIBRARY_DIR, targetRel);
      while (fs.existsSync(destAbs) && path.resolve(destAbs) !== path.resolve(srcAbs)) {
        targetRel = path.posix.join(parsed.dir, `${parsed.name} (${counter})${parsed.ext}`);
        destAbs = resolveInside(LIBRARY_DIR, targetRel);
        counter++;
      }
      if (fs.existsSync(srcAbs)) {
        moveFileSafely(srcAbs, destAbs);
        cleanupEmptyParentDirs(srcAbs);
      }
      updateStmt.run(targetRel, row.id);
      moved++;
    } catch {
      // Keep existing path on error
    }
  }

  return moved;
}

export function purgeExpiredBinPapers(maxAgeDays = 30): number {
  const cutoffIso = new Date(Date.now() - maxAgeDays * 24 * 60 * 60 * 1000).toISOString();
  const expired = db
    .prepare('SELECT id, file_path FROM papers WHERE deleted_at IS NOT NULL AND deleted_at <= ?')
    .all(cutoffIso) as Array<{ id: string; file_path: string }>;

  if (expired.length === 0) return 0;

  const deleteStmt = db.prepare('DELETE FROM papers WHERE id = ?');
  let purged = 0;

  for (const row of expired) {
    try {
      const absPath = resolveInside(LIBRARY_DIR, row.file_path);
      if (fs.existsSync(absPath)) {
        fs.unlinkSync(absPath);
        cleanupEmptyParentDirs(absPath);
      }
    } catch {
      // Ignore missing files on disk
    }
    deleteStmt.run(row.id);
    purged++;
  }

  return purged;
}

export function writeSampleAcademicPdfToInbox(): string {
  const filename = 'sample_vaswani_2017_attention.pdf';
  const target = resolveInside(INBOX_DIR, filename);

  const lines = [
    'Attention Is All You Need',
    'Ashish Vaswani, Noam Shazeer, Niki Parmar, Jakob Uszkoreit',
    'Google Brain & Google Research, 2017',
    'Advances in Neural Information Processing Systems (NeurIPS), Vol. 30, pp. 5998-6008',
    'DOI: 10.48550/arXiv.1706.03762',
    '',
    'Abstract',
    'The dominant sequence transduction models are based on complex recurrent or',
    'convolutional neural networks that include an encoder and a decoder. We propose',
    'a new simple network architecture, the Transformer, based solely on attention',
    'mechanisms, dispensing with recurrence and convolutions entirely.',
  ];

  const escapePdfText = (s: string) =>
    s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const textOps = lines
    .map(
      (line, i) => `BT /F1 ${i === 0 ? 16 : 11} Tf 56 ${740 - i * 22} Td (${escapePdfText(line)}) Tj ET`
    )
    .join('\n');

  const objects: string[] = [];
  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');
  objects.push(
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n'
  );
  objects.push(
    `4 0 obj\n<< /Length ${Buffer.byteLength(textOps, 'utf8')} >>\nstream\n${textOps}\nendstream\nendobj\n`
  );
  objects.push('5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n');
  objects.push(
    '6 0 obj\n<< /Title (Attention Is All You Need) /Author (Ashish Vaswani; Noam Shazeer; Niki Parmar; Jakob Uszkoreit) /CreationDate (D:20170612000000Z) >>\nendobj\n'
  );

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  fs.writeFileSync(target, pdf, 'utf8');
  return target;
}
