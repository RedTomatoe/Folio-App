import crypto from 'crypto';
import express, { type Router } from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import {
  type AuthenticatedRequest,
  createSession,
  extractBearerToken,
  generateRecoveryKey,
  generateResetCode,
  getPaperAccess,
  getUserCount,
  getUserFromToken,
  hashPassword,
  hashToken,
  normalizeRecoveryCode,
  requireAdmin,
  requireAuth,
  verifyPassword,
} from './auth.ts';
import { INBOX_DIR, LIBRARY_DIR, resolveInside } from './config.ts';
import { db, getSettings, updateSettings } from './db.ts';
import {
  getUserDriveSettings,
  ingestFromDriveInbox,
  listDriveFolders,
  listPdfsInDriveFolder,
  saveUserDriveSettings,
  storePaperInDriveStorage,
  verifyDriveFolder,
} from './drive.ts';
import {
  ingestPdfFile,
  reorganizeLibraryOnDisk,
  scanInboxNow,
  writeSampleAcademicPdfToInbox,
} from './ingest.ts';
import { extractMetadataFromPdf } from './metadata.ts';
import { createOrBatchNotification, getNotificationsForUser } from './notifications.ts';
import { placeFileInLibrary } from './organizer.ts';
import { searchScholarlyPapers } from './scholar.ts';
import type {
  Author,
  AuthorCitationStyle,
  CitationCollection,
  CitationCollectionItem,
  CitationTemplate,
  CommentMention,
  HighlightColor,
  HighlightRect,
  PaperComment,
  PaperDriveLink,
  PaperRatingEntry,
  PaperRatingSummary,
  PaperRecord,
  PaperShare,
  PaperVisibility,
  PasswordResetRequestItem,
  PdfHighlight,
  SharePermission,
  UserDriveSettings,
  UserPublic,
  UserRole,
} from '../src/types/folio.ts';

const uploadStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    fs.mkdirSync(INBOX_DIR, { recursive: true });
    cb(null, INBOX_DIR);
  },
  filename: (_req, file, cb) => {
    const safeBase = path
      .basename(file.originalname)
      .replace(/[^a-zA-Z0-9._-\s]/g, '_')
      .slice(0, 120);
    cb(null, `.upload_${Date.now()}_${safeBase}`);
  },
});

const upload = multer({
  storage: uploadStorage,
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (
      file.mimetype === 'application/pdf' ||
      file.originalname.toLowerCase().endsWith('.pdf')
    ) {
      cb(null, true);
    } else {
      cb(new Error('Only PDF files are supported'));
    }
  },
});

interface RawPaperRow {
  id: string;
  owner_id: string;
  owner_username: string;
  owner_display_name: string;
  visibility: PaperVisibility;
  file_hash: string;
  file_path: string;
  original_filename: string;
  title: string;
  authors_json: string;
  year: number | null;
  venue: string;
  volume: string;
  issue: string;
  pages: string;
  doi: string;
  abstract: string;
  page_count: number | null;
  extraction_source: 'local' | 'crossref' | 'gemini' | 'manual';
  needs_review: number;
  added_at: string;
  updated_at: string;
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

function extractGoogleBearerToken(req: express.Request): string | null {
  const rawHeader = req.headers['x-google-authorization'];
  const header = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  if (!header || typeof header !== 'string') return null;
  const trimmed = header.trim();
  if (trimmed.toLowerCase().startsWith('bearer ')) {
    const token = trimmed.slice(7).trim();
    return token || null;
  }
  return trimmed || null;
}

function roundOneDecimal(val: number): number {
  return Math.round(val * 10) / 10;
}

function getPaperRatingSummary(paperId: string, userId: string): PaperRatingSummary {
  const rows = db
    .prepare(
      `SELECT user_id, quality, interest, applicability, updated_at
       FROM paper_ratings
       WHERE paper_id = ?`
    )
    .all(paperId) as Array<{
    user_id: string;
    quality: number;
    interest: number;
    applicability: number;
    updated_at: string;
  }>;

  if (rows.length === 0) {
    return {
      count: 0,
      avgOverall: null,
      avgQuality: null,
      avgInterest: null,
      avgApplicability: null,
      myRating: null,
    };
  }

  let sumQ = 0;
  let sumI = 0;
  let sumA = 0;
  let myRating: PaperRatingSummary['myRating'] = null;

  for (const r of rows) {
    sumQ += r.quality;
    sumI += r.interest;
    sumA += r.applicability;
    if (r.user_id === userId) {
      myRating = {
        quality: r.quality,
        interest: r.interest,
        applicability: r.applicability,
        updatedAt: r.updated_at,
      };
    }
  }

  const avgQ = sumQ / rows.length;
  const avgI = sumI / rows.length;
  const avgA = sumA / rows.length;
  return {
    count: rows.length,
    avgOverall: roundOneDecimal((avgQ + avgI + avgA) / 3),
    avgQuality: roundOneDecimal(avgQ),
    avgInterest: roundOneDecimal(avgI),
    avgApplicability: roundOneDecimal(avgA),
    myRating,
  };
}

function getPaperRatingsList(paperId: string): PaperRatingEntry[] {
  const rows = db
    .prepare(
      `SELECT r.user_id, u.username, u.display_name, r.quality, r.interest, r.applicability, r.updated_at
       FROM paper_ratings r
       JOIN users u ON u.id = r.user_id
       WHERE r.paper_id = ?
       ORDER BY r.updated_at DESC`
    )
    .all(paperId) as Array<{
    user_id: string;
    username: string;
    display_name: string;
    quality: number;
    interest: number;
    applicability: number;
    updated_at: string;
  }>;

  return rows.map((r) => ({
    userId: r.user_id,
    username: r.username,
    displayName: r.display_name,
    quality: r.quality,
    interest: r.interest,
    applicability: r.applicability,
    updatedAt: r.updated_at,
  }));
}

function hydratePaper(row: RawPaperRow, user: UserPublic): PaperRecord {
  const tagRows = db
    .prepare(
      `SELECT t.name
       FROM tags t
       JOIN paper_tags pt ON pt.tag_id = t.id
       WHERE pt.paper_id = ?
       ORDER BY t.name COLLATE NOCASE ASC`
    )
    .all(row.id) as Array<{ name: string }>;

  const shareRows = db
    .prepare(
      `SELECT ps.user_id, u.username, u.display_name, ps.permission, ps.shared_by_user_id, ps.created_at
       FROM paper_shares ps
       JOIN users u ON u.id = ps.user_id
       WHERE ps.paper_id = ?
       ORDER BY u.username ASC`
    )
    .all(row.id) as Array<{
    user_id: string;
    username: string;
    display_name: string;
    permission: SharePermission;
    shared_by_user_id: string;
    created_at: string;
  }>;

  const mentionShareRows = db
    .prepare(
      `SELECT DISTINCT u.id AS user_id, u.username, u.display_name
       FROM comment_mentions cm
       JOIN comments c ON c.id = cm.comment_id
       JOIN users u ON u.id = cm.mentioned_user_id
       WHERE c.paper_id = ? AND u.is_active = 1 AND u.id != ?
       ORDER BY u.username ASC`
    )
    .all(row.id, row.owner_id) as Array<{
    user_id: string;
    username: string;
    display_name: string;
  }>;

  const access = getPaperAccess(user, row.id);
  const isPrivilegedForComments =
    user.role === 'admin' ||
    row.owner_id === user.id ||
    row.visibility === 'shared_all' ||
    shareRows.some((s) => s.user_id === user.id);

  const commentCountRow = isPrivilegedForComments
    ? (db
        .prepare('SELECT COUNT(*) AS c FROM comments WHERE paper_id = ?')
        .get(row.id) as { c: number })
    : (db
        .prepare(
          `SELECT COUNT(DISTINCT c.id) AS c
           FROM comments c
           LEFT JOIN comment_mentions cm ON cm.comment_id = c.id
           WHERE c.paper_id = ? AND (c.author_id = ? OR cm.mentioned_user_id = ?)`
        )
        .get(row.id, user.id, user.id) as { c: number });

  const driveRow = db
    .prepare(
      `SELECT drive_file_id, drive_folder_id, drive_web_link, synced_at
       FROM paper_drive_links
       WHERE paper_id = ? AND user_id = ?`
    )
    .get(row.id, user.id) as
    | {
        drive_file_id: string;
        drive_folder_id: string;
        drive_web_link: string;
        synced_at: string;
      }
    | undefined;

  const myDriveLink: PaperDriveLink | null = driveRow
    ? {
        driveFileId: driveRow.drive_file_id,
        driveFolderId: driveRow.drive_folder_id,
        driveWebLink: driveRow.drive_web_link,
        syncedAt: driveRow.synced_at,
      }
    : null;

  const favRow = db
    .prepare('SELECT pinned_at FROM paper_favourites WHERE paper_id = ? AND user_id = ?')
    .get(row.id, user.id) as { pinned_at: string } | undefined;

  let authors: Author[] = [];
  try {
    authors = JSON.parse(row.authors_json || '[]') as Author[];
  } catch {
    authors = [];
  }

  return {
    id: row.id,
    ownerId: row.owner_id,
    ownerUsername: row.owner_username,
    ownerDisplayName: row.owner_display_name,
    visibility: row.visibility,
    fileHash: row.file_hash,
    filePath: row.file_path,
    originalFilename: row.original_filename,
    title: row.title,
    authors,
    year: row.year,
    venue: row.venue,
    volume: row.volume,
    issue: row.issue,
    pages: row.pages,
    doi: row.doi,
    abstract: row.abstract,
    pageCount: row.page_count,
    extractionSource: row.extraction_source,
    needsReview: Boolean(row.needs_review),
    tags: tagRows.map((t) => t.name),
    commentCount: commentCountRow.c,
    shares: shareRows.map(
      (s): PaperShare => ({
        userId: s.user_id,
        username: s.username,
        displayName: s.display_name,
        permission: s.permission,
        sharedByUserId: s.shared_by_user_id,
        createdAt: s.created_at,
      })
    ),
    mentionShares: mentionShareRows.map(
      (m): CommentMention => ({
        userId: m.user_id,
        username: m.username,
        displayName: m.display_name,
      })
    ),
    mentionSharedWithMe: access.mentionShared,
    canEdit: access.canEdit,
    ratingSummary: getPaperRatingSummary(row.id, user.id),
    myDriveLink,
    isPinned: Boolean(favRow),
    pinnedAt: favRow?.pinned_at ?? null,
    addedAt: row.added_at,
    updatedAt: row.updated_at,
  };
}

function parseHighlightRects(raw: string): HighlightRect[] {
  try {
    const parsed = JSON.parse(raw || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (r): r is HighlightRect =>
          r &&
          typeof r.x === 'number' &&
          typeof r.y === 'number' &&
          typeof r.w === 'number' &&
          typeof r.h === 'number' &&
          r.w > 0 &&
          r.h > 0
      )
      .map((r) => ({
        x: Math.max(0, Math.min(1, r.x)),
        y: Math.max(0, Math.min(1, r.y)),
        w: Math.max(0.002, Math.min(1, r.w)),
        h: Math.max(0.002, Math.min(1, r.h)),
      }));
  } catch {
    return [];
  }
}

function getPaperCommentsForUser(paperId: string, user: UserPublic): PaperComment[] {
  const paper = db
    .prepare('SELECT owner_id, visibility FROM papers WHERE id = ?')
    .get(paperId) as { owner_id: string; visibility: PaperVisibility } | undefined;
  if (!paper) return [];

  const share = db
    .prepare('SELECT 1 AS hit FROM paper_shares WHERE paper_id = ? AND user_id = ?')
    .get(paperId, user.id) as { hit: number } | undefined;

  const fullAccess =
    user.role === 'admin' ||
    paper.owner_id === user.id ||
    paper.visibility === 'shared_all' ||
    Boolean(share);

  const commentRows = fullAccess
    ? (db
        .prepare(
          `SELECT c.id, c.paper_id, c.author_id, u.username AS author_username,
                  u.display_name AS author_display_name, c.body, c.page_ref,
                  c.quote_text, c.quote_page, c.quote_rects_json, c.created_at, c.updated_at
           FROM comments c
           JOIN users u ON u.id = c.author_id
           WHERE c.paper_id = ?
           ORDER BY c.created_at ASC`
        )
        .all(paperId) as Array<{
        id: string;
        paper_id: string;
        author_id: string;
        author_username: string;
        author_display_name: string;
        body: string;
        page_ref: number | null;
        quote_text: string;
        quote_page: number | null;
        quote_rects_json: string;
        created_at: string;
        updated_at: string;
      }>)
    : (db
        .prepare(
          `SELECT DISTINCT c.id, c.paper_id, c.author_id, u.username AS author_username,
                  u.display_name AS author_display_name, c.body, c.page_ref,
                  c.quote_text, c.quote_page, c.quote_rects_json, c.created_at, c.updated_at
           FROM comments c
           JOIN users u ON u.id = c.author_id
           LEFT JOIN comment_mentions cm ON cm.comment_id = c.id
           WHERE c.paper_id = ? AND (c.author_id = ? OR cm.mentioned_user_id = ?)
           ORDER BY c.created_at ASC`
        )
        .all(paperId, user.id, user.id) as Array<{
        id: string;
        paper_id: string;
        author_id: string;
        author_username: string;
        author_display_name: string;
        body: string;
        page_ref: number | null;
        quote_text: string;
        quote_page: number | null;
        quote_rects_json: string;
        created_at: string;
        updated_at: string;
      }>);

  return commentRows.map((c) => {
    const mentions = db
      .prepare(
        `SELECT u.id AS userId, u.username, u.display_name AS displayName
         FROM comment_mentions cm
         JOIN users u ON u.id = cm.mentioned_user_id
         WHERE cm.comment_id = ?
         ORDER BY u.username ASC`
      )
      .all(c.id) as Array<{ userId: string; username: string; displayName: string }>;

    const quoteRects = parseHighlightRects(c.quote_rects_json);
    return {
      id: c.id,
      paperId: c.paper_id,
      authorId: c.author_id,
      authorUsername: c.author_username,
      authorDisplayName: c.author_display_name,
      body: c.body,
      pageRef: c.page_ref,
      ...(c.quote_text
        ? {
            quoteText: c.quote_text,
            quotePage: c.quote_page,
            quoteRects,
          }
        : {}),
      mentions,
      createdAt: c.created_at,
      updatedAt: c.updated_at,
    };
  });
}

function getPaperHighlightsForUser(paperId: string, user: UserPublic): PdfHighlight[] {
  const paper = db
    .prepare('SELECT owner_id, visibility FROM papers WHERE id = ?')
    .get(paperId) as { owner_id: string; visibility: PaperVisibility } | undefined;
  if (!paper) return [];

  const share = db
    .prepare('SELECT 1 AS hit FROM paper_shares WHERE paper_id = ? AND user_id = ?')
    .get(paperId, user.id) as { hit: number } | undefined;

  const fullAccess =
    user.role === 'admin' ||
    paper.owner_id === user.id ||
    paper.visibility === 'shared_all' ||
    Boolean(share);

  const rows = fullAccess
    ? (db
        .prepare(
          `SELECT h.id, h.paper_id, h.user_id, u.username, u.display_name,
                  h.page_number, h.selected_text, h.rects_json, h.color, h.comment_id, h.created_at
           FROM pdf_highlights h
           JOIN users u ON u.id = h.user_id
           WHERE h.paper_id = ?
           ORDER BY h.page_number ASC, h.created_at ASC`
        )
        .all(paperId) as Array<{
        id: string;
        paper_id: string;
        user_id: string;
        username: string;
        display_name: string;
        page_number: number;
        selected_text: string;
        rects_json: string;
        color: HighlightColor;
        comment_id: string | null;
        created_at: string;
      }>)
    : (db
        .prepare(
          `SELECT DISTINCT h.id, h.paper_id, h.user_id, u.username, u.display_name,
                  h.page_number, h.selected_text, h.rects_json, h.color, h.comment_id, h.created_at
           FROM pdf_highlights h
           JOIN users u ON u.id = h.user_id
           LEFT JOIN comments c ON c.id = h.comment_id
           LEFT JOIN comment_mentions cm ON cm.comment_id = c.id
           WHERE h.paper_id = ?
             AND (h.user_id = ? OR c.author_id = ? OR cm.mentioned_user_id = ?)
           ORDER BY h.page_number ASC, h.created_at ASC`
        )
        .all(paperId, user.id, user.id, user.id) as Array<{
        id: string;
        paper_id: string;
        user_id: string;
        username: string;
        display_name: string;
        page_number: number;
        selected_text: string;
        rects_json: string;
        color: HighlightColor;
        comment_id: string | null;
        created_at: string;
      }>);

  return rows.map((r) => ({
    id: r.id,
    paperId: r.paper_id,
    userId: r.user_id,
    username: r.username,
    displayName: r.display_name,
    pageNumber: r.page_number,
    selectedText: r.selected_text,
    rects: parseHighlightRects(r.rects_json),
    color: r.color,
    commentId: r.comment_id,
    createdAt: r.created_at,
  }));
}

function setPaperTags(paperId: string, rawTags: string[]): void {
  const cleaned = Array.from(
    new Set(rawTags.map((t) => t.trim()).filter((t) => t.length > 0 && t.length <= 48))
  );
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM paper_tags WHERE paper_id = ?').run(paperId);
    const findTag = db.prepare('SELECT id FROM tags WHERE name = ? COLLATE NOCASE');
    const insertTag = db.prepare('INSERT INTO tags (id, name) VALUES (?, ?)');
    const linkTag = db.prepare('INSERT OR IGNORE INTO paper_tags (paper_id, tag_id) VALUES (?, ?)');

    for (const tagName of cleaned) {
      let row = findTag.get(tagName) as { id: string } | undefined;
      if (!row) {
        const tagId = crypto.randomUUID();
        insertTag.run(tagId, tagName);
        row = { id: tagId };
      }
      linkTag.run(paperId, row.id);
    }
  });
  tx();
}

export function createApiRouter(): Router {
  const router = express.Router();

  router.get('/health', (_req, res) => {
    try {
      db.prepare('SELECT 1').get();
      res.json({ ok: true, status: 'healthy' });
    } catch {
      res.status(503).json({ ok: false, status: 'unhealthy' });
    }
  });

  // ---------------- AUTH ROUTES ----------------
  router.get('/auth/status', (req, res) => {
    const needsAdminSetup = getUserCount() === 0;
    const token = extractBearerToken(req);
    const session = getUserFromToken(token);
    res.json({
      needsAdminSetup,
      authenticated: Boolean(session),
      user: session?.user ?? null,
    });
  });

  router.post('/auth/setup-admin', (req, res) => {
    const { username, displayName, email, password } = req.body as {
      username?: string;
      displayName?: string;
      email?: string;
      password?: string;
    };

    const cleanUsername = (username || '').trim().toLowerCase();
    const cleanDisplay = (displayName || '').trim();
    const cleanEmail = (email || '').trim().toLowerCase();

    if (!/^[a-z0-9._-]{3,32}$/.test(cleanUsername)) {
      res.status(400).json({
        error: 'Username must be 3–32 characters (letters, numbers, dot, underscore, hyphen)',
      });
      return;
    }
    if (!cleanDisplay || cleanDisplay.length > 64) {
      res.status(400).json({ error: 'Display name is required (max 64 characters)' });
      return;
    }
    if (cleanEmail && !isValidEmail(cleanEmail)) {
      res.status(400).json({ error: 'Please provide a valid email address' });
      return;
    }
    if (!password || password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters' });
      return;
    }

    try {
      const recoveryKey = generateRecoveryKey();
      const recoveryCodeHash = hashPassword(recoveryKey);

      const result = db.transaction(() => {
        const count = getUserCount();
        if (count > 0) {
          return { conflict: true as const };
        }
        const id = crypto.randomUUID();
        const now = new Date().toISOString();
        const passwordHash = hashPassword(password);
        db.prepare(
          `INSERT INTO users (id, username, display_name, email, password_hash, recovery_code_hash, role, is_active, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 'admin', 1, ?)`
        ).run(id, cleanUsername, cleanDisplay, cleanEmail, passwordHash, recoveryCodeHash, now);

        const user: UserPublic = {
          id,
          username: cleanUsername,
          displayName: cleanDisplay,
          email: cleanEmail,
          role: 'admin',
          isActive: true,
          createdAt: now,
        };
        return { conflict: false as const, user };
      })();

      if (result.conflict) {
        res.status(403).json({ error: 'Admin account has already been initialized' });
        return;
      }

      const token = createSession(result.user.id);
      res.status(201).json({ token, user: result.user, recoveryKey });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to initialize admin account',
      });
    }
  });

  router.post('/auth/login', (req, res) => {
    const { username, password } = req.body as { username?: string; password?: string };
    const cleanUsername = (username || '').trim().toLowerCase();
    if (!cleanUsername || !password) {
      res.status(400).json({ error: 'Username and password are required' });
      return;
    }

    const row = db
      .prepare(
        `SELECT id, username, display_name, email, password_hash, role, is_active, created_at
         FROM users
         WHERE username = ? COLLATE NOCASE OR (email != '' AND email = ? COLLATE NOCASE)`
      )
      .get(cleanUsername, cleanUsername) as
      | {
          id: string;
          username: string;
          display_name: string;
          email: string;
          password_hash: string;
          role: UserRole;
          is_active: number;
          created_at: string;
        }
      | undefined;

    if (!row || !verifyPassword(password, row.password_hash)) {
      res.status(401).json({ error: 'Invalid username or password' });
      return;
    }

    if (!row.is_active) {
      res.status(403).json({ error: 'This account has been deactivated by an administrator' });
      return;
    }

    const token = createSession(row.id);
    const user: UserPublic = {
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      email: row.email || '',
      role: row.role,
      isActive: Boolean(row.is_active),
      createdAt: row.created_at,
    };
    res.json({ token, user });
  });

  router.post('/auth/logout', requireAuth, (req: AuthenticatedRequest, res) => {
    const token = extractBearerToken(req);
    if (token) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
    }
    res.json({ ok: true });
  });

  router.patch('/auth/profile', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const { displayName, email } = req.body as { displayName?: string; email?: string };
    const nextDisplay = displayName !== undefined ? displayName.trim() : user.displayName;
    const nextEmail = email !== undefined ? email.trim().toLowerCase() : user.email;

    if (!nextDisplay || nextDisplay.length > 64) {
      res.status(400).json({ error: 'Display name is required (max 64 characters)' });
      return;
    }
    if (nextEmail && !isValidEmail(nextEmail)) {
      res.status(400).json({ error: 'Please enter a valid email address' });
      return;
    }
    if (nextEmail) {
      const conflict = db
        .prepare("SELECT id FROM users WHERE email != '' AND email = ? COLLATE NOCASE AND id != ?")
        .get(nextEmail, user.id);
      if (conflict) {
        res.status(409).json({ error: 'That email address is already linked to another account' });
        return;
      }
    }

    db.prepare('UPDATE users SET display_name = ?, email = ? WHERE id = ?').run(
      nextDisplay,
      nextEmail,
      user.id
    );

    res.json({
      ...user,
      displayName: nextDisplay,
      email: nextEmail,
    } satisfies UserPublic);
  });

  router.post('/auth/change-password', requireAuth, (req: AuthenticatedRequest, res) => {
    const { currentPassword, newPassword } = req.body as {
      currentPassword?: string;
      newPassword?: string;
    };
    if (!currentPassword || !newPassword || newPassword.length < 6) {
      res.status(400).json({ error: 'New password must be at least 6 characters' });
      return;
    }
    const row = db
      .prepare('SELECT password_hash FROM users WHERE id = ?')
      .get(req.user!.id) as { password_hash: string } | undefined;
    if (!row || !verifyPassword(currentPassword, row.password_hash)) {
      res.status(401).json({ error: 'Current password is incorrect' });
      return;
    }
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(
      hashPassword(newPassword),
      req.user!.id
    );
    res.json({ ok: true });
  });

  router.post('/auth/regenerate-recovery-key', requireAuth, (req: AuthenticatedRequest, res) => {
    const recoveryKey = generateRecoveryKey();
    db.prepare('UPDATE users SET recovery_code_hash = ? WHERE id = ?').run(
      hashPassword(recoveryKey),
      req.user!.id
    );
    res.json({ recoveryKey });
  });

  router.post('/auth/recover-password', (req, res) => {
    const { username, recoveryCode, newPassword } = req.body as {
      username?: string;
      recoveryCode?: string;
      newPassword?: string;
    };

    const cleanIdentifier = (username || '').trim().toLowerCase();
    const cleanCode = normalizeRecoveryCode(recoveryCode || '');
    if (!cleanIdentifier || !cleanCode) {
      res.status(400).json({
        error: 'Username or email and recovery key or reset code are required',
      });
      return;
    }
    if (!newPassword || newPassword.length < 6) {
      res.status(400).json({ error: 'New password must be at least 6 characters' });
      return;
    }

    const row = db
      .prepare(
        `SELECT id, username, display_name, email, recovery_code_hash, role, is_active, created_at
         FROM users
         WHERE username = ? COLLATE NOCASE OR (email != '' AND email = ? COLLATE NOCASE)`
      )
      .get(cleanIdentifier, cleanIdentifier) as
      | {
          id: string;
          username: string;
          display_name: string;
          email: string;
          recovery_code_hash: string | null;
          role: UserRole;
          is_active: number;
          created_at: string;
        }
      | undefined;

    if (!row) {
      res.status(401).json({ error: 'Invalid username, email, or recovery code' });
      return;
    }
    if (!row.is_active) {
      res.status(403).json({ error: 'This account has been deactivated by an administrator' });
      return;
    }

    let matchedViaTokenId: string | null = null;
    let verified = Boolean(
      row.recovery_code_hash && verifyPassword(cleanCode, row.recovery_code_hash)
    );

    if (!verified) {
      const codeHash = hashToken(cleanCode);
      const tokenRow = db
        .prepare(
          `SELECT id, expires_at
           FROM password_reset_tokens
           WHERE user_id = ? AND token_hash = ? AND used_at IS NULL
           ORDER BY created_at DESC LIMIT 1`
        )
        .get(row.id, codeHash) as { id: string; expires_at: string } | undefined;

      if (tokenRow && new Date(tokenRow.expires_at).getTime() >= Date.now()) {
        verified = true;
        matchedViaTokenId = tokenRow.id;
      }
    }

    if (!verified) {
      res.status(401).json({ error: 'Invalid or expired recovery key / reset code' });
      return;
    }

    const now = new Date().toISOString();
    db.transaction(() => {
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(
        hashPassword(newPassword),
        row.id
      );
      if (matchedViaTokenId) {
        db.prepare('UPDATE password_reset_tokens SET used_at = ? WHERE id = ?').run(
          now,
          matchedViaTokenId
        );
      }
      db.prepare(
        "UPDATE password_reset_requests SET status = 'resolved', resolved_at = ? WHERE user_id = ? AND status = 'open'"
      ).run(now, row.id);
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(row.id);
    })();

    const token = createSession(row.id);
    const user: UserPublic = {
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      email: row.email || '',
      role: row.role,
      isActive: Boolean(row.is_active),
      createdAt: row.created_at,
    };
    res.json({ token, user });
  });

  router.post('/auth/request-reset-help', (req, res) => {
    const { identifier } = req.body as { identifier?: string };
    const clean = (identifier || '').trim().toLowerCase();
    if (!clean) {
      res.status(400).json({ error: 'Enter your username or email address first' });
      return;
    }

    const row = db
      .prepare(
        `SELECT id, email, is_active
         FROM users
         WHERE username = ? COLLATE NOCASE OR (email != '' AND email = ? COLLATE NOCASE)`
      )
      .get(clean, clean) as { id: string; email: string; is_active: number } | undefined;

    if (row && row.is_active) {
      const recentOpen = db
        .prepare(
          `SELECT id, created_at FROM password_reset_requests
           WHERE user_id = ? AND status = 'open'
           ORDER BY created_at DESC LIMIT 1`
        )
        .get(row.id) as { id: string; created_at: string } | undefined;

      const tenMinutesAgo = Date.now() - 10 * 60 * 1000;
      if (!recentOpen || new Date(recentOpen.created_at).getTime() < tenMinutesAgo) {
        db.prepare(
          `INSERT INTO password_reset_requests (id, user_id, identifier, status, created_at)
           VALUES (?, ?, ?, 'open', ?)`
        ).run(crypto.randomUUID(), row.id, clean.slice(0, 120), new Date().toISOString());
      }
    }

    // Uniform response avoids revealing whether a username or email exists
    res.json({
      ok: true,
      message:
        'If an account matches that username or email, an administrator has been notified to issue a reset code.',
    });
  });

  // ---------------- USER DIRECTORY & ADMIN MANAGEMENT ----------------
  router.get('/users/directory', requireAuth, (_req, res) => {
    const rows = db
      .prepare(
        `SELECT id, username, display_name, email, role, is_active, created_at
         FROM users
         WHERE is_active = 1
         ORDER BY display_name COLLATE NOCASE ASC`
      )
      .all() as Array<{
      id: string;
      username: string;
      display_name: string;
      email: string;
      role: UserRole;
      is_active: number;
      created_at: string;
    }>;

    res.json(
      rows.map(
        (r): UserPublic => ({
          id: r.id,
          username: r.username,
          displayName: r.display_name,
          email: r.email || '',
          role: r.role,
          isActive: Boolean(r.is_active),
          createdAt: r.created_at,
        })
      )
    );
  });

  router.get('/users/reset-requests', requireAuth, requireAdmin, (_req, res) => {
    const rows = db
      .prepare(
        `SELECT prr.id, prr.user_id, u.username, u.display_name, u.email, prr.created_at
         FROM password_reset_requests prr
         JOIN users u ON u.id = prr.user_id
         WHERE prr.status = 'open' AND u.is_active = 1
         ORDER BY prr.created_at DESC`
      )
      .all() as Array<{
      id: string;
      user_id: string;
      username: string;
      display_name: string;
      email: string;
      created_at: string;
    }>;

    res.json(
      rows.map(
        (r): PasswordResetRequestItem => ({
          id: r.id,
          userId: r.user_id,
          username: r.username,
          displayName: r.display_name,
          email: r.email || '',
          createdAt: r.created_at,
        })
      )
    );
  });

  router.delete('/users/reset-requests/:id', requireAuth, requireAdmin, (req, res) => {
    const reqId = String(req.params.id);
    db.prepare(
      "UPDATE password_reset_requests SET status = 'dismissed', resolved_at = ? WHERE id = ?"
    ).run(new Date().toISOString(), reqId);
    res.json({ ok: true });
  });

  router.get('/users', requireAuth, requireAdmin, (_req, res) => {
    const rows = db
      .prepare(
        `SELECT u.id, u.username, u.display_name, u.email, u.role, u.is_active, u.created_at,
                (SELECT COUNT(*) FROM papers p WHERE p.owner_id = u.id) AS paper_count
         FROM users u
         ORDER BY u.created_at ASC`
      )
      .all() as Array<{
      id: string;
      username: string;
      display_name: string;
      email: string;
      role: UserRole;
      is_active: number;
      created_at: string;
      paper_count: number;
    }>;

    res.json(
      rows.map(
        (r): UserPublic => ({
          id: r.id,
          username: r.username,
          displayName: r.display_name,
          email: r.email || '',
          role: r.role,
          isActive: Boolean(r.is_active),
          createdAt: r.created_at,
          paperCount: r.paper_count,
        })
      )
    );
  });

  router.post('/users', requireAuth, requireAdmin, (req, res) => {
    const { username, displayName, email, password, role } = req.body as {
      username?: string;
      displayName?: string;
      email?: string;
      password?: string;
      role?: UserRole;
    };

    const cleanUsername = (username || '').trim().toLowerCase();
    const cleanDisplay = (displayName || '').trim();
    const cleanEmail = (email || '').trim().toLowerCase();
    const assignedRole: UserRole = role === 'admin' ? 'admin' : 'member';

    if (!/^[a-z0-9._-]{3,32}$/.test(cleanUsername)) {
      res.status(400).json({
        error: 'Username must be 3–32 characters (letters, numbers, dot, underscore, hyphen)',
      });
      return;
    }
    if (!cleanDisplay || cleanDisplay.length > 64) {
      res.status(400).json({ error: 'Display name is required' });
      return;
    }
    if (cleanEmail && !isValidEmail(cleanEmail)) {
      res.status(400).json({ error: 'Please provide a valid email address' });
      return;
    }
    if (!password || password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters' });
      return;
    }

    const exists = db
      .prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE')
      .get(cleanUsername);
    if (exists) {
      res.status(409).json({ error: 'Username already exists' });
      return;
    }
    if (cleanEmail) {
      const emailExists = db
        .prepare("SELECT id FROM users WHERE email != '' AND email = ? COLLATE NOCASE")
        .get(cleanEmail);
      if (emailExists) {
        res.status(409).json({ error: 'Email address is already in use' });
        return;
      }
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const recoveryKey = generateRecoveryKey();
    db.prepare(
      `INSERT INTO users (id, username, display_name, email, password_hash, recovery_code_hash, role, is_active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`
    ).run(
      id,
      cleanUsername,
      cleanDisplay,
      cleanEmail,
      hashPassword(password),
      hashPassword(recoveryKey),
      assignedRole,
      now
    );

    res.status(201).json({
      user: {
        id,
        username: cleanUsername,
        displayName: cleanDisplay,
        email: cleanEmail,
        role: assignedRole,
        isActive: true,
        createdAt: now,
        paperCount: 0,
      },
      recoveryKey,
    });
  });

  router.post('/users/:id/reset-token', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const userId = String(req.params.id);
    const existing = db
      .prepare('SELECT id, username, email, is_active FROM users WHERE id = ?')
      .get(userId) as { id: string; username: string; email: string; is_active: number } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    if (!existing.is_active) {
      res.status(400).json({ error: 'Cannot generate reset code for a deactivated user' });
      return;
    }
    const resetCode = generateResetCode();
    const now = new Date();
    const expires = new Date(now.getTime() + 60 * 60 * 1000);
    db.transaction(() => {
      db.prepare(
        `INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at, created_by_user_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        userId,
        hashToken(normalizeRecoveryCode(resetCode)),
        expires.toISOString(),
        req.user!.id,
        now.toISOString()
      );
      db.prepare(
        "UPDATE password_reset_requests SET status = 'resolved', resolved_at = ? WHERE user_id = ? AND status = 'open'"
      ).run(now.toISOString(), userId);
    })();
    res.json({
      resetCode,
      expiresAt: expires.toISOString(),
      username: existing.username,
      email: existing.email || '',
    });
  });

  router.patch('/users/:id', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const { id } = req.params;
    const { displayName, email, role, isActive, password } = req.body as {
      displayName?: string;
      email?: string;
      role?: UserRole;
      isActive?: boolean;
      password?: string;
    };

    const existing = db
      .prepare('SELECT id, username, display_name, email, role, is_active, created_at FROM users WHERE id = ?')
      .get(id) as
      | {
          id: string;
          username: string;
          display_name: string;
          email: string;
          role: UserRole;
          is_active: number;
          created_at: string;
        }
      | undefined;

    if (!existing) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const nextRole: UserRole = role === 'admin' || role === 'member' ? role : existing.role;
    const nextActive = typeof isActive === 'boolean' ? (isActive ? 1 : 0) : existing.is_active;

    if (existing.role === 'admin' && (nextRole !== 'admin' || nextActive === 0)) {
      const otherAdmins = db
        .prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND is_active = 1 AND id != ?")
        .get(id) as { c: number };
      if (otherAdmins.c === 0) {
        res.status(400).json({ error: 'At least one active administrator is required' });
        return;
      }
    }

    const nextDisplay = displayName !== undefined ? displayName.trim() : existing.display_name;
    if (!nextDisplay) {
      res.status(400).json({ error: 'Display name cannot be empty' });
      return;
    }

    const nextEmail = email !== undefined ? email.trim().toLowerCase() : existing.email || '';
    if (nextEmail && !isValidEmail(nextEmail)) {
      res.status(400).json({ error: 'Please provide a valid email address' });
      return;
    }
    if (nextEmail) {
      const emailConflict = db
        .prepare("SELECT id FROM users WHERE email != '' AND email = ? COLLATE NOCASE AND id != ?")
        .get(nextEmail, id);
      if (emailConflict) {
        res.status(409).json({ error: 'Email address is already in use by another user' });
        return;
      }
    }

    db.prepare('UPDATE users SET display_name = ?, email = ?, role = ?, is_active = ? WHERE id = ?').run(
      nextDisplay,
      nextEmail,
      nextRole,
      nextActive,
      id
    );

    if (password && password.length >= 6) {
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(password), id);
    }

    if (nextActive === 0) {
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    }

    res.json({
      id: existing.id,
      username: existing.username,
      displayName: nextDisplay,
      email: nextEmail,
      role: nextRole,
      isActive: Boolean(nextActive),
      createdAt: existing.created_at,
    });
  });

  router.delete('/users/:id', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const { id } = req.params;
    if (id === req.user!.id) {
      res.status(400).json({ error: 'Cannot delete your own active admin account' });
      return;
    }
    const existing = db.prepare('SELECT id, role FROM users WHERE id = ?').get(id) as
      | { id: string; role: UserRole }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    if (existing.role === 'admin') {
      const otherAdmins = db
        .prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND is_active = 1 AND id != ?")
        .get(id) as { c: number };
      if (otherAdmins.c === 0) {
        res.status(400).json({ error: 'Cannot delete the last active administrator' });
        return;
      }
    }
    // Reassign deleted user's papers to the acting admin so files on disk aren't orphaned
    db.prepare('UPDATE papers SET owner_id = ? WHERE owner_id = ?').run(req.user!.id, id);
    db.prepare('DELETE FROM users WHERE id = ?').run(id);
    res.json({ ok: true });
  });

  // ---------------- LIBRARY & PAPERS ----------------
  router.get('/papers', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const scope = typeof req.query.scope === 'string' ? req.query.scope : 'all';
    const yearFilter = typeof req.query.year === 'string' && req.query.year ? Number(req.query.year) : null;
    const tagFilter = typeof req.query.tag === 'string' ? req.query.tag.trim() : '';
    const folderFilter = typeof req.query.folder === 'string' ? req.query.folder.trim() : '';
    const sort = typeof req.query.sort === 'string' ? req.query.sort : 'addedAt';

    const whereClauses: string[] = [];
    const params: unknown[] = [];

    // Access control boundary
    if (user.role !== 'admin') {
      whereClauses.push(
        `(p.owner_id = ?
          OR p.visibility = 'shared_all'
          OR EXISTS (SELECT 1 FROM paper_shares ps WHERE ps.paper_id = p.id AND ps.user_id = ?)
          OR EXISTS (
            SELECT 1 FROM comment_mentions cm
            JOIN comments c ON c.id = cm.comment_id
            WHERE c.paper_id = p.id AND cm.mentioned_user_id = ?
          ))`
      );
      params.push(user.id, user.id, user.id);
    }

    if (scope === 'mine') {
      whereClauses.push('p.owner_id = ?');
      params.push(user.id);
    } else if (scope === 'shared') {
      whereClauses.push(
        `(p.owner_id != ? AND (
          p.visibility = 'shared_all'
          OR EXISTS (SELECT 1 FROM paper_shares ps WHERE ps.paper_id = p.id AND ps.user_id = ?)
        ))`
      );
      params.push(user.id, user.id);
    } else if (scope === 'mentions') {
      whereClauses.push(
        `EXISTS (
          SELECT 1 FROM comment_mentions cm
          JOIN comments c ON c.id = cm.comment_id
          WHERE c.paper_id = p.id AND cm.mentioned_user_id = ?
        )`
      );
      params.push(user.id);
    } else if (scope === 'review') {
      whereClauses.push('p.needs_review = 1');
    } else if (scope === 'favourites') {
      whereClauses.push(
        'EXISTS (SELECT 1 FROM paper_favourites pf_f WHERE pf_f.paper_id = p.id AND pf_f.user_id = ?)'
      );
      params.push(user.id);
    }

    if (yearFilter && !Number.isNaN(yearFilter)) {
      whereClauses.push('p.year = ?');
      params.push(yearFilter);
    }

    if (tagFilter) {
      whereClauses.push(
        `EXISTS (
          SELECT 1 FROM paper_tags pt
          JOIN tags t ON t.id = pt.tag_id
          WHERE pt.paper_id = p.id AND t.name = ? COLLATE NOCASE
        )`
      );
      params.push(tagFilter);
    }

    if (folderFilter) {
      whereClauses.push("p.file_path LIKE ? ESCAPE '\\'");
      const escaped = folderFilter.replace(/[%_\\]/g, '\\$&');
      params.push(`${escaped}/%`);
    }

    if (q) {
      const like = `%${q.replace(/[%_\\]/g, '\\$&')}%`;
      whereClauses.push(
        `(p.title LIKE ? ESCAPE '\\'
          OR p.authors_json LIKE ? ESCAPE '\\'
          OR CAST(COALESCE(p.year, '') AS TEXT) LIKE ? ESCAPE '\\'
          OR p.venue LIKE ? ESCAPE '\\'
          OR p.doi LIKE ? ESCAPE '\\'
          OR p.abstract LIKE ? ESCAPE '\\'
          OR p.file_path LIKE ? ESCAPE '\\'
          OR p.full_text_excerpt LIKE ? ESCAPE '\\'
          OR EXISTS (
            SELECT 1 FROM paper_tags pt
            JOIN tags t ON t.id = pt.tag_id
            WHERE pt.paper_id = p.id AND t.name LIKE ? ESCAPE '\\'
          )
          OR EXISTS (
            SELECT 1 FROM comments c
            WHERE c.paper_id = p.id AND c.body LIKE ? ESCAPE '\\'
          ))`
      );
      params.push(like, like, like, like, like, like, like, like, like, like);
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

    let orderSql = 'ORDER BY is_pinned_sort DESC, pf.pinned_at DESC, p.added_at DESC';
    if (sort === 'year') {
      orderSql = 'ORDER BY is_pinned_sort DESC, pf.pinned_at DESC, COALESCE(p.year, 0) DESC, p.title ASC';
    }
    if (sort === 'title') {
      orderSql = 'ORDER BY is_pinned_sort DESC, pf.pinned_at DESC, p.title COLLATE NOCASE ASC';
    }
    if (sort === 'author') {
      orderSql = 'ORDER BY is_pinned_sort DESC, pf.pinned_at DESC, p.authors_json COLLATE NOCASE ASC';
    }

    const rows = db
      .prepare(
        `SELECT p.*, u.username AS owner_username, u.display_name AS owner_display_name,
                CASE WHEN pf.paper_id IS NOT NULL THEN 1 ELSE 0 END AS is_pinned_sort
         FROM papers p
         JOIN users u ON u.id = p.owner_id
         LEFT JOIN paper_favourites pf ON pf.paper_id = p.id AND pf.user_id = ?
         ${whereSql}
         ${orderSql}`
      )
      .all(user.id, ...params) as RawPaperRow[];

    const hydrated = rows.map((r) => hydratePaper(r, user));
    if (sort === 'rating') {
      hydrated.sort(
        (a, b) =>
          Number(b.isPinned) - Number(a.isPinned) ||
          (b.ratingSummary.avgOverall ?? -1) - (a.ratingSummary.avgOverall ?? -1) ||
          b.ratingSummary.count - a.ratingSummary.count ||
          a.title.localeCompare(b.title)
      );
    }
    res.json(hydrated);
  });

  router.get('/papers/facets', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const accessCondition =
      user.role === 'admin'
        ? '1=1'
        : `(p.owner_id = ?
            OR p.visibility = 'shared_all'
            OR EXISTS (SELECT 1 FROM paper_shares ps WHERE ps.paper_id = p.id AND ps.user_id = ?)
            OR EXISTS (
              SELECT 1 FROM comment_mentions cm
              JOIN comments c ON c.id = cm.comment_id
              WHERE c.paper_id = p.id AND cm.mentioned_user_id = ?
            ))`;
    const accessParams = user.role === 'admin' ? [] : [user.id, user.id, user.id];

    const accessible = db
      .prepare(
        `SELECT p.id, p.owner_id, p.visibility, p.year, p.needs_review, p.file_path
         FROM papers p
         WHERE ${accessCondition}`
      )
      .all(...accessParams) as Array<{
      id: string;
      owner_id: string;
      visibility: PaperVisibility;
      year: number | null;
      needs_review: number;
      file_path: string;
    }>;

    const mentionSet = new Set(
      (
        db
          .prepare(
            `SELECT DISTINCT c.paper_id
             FROM comment_mentions cm
             JOIN comments c ON c.id = cm.comment_id
             WHERE cm.mentioned_user_id = ?`
          )
          .all(user.id) as Array<{ paper_id: string }>
      ).map((r) => r.paper_id)
    );

    const shareSet = new Set(
      (
        db
          .prepare('SELECT paper_id FROM paper_shares WHERE user_id = ?')
          .all(user.id) as Array<{ paper_id: string }>
      ).map((r) => r.paper_id)
    );

    const favSet = new Set(
      (
        db
          .prepare('SELECT paper_id FROM paper_favourites WHERE user_id = ?')
          .all(user.id) as Array<{ paper_id: string }>
      ).map((r) => r.paper_id)
    );

    const yearCounts = new Map<number, number>();
    const folderCounts = new Map<string, number>();
    let mineCount = 0;
    let sharedCount = 0;
    let mentionsCount = 0;
    let reviewCount = 0;
    let favouritesCount = 0;

    for (const p of accessible) {
      if (p.owner_id === user.id) mineCount++;
      if (p.owner_id !== user.id && (p.visibility === 'shared_all' || shareSet.has(p.id))) {
        sharedCount++;
      }
      if (mentionSet.has(p.id)) mentionsCount++;
      if (p.needs_review) reviewCount++;
      if (favSet.has(p.id)) favouritesCount++;
      if (p.year) {
        yearCounts.set(p.year, (yearCounts.get(p.year) || 0) + 1);
      }
      const slashIdx = p.file_path.indexOf('/');
      if (slashIdx > 0) {
        const folder = p.file_path.slice(0, slashIdx);
        folderCounts.set(folder, (folderCounts.get(folder) || 0) + 1);
      }
    }

    const accessibleIds = accessible.map((a) => a.id);
    const tagMap = new Map<string, number>();
    if (accessibleIds.length > 0) {
      const placeholders = accessibleIds.map(() => '?').join(',');
      const tagRows = db
        .prepare(
          `SELECT t.name, COUNT(*) AS cnt
           FROM paper_tags pt
           JOIN tags t ON t.id = pt.tag_id
           WHERE pt.paper_id IN (${placeholders})
           GROUP BY t.id
           ORDER BY t.name COLLATE NOCASE ASC`
        )
        .all(...accessibleIds) as Array<{ name: string; cnt: number }>;
      for (const tr of tagRows) {
        tagMap.set(tr.name, tr.cnt);
      }
    }

    res.json({
      counts: {
        all: accessible.length,
        favourites: favouritesCount,
        mine: mineCount,
        shared: sharedCount,
        mentions: mentionsCount,
        review: reviewCount,
      },
      years: Array.from(yearCounts.entries())
        .sort((a, b) => b[0] - a[0])
        .map(([year, count]) => ({ year, count })),
      tags: Array.from(tagMap.entries()).map(([name, count]) => ({ name, count })),
      folders: Array.from(folderCounts.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([name, count]) => ({ name, count })),
    });
  });

  router.get('/papers/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const paperId = String(req.params.id);
    const access = getPaperAccess(user, paperId);
    if (!access.canRead) {
      res.status(404).json({ error: 'Paper not found or access denied' });
      return;
    }

    const row = db
      .prepare(
        `SELECT p.*, u.username AS owner_username, u.display_name AS owner_display_name
         FROM papers p
         JOIN users u ON u.id = p.owner_id
         WHERE p.id = ?`
      )
      .get(paperId) as RawPaperRow | undefined;

    if (!row) {
      res.status(404).json({ error: 'Paper not found' });
      return;
    }

    res.json({
      paper: hydratePaper(row, user),
      comments: getPaperCommentsForUser(paperId, user),
      highlights: getPaperHighlightsForUser(paperId, user),
      ratings: getPaperRatingsList(paperId),
    });
  });

  // ---------------- PAPER RATINGS (3-DIMENSION 1–5 STARS) ----------------
  router.put('/papers/:id/rating', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const paperId = String(req.params.id);
    const access = getPaperAccess(user, paperId);
    if (!access.canRead) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }

    const { quality, interest, applicability } = req.body as {
      quality?: number;
      interest?: number;
      applicability?: number;
    };

    const isValidStar = (n: unknown): n is number =>
      typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 5;

    if (!isValidStar(quality) || !isValidStar(interest) || !isValidStar(applicability)) {
      res.status(400).json({
        error: 'Quality, interest, and applicability must each be whole stars from 1 to 5',
      });
      return;
    }

    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO paper_ratings (paper_id, user_id, quality, interest, applicability, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(paper_id, user_id) DO UPDATE SET
         quality = excluded.quality,
         interest = excluded.interest,
         applicability = excluded.applicability,
         updated_at = excluded.updated_at`
    ).run(paperId, user.id, quality, interest, applicability, now, now);

    res.json({
      ratingSummary: getPaperRatingSummary(paperId, user.id),
      ratings: getPaperRatingsList(paperId),
    });
  });

  router.delete('/papers/:id/rating', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const paperId = String(req.params.id);
    const access = getPaperAccess(user, paperId);
    if (!access.canRead) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }
    db.prepare('DELETE FROM paper_ratings WHERE paper_id = ? AND user_id = ?').run(
      paperId,
      user.id
    );
    res.json({
      ratingSummary: getPaperRatingSummary(paperId, user.id),
      ratings: getPaperRatingsList(paperId),
    });
  });

  // ---------------- PIN FAVOURITES ----------------
  router.put('/papers/:id/favourite', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const paperId = String(req.params.id);
    const access = getPaperAccess(user, paperId);
    if (!access.canRead) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }

    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO paper_favourites (paper_id, user_id, pinned_at)
       VALUES (?, ?, ?)
       ON CONFLICT(paper_id, user_id) DO UPDATE SET pinned_at = excluded.pinned_at`
    ).run(paperId, user.id, now);

    res.json({ isPinned: true, pinnedAt: now });
  });

  router.post('/papers/batch/favourite', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const { paperIds, pinned } = req.body as { paperIds?: string[]; pinned?: boolean };
    if (!Array.isArray(paperIds) || paperIds.length === 0) {
      res.status(400).json({ error: 'Select at least one paper' });
      return;
    }
    const cleanIds = Array.from(
      new Set(paperIds.filter((id): id is string => typeof id === 'string' && id.length > 0))
    ).slice(0, 200);
    const shouldPin = Boolean(pinned);
    const now = new Date().toISOString();

    const insertFav = db.prepare(
      `INSERT INTO paper_favourites (paper_id, user_id, pinned_at)
       VALUES (?, ?, ?)
       ON CONFLICT(paper_id, user_id) DO UPDATE SET pinned_at = excluded.pinned_at`
    );
    const deleteFav = db.prepare(
      'DELETE FROM paper_favourites WHERE paper_id = ? AND user_id = ?'
    );

    let updatedCount = 0;
    const runTx = db.transaction(() => {
      for (const id of cleanIds) {
        if (!getPaperAccess(user, id).canRead) continue;
        if (shouldPin) {
          insertFav.run(id, user.id, now);
        } else {
          deleteFav.run(id, user.id);
        }
        updatedCount++;
      }
    });
    runTx();

    res.json({ updatedCount, pinned: shouldPin });
  });

  router.post('/papers/batch/tags', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const { paperIds, tag } = req.body as { paperIds?: string[]; tag?: string };
    const cleanTag = typeof tag === 'string' ? tag.trim().slice(0, 60) : '';
    if (!cleanTag) {
      res.status(400).json({ error: 'Tag name is required' });
      return;
    }
    if (!Array.isArray(paperIds) || paperIds.length === 0) {
      res.status(400).json({ error: 'Select at least one paper' });
      return;
    }
    const cleanIds = Array.from(
      new Set(paperIds.filter((id): id is string => typeof id === 'string' && id.length > 0))
    ).slice(0, 200);

    let tagRow = db
      .prepare('SELECT id FROM tags WHERE name = ? COLLATE NOCASE')
      .get(cleanTag) as { id: string } | undefined;
    if (!tagRow) {
      const newTagId = crypto.randomUUID();
      db.prepare('INSERT INTO tags (id, name) VALUES (?, ?)').run(newTagId, cleanTag);
      tagRow = { id: newTagId };
    }

    const insertPaperTag = db.prepare(
      'INSERT OR IGNORE INTO paper_tags (paper_id, tag_id) VALUES (?, ?)'
    );

    let updatedCount = 0;
    let skippedReadOnly = 0;
    const runTx = db.transaction(() => {
      for (const id of cleanIds) {
        const access = getPaperAccess(user, id);
        if (!access.canRead) continue;
        if (!access.canEdit) {
          skippedReadOnly++;
          continue;
        }
        insertPaperTag.run(id, tagRow!.id);
        updatedCount++;
      }
    });
    runTx();

    res.json({ updatedCount, skippedReadOnly, tag: cleanTag });
  });

  router.delete('/papers/:id/favourite', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const paperId = String(req.params.id);
    const access = getPaperAccess(user, paperId);
    if (!access.canRead) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }

    db.prepare('DELETE FROM paper_favourites WHERE paper_id = ? AND user_id = ?').run(
      paperId,
      user.id
    );
    res.json({ isPinned: false, pinnedAt: null });
  });

  router.get('/papers/:id/pdf', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const paperId = String(req.params.id);
    const access = getPaperAccess(user, paperId);
    if (!access.canRead) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }
    const row = db
      .prepare('SELECT file_path FROM papers WHERE id = ?')
      .get(paperId) as { file_path: string } | undefined;
    if (!row) {
      res.status(404).json({ error: 'Paper not found' });
      return;
    }

    try {
      const absPath = resolveInside(LIBRARY_DIR, row.file_path);
      if (!fs.existsSync(absPath)) {
        res.status(404).json({ error: 'PDF file missing on disk' });
        return;
      }
      const filename = path.basename(absPath).replace(/["\r\n]/g, '');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
      res.sendFile(absPath);
    } catch {
      res.status(400).json({ error: 'Invalid file path' });
    }
  });

  router.patch('/papers/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const paperId = String(req.params.id);
    const access = getPaperAccess(user, paperId);
    if (!access.canEdit) {
      res.status(403).json({ error: 'You do not have permission to edit this paper' });
      return;
    }

    const existing = db
      .prepare('SELECT * FROM papers WHERE id = ?')
      .get(paperId) as RawPaperRow | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Paper not found' });
      return;
    }

    const body = req.body as {
      title?: string;
      authors?: Author[];
      year?: number | null;
      venue?: string;
      volume?: string;
      issue?: string;
      pages?: string;
      doi?: string;
      abstract?: string;
      needsReview?: boolean;
      visibility?: PaperVisibility;
      tags?: string[];
    };

    const nextTitle = body.title !== undefined ? body.title.trim() : existing.title;
    const nextAuthors: Author[] = Array.isArray(body.authors)
      ? body.authors
          .map((a) => ({ first: (a.first || '').trim(), last: (a.last || '').trim() }))
          .filter((a) => a.first || a.last)
      : (JSON.parse(existing.authors_json || '[]') as Author[]);
    const nextYear =
      body.year === null
        ? null
        : typeof body.year === 'number' && !Number.isNaN(body.year)
          ? body.year
          : existing.year;
    const nextVenue = body.venue !== undefined ? body.venue.trim() : existing.venue;
    const nextVolume = body.volume !== undefined ? body.volume.trim() : existing.volume;
    const nextIssue = body.issue !== undefined ? body.issue.trim() : existing.issue;
    const nextPages = body.pages !== undefined ? body.pages.trim() : existing.pages;
    const nextDoi = body.doi !== undefined ? body.doi.trim() : existing.doi;
    const nextAbstract = body.abstract !== undefined ? body.abstract.trim() : existing.abstract;

    const canChangeVisibility = user.role === 'admin' || existing.owner_id === user.id;
    const nextVisibility: PaperVisibility =
      canChangeVisibility &&
      (body.visibility === 'private' ||
        body.visibility === 'shared_all' ||
        body.visibility === 'restricted')
        ? body.visibility
        : existing.visibility;

    const nextNeedsReview =
      typeof body.needsReview === 'boolean'
        ? body.needsReview
          ? 1
          : 0
        : !nextTitle || nextAuthors.length === 0 || !nextYear
          ? 1
          : 0;

    let nextFilePath = existing.file_path;
    const settings = getSettings();
    try {
      const currentAbs = resolveInside(LIBRARY_DIR, existing.file_path);
      if (fs.existsSync(currentAbs)) {
        nextFilePath = placeFileInLibrary(
          currentAbs,
          { authors: nextAuthors, year: nextYear, title: nextTitle },
          settings,
          existing.file_path
        );
      }
    } catch {
      // Keep existing path if filesystem rename failed
    }

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE papers
       SET title = ?, authors_json = ?, year = ?, venue = ?, volume = ?, issue = ?,
           pages = ?, doi = ?, abstract = ?, file_path = ?, visibility = ?,
           needs_review = ?, extraction_source = 'manual', updated_at = ?
       WHERE id = ?`
    ).run(
      nextTitle || 'Untitled Document',
      JSON.stringify(nextAuthors),
      nextYear,
      nextVenue,
      nextVolume,
      nextIssue,
      nextPages,
      nextDoi,
      nextAbstract,
      nextFilePath,
      nextVisibility,
      nextNeedsReview,
      now,
      paperId
    );

    if (Array.isArray(body.tags)) {
      setPaperTags(paperId, body.tags);
    }

    if (nextVisibility === 'shared_all' && existing.visibility !== 'shared_all') {
      const prevShareRows = db
        .prepare('SELECT user_id FROM paper_shares WHERE paper_id = ?')
        .all(paperId) as Array<{ user_id: string }>;
      const prevShareIds = new Set(prevShareRows.map((r) => r.user_id));
      const activeUsers = db
        .prepare('SELECT id FROM users WHERE is_active = 1 AND id != ? AND id != ?')
        .all(user.id, existing.owner_id) as Array<{ id: string }>;
      for (const u of activeUsers) {
        if (!prevShareIds.has(u.id)) {
          createOrBatchNotification({
            recipientUserId: u.id,
            actorUserId: user.id,
            actorUsername: user.username,
            type: 'paper_shared',
            paperId,
            paperTitle: nextTitle || existing.title,
          });
        }
      }
    }

    const updated = db
      .prepare(
        `SELECT p.*, u.username AS owner_username, u.display_name AS owner_display_name
         FROM papers p
         JOIN users u ON u.id = p.owner_id
         WHERE p.id = ?`
      )
      .get(paperId) as RawPaperRow;

    res.json(hydratePaper(updated, user));
  });

  router.post('/papers/:id/reextract', requireAuth, async (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const paperId = String(req.params.id);
    const access = getPaperAccess(user, paperId);
    if (!access.canEdit) {
      res.status(403).json({ error: 'Permission denied' });
      return;
    }

    const existing = db.prepare('SELECT * FROM papers WHERE id = ?').get(paperId) as RawPaperRow | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Paper not found' });
      return;
    }

    const mode = req.body?.mode === 'gemini' ? 'gemini' : 'primary';
    const settings = getSettings();

    if (mode === 'gemini' && !settings.geminiConfigured) {
      res.status(400).json({ error: 'GEMINI_API_KEY is not configured on the server' });
      return;
    }

    try {
      const currentAbs = resolveInside(LIBRARY_DIR, existing.file_path);
      if (!fs.existsSync(currentAbs)) {
        res.status(404).json({ error: 'PDF file missing on disk' });
        return;
      }

      const extracted = await extractMetadataFromPdf(
        currentAbs,
        existing.original_filename,
        settings,
        mode
      );

      const nextFilePath = placeFileInLibrary(currentAbs, extracted, settings, existing.file_path);
      const now = new Date().toISOString();

      db.prepare(
        `UPDATE papers
         SET title = ?, authors_json = ?, year = ?, venue = ?, volume = ?, issue = ?,
             pages = ?, doi = ?, abstract = ?, full_text_excerpt = ?, page_count = ?,
             file_path = ?, extraction_source = ?, needs_review = ?, updated_at = ?
         WHERE id = ?`
      ).run(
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
        nextFilePath,
        extracted.extractionSource,
        extracted.needsReview ? 1 : 0,
        now,
        paperId
      );

      const updated = db
        .prepare(
          `SELECT p.*, u.username AS owner_username, u.display_name AS owner_display_name
           FROM papers p
           JOIN users u ON u.id = p.owner_id
           WHERE p.id = ?`
        )
        .get(paperId) as RawPaperRow;

      res.json(hydratePaper(updated, user));
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Metadata re-extraction failed',
      });
    }
  });

  router.delete('/papers/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const paperId = String(req.params.id);
    const existing = db
      .prepare('SELECT id, owner_id, file_path FROM papers WHERE id = ?')
      .get(paperId) as { id: string; owner_id: string; file_path: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Paper not found' });
      return;
    }
    if (user.role !== 'admin' && existing.owner_id !== user.id) {
      res.status(403).json({ error: 'Only the owner or an administrator can delete this paper' });
      return;
    }
    try {
      const absPath = resolveInside(LIBRARY_DIR, existing.file_path);
      if (fs.existsSync(absPath)) {
        fs.unlinkSync(absPath);
      }
    } catch {
      // Ignore missing file on disk
    }
    db.prepare('DELETE FROM papers WHERE id = ?').run(paperId);
    res.json({ ok: true });
  });

  router.put('/papers/:id/tags', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const paperId = String(req.params.id);
    const access = getPaperAccess(user, paperId);
    if (!access.canEdit) {
      res.status(403).json({ error: 'Permission denied' });
      return;
    }
    const { tags } = req.body as { tags?: string[] };
    if (!Array.isArray(tags)) {
      res.status(400).json({ error: 'tags must be an array' });
      return;
    }
    setPaperTags(paperId, tags);
    res.json({ ok: true });
  });

  router.put('/papers/:id/shares', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const paperId = String(req.params.id);
    const existing = db
      .prepare('SELECT id, owner_id, title, visibility FROM papers WHERE id = ?')
      .get(paperId) as
      | { id: string; owner_id: string; title: string; visibility: PaperVisibility }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Paper not found' });
      return;
    }
    if (user.role !== 'admin' && existing.owner_id !== user.id) {
      res.status(403).json({ error: 'Only the owner or an administrator can manage sharing' });
      return;
    }

    const { visibility, shares } = req.body as {
      visibility?: PaperVisibility;
      shares?: Array<{ userId: string; permission: SharePermission }>;
    };

    const sanitizedShares = Array.isArray(shares)
      ? shares.filter((s) => s && typeof s.userId === 'string' && s.userId !== existing.owner_id)
      : [];

    let nextVisibility: PaperVisibility =
      visibility === 'private' || visibility === 'shared_all' || visibility === 'restricted'
        ? visibility
        : 'restricted';
    if (nextVisibility === 'private' && sanitizedShares.length > 0) {
      nextVisibility = 'restricted';
    }

    const prevShareRows = db
      .prepare('SELECT user_id FROM paper_shares WHERE paper_id = ?')
      .all(paperId) as Array<{ user_id: string }>;
    const prevShareUserIds = new Set(prevShareRows.map((r) => r.user_id));
    const newlySharedUserIds: string[] = [];

    const tx = db.transaction(() => {
      db.prepare('UPDATE papers SET visibility = ?, updated_at = ? WHERE id = ?').run(
        nextVisibility,
        new Date().toISOString(),
        paperId
      );
      db.prepare('DELETE FROM paper_shares WHERE paper_id = ?').run(paperId);
      const insertShare = db.prepare(
        `INSERT OR REPLACE INTO paper_shares (paper_id, user_id, permission, shared_by_user_id, created_at)
         VALUES (?, ?, ?, ?, ?)`
      );
      const now = new Date().toISOString();
      for (const s of sanitizedShares) {
        const targetUser = db
          .prepare('SELECT id FROM users WHERE id = ? AND is_active = 1')
          .get(s.userId);
        if (!targetUser) continue;
        const perm: SharePermission = s.permission === 'edit' ? 'edit' : 'read';
        insertShare.run(paperId, s.userId, perm, user.id, now);
        if (existing.visibility !== 'shared_all' && !prevShareUserIds.has(s.userId)) {
          newlySharedUserIds.push(s.userId);
        }
      }
    });
    tx();

    // Notify newly shared users (batched to avoid flooding when sharing multiple papers)
    if (nextVisibility === 'shared_all' && existing.visibility !== 'shared_all') {
      const activeUsers = db
        .prepare('SELECT id FROM users WHERE is_active = 1 AND id != ? AND id != ?')
        .all(user.id, existing.owner_id) as Array<{ id: string }>;
      for (const u of activeUsers) {
        if (!prevShareUserIds.has(u.id)) {
          createOrBatchNotification({
            recipientUserId: u.id,
            actorUserId: user.id,
            actorUsername: user.username,
            type: 'paper_shared',
            paperId,
            paperTitle: existing.title,
          });
        }
      }
    } else {
      for (const recipientId of newlySharedUserIds) {
        createOrBatchNotification({
          recipientUserId: recipientId,
          actorUserId: user.id,
          actorUsername: user.username,
          type: 'paper_shared',
          paperId,
          paperTitle: existing.title,
        });
      }
    }

    const updated = db
      .prepare(
        `SELECT p.*, u.username AS owner_username, u.display_name AS owner_display_name
         FROM papers p
         JOIN users u ON u.id = p.owner_id
         WHERE p.id = ?`
      )
      .get(paperId) as RawPaperRow;

    res.json(hydratePaper(updated, user));
  });

  // ---------------- PDF HIGHLIGHTS & PINNED COMMENTS ----------------
  router.get('/papers/:id/highlights', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const paperId = String(req.params.id);
    const access = getPaperAccess(user, paperId);
    if (!access.canRead) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }
    res.json(getPaperHighlightsForUser(paperId, user));
  });

  router.post('/papers/:id/highlights', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const paperId = String(req.params.id);
    const access = getPaperAccess(user, paperId);
    if (!access.canRead) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }

    const { pageNumber, selectedText, rects, color } = req.body as {
      pageNumber?: number;
      selectedText?: string;
      rects?: HighlightRect[];
      color?: HighlightColor;
    };

    const cleanPage = typeof pageNumber === 'number' && pageNumber >= 1 ? Math.floor(pageNumber) : 0;
    const cleanText = (selectedText || '').trim().slice(0, 2000);
    const cleanRects = parseHighlightRects(JSON.stringify(rects || []));
    const cleanColor: HighlightColor =
      color === 'blue' || color === 'emerald' ? color : 'amber';

    if (!cleanPage || !cleanText || cleanRects.length === 0) {
      res.status(400).json({ error: 'Valid pageNumber, selectedText, and highlight rectangles are required' });
      return;
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO pdf_highlights (id, paper_id, user_id, page_number, selected_text, rects_json, color, comment_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`
    ).run(id, paperId, user.id, cleanPage, cleanText, JSON.stringify(cleanRects), cleanColor, now);

    res.status(201).json({
      id,
      paperId,
      userId: user.id,
      username: user.username,
      displayName: user.displayName,
      pageNumber: cleanPage,
      selectedText: cleanText,
      rects: cleanRects,
      color: cleanColor,
      commentId: null,
      createdAt: now,
    } satisfies PdfHighlight);
  });

  router.delete('/highlights/:highlightId', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const highlightId = String(req.params.highlightId);
    const row = db
      .prepare(
        `SELECT h.id, h.user_id, p.owner_id
         FROM pdf_highlights h
         JOIN papers p ON p.id = h.paper_id
         WHERE h.id = ?`
      )
      .get(highlightId) as { id: string; user_id: string; owner_id: string } | undefined;

    if (!row) {
      res.status(404).json({ error: 'Highlight not found' });
      return;
    }
    if (user.role !== 'admin' && row.user_id !== user.id && row.owner_id !== user.id) {
      res.status(403).json({ error: 'Permission denied' });
      return;
    }
    db.prepare('DELETE FROM pdf_highlights WHERE id = ?').run(highlightId);
    res.json({ ok: true });
  });

  // ---------------- COMMENTS & @USERNAME TAGGING ----------------
  router.post('/papers/:id/comments', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const paperId = String(req.params.id);
    const access = getPaperAccess(user, paperId);
    if (!access.canRead) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }

    const { body, pageRef, mentionedUsernames, quoteText, quotePage, quoteRects } = req.body as {
      body?: string;
      pageRef?: number | null;
      mentionedUsernames?: string[];
      quoteText?: string;
      quotePage?: number | null;
      quoteRects?: HighlightRect[];
    };
    const cleanBody = (body || '').trim();
    if (!cleanBody) {
      res.status(400).json({ error: 'Comment text is required' });
      return;
    }

    const cleanQuoteText = (quoteText || '').trim().slice(0, 2000);
    const cleanQuotePage =
      typeof quotePage === 'number' && quotePage >= 1 ? Math.floor(quotePage) : null;
    const cleanQuoteRects = cleanQuoteText
      ? parseHighlightRects(JSON.stringify(quoteRects || []))
      : [];

    // Parse @username tokens from comment body + explicit recipient tags
    const handles = new Set<string>();
    const mentionMatches = cleanBody.matchAll(/@([a-zA-Z0-9._-]{3,32})/g);
    for (const m of mentionMatches) {
      handles.add(m[1].toLowerCase());
    }
    if (Array.isArray(mentionedUsernames)) {
      for (const h of mentionedUsernames) {
        if (typeof h === 'string' && h.trim()) {
          handles.add(h.replace(/^@/, '').trim().toLowerCase());
        }
      }
    }

    const commentId = crypto.randomUUID();
    const now = new Date().toISOString();
    const cleanPage =
      typeof pageRef === 'number' && pageRef > 0
        ? Math.floor(pageRef)
        : cleanQuotePage;

    const matchedUsers: Array<{ userId: string; username: string; displayName: string }> = [];
    let createdHighlight: PdfHighlight | null = null;

    db.transaction(() => {
      db.prepare(
        `INSERT INTO comments (id, paper_id, author_id, body, page_ref, quote_text, quote_page, quote_rects_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        commentId,
        paperId,
        user.id,
        cleanBody,
        cleanPage,
        cleanQuoteText,
        cleanQuotePage,
        JSON.stringify(cleanQuoteRects),
        now,
        now
      );

      if (cleanQuoteText && cleanQuotePage && cleanQuoteRects.length > 0) {
        const hlId = crypto.randomUUID();
        db.prepare(
          `INSERT INTO pdf_highlights (id, paper_id, user_id, page_number, selected_text, rects_json, color, comment_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 'blue', ?, ?)`
        ).run(
          hlId,
          paperId,
          user.id,
          cleanQuotePage,
          cleanQuoteText,
          JSON.stringify(cleanQuoteRects),
          commentId,
          now
        );
        createdHighlight = {
          id: hlId,
          paperId,
          userId: user.id,
          username: user.username,
          displayName: user.displayName,
          pageNumber: cleanQuotePage,
          selectedText: cleanQuoteText,
          rects: cleanQuoteRects,
          color: 'blue',
          commentId,
          createdAt: now,
        };
      }

      const findUser = db.prepare(
        'SELECT id, username, display_name FROM users WHERE username = ? COLLATE NOCASE AND is_active = 1'
      );
      const insertMention = db.prepare(
        'INSERT OR IGNORE INTO comment_mentions (comment_id, mentioned_user_id) VALUES (?, ?)'
      );

      for (const handle of handles) {
        const u = findUser.get(handle) as
          | { id: string; username: string; display_name: string }
          | undefined;
        if (u) {
          insertMention.run(commentId, u.id);
          matchedUsers.push({
            userId: u.id,
            username: u.username,
            displayName: u.display_name,
          });
        }
      }
    })();

    if (matchedUsers.length > 0) {
      const paperRow = db
        .prepare('SELECT title FROM papers WHERE id = ?')
        .get(paperId) as { title: string } | undefined;
      const paperTitle = paperRow?.title || 'Untitled Document';
      for (const mentioned of matchedUsers) {
        createOrBatchNotification({
          recipientUserId: mentioned.userId,
          actorUserId: user.id,
          actorUsername: user.username,
          type: 'comment_mention',
          paperId,
          paperTitle,
          commentId,
        });
      }
    }

    const created: PaperComment & { highlight?: PdfHighlight } = {
      id: commentId,
      paperId,
      authorId: user.id,
      authorUsername: user.username,
      authorDisplayName: user.displayName,
      body: cleanBody,
      pageRef: cleanPage,
      ...(cleanQuoteText
        ? {
            quoteText: cleanQuoteText,
            quotePage: cleanQuotePage,
            quoteRects: cleanQuoteRects,
          }
        : {}),
      mentions: matchedUsers,
      createdAt: now,
      updatedAt: now,
      ...(createdHighlight ? { highlight: createdHighlight } : {}),
    };

    res.status(201).json(created);
  });

  router.delete('/comments/:commentId', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const commentId = String(req.params.commentId);
    const row = db
      .prepare(
        `SELECT c.id, c.author_id, p.owner_id
         FROM comments c
         JOIN papers p ON p.id = c.paper_id
         WHERE c.id = ?`
      )
      .get(commentId) as { id: string; author_id: string; owner_id: string } | undefined;

    if (!row) {
      res.status(404).json({ error: 'Comment not found' });
      return;
    }
    if (user.role !== 'admin' && row.author_id !== user.id && row.owner_id !== user.id) {
      res.status(403).json({ error: 'Permission denied' });
      return;
    }
    db.prepare('DELETE FROM comments WHERE id = ?').run(commentId);
    res.json({ ok: true });
  });

  // ---------------- INGESTION & UPLOAD ----------------
  router.post(
    '/ingest/upload',
    requireAuth,
    upload.array('files', 20),
    async (req: AuthenticatedRequest, res) => {
      const files = (req.files as Express.Multer.File[]) || [];
      if (files.length === 0) {
        res.status(400).json({ error: 'No PDF files uploaded' });
        return;
      }
      const visibility: PaperVisibility =
        req.body?.visibility === 'shared_all' ? 'shared_all' : 'private';
      const results = [];
      for (const file of files) {
        const result = await ingestPdfFile(
          file.path,
          file.originalname,
          req.user!.id,
          visibility,
          true
        );
        results.push({ filename: file.originalname, ...result });
      }
      res.json({ results });
    }
  );

  router.post('/ingest/scan', requireAuth, async (req: AuthenticatedRequest, res) => {
    const results = await scanInboxNow(req.user!.id);
    res.json({ results });
  });

  router.post('/ingest/sample', requireAuth, async (req: AuthenticatedRequest, res) => {
    const samplePath = writeSampleAcademicPdfToInbox();
    const result = await ingestPdfFile(
      samplePath,
      path.basename(samplePath),
      req.user!.id,
      'private',
      true
    );
    res.json({ result });
  });

  router.get('/ingest/logs', requireAuth, (_req, res) => {
    const rows = db
      .prepare(
        'SELECT id, filename, status, message, paper_id AS paperId, created_at AS createdAt FROM ingest_logs ORDER BY created_at DESC LIMIT 30'
      )
      .all();
    res.json(rows);
  });

  // ---------------- CITATION TEMPLATES ----------------
  router.get('/citations/templates', requireAuth, (_req, res) => {
    const rows = db
      .prepare(
        `SELECT id, name, description, format_string AS formatString,
                et_al_threshold AS etAlThreshold, author_style AS authorStyle,
                is_built_in AS isBuiltIn, created_at AS createdAt
         FROM citation_templates
         ORDER BY is_built_in DESC, name COLLATE NOCASE ASC`
      )
      .all() as Array<Omit<CitationTemplate, 'isBuiltIn'> & { isBuiltIn: number }>;

    res.json(
      rows.map((r) => ({
        ...r,
        isBuiltIn: Boolean(r.isBuiltIn),
      }))
    );
  });

  router.post('/citations/templates', requireAuth, (req: AuthenticatedRequest, res) => {
    const { name, description, formatString, etAlThreshold, authorStyle } = req.body as {
      name?: string;
      description?: string;
      formatString?: string;
      etAlThreshold?: number;
      authorStyle?: AuthorCitationStyle;
    };

    if (!name?.trim() || !formatString?.trim()) {
      res.status(400).json({ error: 'Template name and format string are required' });
      return;
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const threshold =
      typeof etAlThreshold === 'number' && etAlThreshold >= 1 ? Math.floor(etAlThreshold) : 3;
    const style: AuthorCitationStyle = authorStyle || 'custom';

    db.prepare(
      `INSERT INTO citation_templates
       (id, name, description, format_string, et_al_threshold, author_style, is_built_in, created_by_user_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`
    ).run(id, name.trim(), (description || '').trim(), formatString, threshold, style, req.user!.id, now);

    res.status(201).json({
      id,
      name: name.trim(),
      description: (description || '').trim(),
      formatString,
      etAlThreshold: threshold,
      authorStyle: style,
      isBuiltIn: false,
      createdAt: now,
    });
  });

  router.patch('/citations/templates/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const templateId = String(req.params.id);
    const existing = db
      .prepare('SELECT * FROM citation_templates WHERE id = ?')
      .get(templateId) as { id: string; is_built_in: number; created_by_user_id: string | null } | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Template not found' });
      return;
    }
    if (existing.is_built_in) {
      res.status(400).json({ error: 'Built-in templates cannot be modified directly' });
      return;
    }
    if (req.user!.role !== 'admin' && existing.created_by_user_id !== req.user!.id) {
      res.status(403).json({ error: 'Permission denied' });
      return;
    }

    const { name, description, formatString, etAlThreshold, authorStyle } = req.body as {
      name?: string;
      description?: string;
      formatString?: string;
      etAlThreshold?: number;
      authorStyle?: AuthorCitationStyle;
    };

    if (!name?.trim() || !formatString?.trim()) {
      res.status(400).json({ error: 'Template name and format string are required' });
      return;
    }

    db.prepare(
      `UPDATE citation_templates
       SET name = ?, description = ?, format_string = ?, et_al_threshold = ?, author_style = ?
       WHERE id = ?`
    ).run(
      name.trim(),
      (description || '').trim(),
      formatString,
      typeof etAlThreshold === 'number' && etAlThreshold >= 1 ? Math.floor(etAlThreshold) : 3,
      authorStyle || 'custom',
      templateId
    );

    const updated = db
      .prepare(
        `SELECT id, name, description, format_string AS formatString,
                et_al_threshold AS etAlThreshold, author_style AS authorStyle,
                is_built_in AS isBuiltIn, created_at AS createdAt
         FROM citation_templates WHERE id = ?`
      )
      .get(templateId) as Omit<CitationTemplate, 'isBuiltIn'> & { isBuiltIn: number };

    res.json({ ...updated, isBuiltIn: Boolean(updated.isBuiltIn) });
  });

  router.delete('/citations/templates/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const templateId = String(req.params.id);
    const existing = db
      .prepare('SELECT id, is_built_in, created_by_user_id FROM citation_templates WHERE id = ?')
      .get(templateId) as { id: string; is_built_in: number; created_by_user_id: string | null } | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Template not found' });
      return;
    }
    if (existing.is_built_in) {
      res.status(400).json({ error: 'Built-in templates cannot be deleted' });
      return;
    }
    if (req.user!.role !== 'admin' && existing.created_by_user_id !== req.user!.id) {
      res.status(403).json({ error: 'Permission denied' });
      return;
    }
    db.prepare('DELETE FROM citation_templates WHERE id = ?').run(templateId);
    res.json({ ok: true });
  });

  // ---------------- SETTINGS ----------------
  router.get('/settings', requireAuth, (_req, res) => {
    res.json(getSettings());
  });

  router.patch('/settings', requireAuth, requireAdmin, (req, res) => {
    const {
      folderStructure,
      namingPattern,
      enableCrossref,
      enableGeminiFallback,
      autoWatchInbox,
      reorganizeExisting,
    } = req.body as {
      folderStructure?: 'year_author_title' | 'author_year_title' | 'flat_author_year_title';
      namingPattern?: 'author_year_title' | 'year_author_title' | 'author_paren_year_title';
      enableCrossref?: boolean;
      enableGeminiFallback?: boolean;
      autoWatchInbox?: boolean;
      reorganizeExisting?: boolean;
    };

    const updated = updateSettings({
      folderStructure,
      namingPattern,
      enableCrossref,
      enableGeminiFallback,
      autoWatchInbox,
    });

    let movedCount = 0;
    if (reorganizeExisting) {
      movedCount = reorganizeLibraryOnDisk();
    }

    res.json({ settings: updated, movedCount });
  });

  // ---------------- GOOGLE DRIVE (PER-USER INGESTION & STORAGE) ----------------
  router.get('/drive/settings', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json(getUserDriveSettings(req.user!.id));
  });

  router.patch('/drive/settings', requireAuth, (req: AuthenticatedRequest, res) => {
    try {
      const body = req.body as Partial<UserDriveSettings>;
      const updated = saveUserDriveSettings(req.user!.id, body);
      res.json(updated);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Invalid Google Drive settings',
      });
    }
  });

  router.get('/drive/folders', requireAuth, async (req: AuthenticatedRequest, res) => {
    const googleToken = extractGoogleBearerToken(req);
    if (!googleToken) {
      res.status(401).json({ error: 'Connect your Google Drive account first' });
      return;
    }
    try {
      const parentId = typeof req.query.parentId === 'string' ? req.query.parentId.trim() : undefined;
      const listing = await listDriveFolders(googleToken, parentId || undefined);
      res.json(listing);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Could not list Google Drive folders',
      });
    }
  });

  router.post('/drive/verify-folder', requireAuth, async (req: AuthenticatedRequest, res) => {
    const googleToken = extractGoogleBearerToken(req);
    if (!googleToken) {
      res.status(401).json({ error: 'Connect your Google Drive account first' });
      return;
    }
    const { folderIdOrUrl } = req.body as { folderIdOrUrl?: string };
    try {
      const folder = await verifyDriveFolder(googleToken, folderIdOrUrl || '');
      res.json(folder);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Could not verify Google Drive folder',
      });
    }
  });

  router.get('/drive/files', requireAuth, async (req: AuthenticatedRequest, res) => {
    const googleToken = extractGoogleBearerToken(req);
    if (!googleToken) {
      res.status(401).json({ error: 'Connect your Google Drive account first' });
      return;
    }
    const settings = getUserDriveSettings(req.user!.id);
    const folderId =
      typeof req.query.folderId === 'string' && req.query.folderId.trim()
        ? req.query.folderId.trim()
        : settings.inboxFolderId;
    if (!folderId) {
      res.status(400).json({ error: 'No Google Drive ingestion folder configured' });
      return;
    }
    try {
      const files = await listPdfsInDriveFolder(googleToken, folderId);
      res.json(files);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Could not list PDFs in Google Drive folder',
      });
    }
  });

  router.post('/drive/ingest', requireAuth, async (req: AuthenticatedRequest, res) => {
    const googleToken = extractGoogleBearerToken(req);
    if (!googleToken) {
      res.status(401).json({ error: 'Connect your Google Drive account first' });
      return;
    }
    const { fileIds } = req.body as { fileIds?: string[] };
    try {
      const results = await ingestFromDriveInbox(googleToken, req.user!.id, fileIds);
      res.json({ results });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Google Drive ingestion failed',
      });
    }
  });

  router.post('/drive/store-paper/:id', requireAuth, async (req: AuthenticatedRequest, res) => {
    const googleToken = extractGoogleBearerToken(req);
    if (!googleToken) {
      res.status(401).json({ error: 'Connect your Google Drive account first' });
      return;
    }
    const user = req.user!;
    const paperId = String(req.params.id);
    const access = getPaperAccess(user, paperId);
    if (!access.canRead) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }
    const { overwriteConfirmed } = req.body as { overwriteConfirmed?: boolean };
    try {
      const result = await storePaperInDriveStorage(
        googleToken,
        user.id,
        paperId,
        Boolean(overwriteConfirmed)
      );
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Could not store PDF in Google Drive',
      });
    }
  });

  router.post('/drive/store-all', requireAuth, async (req: AuthenticatedRequest, res) => {
    const googleToken = extractGoogleBearerToken(req);
    if (!googleToken) {
      res.status(401).json({ error: 'Connect your Google Drive account first' });
      return;
    }
    const user = req.user!;
    const { overwriteConfirmed } = req.body as { overwriteConfirmed?: boolean };

    const paperRows = db
      .prepare('SELECT id, title FROM papers ORDER BY added_at DESC LIMIT 100')
      .all() as Array<{ id: string; title: string }>;

    const accessiblePapers = paperRows.filter((p) => getPaperAccess(user, p.id).canRead);
    const results: Array<{
      paperId: string;
      title: string;
      status: 'stored' | 'conflict' | 'error';
      existingName?: string;
      driveWebLink?: string;
      message: string;
    }> = [];

    for (const p of accessiblePapers) {
      try {
        const resItem = await storePaperInDriveStorage(
          googleToken,
          user.id,
          p.id,
          Boolean(overwriteConfirmed)
        );
        results.push({
          paperId: p.id,
          title: p.title,
          status: resItem.status,
          existingName: resItem.existingName,
          driveWebLink: resItem.driveWebLink,
          message: resItem.message,
        });
      } catch (err) {
        results.push({
          paperId: p.id,
          title: p.title,
          status: 'error',
          message: err instanceof Error ? err.message : 'Upload failed',
        });
      }
    }

    res.json({ results });
  });

  // ---------------- NOTIFICATIONS ----------------
  router.get('/notifications', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json(getNotificationsForUser(req.user!.id));
  });

  router.post('/notifications/read', requireAuth, (req: AuthenticatedRequest, res) => {
    const { ids, all } = req.body as { ids?: string[]; all?: boolean };
    if (all) {
      db.prepare('UPDATE notifications SET is_read = 1 WHERE recipient_user_id = ?').run(
        req.user!.id
      );
    } else if (Array.isArray(ids) && ids.length > 0) {
      const cleanIds = ids.filter((id) => typeof id === 'string' && id.length > 0);
      if (cleanIds.length > 0) {
        const placeholders = cleanIds.map(() => '?').join(',');
        db.prepare(
          `UPDATE notifications SET is_read = 1 WHERE recipient_user_id = ? AND id IN (${placeholders})`
        ).run(req.user!.id, ...cleanIds);
      }
    }
    res.json(getNotificationsForUser(req.user!.id));
  });

  router.delete('/notifications', requireAuth, (req: AuthenticatedRequest, res) => {
    db.prepare('DELETE FROM notifications WHERE recipient_user_id = ? AND is_read = 1').run(
      req.user!.id
    );
    res.json(getNotificationsForUser(req.user!.id));
  });

  // ---------------- CITATION COLLECTIONS ----------------
  function getUserCitationCollections(userId: string): CitationCollection[] {
    const colRows = db
      .prepare(
        `SELECT id, name, description, created_at, updated_at
         FROM citation_collections
         WHERE user_id = ?
         ORDER BY updated_at DESC, created_at DESC`
      )
      .all(userId) as Array<{
      id: string;
      name: string;
      description: string;
      created_at: string;
      updated_at: string;
    }>;

    const itemRows = db
      .prepare(
        `SELECT ci.*
         FROM citation_collection_items ci
         JOIN citation_collections cc ON cc.id = ci.collection_id
         WHERE cc.user_id = ?
         ORDER BY ci.created_at DESC`
      )
      .all(userId) as Array<{
      id: string;
      collection_id: string;
      paper_id: string | null;
      title: string;
      authors_json: string;
      year: number | null;
      venue: string;
      volume: string;
      issue: string;
      pages: string;
      doi: string;
      landing_url: string;
      created_at: string;
    }>;

    const itemsByCol = new Map<string, CitationCollectionItem[]>();
    for (const r of itemRows) {
      let authors: Author[] = [];
      try {
        authors = JSON.parse(r.authors_json || '[]') as Author[];
      } catch {
        authors = [];
      }
      const list = itemsByCol.get(r.collection_id) || [];
      list.push({
        id: r.id,
        collectionId: r.collection_id,
        paperId: r.paper_id,
        title: r.title,
        authors,
        year: r.year,
        venue: r.venue,
        volume: r.volume,
        issue: r.issue,
        pages: r.pages,
        doi: r.doi,
        landingUrl: r.landing_url,
        createdAt: r.created_at,
      });
      itemsByCol.set(r.collection_id, list);
    }

    return colRows.map((c) => ({
      id: c.id,
      name: c.name,
      description: c.description,
      createdAt: c.created_at,
      updatedAt: c.updated_at,
      items: itemsByCol.get(c.id) || [],
    }));
  }

  router.get('/citation-collections', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json(getUserCitationCollections(req.user!.id));
  });

  router.post('/citation-collections', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const { name, description } = req.body as { name?: string; description?: string };
    const cleanName = typeof name === 'string' ? name.trim().slice(0, 120) : '';
    if (!cleanName) {
      res.status(400).json({ error: 'Collection name is required' });
      return;
    }
    const cleanDesc = typeof description === 'string' ? description.trim().slice(0, 400) : '';
    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO citation_collections (id, user_id, name, description, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(id, user.id, cleanName, cleanDesc, now, now);

    res.status(201).json({
      id,
      name: cleanName,
      description: cleanDesc,
      createdAt: now,
      updatedAt: now,
      items: [],
    });
  });

  router.delete('/citation-collections/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const colId = String(req.params.id);
    const existing = db
      .prepare('SELECT id FROM citation_collections WHERE id = ? AND user_id = ?')
      .get(colId, user.id) as { id: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Citation collection not found' });
      return;
    }
    db.prepare('DELETE FROM citation_collections WHERE id = ? AND user_id = ?').run(colId, user.id);
    res.json({ ok: true });
  });

  router.post('/citation-collections/:id/items', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const colId = String(req.params.id);
    const col = db
      .prepare('SELECT id FROM citation_collections WHERE id = ? AND user_id = ?')
      .get(colId, user.id) as { id: string } | undefined;
    if (!col) {
      res.status(404).json({ error: 'Citation collection not found' });
      return;
    }

    const body = req.body as {
      paperId?: string | null;
      title?: string;
      authors?: Author[];
      year?: number | null;
      venue?: string;
      volume?: string;
      issue?: string;
      pages?: string;
      doi?: string;
      landingUrl?: string;
    };

    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 500) : '';
    if (!title) {
      res.status(400).json({ error: 'Citation title is required' });
      return;
    }

    const authors = Array.isArray(body.authors)
      ? body.authors
          .filter(
            (a): a is Author =>
              Boolean(a) && (typeof a.first === 'string' || typeof a.last === 'string')
          )
          .slice(0, 50)
          .map((a) => ({
            first: String(a.first || '').trim().slice(0, 100),
            last: String(a.last || '').trim().slice(0, 100),
          }))
      : [];

    const doi = typeof body.doi === 'string' ? body.doi.trim().slice(0, 200) : '';
    const year =
      typeof body.year === 'number' && Number.isInteger(body.year) && body.year > 1400
        ? body.year
        : null;
    const rawLanding = typeof body.landingUrl === 'string' ? body.landingUrl.trim() : '';
    let landingUrl = '';
    if (rawLanding) {
      try {
        const parsed = new URL(rawLanding);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
          landingUrl = parsed.toString().slice(0, 1000);
        }
      } catch {
        landingUrl = '';
      }
    }

    // Deduplicate within collection by DOI or normalized title+year
    const existingItems = db
      .prepare(
        'SELECT id, collection_id, paper_id, title, authors_json, year, venue, volume, issue, pages, doi, landing_url, created_at FROM citation_collection_items WHERE collection_id = ?'
      )
      .all(colId) as Array<{
      id: string;
      collection_id: string;
      paper_id: string | null;
      title: string;
      authors_json: string;
      year: number | null;
      venue: string;
      volume: string;
      issue: string;
      pages: string;
      doi: string;
      landing_url: string;
      created_at: string;
    }>;

    const normTitle = title.toLowerCase().replace(/[^a-z0-9]/g, '');
    const duplicate = existingItems.find((it) => {
      if (doi && it.doi && it.doi.toLowerCase() === doi.toLowerCase()) return true;
      return (
        it.title.toLowerCase().replace(/[^a-z0-9]/g, '') === normTitle &&
        (it.year ?? null) === year
      );
    });

    if (duplicate) {
      let parsedAuthors: Author[] = [];
      try {
        parsedAuthors = JSON.parse(duplicate.authors_json || '[]') as Author[];
      } catch {
        parsedAuthors = [];
      }
      res.json({
        duplicate: true,
        item: {
          id: duplicate.id,
          collectionId: duplicate.collection_id,
          paperId: duplicate.paper_id,
          title: duplicate.title,
          authors: parsedAuthors,
          year: duplicate.year,
          venue: duplicate.venue,
          volume: duplicate.volume,
          issue: duplicate.issue,
          pages: duplicate.pages,
          doi: duplicate.doi,
          landingUrl: duplicate.landing_url,
          createdAt: duplicate.created_at,
        },
      });
      return;
    }

    let safePaperId: string | null = null;
    if (typeof body.paperId === 'string' && body.paperId) {
      if (getPaperAccess(user, body.paperId).canRead) {
        safePaperId = body.paperId;
      }
    }

    const itemId = crypto.randomUUID();
    const now = new Date().toISOString();
    const venue = typeof body.venue === 'string' ? body.venue.trim().slice(0, 300) : '';
    const volume = typeof body.volume === 'string' ? body.volume.trim().slice(0, 60) : '';
    const issue = typeof body.issue === 'string' ? body.issue.trim().slice(0, 60) : '';
    const pages = typeof body.pages === 'string' ? body.pages.trim().slice(0, 60) : '';

    db.prepare(
      `INSERT INTO citation_collection_items (
        id, collection_id, paper_id, title, authors_json, year, venue, volume, issue, pages, doi, landing_url, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      itemId,
      colId,
      safePaperId,
      title,
      JSON.stringify(authors),
      year,
      venue,
      volume,
      issue,
      pages,
      doi,
      landingUrl,
      now
    );

    db.prepare('UPDATE citation_collections SET updated_at = ? WHERE id = ?').run(now, colId);

    res.status(201).json({
      duplicate: false,
      item: {
        id: itemId,
        collectionId: colId,
        paperId: safePaperId,
        title,
        authors,
        year,
        venue,
        volume,
        issue,
        pages,
        doi,
        landingUrl,
        createdAt: now,
      },
    });
  });

  router.delete(
    '/citation-collections/:id/items/:itemId',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const user = req.user!;
      const colId = String(req.params.id);
      const itemId = String(req.params.itemId);
      const col = db
        .prepare('SELECT id FROM citation_collections WHERE id = ? AND user_id = ?')
        .get(colId, user.id) as { id: string } | undefined;
      if (!col) {
        res.status(404).json({ error: 'Citation collection not found' });
        return;
      }

      db.prepare('DELETE FROM citation_collection_items WHERE id = ? AND collection_id = ?').run(
        itemId,
        colId
      );
      res.json({ ok: true });
    }
  );

  router.post(
    '/citation-collections/:id/items/batch',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const user = req.user!;
      const colId = String(req.params.id);
      const col = db
        .prepare('SELECT id FROM citation_collections WHERE id = ? AND user_id = ?')
        .get(colId, user.id) as { id: string } | undefined;
      if (!col) {
        res.status(404).json({ error: 'Citation collection not found' });
        return;
      }

      const { paperIds } = req.body as { paperIds?: string[] };
      if (!Array.isArray(paperIds) || paperIds.length === 0) {
        res.status(400).json({ error: 'Select at least one paper' });
        return;
      }
      const cleanIds = Array.from(
        new Set(paperIds.filter((id): id is string => typeof id === 'string' && id.length > 0))
      ).slice(0, 200);

      const existingItems = db
        .prepare(
          'SELECT paper_id, title, year, doi FROM citation_collection_items WHERE collection_id = ?'
        )
        .all(colId) as Array<{
        paper_id: string | null;
        title: string;
        year: number | null;
        doi: string;
      }>;

      const existingPaperIds = new Set(
        existingItems.map((e) => e.paper_id).filter((id): id is string => Boolean(id))
      );
      const existingDois = new Set(
        existingItems.map((e) => e.doi.toLowerCase()).filter(Boolean)
      );
      const existingTitleYears = new Set(
        existingItems.map(
          (e) => `${e.title.toLowerCase().replace(/[^a-z0-9]/g, '')}:${e.year ?? ''}`
        )
      );

      const selectPaper = db.prepare(
        'SELECT id, title, authors_json, year, venue, volume, issue, pages, doi FROM papers WHERE id = ?'
      );
      const insertItem = db.prepare(
        `INSERT INTO citation_collection_items (
          id, collection_id, paper_id, title, authors_json, year, venue, volume, issue, pages, doi, landing_url, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      const now = new Date().toISOString();
      let addedCount = 0;
      let skippedCount = 0;

      const runTx = db.transaction(() => {
        for (const paperId of cleanIds) {
          if (!getPaperAccess(user, paperId).canRead) continue;
          const p = selectPaper.get(paperId) as
            | {
                id: string;
                title: string;
                authors_json: string;
                year: number | null;
                venue: string;
                volume: string;
                issue: string;
                pages: string;
                doi: string;
              }
            | undefined;
          if (!p) continue;

          const normKey = `${p.title.toLowerCase().replace(/[^a-z0-9]/g, '')}:${p.year ?? ''}`;
          const doiLower = (p.doi || '').trim().toLowerCase();

          if (
            existingPaperIds.has(p.id) ||
            (doiLower && existingDois.has(doiLower)) ||
            existingTitleYears.has(normKey)
          ) {
            skippedCount++;
            continue;
          }

          const landingUrl = doiLower ? `https://doi.org/${p.doi.trim()}` : '';
          insertItem.run(
            crypto.randomUUID(),
            colId,
            p.id,
            p.title,
            p.authors_json || '[]',
            p.year,
            p.venue || '',
            p.volume || '',
            p.issue || '',
            p.pages || '',
            p.doi || '',
            landingUrl,
            now
          );

          existingPaperIds.add(p.id);
          if (doiLower) existingDois.add(doiLower);
          existingTitleYears.add(normKey);
          addedCount++;
        }

        if (addedCount > 0) {
          db.prepare('UPDATE citation_collections SET updated_at = ? WHERE id = ?').run(now, colId);
        }
      });
      runTx();

      res.json({ addedCount, skippedCount });
    }
  );

  // ---------------- SCHOLAR PAPER SEARCH ----------------
  router.get('/scholar/search', requireAuth, async (req: AuthenticatedRequest, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!q) {
      res.status(400).json({ error: 'Enter a search query' });
      return;
    }
    const yearFromRaw = typeof req.query.yearFrom === 'string' ? Number(req.query.yearFrom) : null;
    const yearFrom =
      yearFromRaw && !Number.isNaN(yearFromRaw) && yearFromRaw > 1900 ? yearFromRaw : null;
    const oaOnly = req.query.oaOnly === 'true';

    try {
      const results = await searchScholarlyPapers(q, { yearFrom, oaOnly, limit: 18 });
      res.json({ results });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Scholarly search temporarily unavailable',
      });
    }
  });

  return router;
}
