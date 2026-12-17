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
  requireSupervisorOrAdmin,
  verifyPassword,
} from './auth.ts';
import { INBOX_DIR, LIBRARY_DIR, resolveInside } from './config.ts';
import {
  MAX_BACKUP_BYTES,
  deleteRetainedBackupFile,
  exportMetadataBackupBuffer,
  isValidBackupFilename,
  listRetainedBackups,
  parseAndValidateBackupBuffer,
  readRetainedBackupFile,
  restoreMetadataBackup,
  saveBackupSnapshotToDisk,
} from './backup.ts';
import {
  ALL_MEMBERS_GROUP_ID,
  ALLOWED_AVATARS,
  USER_PUBLIC_SELECT,
  clearUserGeminiApiKey,
  db,
  getSettings,
  getUserGeminiApiKey,
  getUserOrganizationSettings,
  mapUserRowToPublic,
  normalizeAvatarId,
  normalizeFolderStructure,
  normalizeNamingPattern,
  type RawUserRow,
  setUserGeminiApiKey,
  updateSettings,
  userPublicColumns,
} from './db.ts';
import {
  getUserBadgesSummary,
  listAllBadgeDefinitions,
  mapBadgeDefinition,
  recalculateAllUsersBadges,
  syncUserBadges,
} from './badges.ts';
import {
  fetchZoteroCslStyle,
  formatCitationsWithCsl,
  searchZoteroStyles,
  validateAndInspectCslXml,
} from './csl.ts';
import { assertSafePublicUrl, fetchAndParseRssFeed } from './rss.ts';
import { getAppVersionInfo } from './version.ts';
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
  purgeExpiredBinPapers,
  renameOwnerLibraryFiles,
  reorganizeLibraryOnDisk,
  scanInboxNow,
  type ScholarMetadataOverride,
  writeSampleAcademicPdfToInbox,
} from './ingest.ts';
import { extractMetadataFromPdf } from './metadata.ts';
import {
  createOrBatchNotification,
  getNotificationsForUser,
  getUserNotificationPreferences,
  syncDueMilestoneRemindersForUser,
  updateUserNotificationPreferences,
} from './notifications.ts';
import { cleanupEmptyParentDirs, placeFileInLibrary } from './organizer.ts';
import { searchScholarlyPapers } from './scholar.ts';
import type {
  AcademicAvatarId,
  AcademicDegree,
  Author,
  AuthorCitationStyle,
  BackupListResponse,
  BackupRestoreResult,
  BadgeCategory,
  BadgeIconKey,
  BadgeMetric,
  BadgeTier,
  BinPaperRecord,
  CitationCollection,
  CitationCollectionItem,
  CitationSource,
  CitationTemplate,
  CitationTemplateSourceType,
  CommentMention,
  DegreeStatus,
  FolderStructure,
  GroupBoard,
  GroupMemberSummary,
  GroupMessage,
  GroupReadingNowPaper,
  HighlightColor,
  HighlightRect,
  NamingPattern,
  NotificationPreferences,
  PaperComment,
  PaperDriveLink,
  PaperRatingEntry,
  PaperRatingSummary,
  PaperRecord,
  PaperShare,
  PaperVisibility,
  PasswordResetRequestItem,
  PdfHighlight,
  RssEntry,
  RssFeed,
  SharePermission,
  StudentAssignedPaper,
  StudentReadingActivitySummary,
  StudentSupervisionOverview,
  SupervisionRecord,
  SupervisionRecordMember,
  SupervisionRelationship,
  SupervisorAssignablePaper,
  SupervisorBrief,
  SupervisorMilestone,
  SupervisorMilestoneCategory,
  SupervisorMilestoneStatus,
  SupervisorOption,
  SupervisorOverviewResponse,
  SupervisorStudentRecord,
  TagItem,
  UserDriveSettings,
  UserMessage,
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
  deleted_at: string | null;
  added_at: string;
  updated_at: string;
}

const USER_PUBLIC_COLUMNS = USER_PUBLIC_SELECT;

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

function normalizeValidatedProxyUrl(raw: unknown): string {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed) return '';
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Enter a valid http:// or https:// library proxy URL');
  }
  if (
    (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
    parsed.username ||
    parsed.password
  ) {
    throw new Error(
      'Library proxy URL must be a valid http:// or https:// address without embedded credentials'
    );
  }
  return parsed.toString();
}

const backupUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_BACKUP_BYTES },
});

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

function hydratePaper(
  row: RawPaperRow,
  user: UserPublic,
  options?: { bypassAccess?: boolean }
): PaperRecord {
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

  const access = options?.bypassAccess
    ? { canRead: true, canEdit: row.owner_id === user.id, mentionShared: false }
    : getPaperAccess(user, row.id);
  const isPrivilegedForComments =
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

  const readRow = db
    .prepare('SELECT read_at FROM paper_reads WHERE paper_id = ? AND user_id = ?')
    .get(row.id, user.id) as { read_at: string } | undefined;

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
    isRead: Boolean(readRow),
    readAt: readRow?.read_at ?? null,
    deletedAt: row.deleted_at ?? null,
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
    .prepare('SELECT owner_id, visibility FROM papers WHERE id = ? AND deleted_at IS NULL')
    .get(paperId) as { owner_id: string; visibility: PaperVisibility } | undefined;
  if (!paper) return [];

  const share = db
    .prepare('SELECT 1 AS hit FROM paper_shares WHERE paper_id = ? AND user_id = ?')
    .get(paperId, user.id) as { hit: number } | undefined;

  const fullAccess =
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
    .prepare('SELECT owner_id, visibility FROM papers WHERE id = ? AND deleted_at IS NULL')
    .get(paperId) as { owner_id: string; visibility: PaperVisibility } | undefined;
  if (!paper) return [];

  const share = db
    .prepare('SELECT 1 AS hit FROM paper_shares WHERE paper_id = ? AND user_id = ?')
    .get(paperId, user.id) as { hit: number } | undefined;

  const fullAccess =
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
      res.json({ ok: true, status: 'healthy', version: getAppVersionInfo().version });
    } catch {
      res.status(503).json({ ok: false, status: 'unhealthy' });
    }
  });

  router.get('/version', (_req, res) => {
    res.json(getAppVersionInfo());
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

        const user: UserPublic = mapUserRowToPublic({
          id,
          username: cleanUsername,
          display_name: cleanDisplay,
          email: cleanEmail,
          role: 'admin',
          is_active: 1,
          avatar_id: 'atom',
          default_citation_template_id: 'builtin-apa',
          default_collection: 'all',
          folder_structure: 'flat_author_year_title',
          naming_pattern: 'author_year_title',
          created_at: now,
        });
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
        `SELECT ${USER_PUBLIC_COLUMNS}, password_hash
         FROM users
         WHERE username = ? COLLATE NOCASE OR (email != '' AND email = ? COLLATE NOCASE)`
      )
      .get(cleanUsername, cleanUsername) as (RawUserRow & { password_hash: string }) | undefined;

    if (!row || !verifyPassword(password, row.password_hash)) {
      res.status(401).json({ error: 'Invalid username or password' });
      return;
    }

    if (!row.is_active) {
      res.status(403).json({ error: 'This account has been deactivated by an administrator' });
      return;
    }

    const token = createSession(row.id);
    const user: UserPublic = mapUserRowToPublic(row);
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
    const {
      username,
      displayName,
      email,
      avatarId,
      defaultCitationTemplateId,
      defaultCollection,
      folderStructure,
      namingPattern,
      libraryProxyUrl,
      revertLibraryProxy,
      reorganizeExisting,
    } = req.body as {
      username?: string;
      displayName?: string;
      email?: string;
      avatarId?: AcademicAvatarId;
      defaultCitationTemplateId?: string;
      defaultCollection?: string;
      folderStructure?: FolderStructure;
      namingPattern?: NamingPattern;
      libraryProxyUrl?: string;
      revertLibraryProxy?: boolean;
      reorganizeExisting?: boolean;
    };

    const nextUsername =
      username !== undefined ? username.trim().toLowerCase() : user.username;
    const nextDisplay = displayName !== undefined ? displayName.trim() : user.displayName;
    const nextEmail = email !== undefined ? email.trim().toLowerCase() : user.email;

    if (!/^[a-z0-9._-]{3,32}$/.test(nextUsername)) {
      res.status(400).json({
        error: 'Username must be 3–32 characters (letters, numbers, dot, underscore, hyphen)',
      });
      return;
    }
    if (nextUsername !== user.username) {
      const usernameConflict = db
        .prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE AND id != ?')
        .get(nextUsername, user.id);
      if (usernameConflict) {
        res.status(409).json({ error: 'That @username is already taken' });
        return;
      }
    }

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

    let nextAvatarId = user.avatarId;
    if (avatarId !== undefined) {
      if (!(ALLOWED_AVATARS as readonly string[]).includes(avatarId)) {
        res.status(400).json({ error: 'Select one of the provided academic profile pictures' });
        return;
      }
      nextAvatarId = avatarId;
    }

    let nextCitationTemplateId = user.defaultCitationTemplateId;
    if (defaultCitationTemplateId !== undefined) {
      const tpl = db
        .prepare('SELECT id FROM citation_templates WHERE id = ?')
        .get(defaultCitationTemplateId);
      if (!tpl) {
        res.status(400).json({ error: 'Selected default citation format does not exist' });
        return;
      }
      nextCitationTemplateId = defaultCitationTemplateId;
    }

    const nextDefaultCollection =
      defaultCollection !== undefined
        ? defaultCollection.trim().slice(0, 100) || 'all'
        : user.defaultCollection;

    const nextFolderStructure =
      folderStructure !== undefined
        ? normalizeFolderStructure(folderStructure)
        : user.folderStructure;
    const nextNamingPattern =
      namingPattern !== undefined
        ? normalizeNamingPattern(namingPattern)
        : user.namingPattern;

    let nextLibraryProxyUrl = user.libraryProxyUrl || '';
    if (revertLibraryProxy) {
      nextLibraryProxyUrl = '';
    } else if (libraryProxyUrl !== undefined) {
      try {
        nextLibraryProxyUrl = normalizeValidatedProxyUrl(libraryProxyUrl);
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Invalid library proxy URL',
        });
        return;
      }
    }

    db.prepare(
      `UPDATE users
       SET username = ?, display_name = ?, email = ?, avatar_id = ?,
           default_citation_template_id = ?, default_collection = ?,
           folder_structure = ?, naming_pattern = ?, library_proxy_url = ?
       WHERE id = ?`
    ).run(
      nextUsername,
      nextDisplay,
      nextEmail,
      nextAvatarId,
      nextCitationTemplateId,
      nextDefaultCollection,
      nextFolderStructure,
      nextNamingPattern,
      nextLibraryProxyUrl,
      user.id
    );

    let movedCount = 0;
    if (nextUsername !== user.username) {
      movedCount += renameOwnerLibraryFiles(user.id, user.username, nextUsername);
    }
    if (reorganizeExisting) {
      movedCount += reorganizeLibraryOnDisk(user.id);
    }

    const updatedRow = db
      .prepare(`SELECT ${USER_PUBLIC_COLUMNS} FROM users WHERE id = ?`)
      .get(user.id) as RawUserRow;

    res.json({
      ...mapUserRowToPublic(updatedRow),
      ...(reorganizeExisting || nextUsername !== user.username ? { movedCount } : {}),
    });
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

  router.get('/auth/gemini-key', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    res.json({
      geminiConfigured: Boolean(user.geminiConfigured),
      geminiKeyHint: user.geminiKeyHint || '',
    });
  });

  router.put('/auth/gemini-key', requireAuth, (req: AuthenticatedRequest, res) => {
    const { apiKey } = req.body as { apiKey?: string };
    const clean = typeof apiKey === 'string' ? apiKey.trim() : '';
    if (!clean || clean.length < 16 || clean.length > 256) {
      res.status(400).json({ error: 'Please enter a valid personal Gemini API key' });
      return;
    }
    try {
      const updated = setUserGeminiApiKey(req.user!.id, clean);
      res.json(updated);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Could not store Gemini API key',
      });
    }
  });

  router.delete('/auth/gemini-key', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json(clearUserGeminiApiKey(req.user!.id));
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
        `SELECT ${USER_PUBLIC_COLUMNS}, recovery_code_hash
         FROM users
         WHERE username = ? COLLATE NOCASE OR (email != '' AND email = ? COLLATE NOCASE)`
      )
      .get(cleanIdentifier, cleanIdentifier) as
      | (RawUserRow & { recovery_code_hash: string | null })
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
    const user: UserPublic = mapUserRowToPublic(row);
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
        `SELECT ${USER_PUBLIC_COLUMNS}
         FROM users
         WHERE is_active = 1
         ORDER BY display_name COLLATE NOCASE ASC`
      )
      .all() as RawUserRow[];

    res.json(rows.map((r) => mapUserRowToPublic(r)));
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
        `SELECT ${userPublicColumns('u')},
                (SELECT COUNT(*) FROM papers p WHERE p.owner_id = u.id AND p.deleted_at IS NULL) AS paper_count
         FROM users u
         ORDER BY u.created_at ASC`
      )
      .all() as RawUserRow[];

    res.json(rows.map((r) => mapUserRowToPublic(r)));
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
    const assignedRole: UserRole =
      role === 'admin' ? 'admin' : role === 'supervisor' ? 'supervisor' : 'member';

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
      user: mapUserRowToPublic({
        id,
        username: cleanUsername,
        display_name: cleanDisplay,
        email: cleanEmail,
        role: assignedRole,
        is_active: 1,
        avatar_id: 'atom',
        default_citation_template_id: 'builtin-apa',
        default_collection: 'all',
        folder_structure: 'flat_author_year_title',
        naming_pattern: 'author_year_title',
        created_at: now,
        paper_count: 0,
      }),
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
      .prepare(`SELECT ${USER_PUBLIC_COLUMNS} FROM users WHERE id = ?`)
      .get(id) as RawUserRow | undefined;

    if (!existing) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const nextRole: UserRole =
      role === 'admin' || role === 'supervisor' || role === 'member' ? role : existing.role;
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

    const updated = db
      .prepare(`SELECT ${USER_PUBLIC_COLUMNS} FROM users WHERE id = ?`)
      .get(id) as RawUserRow;

    res.json(mapUserRowToPublic(updated));
  });

  router.delete('/users/:id', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const { id } = req.params;
    if (id === req.user!.id) {
      res.status(400).json({ error: 'Cannot delete your own active admin account' });
      return;
    }
    const existing = db.prepare('SELECT id, username, role FROM users WHERE id = ?').get(id) as
      | { id: string; username: string; role: UserRole }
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
    // Reassign deleted user's papers to the acting admin and move into their subfolder
    db.prepare('UPDATE papers SET owner_id = ? WHERE owner_id = ?').run(req.user!.id, id);
    renameOwnerLibraryFiles(req.user!.id, existing.username, req.user!.username);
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
    const readStatus = typeof req.query.readStatus === 'string' ? req.query.readStatus : 'all';
    const needsReviewParam = typeof req.query.needsReview === 'string' ? req.query.needsReview : 'all';
    const minRatingParam = typeof req.query.minRating === 'string' ? req.query.minRating.trim() : '';
    const sort = typeof req.query.sort === 'string' ? req.query.sort : 'addedAt';

    const whereClauses: string[] = ['p.deleted_at IS NULL'];
    const params: unknown[] = [];

    // Strict per-user access control boundary (even admins only see their own or shared non-dismissed papers)
    whereClauses.push(
      `(p.owner_id = ?
        OR (
          NOT EXISTS (SELECT 1 FROM paper_dismissals pd WHERE pd.paper_id = p.id AND pd.user_id = ?)
          AND (
            p.visibility = 'shared_all'
            OR EXISTS (SELECT 1 FROM paper_shares ps WHERE ps.paper_id = p.id AND ps.user_id = ?)
            OR EXISTS (
              SELECT 1 FROM comment_mentions cm
              JOIN comments c ON c.id = cm.comment_id
              WHERE c.paper_id = p.id AND cm.mentioned_user_id = ?
            )
            OR EXISTS (
              SELECT 1 FROM groups grp
              WHERE grp.reading_now_paper_id = p.id
                AND (
                  grp.is_all_members = 1
                  OR EXISTS (SELECT 1 FROM group_members gm WHERE gm.group_id = grp.id AND gm.user_id = ?)
                )
            )
          )
        ))`
    );
    params.push(user.id, user.id, user.id, user.id, user.id);

    if (scope === 'mine') {
      whereClauses.push('p.owner_id = ?');
      params.push(user.id);
    } else if (scope === 'shared') {
      whereClauses.push(
        `(p.owner_id != ? AND (
          p.visibility = 'shared_all'
          OR EXISTS (SELECT 1 FROM paper_shares ps WHERE ps.paper_id = p.id AND ps.user_id = ?)
          OR EXISTS (
            SELECT 1 FROM groups grp
            WHERE grp.reading_now_paper_id = p.id
              AND (
                grp.is_all_members = 1
                OR EXISTS (SELECT 1 FROM group_members gm WHERE gm.group_id = grp.id AND gm.user_id = ?)
              )
          )
        ))`
      );
      params.push(user.id, user.id, user.id);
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
    } else if (scope === 'read') {
      whereClauses.push(
        'EXISTS (SELECT 1 FROM paper_reads pr_f WHERE pr_f.paper_id = p.id AND pr_f.user_id = ?)'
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

    if (readStatus === 'read') {
      whereClauses.push(
        'EXISTS (SELECT 1 FROM paper_reads pr_rs WHERE pr_rs.paper_id = p.id AND pr_rs.user_id = ?)'
      );
      params.push(user.id);
    } else if (readStatus === 'unread') {
      whereClauses.push(
        'NOT EXISTS (SELECT 1 FROM paper_reads pr_rs WHERE pr_rs.paper_id = p.id AND pr_rs.user_id = ?)'
      );
      params.push(user.id);
    }

    if (needsReviewParam === 'true') {
      whereClauses.push('p.needs_review = 1');
    } else if (needsReviewParam === 'false') {
      whereClauses.push('p.needs_review = 0');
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

    let hydrated = rows.map((r) => hydratePaper(r, user));

    if (minRatingParam === 'unrated') {
      hydrated = hydrated.filter((p) => p.ratingSummary.count === 0);
    } else if (['1', '2', '3', '4', '5'].includes(minRatingParam)) {
      const threshold = Number(minRatingParam);
      hydrated = hydrated.filter(
        (p) => p.ratingSummary.avgOverall !== null && p.ratingSummary.avgOverall >= threshold
      );
    }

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
    const accessCondition = `(
      p.deleted_at IS NULL
      AND (
        p.owner_id = ?
        OR (
          NOT EXISTS (SELECT 1 FROM paper_dismissals pd WHERE pd.paper_id = p.id AND pd.user_id = ?)
          AND (
            p.visibility = 'shared_all'
            OR EXISTS (SELECT 1 FROM paper_shares ps WHERE ps.paper_id = p.id AND ps.user_id = ?)
            OR EXISTS (
              SELECT 1 FROM comment_mentions cm
              JOIN comments c ON c.id = cm.comment_id
              WHERE c.paper_id = p.id AND cm.mentioned_user_id = ?
            )
            OR EXISTS (
              SELECT 1 FROM groups grp
              WHERE grp.reading_now_paper_id = p.id
                AND (
                  grp.is_all_members = 1
                  OR EXISTS (SELECT 1 FROM group_members gm WHERE gm.group_id = grp.id AND gm.user_id = ?)
                )
            )
          )
        )
      )
    )`;
    const accessParams = [user.id, user.id, user.id, user.id, user.id];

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

    const groupReadingSet = new Set(
      (
        db
          .prepare(
            `SELECT DISTINCT reading_now_paper_id AS paper_id
             FROM groups g
             WHERE g.reading_now_paper_id IS NOT NULL
               AND (
                 g.is_all_members = 1
                 OR EXISTS (SELECT 1 FROM group_members gm WHERE gm.group_id = g.id AND gm.user_id = ?)
               )`
          )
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

    const readSet = new Set(
      (
        db
          .prepare('SELECT paper_id FROM paper_reads WHERE user_id = ?')
          .all(user.id) as Array<{ paper_id: string }>
      ).map((r) => r.paper_id)
    );

    const binCountRow = db
      .prepare('SELECT COUNT(*) AS c FROM papers WHERE owner_id = ? AND deleted_at IS NOT NULL')
      .get(user.id) as { c: number };

    const yearCounts = new Map<number, number>();
    const folderCounts = new Map<string, number>();
    let mineCount = 0;
    let sharedCount = 0;
    let mentionsCount = 0;
    let reviewCount = 0;
    let favouritesCount = 0;
    let readCount = 0;

    for (const p of accessible) {
      if (p.owner_id === user.id) mineCount++;
      if (
        p.owner_id !== user.id &&
        (p.visibility === 'shared_all' || shareSet.has(p.id) || groupReadingSet.has(p.id))
      ) {
        sharedCount++;
      }
      if (mentionSet.has(p.id)) mentionsCount++;
      if (p.needs_review) reviewCount++;
      if (favSet.has(p.id)) favouritesCount++;
      if (readSet.has(p.id)) readCount++;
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
    const tagList: TagItem[] = [];
    if (accessibleIds.length > 0) {
      const placeholders = accessibleIds.map(() => '?').join(',');
      const tagRows = db
        .prepare(
          `SELECT t.id, t.name, t.bg_color, t.text_color, COUNT(*) AS cnt
           FROM paper_tags pt
           JOIN tags t ON t.id = pt.tag_id
           WHERE pt.paper_id IN (${placeholders})
           GROUP BY t.id
           ORDER BY t.name COLLATE NOCASE ASC`
        )
        .all(...accessibleIds) as Array<{
        id: string;
        name: string;
        bg_color: string;
        text_color: string;
        cnt: number;
      }>;
      for (const tr of tagRows) {
        tagList.push({
          id: tr.id,
          name: tr.name,
          bgColor: tr.bg_color || '#f1f5f9',
          textColor: tr.text_color || '#334155',
          count: tr.cnt,
        });
      }
    }

    res.json({
      counts: {
        all: accessible.length,
        favourites: favouritesCount,
        read: readCount,
        mine: mineCount,
        shared: sharedCount,
        mentions: mentionsCount,
        review: reviewCount,
        bin: binCountRow.c,
      },
      years: Array.from(yearCounts.entries())
        .sort((a, b) => b[0] - a[0])
        .map(([year, count]) => ({ year, count })),
      tags: tagList,
      folders: Array.from(folderCounts.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([name, count]) => ({ name, count })),
    });
  });

  // ---------------- BIN (30-DAY SOFT DELETE & RESTORE) ----------------
  router.get('/papers/bin', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    purgeExpiredBinPapers(30);

    const rows = db
      .prepare(
        `SELECT p.*, u.username AS owner_username, u.display_name AS owner_display_name
         FROM papers p
         JOIN users u ON u.id = p.owner_id
         WHERE p.owner_id = ? AND p.deleted_at IS NOT NULL
         ORDER BY p.deleted_at DESC`
      )
      .all(user.id) as RawPaperRow[];

    const nowMs = Date.now();
    const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;

    const binRecords: BinPaperRecord[] = rows.map((row) => {
      const deletedAt = row.deleted_at || new Date().toISOString();
      const expiresAtMs = new Date(deletedAt).getTime() + thirtyDaysMs;
      const daysRemaining = Math.max(0, Math.ceil((expiresAtMs - nowMs) / (24 * 60 * 60 * 1000)));
      return {
        ...hydratePaper(row, user, { bypassAccess: true }),
        deletedAt,
        daysRemaining,
      };
    });

    res.json(binRecords);
  });

  router.delete('/papers/bin', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const rows = db
      .prepare('SELECT id, file_path FROM papers WHERE owner_id = ? AND deleted_at IS NOT NULL')
      .all(user.id) as Array<{ id: string; file_path: string }>;

    const deleteStmt = db.prepare('DELETE FROM papers WHERE id = ? AND owner_id = ?');
    let deletedCount = 0;
    for (const r of rows) {
      try {
        const absPath = resolveInside(LIBRARY_DIR, r.file_path);
        if (fs.existsSync(absPath)) {
          fs.unlinkSync(absPath);
          cleanupEmptyParentDirs(absPath);
        }
      } catch {
        // Ignore missing file on disk
      }
      deleteStmt.run(r.id, user.id);
      deletedCount++;
    }

    res.json({ ok: true, deletedCount });
  });

  router.post('/papers/batch/delete', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const { paperIds } = req.body as { paperIds?: string[] };
    if (!Array.isArray(paperIds) || paperIds.length === 0) {
      res.status(400).json({ error: 'Select at least one paper' });
      return;
    }
    const cleanIds = Array.from(
      new Set(paperIds.filter((id): id is string => typeof id === 'string' && id.length > 0))
    ).slice(0, 200);

    const now = new Date().toISOString();
    const softDeleteStmt = db.prepare(
      'UPDATE papers SET deleted_at = ?, updated_at = ? WHERE id = ? AND owner_id = ? AND deleted_at IS NULL'
    );

    let deletedCount = 0;
    let skippedCount = 0;
    db.transaction(() => {
      for (const id of cleanIds) {
        const result = softDeleteStmt.run(now, now, id, user.id);
        if (result.changes > 0) {
          deletedCount++;
        } else {
          skippedCount++;
        }
      }
    })();

    res.json({ deletedCount, skippedCount });
  });

  router.post('/papers/batch/restore', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const { paperIds } = req.body as { paperIds?: string[] };
    if (!Array.isArray(paperIds) || paperIds.length === 0) {
      res.status(400).json({ error: 'Select at least one paper' });
      return;
    }
    const cleanIds = Array.from(
      new Set(paperIds.filter((id): id is string => typeof id === 'string' && id.length > 0))
    ).slice(0, 200);

    const now = new Date().toISOString();
    const selectBin = db.prepare(
      'SELECT id, file_hash FROM papers WHERE id = ? AND owner_id = ? AND deleted_at IS NOT NULL'
    );
    const checkConflict = db.prepare(
      'SELECT id FROM papers WHERE owner_id = ? AND file_hash = ? AND deleted_at IS NULL AND id != ?'
    );
    const restoreStmt = db.prepare(
      'UPDATE papers SET deleted_at = NULL, updated_at = ? WHERE id = ? AND owner_id = ?'
    );

    let restoredCount = 0;
    let skippedConflict = 0;
    db.transaction(() => {
      for (const id of cleanIds) {
        const row = selectBin.get(id, user.id) as { id: string; file_hash: string } | undefined;
        if (!row) continue;
        const dup = checkConflict.get(user.id, row.file_hash, id);
        if (dup) {
          skippedConflict++;
          continue;
        }
        restoreStmt.run(now, id, user.id);
        restoredCount++;
      }
    })();

    res.json({ restoredCount, skippedConflict });
  });

  router.post('/papers/:id/restore', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const paperId = String(req.params.id);
    const existing = db
      .prepare('SELECT id, owner_id, file_hash, deleted_at FROM papers WHERE id = ?')
      .get(paperId) as
      | { id: string; owner_id: string; file_hash: string; deleted_at: string | null }
      | undefined;

    if (!existing || existing.owner_id !== user.id) {
      res.status(404).json({ error: 'Paper not found in your Bin' });
      return;
    }
    if (!existing.deleted_at) {
      res.status(400).json({ error: 'Paper is not in the Bin' });
      return;
    }

    const activeConflict = db
      .prepare(
        'SELECT id, title FROM papers WHERE owner_id = ? AND file_hash = ? AND deleted_at IS NULL AND id != ?'
      )
      .get(user.id, existing.file_hash, paperId) as { id: string; title: string } | undefined;
    if (activeConflict) {
      res.status(409).json({
        error: `Cannot restore: "${activeConflict.title}" (same PDF) already exists in your library`,
      });
      return;
    }

    const now = new Date().toISOString();
    db.prepare('UPDATE papers SET deleted_at = NULL, updated_at = ? WHERE id = ?').run(now, paperId);

    const updated = db
      .prepare(
        `SELECT p.*, u.username AS owner_username, u.display_name AS owner_display_name
         FROM papers p
         JOIN users u ON u.id = p.owner_id
         WHERE p.id = ?`
      )
      .get(paperId) as RawPaperRow;

    res.json({ paper: hydratePaper(updated, user) });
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

  // ---------------- MARK PAPERS AS READ & BADGE PROGRESS ----------------
  router.put('/papers/:id/read', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const paperId = String(req.params.id);
    const access = getPaperAccess(user, paperId);
    if (!access.canRead) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }

    const bodyYear = Number((req.body as { year?: number } | undefined)?.year);
    const currentYear = new Date().getFullYear();
    const readYear =
      Number.isInteger(bodyYear) && bodyYear >= 1990 && bodyYear <= currentYear + 1
        ? bodyYear
        : currentYear;
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO paper_reads (paper_id, user_id, read_at, read_year)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(paper_id, user_id) DO UPDATE SET read_at = excluded.read_at, read_year = excluded.read_year`
    ).run(paperId, user.id, now, readYear);

    const newlyEarnedBadges = syncUserBadges(user.id);
    res.json({ isRead: true, readAt: now, readYear, newlyEarnedBadges });
  });

  router.delete('/papers/:id/read', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const paperId = String(req.params.id);
    const access = getPaperAccess(user, paperId);
    if (!access.canRead) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }

    db.prepare('DELETE FROM paper_reads WHERE paper_id = ? AND user_id = ?').run(
      paperId,
      user.id
    );
    syncUserBadges(user.id);
    res.json({ isRead: false, readAt: null });
  });

  router.post('/papers/batch/read', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const { paperIds, read } = req.body as { paperIds?: string[]; read?: boolean };
    if (!Array.isArray(paperIds) || paperIds.length === 0) {
      res.status(400).json({ error: 'Select at least one paper' });
      return;
    }
    const cleanIds = Array.from(
      new Set(paperIds.filter((id): id is string => typeof id === 'string' && id.length > 0))
    ).slice(0, 200);
    const shouldRead = read !== false;
    const now = new Date().toISOString();
    const readYear = new Date().getFullYear();

    const insertRead = db.prepare(
      `INSERT INTO paper_reads (paper_id, user_id, read_at, read_year)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(paper_id, user_id) DO UPDATE SET read_at = excluded.read_at, read_year = excluded.read_year`
    );
    const deleteRead = db.prepare('DELETE FROM paper_reads WHERE paper_id = ? AND user_id = ?');

    let updatedCount = 0;
    db.transaction(() => {
      for (const id of cleanIds) {
        if (!getPaperAccess(user, id).canRead) continue;
        if (shouldRead) {
          insertRead.run(id, user.id, now, readYear);
        } else {
          deleteRead.run(id, user.id);
        }
        updatedCount++;
      }
    })();

    const newlyEarnedBadges = syncUserBadges(user.id);
    res.json({ updatedCount, isRead: shouldRead, newlyEarnedBadges });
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
      .prepare(
        `SELECT p.*, u.username AS owner_username, u.display_name AS owner_display_name
         FROM papers p
         JOIN users u ON u.id = p.owner_id
         WHERE p.id = ? AND p.deleted_at IS NULL`
      )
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

    const canChangeVisibility = existing.owner_id === user.id;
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
    const ownerSettings = getUserOrganizationSettings(existing.owner_id);
    try {
      const currentAbs = resolveInside(LIBRARY_DIR, existing.file_path);
      if (fs.existsSync(currentAbs)) {
        nextFilePath = placeFileInLibrary(
          currentAbs,
          { authors: nextAuthors, year: nextYear, title: nextTitle },
          ownerSettings,
          existing.file_path,
          existing.owner_username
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
      db.prepare('DELETE FROM paper_dismissals WHERE paper_id = ?').run(paperId);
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

    const existing = db
      .prepare(
        `SELECT p.*, u.username AS owner_username, u.display_name AS owner_display_name
         FROM papers p
         JOIN users u ON u.id = p.owner_id
         WHERE p.id = ? AND p.deleted_at IS NULL`
      )
      .get(paperId) as RawPaperRow | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Paper not found' });
      return;
    }

    const mode = req.body?.mode === 'gemini' ? 'gemini' : 'primary';
    const settings = getSettings(user.id);
    const ownerSettings = getUserOrganizationSettings(existing.owner_id);
    const userGeminiKey = getUserGeminiApiKey(user.id);

    if (mode === 'gemini' && !userGeminiKey) {
      res.status(400).json({
        error: 'Add your personal Gemini API key in Settings before running AI metadata extraction.',
      });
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
        {
          forceMode: mode,
          geminiApiKey: mode === 'gemini' ? userGeminiKey : null,
        }
      );

      const nextFilePath = placeFileInLibrary(
        currentAbs,
        extracted,
        ownerSettings,
        existing.file_path,
        existing.owner_username
      );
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
    const permanent = req.query.permanent === 'true';
    const existing = db
      .prepare('SELECT id, owner_id, file_path, deleted_at FROM papers WHERE id = ?')
      .get(paperId) as
      | { id: string; owner_id: string; file_path: string; deleted_at: string | null }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Paper not found' });
      return;
    }
    if (existing.owner_id !== user.id) {
      res.status(403).json({ error: 'Only the owner can delete this paper' });
      return;
    }

    if (permanent || existing.deleted_at !== null) {
      try {
        const absPath = resolveInside(LIBRARY_DIR, existing.file_path);
        if (fs.existsSync(absPath)) {
          fs.unlinkSync(absPath);
          cleanupEmptyParentDirs(absPath);
        }
      } catch {
        // Ignore missing file on disk
      }
      db.prepare('DELETE FROM papers WHERE id = ?').run(paperId);
      res.json({ ok: true, permanent: true });
      return;
    }

    const now = new Date().toISOString();
    db.prepare('UPDATE papers SET deleted_at = ?, updated_at = ? WHERE id = ?').run(
      now,
      now,
      paperId
    );
    res.json({ ok: true, binned: true, deletedAt: now });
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
      .prepare('SELECT id, owner_id, title, visibility FROM papers WHERE id = ? AND deleted_at IS NULL')
      .get(paperId) as
      | { id: string; owner_id: string; title: string; visibility: PaperVisibility }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Paper not found' });
      return;
    }
    if (existing.owner_id !== user.id) {
      res.status(403).json({ error: 'Only the owner can manage sharing' });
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
      if (nextVisibility === 'shared_all' && existing.visibility !== 'shared_all') {
        db.prepare('DELETE FROM paper_dismissals WHERE paper_id = ?').run(paperId);
      }
      db.prepare('DELETE FROM paper_shares WHERE paper_id = ?').run(paperId);
      const insertShare = db.prepare(
        `INSERT OR REPLACE INTO paper_shares (paper_id, user_id, permission, shared_by_user_id, created_at)
         VALUES (?, ?, ?, ?, ?)`
      );
      const clearDismissal = db.prepare(
        'DELETE FROM paper_dismissals WHERE paper_id = ? AND user_id = ?'
      );
      const now = new Date().toISOString();
      for (const s of sanitizedShares) {
        const targetUser = db
          .prepare('SELECT id FROM users WHERE id = ? AND is_active = 1')
          .get(s.userId);
        if (!targetUser) continue;
        const perm: SharePermission = s.permission === 'edit' ? 'edit' : 'read';
        insertShare.run(paperId, s.userId, perm, user.id, now);
        clearDismissal.run(paperId, s.userId);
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

  // Remove or dismiss a shared paper from the current user's library
  router.delete('/papers/:id/shares/self', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const paperId = String(req.params.id);
    const paper = db
      .prepare('SELECT id, owner_id FROM papers WHERE id = ? AND deleted_at IS NULL')
      .get(paperId) as { id: string; owner_id: string } | undefined;

    if (!paper) {
      res.status(404).json({ error: 'Paper not found' });
      return;
    }
    if (paper.owner_id === user.id) {
      res.status(400).json({
        error: 'You own this paper. Move it to Bin or adjust its sharing visibility instead.',
      });
      return;
    }

    const now = new Date().toISOString();
    db.transaction(() => {
      db.prepare('DELETE FROM paper_shares WHERE paper_id = ? AND user_id = ?').run(
        paperId,
        user.id
      );
      db.prepare('DELETE FROM paper_favourites WHERE paper_id = ? AND user_id = ?').run(
        paperId,
        user.id
      );
      db.prepare(
        `INSERT OR REPLACE INTO paper_dismissals (paper_id, user_id, dismissed_at)
         VALUES (?, ?, ?)`
      ).run(paperId, user.id, now);
    })();

    res.json({ ok: true });
  });

  router.post('/papers/batch/dismiss', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const { paperIds } = req.body as { paperIds?: string[] };
    if (!Array.isArray(paperIds) || paperIds.length === 0) {
      res.status(400).json({ error: 'Select at least one shared paper' });
      return;
    }
    const cleanIds = Array.from(
      new Set(paperIds.filter((id): id is string => typeof id === 'string' && id.length > 0))
    ).slice(0, 200);

    const findPaper = db.prepare('SELECT id, owner_id FROM papers WHERE id = ? AND deleted_at IS NULL');
    const delShare = db.prepare('DELETE FROM paper_shares WHERE paper_id = ? AND user_id = ?');
    const delFav = db.prepare('DELETE FROM paper_favourites WHERE paper_id = ? AND user_id = ?');
    const insDismiss = db.prepare(
      'INSERT OR REPLACE INTO paper_dismissals (paper_id, user_id, dismissed_at) VALUES (?, ?, ?)'
    );

    const now = new Date().toISOString();
    let dismissedCount = 0;
    let skippedOwnedCount = 0;

    db.transaction(() => {
      for (const id of cleanIds) {
        const row = findPaper.get(id) as { id: string; owner_id: string } | undefined;
        if (!row) continue;
        if (row.owner_id === user.id) {
          skippedOwnedCount++;
          continue;
        }
        delShare.run(id, user.id);
        delFav.run(id, user.id);
        insDismiss.run(id, user.id, now);
        dismissedCount++;
      }
    })();

    res.json({ dismissedCount, skippedOwnedCount });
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
    if (row.user_id !== user.id && row.owner_id !== user.id) {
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
      const clearDismissal = db.prepare(
        'DELETE FROM paper_dismissals WHERE paper_id = ? AND user_id = ?'
      );

      for (const handle of handles) {
        const u = findUser.get(handle) as
          | { id: string; username: string; display_name: string }
          | undefined;
        if (u) {
          insertMention.run(commentId, u.id);
          clearDismissal.run(paperId, u.id);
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
    if (row.author_id !== user.id && row.owner_id !== user.id) {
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

  // ---------------- CITATION TEMPLATES & ZOTERO / LOCAL CSL ----------------
  router.get('/citations/templates', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const rows = db
      .prepare(
        `SELECT id, name, description, format_string AS formatString,
                et_al_threshold AS etAlThreshold, author_style AS authorStyle,
                is_built_in AS isBuiltIn, source_type AS sourceType,
                zotero_style_id AS zoteroStyleId, created_at AS createdAt
         FROM citation_templates
         WHERE is_built_in = 1 OR created_by_user_id = ?
         ORDER BY is_built_in DESC, name COLLATE NOCASE ASC`
      )
      .all(user.id) as Array<
      Omit<CitationTemplate, 'isBuiltIn' | 'sourceType'> & {
        isBuiltIn: number;
        sourceType: string;
      }
    >;

    res.json(
      rows.map((r) => ({
        ...r,
        isBuiltIn: Boolean(r.isBuiltIn),
        sourceType: (r.sourceType || (r.isBuiltIn ? 'builtin' : 'template')) as CitationTemplateSourceType,
        ...(r.zoteroStyleId ? { zoteroStyleId: r.zoteroStyleId } : {}),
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
       (id, name, description, format_string, et_al_threshold, author_style, is_built_in, source_type, created_by_user_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, 'template', ?, ?)`
    ).run(id, name.trim(), (description || '').trim(), formatString, threshold, style, req.user!.id, now);

    res.status(201).json({
      id,
      name: name.trim(),
      description: (description || '').trim(),
      formatString,
      etAlThreshold: threshold,
      authorStyle: style,
      isBuiltIn: false,
      sourceType: 'template',
      createdAt: now,
    } satisfies CitationTemplate);
  });

  router.patch('/citations/templates/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const templateId = String(req.params.id);
    const existing = db
      .prepare('SELECT * FROM citation_templates WHERE id = ?')
      .get(templateId) as
      | {
          id: string;
          is_built_in: number;
          source_type: string;
          created_by_user_id: string | null;
        }
      | undefined;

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

    const isCsl = existing.source_type === 'zotero' || existing.source_type === 'upload';
    if (!name?.trim() || (!isCsl && !formatString?.trim())) {
      res.status(400).json({ error: 'Template name and format string are required' });
      return;
    }

    if (isCsl) {
      db.prepare('UPDATE citation_templates SET name = ?, description = ? WHERE id = ?').run(
        name.trim(),
        (description || '').trim(),
        templateId
      );
    } else {
      db.prepare(
        `UPDATE citation_templates
         SET name = ?, description = ?, format_string = ?, et_al_threshold = ?, author_style = ?
         WHERE id = ?`
      ).run(
        name.trim(),
        (description || '').trim(),
        formatString!,
        typeof etAlThreshold === 'number' && etAlThreshold >= 1 ? Math.floor(etAlThreshold) : 3,
        authorStyle || 'custom',
        templateId
      );
    }

    const updated = db
      .prepare(
        `SELECT id, name, description, format_string AS formatString,
                et_al_threshold AS etAlThreshold, author_style AS authorStyle,
                is_built_in AS isBuiltIn, source_type AS sourceType,
                zotero_style_id AS zoteroStyleId, created_at AS createdAt
         FROM citation_templates WHERE id = ?`
      )
      .get(templateId) as Omit<CitationTemplate, 'isBuiltIn' | 'sourceType'> & {
      isBuiltIn: number;
      sourceType: string;
    };

    res.json({
      ...updated,
      isBuiltIn: Boolean(updated.isBuiltIn),
      sourceType: (updated.sourceType || 'template') as CitationTemplateSourceType,
      ...(updated.zoteroStyleId ? { zoteroStyleId: updated.zoteroStyleId } : {}),
    });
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
    db.transaction(() => {
      db.prepare('DELETE FROM citation_templates WHERE id = ?').run(templateId);
      db.prepare(
        "UPDATE users SET default_citation_template_id = 'builtin-apa' WHERE default_citation_template_id = ?"
      ).run(templateId);
    })();
    res.json({ ok: true });
  });

  router.get('/citations/zotero/search', requireAuth, async (req: AuthenticatedRequest, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    try {
      const styles = await searchZoteroStyles(q);
      res.json({ styles });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to search Zotero style repository',
      });
    }
  });

  router.post('/citations/csl/import-zotero', requireAuth, async (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const { styleId } = req.body as { styleId?: string };
    const cleanId = typeof styleId === 'string' ? styleId.trim() : '';
    if (!cleanId) {
      res.status(400).json({ error: 'Zotero style identifier is required' });
      return;
    }

    const existing = db
      .prepare(
        `SELECT id, name, description, format_string AS formatString,
                et_al_threshold AS etAlThreshold, author_style AS authorStyle,
                is_built_in AS isBuiltIn, source_type AS sourceType,
                zotero_style_id AS zoteroStyleId, created_at AS createdAt
         FROM citation_templates
         WHERE created_by_user_id = ? AND zotero_style_id = ? COLLATE NOCASE
         LIMIT 1`
      )
      .get(user.id, cleanId) as
      | (Omit<CitationTemplate, 'isBuiltIn' | 'sourceType'> & {
          isBuiltIn: number;
          sourceType: string;
        })
      | undefined;

    if (existing) {
      res.json({
        duplicate: true,
        template: {
          ...existing,
          isBuiltIn: false,
          sourceType: (existing.sourceType || 'zotero') as CitationTemplateSourceType,
          ...(existing.zoteroStyleId ? { zoteroStyleId: existing.zoteroStyleId } : {}),
        },
      });
      return;
    }

    try {
      const downloaded = await fetchZoteroCslStyle(cleanId);
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const desc = `Imported from Zotero Style Repository (${downloaded.styleId}.csl)`;

      db.prepare(
        `INSERT INTO citation_templates
         (id, name, description, format_string, et_al_threshold, author_style, is_built_in, source_type, csl_xml, zotero_style_id, created_by_user_id, created_at)
         VALUES (?, ?, ?, '[CSL Engine]', 3, 'custom', 0, 'zotero', ?, ?, ?, ?)`
      ).run(id, downloaded.title, desc, downloaded.cslXml, downloaded.styleId, user.id, now);

      res.status(201).json({
        duplicate: false,
        template: {
          id,
          name: downloaded.title,
          description: desc,
          formatString: '[CSL Engine]',
          etAlThreshold: 3,
          authorStyle: 'custom',
          isBuiltIn: false,
          sourceType: 'zotero',
          zoteroStyleId: downloaded.styleId,
          createdAt: now,
        } satisfies CitationTemplate,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to import Zotero CSL style',
      });
    }
  });

  router.post('/citations/csl/upload', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const { name, description, cslXml } = req.body as {
      name?: string;
      description?: string;
      cslXml?: string;
    };

    if (typeof cslXml !== 'string' || !cslXml.trim()) {
      res.status(400).json({ error: 'CSL XML content is required' });
      return;
    }

    try {
      const inspected = validateAndInspectCslXml(cslXml);
      const finalName =
        (typeof name === 'string' && name.trim()) ||
        inspected.title ||
        inspected.styleId ||
        'Custom CSL Style';
      const finalDesc =
        (typeof description === 'string' && description.trim()) ||
        'Uploaded local Citation Style Language (.csl) style';
      const id = crypto.randomUUID();
      const now = new Date().toISOString();

      db.prepare(
        `INSERT INTO citation_templates
         (id, name, description, format_string, et_al_threshold, author_style, is_built_in, source_type, csl_xml, zotero_style_id, created_by_user_id, created_at)
         VALUES (?, ?, ?, '[CSL Engine]', 3, 'custom', 0, 'upload', ?, ?, ?, ?)`
      ).run(id, finalName.slice(0, 120), finalDesc.slice(0, 300), cslXml.trim(), inspected.styleId, user.id, now);

      res.status(201).json({
        id,
        name: finalName.slice(0, 120),
        description: finalDesc.slice(0, 300),
        formatString: '[CSL Engine]',
        etAlThreshold: 3,
        authorStyle: 'custom',
        isBuiltIn: false,
        sourceType: 'upload',
        ...(inspected.styleId ? { zoteroStyleId: inspected.styleId } : {}),
        createdAt: now,
      } satisfies CitationTemplate);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Invalid .csl XML file',
      });
    }
  });

  router.post('/citations/format', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const { templateId, items } = req.body as {
      templateId?: string;
      items?: CitationSource[];
    };

    if (!templateId || !Array.isArray(items)) {
      res.status(400).json({ error: 'templateId and items array are required' });
      return;
    }

    const tpl = db
      .prepare(
        `SELECT id, source_type, csl_xml
         FROM citation_templates
         WHERE id = ? AND (is_built_in = 1 OR created_by_user_id = ?)`
      )
      .get(templateId, user.id) as
      | { id: string; source_type: string; csl_xml: string }
      | undefined;

    if (!tpl) {
      res.status(404).json({ error: 'Citation style not found' });
      return;
    }

    if (
      (tpl.source_type !== 'zotero' && tpl.source_type !== 'upload') ||
      !tpl.csl_xml.trim()
    ) {
      res.status(400).json({ error: 'Selected template does not contain a CSL stylesheet' });
      return;
    }

    const sanitizedItems: CitationSource[] = items.slice(0, 250).map((it) => ({
      title: typeof it?.title === 'string' ? it.title : 'Untitled Document',
      authors: Array.isArray(it?.authors)
        ? it.authors.map((a) => ({
            first: typeof a?.first === 'string' ? a.first : '',
            last: typeof a?.last === 'string' ? a.last : '',
          }))
        : [],
      year: typeof it?.year === 'number' && !Number.isNaN(it.year) ? it.year : null,
      venue: typeof it?.venue === 'string' ? it.venue : '',
      volume: typeof it?.volume === 'string' ? it.volume : '',
      issue: typeof it?.issue === 'string' ? it.issue : '',
      pages: typeof it?.pages === 'string' ? it.pages : '',
      doi: typeof it?.doi === 'string' ? it.doi : '',
    }));

    try {
      const formatted = formatCitationsWithCsl(tpl.csl_xml, sanitizedItems);
      res.json({ formatted });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to format citations with CSL engine',
      });
    }
  });

  // ---------------- SETTINGS ----------------
  router.get('/settings', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json(getSettings(req.user!.id));
  });

  router.patch('/settings', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const {
      folderStructure,
      namingPattern,
      enableCrossref,
      enableGeminiFallback,
      autoWatchInbox,
      defaultLibraryProxyUrl,
      reorganizeExisting,
    } = req.body as {
      folderStructure?: 'year_author_title' | 'author_year_title' | 'flat_author_year_title';
      namingPattern?: 'author_year_title' | 'year_author_title' | 'author_paren_year_title';
      enableCrossref?: boolean;
      enableGeminiFallback?: boolean;
      autoWatchInbox?: boolean;
      defaultLibraryProxyUrl?: string;
      reorganizeExisting?: boolean;
    };

    let validatedDefaultProxy: string | undefined;
    if (defaultLibraryProxyUrl !== undefined) {
      try {
        validatedDefaultProxy = normalizeValidatedProxyUrl(defaultLibraryProxyUrl);
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Invalid default library proxy URL',
        });
        return;
      }
    }

    updateSettings({
      folderStructure,
      namingPattern,
      enableCrossref,
      enableGeminiFallback,
      autoWatchInbox,
      ...(validatedDefaultProxy !== undefined
        ? { defaultLibraryProxyUrl: validatedDefaultProxy }
        : {}),
    });
    const updated = getSettings(req.user!.id);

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
      .prepare('SELECT id, title FROM papers WHERE deleted_at IS NULL ORDER BY added_at DESC LIMIT 100')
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

  router.get('/notifications/preferences', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json(getUserNotificationPreferences(req.user!.id));
  });

  router.patch('/notifications/preferences', requireAuth, (req: AuthenticatedRequest, res) => {
    const body = req.body as Partial<NotificationPreferences>;
    const updated = updateUserNotificationPreferences(req.user!.id, body);
    syncDueMilestoneRemindersForUser(req.user!.id);
    res.json(updated);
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

  // ---------------- SCHOLAR PAPER SEARCH & DIRECT IMPORT ----------------
  const MAX_SCHOLAR_PDF_BYTES = 50 * 1024 * 1024;

  function parseScholarMetadataOverride(raw: unknown): ScholarMetadataOverride | undefined {
    if (!raw || typeof raw !== 'object') return undefined;
    const obj = raw as Record<string, unknown>;
    let authors: Author[] | undefined;
    if (Array.isArray(obj.authors)) {
      authors = obj.authors
        .map((item): Author | null => {
          if (item && typeof item === 'object') {
            const a = item as { first?: unknown; last?: unknown };
            const first = typeof a.first === 'string' ? a.first.trim() : '';
            const last = typeof a.last === 'string' ? a.last.trim() : '';
            return last || first ? { first, last } : null;
          }
          if (typeof item === 'string') {
            const clean = item.replace(/\s+/g, ' ').trim();
            if (!clean) return null;
            if (clean.includes(',')) {
              const [last, first] = clean.split(',').map((s) => s.trim());
              return last ? { first: first || '', last } : null;
            }
            const parts = clean.split(' ').filter(Boolean);
            if (parts.length === 1) return { first: '', last: parts[0] };
            return { first: parts.slice(0, -1).join(' '), last: parts[parts.length - 1] };
          }
          return null;
        })
        .filter((a): a is Author => Boolean(a));
    }
    const yearNum =
      typeof obj.year === 'number' && Number.isFinite(obj.year) ? Math.round(obj.year) : null;
    return {
      title: typeof obj.title === 'string' ? obj.title : undefined,
      authors,
      year: yearNum,
      venue: typeof obj.venue === 'string' ? obj.venue : undefined,
      volume: typeof obj.volume === 'string' ? obj.volume : undefined,
      issue: typeof obj.issue === 'string' ? obj.issue : undefined,
      pages: typeof obj.pages === 'string' ? obj.pages : undefined,
      doi: typeof obj.doi === 'string' ? obj.doi : undefined,
      abstract: typeof obj.abstract === 'string' ? obj.abstract : undefined,
    };
  }

  function hasPdfMagicHeader(buf: Buffer): boolean {
    if (buf.length < 5) return false;
    const headerSlice = buf.subarray(0, Math.min(1024, buf.length)).toString('latin1');
    return headerSlice.includes('%PDF-');
  }

  async function downloadVerifiedPublicPdf(rawUrl: string): Promise<Buffer> {
    let currentUrl = (await assertSafePublicUrl(rawUrl)).toString();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 18000);

    try {
      let resp: Response | null = null;
      for (let hop = 0; hop <= 5; hop++) {
        resp = await fetch(currentUrl, {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            Accept: 'application/pdf,application/octet-stream;q=0.9,*/*;q=0.5',
            'User-Agent': 'FolioAcademicLibrary/1.0 (ScholarDirectImport)',
          },
        });

        if (resp.status >= 300 && resp.status < 400) {
          const location = resp.headers.get('location');
          if (!location) {
            throw new Error(`Redirect response (${resp.status}) did not include a target location`);
          }
          const resolvedNext = new URL(location, currentUrl).toString();
          currentUrl = (await assertSafePublicUrl(resolvedNext)).toString();
          continue;
        }
        break;
      }

      if (!resp || !resp.ok) {
        const status = resp?.status || 502;
        if (status === 401 || status === 403) {
          throw new Error(
            'Publisher blocked automated download (institutional access or browser verification required). Open via Library Access / Publisher Site and drop the PDF onto this card.'
          );
        }
        throw new Error(`Download failed (HTTP ${status})`);
      }

      const contentLength = Number(resp.headers.get('content-length') || 0);
      if (contentLength > MAX_SCHOLAR_PDF_BYTES) {
        throw new Error('PDF file exceeds the 50 MB size limit');
      }

      const reader = resp.body?.getReader();
      if (!reader) {
        const arr = Buffer.from(await resp.arrayBuffer());
        if (arr.length > MAX_SCHOLAR_PDF_BYTES) {
          throw new Error('PDF file exceeds the 50 MB size limit');
        }
        if (!hasPdfMagicHeader(arr)) {
          throw new Error(
            'Publisher returned a login or web page instead of a PDF. Open via Library Access / Publisher Site in your browser, then drop the downloaded PDF onto this card.'
          );
        }
        return arr;
      }

      const chunks: Buffer[] = [];
      let total = 0;
      let checkedMagic = false;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.length === 0) continue;
        total += value.length;
        if (total > MAX_SCHOLAR_PDF_BYTES) {
          void reader.cancel();
          throw new Error('PDF file exceeds the 50 MB size limit');
        }
        const chunkBuf = Buffer.from(value);
        chunks.push(chunkBuf);
        if (!checkedMagic && total >= 64) {
          checkedMagic = true;
          const head = Buffer.concat(chunks);
          if (!hasPdfMagicHeader(head)) {
            void reader.cancel();
            throw new Error(
              'Publisher returned a login or web page instead of a PDF. Open via Library Access / Publisher Site in your browser, then drop the downloaded PDF onto this card.'
            );
          }
        }
      }

      const full = Buffer.concat(chunks);
      if (!hasPdfMagicHeader(full)) {
        throw new Error(
          'Publisher returned a login or web page instead of a PDF. Open via Library Access / Publisher Site in your browser, then drop the downloaded PDF onto this card.'
        );
      }
      return full;
    } finally {
      clearTimeout(timer);
    }
  }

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

  router.post('/scholar/import-pdf', requireAuth, async (req: AuthenticatedRequest, res) => {
    const { pdfUrl, alternatePdfUrls, metadata, visibility } = req.body as {
      pdfUrl?: string;
      alternatePdfUrls?: string[];
      metadata?: unknown;
      visibility?: PaperVisibility;
    };

    const candidates = Array.from(
      new Set(
        [pdfUrl, ...(Array.isArray(alternatePdfUrls) ? alternatePdfUrls : [])]
          .filter((u): u is string => typeof u === 'string' && Boolean(u.trim()))
          .map((u) => u.trim())
      )
    );

    if (candidates.length === 0) {
      res.status(400).json({ error: 'No Open Access PDF URL is available for this paper' });
      return;
    }

    const safeVis: PaperVisibility = visibility === 'shared_all' ? 'shared_all' : 'private';
    const override = parseScholarMetadataOverride(metadata);
    const titleSlug = (override?.title || 'scholar_paper')
      .replace(/[^a-zA-Z0-9._-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 72);
    const originalFilename = `${titleSlug || 'scholar_paper'}.pdf`;

    let lastError = 'Could not download PDF';
    for (const candidate of candidates) {
      let tempAbs = '';
      try {
        const pdfBuffer = await downloadVerifiedPublicPdf(candidate);
        fs.mkdirSync(INBOX_DIR, { recursive: true });
        tempAbs = resolveInside(INBOX_DIR, `.scholar_${crypto.randomUUID()}.pdf`);
        fs.writeFileSync(tempAbs, pdfBuffer);
        const result = await ingestPdfFile(
          tempAbs,
          originalFilename,
          req.user!.id,
          safeVis,
          true,
          override
        );
        if (result.status === 'error') {
          res.status(422).json({ error: result.message });
          return;
        }
        res.json({ result });
        return;
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'Download failed';
      } finally {
        if (tempAbs && fs.existsSync(tempAbs)) {
          try {
            fs.unlinkSync(tempAbs);
          } catch {
            // Ignore cleanup failure
          }
        }
      }
    }

    const statusCode = /private|loopback|local|http:\/\/ and https:\/\//i.test(lastError) ? 400 : 422;
    res.status(statusCode).json({ error: lastError });
  });

  router.post(
    '/scholar/upload-pdf',
    requireAuth,
    upload.single('file'),
    async (req: AuthenticatedRequest, res) => {
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Select or drop a PDF file to import' });
        return;
      }

      try {
        const headBuf = Buffer.alloc(1024);
        const fd = fs.openSync(file.path, 'r');
        try {
          const bytesRead = fs.readSync(fd, headBuf, 0, headBuf.length, 0);
          if (!hasPdfMagicHeader(headBuf.subarray(0, bytesRead))) {
            res.status(400).json({ error: 'Selected file is not a valid PDF document' });
            return;
          }
        } finally {
          fs.closeSync(fd);
        }

        let parsedMeta: unknown = undefined;
        if (typeof req.body?.metadata === 'string' && req.body.metadata.trim()) {
          try {
            parsedMeta = JSON.parse(req.body.metadata);
          } catch {
            parsedMeta = undefined;
          }
        }

        const safeVis: PaperVisibility =
          req.body?.visibility === 'shared_all' ? 'shared_all' : 'private';
        const override = parseScholarMetadataOverride(parsedMeta);
        const result = await ingestPdfFile(
          file.path,
          file.originalname,
          req.user!.id,
          safeVis,
          true,
          override
        );

        if (result.status === 'error') {
          res.status(422).json({ error: result.message });
          return;
        }
        res.json({ result });
      } finally {
        if (fs.existsSync(file.path)) {
          try {
            fs.unlinkSync(file.path);
          } catch {
            // Ignore cleanup failure
          }
        }
      }
    }
  );

  // ---------------- TAG MANAGEMENT ----------------
  router.get('/tags', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const rows = db
      .prepare(
        `SELECT t.id, t.name, t.bg_color, t.text_color,
                COUNT(DISTINCT CASE
                  WHEN p.id IS NOT NULL AND p.deleted_at IS NULL AND (
                    p.owner_id = ?
                    OR (
                      NOT EXISTS (SELECT 1 FROM paper_dismissals pd WHERE pd.paper_id = p.id AND pd.user_id = ?)
                      AND (
                        p.visibility = 'shared_all'
                        OR EXISTS (SELECT 1 FROM paper_shares ps WHERE ps.paper_id = p.id AND ps.user_id = ?)
                        OR EXISTS (
                          SELECT 1 FROM comment_mentions cm
                          JOIN comments c ON c.id = cm.comment_id
                          WHERE c.paper_id = p.id AND cm.mentioned_user_id = ?
                        )
                        OR EXISTS (
                          SELECT 1 FROM groups grp
                          WHERE grp.reading_now_paper_id = p.id
                            AND (
                              grp.is_all_members = 1
                              OR EXISTS (SELECT 1 FROM group_members gm WHERE gm.group_id = grp.id AND gm.user_id = ?)
                            )
                        )
                      )
                    )
                  ) THEN p.id
                  ELSE NULL
                END) AS cnt
         FROM tags t
         LEFT JOIN paper_tags pt ON pt.tag_id = t.id
         LEFT JOIN papers p ON p.id = pt.paper_id
         GROUP BY t.id
         HAVING cnt > 0
         ORDER BY t.name COLLATE NOCASE ASC`
      )
      .all(user.id, user.id, user.id, user.id, user.id) as Array<{
      id: string;
      name: string;
      bg_color: string;
      text_color: string;
      cnt: number;
    }>;

    res.json(
      rows.map(
        (r): TagItem => ({
          id: r.id,
          name: r.name,
          bgColor: r.bg_color || '#f1f5f9',
          textColor: r.text_color || '#334155',
          count: r.cnt,
        })
      )
    );
  });

  router.patch('/tags/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const tagId = String(req.params.id);
    const existing = db
      .prepare('SELECT id, name, bg_color, text_color FROM tags WHERE id = ?')
      .get(tagId) as
      | { id: string; name: string; bg_color: string; text_color: string }
      | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Tag not found' });
      return;
    }

    // Require user to have access to at least one active paper using this tag
    const hasAccess = db
      .prepare(
        `SELECT 1 AS hit
         FROM paper_tags pt
         JOIN papers p ON p.id = pt.paper_id
         WHERE pt.tag_id = ?
           AND p.deleted_at IS NULL
           AND (
             p.owner_id = ?
             OR (
               NOT EXISTS (SELECT 1 FROM paper_dismissals pd WHERE pd.paper_id = p.id AND pd.user_id = ?)
               AND (
                 p.visibility = 'shared_all'
                 OR EXISTS (SELECT 1 FROM paper_shares ps WHERE ps.paper_id = p.id AND ps.user_id = ?)
                 OR EXISTS (
                   SELECT 1 FROM comment_mentions cm
                   JOIN comments c ON c.id = cm.comment_id
                   WHERE c.paper_id = p.id AND cm.mentioned_user_id = ?
                 )
                 OR EXISTS (
                   SELECT 1 FROM groups grp
                   WHERE grp.reading_now_paper_id = p.id
                     AND (
                       grp.is_all_members = 1
                       OR EXISTS (SELECT 1 FROM group_members gm WHERE gm.group_id = grp.id AND gm.user_id = ?)
                     )
                 )
               )
             )
           )
         LIMIT 1`
      )
      .get(tagId, user.id, user.id, user.id, user.id, user.id);

    if (!hasAccess) {
      res.status(403).json({ error: 'Permission denied for this tag' });
      return;
    }

    const { name, bgColor, textColor } = req.body as {
      name?: string;
      bgColor?: string;
      textColor?: string;
    };

    const hexRegex = /^#[0-9a-fA-F]{6}$/;
    const nextName = name !== undefined ? name.trim() : existing.name;
    if (!nextName || nextName.length > 48) {
      res.status(400).json({ error: 'Tag name must be 1–48 characters' });
      return;
    }
    if (nextName.toLowerCase() !== existing.name.toLowerCase()) {
      const conflict = db
        .prepare('SELECT id FROM tags WHERE name = ? COLLATE NOCASE AND id != ?')
        .get(nextName, tagId);
      if (conflict) {
        res.status(409).json({ error: 'Another tag already uses that name' });
        return;
      }
    }

    const nextBg = bgColor !== undefined ? bgColor.trim() : existing.bg_color;
    const nextText = textColor !== undefined ? textColor.trim() : existing.text_color;
    if (!hexRegex.test(nextBg) || !hexRegex.test(nextText)) {
      res.status(400).json({ error: 'Label and text colours must be valid 6-digit hex colours' });
      return;
    }

    db.prepare('UPDATE tags SET name = ?, bg_color = ?, text_color = ? WHERE id = ?').run(
      nextName,
      nextBg,
      nextText,
      tagId
    );

    res.json({
      id: tagId,
      name: nextName,
      bgColor: nextBg,
      textColor: nextText,
    } satisfies TagItem);
  });

  // ---------------- MESSAGING BOARD ----------------
  router.get('/messages', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const rows = db
      .prepare(
        `SELECT m.id, m.thread_id, m.sender_id,
                su.username AS sender_username, su.display_name AS sender_display_name, su.avatar_id AS sender_avatar_id,
                m.recipient_id,
                ru.username AS recipient_username, ru.display_name AS recipient_display_name, ru.avatar_id AS recipient_avatar_id,
                m.subject, m.body, m.is_read, m.created_at, m.read_at
         FROM messages m
         JOIN users su ON su.id = m.sender_id
         JOIN users ru ON ru.id = m.recipient_id
         WHERE (m.recipient_id = ? AND m.deleted_by_recipient = 0)
            OR (m.sender_id = ? AND m.deleted_by_sender = 0)
         ORDER BY m.created_at DESC
         LIMIT 250`
      )
      .all(user.id, user.id) as Array<{
      id: string;
      thread_id: string;
      sender_id: string;
      sender_username: string;
      sender_display_name: string;
      sender_avatar_id: string;
      recipient_id: string;
      recipient_username: string;
      recipient_display_name: string;
      recipient_avatar_id: string;
      subject: string;
      body: string;
      is_read: number;
      created_at: string;
      read_at: string | null;
    }>;

    const unreadRow = db
      .prepare(
        `SELECT COUNT(*) AS c
         FROM messages
         WHERE recipient_id = ? AND deleted_by_recipient = 0 AND is_read = 0`
      )
      .get(user.id) as { c: number };

    const messages: UserMessage[] = rows.map((r) => ({
      id: r.id,
      threadId: r.thread_id,
      senderId: r.sender_id,
      senderUsername: r.sender_username,
      senderDisplayName: r.sender_display_name,
      senderAvatarId: r.sender_avatar_id as AcademicAvatarId,
      recipientId: r.recipient_id,
      recipientUsername: r.recipient_username,
      recipientDisplayName: r.recipient_display_name,
      recipientAvatarId: r.recipient_avatar_id as AcademicAvatarId,
      subject: r.subject,
      body: r.body,
      isRead: Boolean(r.is_read),
      createdAt: r.created_at,
      readAt: r.read_at,
    }));

    res.json({ messages, unreadCount: unreadRow.c });
  });

  router.post('/messages', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const { recipients, subject, body } = req.body as {
      recipients?: string[];
      subject?: string;
      body?: string;
    };

    const cleanBody = (body || '').trim();
    const cleanSubject = (subject || '').trim().slice(0, 160);

    if (!Array.isArray(recipients) || recipients.length === 0) {
      res.status(400).json({ error: 'Specify at least one recipient @username' });
      return;
    }
    if (!cleanBody || cleanBody.length > 4000) {
      res.status(400).json({ error: 'Message body is required (max 4,000 characters)' });
      return;
    }

    const handles = Array.from(
      new Set(
        recipients
          .map((r) => (typeof r === 'string' ? r.replace(/^@/, '').trim().toLowerCase() : ''))
          .filter(Boolean)
      )
    ).slice(0, 25);

    if (handles.length === 0) {
      res.status(400).json({ error: 'Specify at least one valid @username' });
      return;
    }

    const findUserStmt = db.prepare(
      'SELECT id, username, display_name, avatar_id FROM users WHERE username = ? COLLATE NOCASE AND is_active = 1'
    );
    const resolvedRecipients: Array<{
      id: string;
      username: string;
      display_name: string;
      avatar_id: string;
    }> = [];
    const unknownHandles: string[] = [];

    for (const handle of handles) {
      const target = findUserStmt.get(handle) as
        | { id: string; username: string; display_name: string; avatar_id: string }
        | undefined;
      if (!target) {
        unknownHandles.push(`@${handle}`);
      } else {
        resolvedRecipients.push(target);
      }
    }

    if (unknownHandles.length > 0) {
      res.status(400).json({
        error: `Unknown or inactive user(s): ${unknownHandles.join(', ')}`,
      });
      return;
    }

    const threadId = crypto.randomUUID();
    const now = new Date().toISOString();
    const insertMsg = db.prepare(
      `INSERT INTO messages (
         id, thread_id, sender_id, recipient_id, subject, body,
         is_read, deleted_by_sender, deleted_by_recipient, created_at, read_at
       ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, ?, NULL)`
    );

    const sent: UserMessage[] = [];
    db.transaction(() => {
      for (const recipient of resolvedRecipients) {
        const msgId = crypto.randomUUID();
        insertMsg.run(msgId, threadId, user.id, recipient.id, cleanSubject, cleanBody, now);
        sent.push({
          id: msgId,
          threadId,
          senderId: user.id,
          senderUsername: user.username,
          senderDisplayName: user.displayName,
          senderAvatarId: user.avatarId,
          recipientId: recipient.id,
          recipientUsername: recipient.username,
          recipientDisplayName: recipient.display_name,
          recipientAvatarId: recipient.avatar_id as AcademicAvatarId,
          subject: cleanSubject,
          body: cleanBody,
          isRead: false,
          createdAt: now,
          readAt: null,
        });
      }
    })();

    res.status(201).json({ sent });
  });

  router.patch('/messages/:id/read', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const msgId = String(req.params.id);
    const { isRead } = req.body as { isRead?: boolean };
    const nextRead = isRead !== false;
    const now = new Date().toISOString();

    const row = db
      .prepare('SELECT id, recipient_id, deleted_by_recipient FROM messages WHERE id = ?')
      .get(msgId) as
      | { id: string; recipient_id: string; deleted_by_recipient: number }
      | undefined;

    if (!row || row.deleted_by_recipient || row.recipient_id !== user.id) {
      res.status(404).json({ error: 'Received message not found' });
      return;
    }

    db.prepare('UPDATE messages SET is_read = ?, read_at = ? WHERE id = ?').run(
      nextRead ? 1 : 0,
      nextRead ? now : null,
      msgId
    );

    res.json({ ok: true, id: msgId, isRead: nextRead, readAt: nextRead ? now : null });
  });

  router.delete('/messages/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const msgId = String(req.params.id);
    const box = req.query.box === 'sent' ? 'sent' : req.query.box === 'inbox' ? 'inbox' : 'auto';

    const row = db
      .prepare(
        `SELECT id, sender_id, recipient_id, deleted_by_sender, deleted_by_recipient
         FROM messages
         WHERE id = ?`
      )
      .get(msgId) as
      | {
          id: string;
          sender_id: string;
          recipient_id: string;
          deleted_by_sender: number;
          deleted_by_recipient: number;
        }
      | undefined;

    if (!row) {
      res.status(404).json({ error: 'Message not found' });
      return;
    }

    const isSender = row.sender_id === user.id;
    const isRecipient = row.recipient_id === user.id;
    if (!isSender && !isRecipient) {
      res.status(403).json({ error: 'Permission denied' });
      return;
    }

    let nextDeletedSender = row.deleted_by_sender;
    let nextDeletedRecipient = row.deleted_by_recipient;

    if (box === 'sent' && isSender) {
      nextDeletedSender = 1;
    } else if (box === 'inbox' && isRecipient) {
      nextDeletedRecipient = 1;
    } else {
      if (isSender) nextDeletedSender = 1;
      if (isRecipient) nextDeletedRecipient = 1;
    }

    if (nextDeletedSender === 1 && nextDeletedRecipient === 1) {
      db.prepare('DELETE FROM messages WHERE id = ?').run(msgId);
    } else {
      db.prepare(
        'UPDATE messages SET deleted_by_sender = ?, deleted_by_recipient = ? WHERE id = ?'
      ).run(nextDeletedSender, nextDeletedRecipient, msgId);
    }

    res.json({ ok: true });
  });

  // ---------------- GROUP MESSAGE BOARDS & READING NOW ----------------
  interface RawGroupRow {
    id: string;
    name: string;
    description: string;
    is_all_members: number;
    created_by_user_id: string | null;
    reading_now_paper_id: string | null;
    reading_now_note: string;
    reading_now_set_by_user_id: string | null;
    reading_now_set_at: string | null;
    created_at: string;
    updated_at: string;
  }

  function getGroupMembership(
    userId: string,
    groupId: string
  ): { group: RawGroupRow; allowed: boolean; isGroupAdmin: boolean } | null {
    const group = db
      .prepare('SELECT * FROM groups WHERE id = ?')
      .get(groupId) as RawGroupRow | undefined;
    if (!group) return null;
    if (group.is_all_members === 1) {
      return { group, allowed: true, isGroupAdmin: false };
    }
    const member = db
      .prepare('SELECT role FROM group_members WHERE group_id = ? AND user_id = ?')
      .get(groupId, userId) as { role: 'admin' | 'member' } | undefined;
    if (!member) {
      return { group, allowed: false, isGroupAdmin: false };
    }
    return {
      group,
      allowed: true,
      isGroupAdmin: member.role === 'admin' || group.created_by_user_id === userId,
    };
  }

  function hydrateGroupBoard(group: RawGroupRow, currentUser: UserPublic): GroupBoard {
    const members: GroupMemberSummary[] =
      group.is_all_members === 1
        ? (
            db
              .prepare(
                `SELECT id AS user_id, username, display_name, avatar_id, role, created_at AS added_at
                 FROM users
                 WHERE is_active = 1
                 ORDER BY display_name COLLATE NOCASE ASC`
              )
              .all() as Array<{
              user_id: string;
              username: string;
              display_name: string;
              avatar_id: string;
              role: 'admin' | 'member';
              added_at: string;
            }>
          ).map((r) => ({
            userId: r.user_id,
            username: r.username,
            displayName: r.display_name,
            avatarId: normalizeAvatarId(r.avatar_id),
            role: r.role,
            addedAt: r.added_at,
          }))
        : (
            db
              .prepare(
                `SELECT gm.user_id, u.username, u.display_name, u.avatar_id, gm.role, gm.added_at
                 FROM group_members gm
                 JOIN users u ON u.id = gm.user_id
                 WHERE gm.group_id = ? AND u.is_active = 1
                 ORDER BY gm.role ASC, u.display_name COLLATE NOCASE ASC`
              )
              .all(group.id) as Array<{
              user_id: string;
              username: string;
              display_name: string;
              avatar_id: string;
              role: 'admin' | 'member';
              added_at: string;
            }>
          ).map((r) => ({
            userId: r.user_id,
            username: r.username,
            displayName: r.display_name,
            avatarId: normalizeAvatarId(r.avatar_id),
            role: r.role,
            addedAt: r.added_at,
          }));

    let readingNow: GroupReadingNowPaper | null = null;
    if (group.reading_now_paper_id) {
      const pRow = db
        .prepare(
          `SELECT p.id, p.title, p.authors_json, p.year, p.venue, p.deleted_at,
                  COALESCE(sb.username, 'admin') AS set_by_username,
                  COALESCE(sb.display_name, 'Administrator') AS set_by_display_name
           FROM papers p
           LEFT JOIN users sb ON sb.id = ?
           WHERE p.id = ?`
        )
        .get(group.reading_now_set_by_user_id, group.reading_now_paper_id) as
        | {
            id: string;
            title: string;
            authors_json: string;
            year: number | null;
            venue: string;
            deleted_at: string | null;
            set_by_username: string;
            set_by_display_name: string;
          }
        | undefined;

      if (pRow && pRow.deleted_at === null) {
        let authors: Author[] = [];
        try {
          authors = JSON.parse(pRow.authors_json || '[]') as Author[];
        } catch {
          authors = [];
        }
        const readRow = db
          .prepare('SELECT 1 AS hit FROM paper_reads WHERE paper_id = ? AND user_id = ?')
          .get(pRow.id, currentUser.id) as { hit: number } | undefined;

        readingNow = {
          id: pRow.id,
          title: pRow.title,
          authors,
          year: pRow.year,
          venue: pRow.venue || '',
          note: group.reading_now_note || '',
          setByUsername: pRow.set_by_username,
          setByDisplayName: pRow.set_by_display_name,
          setAt: group.reading_now_set_at || group.updated_at,
          isRead: Boolean(readRow),
        };
      }
    }

    const statsRow = db
      .prepare(
        `SELECT COUNT(*) AS cnt, MAX(created_at) AS last_at
         FROM group_messages
         WHERE group_id = ?`
      )
      .get(group.id) as { cnt: number; last_at: string | null };

    const lastReadRow = db
      .prepare('SELECT last_read_at FROM group_reads WHERE group_id = ? AND user_id = ?')
      .get(group.id, currentUser.id) as { last_read_at: string } | undefined;

    const unreadRow = lastReadRow
      ? (db
          .prepare(
            `SELECT COUNT(*) AS c FROM group_messages
             WHERE group_id = ? AND author_id != ? AND created_at > ?`
          )
          .get(group.id, currentUser.id, lastReadRow.last_read_at) as { c: number })
      : (db
          .prepare('SELECT COUNT(*) AS c FROM group_messages WHERE group_id = ? AND author_id != ?')
          .get(group.id, currentUser.id) as { c: number });

    return {
      id: group.id,
      name: group.name,
      description: group.description || '',
      isAllMembers: Boolean(group.is_all_members),
      createdByUserId: group.created_by_user_id,
      members,
      memberCount: members.length,
      readingNow,
      messageCount: statsRow.cnt,
      lastMessageAt: statsRow.last_at,
      unreadCount: unreadRow.c,
      createdAt: group.created_at,
      updatedAt: group.updated_at,
    };
  }

  function listGroupMessages(groupId: string): GroupMessage[] {
    const rows = db
      .prepare(
        `SELECT gm.id, gm.group_id, gm.author_id, gm.body, gm.is_announcement, gm.created_at,
                u.username AS author_username, u.display_name AS author_display_name,
                u.avatar_id AS author_avatar_id, u.role AS author_role
         FROM group_messages gm
         JOIN users u ON u.id = gm.author_id
         WHERE gm.group_id = ?
         ORDER BY gm.created_at ASC
         LIMIT 250`
      )
      .all(groupId) as Array<{
      id: string;
      group_id: string;
      author_id: string;
      body: string;
      is_announcement: number;
      created_at: string;
      author_username: string;
      author_display_name: string;
      author_avatar_id: string;
      author_role: UserRole;
    }>;

    return rows.map((r) => ({
      id: r.id,
      groupId: r.group_id,
      authorId: r.author_id,
      authorUsername: r.author_username,
      authorDisplayName: r.author_display_name,
      authorAvatarId: normalizeAvatarId(r.author_avatar_id),
      authorRole: r.author_role,
      body: r.body,
      isAnnouncement: Boolean(r.is_announcement),
      createdAt: r.created_at,
    }));
  }

  router.get('/groups', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const rows = db
      .prepare(
        `SELECT * FROM groups g
         WHERE g.is_all_members = 1
            OR EXISTS (SELECT 1 FROM group_members gm WHERE gm.group_id = g.id AND gm.user_id = ?)
         ORDER BY g.is_all_members DESC, g.updated_at DESC, g.created_at ASC`
      )
      .all(user.id) as RawGroupRow[];

    res.json(rows.map((g) => hydrateGroupBoard(g, user)));
  });

  router.post('/groups', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const {
      name,
      description,
      memberIds,
      memberUsernames,
      readingNowPaperId,
      readingNowNote,
    } = req.body as {
      name?: string;
      description?: string;
      memberIds?: string[];
      memberUsernames?: string[];
      readingNowPaperId?: string | null;
      readingNowNote?: string;
    };

    const cleanName = (name || '').trim().slice(0, 80);
    const cleanDesc = (description || '').trim().slice(0, 240);
    if (!cleanName) {
      res.status(400).json({ error: 'Group name is required' });
      return;
    }

    const resolvedMemberIds = new Set<string>([user.id]);
    if (Array.isArray(memberIds)) {
      const checkById = db.prepare('SELECT id FROM users WHERE id = ? AND is_active = 1');
      for (const rawId of memberIds) {
        if (typeof rawId !== 'string' || !rawId.trim()) continue;
        const found = checkById.get(rawId.trim()) as { id: string } | undefined;
        if (found) resolvedMemberIds.add(found.id);
      }
    }
    if (Array.isArray(memberUsernames)) {
      const checkByUsername = db.prepare(
        'SELECT id FROM users WHERE username = ? COLLATE NOCASE AND is_active = 1'
      );
      for (const rawHandle of memberUsernames) {
        if (typeof rawHandle !== 'string') continue;
        const clean = rawHandle.replace(/^@/, '').trim();
        if (!clean) continue;
        const found = checkByUsername.get(clean) as { id: string } | undefined;
        if (!found) {
          res.status(400).json({ error: `Unknown or inactive member @${clean}` });
          return;
        }
        resolvedMemberIds.add(found.id);
      }
    }

    let validReadingPaperTitle: string | null = null;
    const cleanPaperId =
      typeof readingNowPaperId === 'string' && readingNowPaperId.trim()
        ? readingNowPaperId.trim()
        : null;
    if (cleanPaperId) {
      const access = getPaperAccess(user, cleanPaperId);
      if (!access.canRead) {
        res.status(403).json({ error: 'You do not have access to the selected Reading Now paper' });
        return;
      }
      const pRow = db
        .prepare('SELECT title FROM papers WHERE id = ? AND deleted_at IS NULL')
        .get(cleanPaperId) as { title: string } | undefined;
      if (!pRow) {
        res.status(404).json({ error: 'Selected Reading Now paper not found' });
        return;
      }
      validReadingPaperTitle = pRow.title;
    }

    const groupId = crypto.randomUUID();
    const now = new Date().toISOString();
    const cleanNote = (readingNowNote || '').trim().slice(0, 240);

    db.transaction(() => {
      db.prepare(
        `INSERT INTO groups (
           id, name, description, is_all_members, created_by_user_id,
           reading_now_paper_id, reading_now_note, reading_now_set_by_user_id, reading_now_set_at,
           created_at, updated_at
         ) VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        groupId,
        cleanName,
        cleanDesc,
        user.id,
        cleanPaperId,
        cleanPaperId ? cleanNote : '',
        cleanPaperId ? user.id : null,
        cleanPaperId ? now : null,
        now,
        now
      );

      const insertMember = db.prepare(
        'INSERT INTO group_members (group_id, user_id, role, added_at) VALUES (?, ?, ?, ?)'
      );
      for (const mId of resolvedMemberIds) {
        insertMember.run(groupId, mId, mId === user.id ? 'admin' : 'member', now);
      }
    })();

    if (cleanPaperId && validReadingPaperTitle) {
      const clearDismissal = db.prepare(
        'DELETE FROM paper_dismissals WHERE paper_id = ? AND user_id = ?'
      );
      for (const mId of resolvedMemberIds) {
        if (mId === user.id) continue;
        clearDismissal.run(cleanPaperId, mId);
        createOrBatchNotification({
          recipientUserId: mId,
          actorUserId: user.id,
          actorUsername: user.username,
          type: 'group_reading_now',
          paperId: cleanPaperId,
          paperTitle: validReadingPaperTitle,
          groupName: cleanName,
        });
      }
    }

    const created = db.prepare('SELECT * FROM groups WHERE id = ?').get(groupId) as RawGroupRow;
    res.status(201).json(hydrateGroupBoard(created, user));
  });

  router.patch('/groups/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const groupId = String(req.params.id);
    const membership = getGroupMembership(user.id, groupId);
    if (!membership || !membership.allowed) {
      res.status(403).json({ error: 'Access denied to this group' });
      return;
    }

    const { group, isGroupAdmin } = membership;
    if (group.is_all_members === 1 && user.role !== 'admin') {
      res.status(403).json({ error: 'Only administrators can edit the All Members board' });
      return;
    }
    if (group.is_all_members === 0 && !isGroupAdmin && user.role !== 'admin') {
      res.status(403).json({ error: 'Only group organizers can edit this group' });
      return;
    }

    const { name, description, memberIds } = req.body as {
      name?: string;
      description?: string;
      memberIds?: string[];
    };

    const nextName =
      typeof name === 'string' && name.trim() ? name.trim().slice(0, 80) : group.name;
    const nextDesc =
      typeof description === 'string' ? description.trim().slice(0, 240) : group.description;
    const now = new Date().toISOString();

    db.transaction(() => {
      db.prepare('UPDATE groups SET name = ?, description = ?, updated_at = ? WHERE id = ?').run(
        nextName,
        nextDesc,
        now,
        groupId
      );

      if (group.is_all_members === 0 && Array.isArray(memberIds)) {
        const nextSet = new Set<string>();
        if (group.created_by_user_id) nextSet.add(group.created_by_user_id);
        nextSet.add(user.id);
        const checkUser = db.prepare('SELECT id FROM users WHERE id = ? AND is_active = 1');
        for (const rawId of memberIds) {
          if (typeof rawId !== 'string') continue;
          const found = checkUser.get(rawId) as { id: string } | undefined;
          if (found) nextSet.add(found.id);
        }

        const existingRows = db
          .prepare('SELECT user_id, role FROM group_members WHERE group_id = ?')
          .all(groupId) as Array<{ user_id: string; role: 'admin' | 'member' }>;
        const existingRoleMap = new Map(existingRows.map((r) => [r.user_id, r.role]));

        db.prepare('DELETE FROM group_members WHERE group_id = ?').run(groupId);
        const ins = db.prepare(
          'INSERT INTO group_members (group_id, user_id, role, added_at) VALUES (?, ?, ?, ?)'
        );
        for (const mId of nextSet) {
          const role =
            mId === group.created_by_user_id
              ? 'admin'
              : existingRoleMap.get(mId) || 'member';
          ins.run(groupId, mId, role, now);
        }
      }
    })();

    const updated = db.prepare('SELECT * FROM groups WHERE id = ?').get(groupId) as RawGroupRow;
    res.json(hydrateGroupBoard(updated, user));
  });

  router.delete('/groups/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const groupId = String(req.params.id);
    if (groupId === ALL_MEMBERS_GROUP_ID) {
      res.status(400).json({ error: 'The All Members board cannot be deleted' });
      return;
    }
    const membership = getGroupMembership(user.id, groupId);
    if (!membership || !membership.allowed) {
      res.status(404).json({ error: 'Group not found' });
      return;
    }
    if (!membership.isGroupAdmin && user.role !== 'admin') {
      res.status(403).json({ error: 'Only group organizers or admins can delete this group' });
      return;
    }
    db.prepare('DELETE FROM groups WHERE id = ?').run(groupId);
    res.json({ ok: true });
  });

  router.put('/groups/:id/reading-now', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const groupId = String(req.params.id);
    const membership = getGroupMembership(user.id, groupId);
    if (!membership || !membership.allowed) {
      res.status(403).json({ error: 'You are not a member of this group' });
      return;
    }

    const { group } = membership;
    if (group.is_all_members === 1 && user.role !== 'admin') {
      res
        .status(403)
        .json({ error: 'Only an administrator can set Reading Now for all members' });
      return;
    }

    const { paperId, note } = req.body as { paperId?: string | null; note?: string };
    const cleanPaperId = typeof paperId === 'string' && paperId.trim() ? paperId.trim() : null;
    const cleanNote = typeof note === 'string' ? note.trim().slice(0, 240) : '';
    const now = new Date().toISOString();

    if (!cleanPaperId) {
      db.prepare(
        `UPDATE groups
         SET reading_now_paper_id = NULL,
             reading_now_note = '',
             reading_now_set_by_user_id = NULL,
             reading_now_set_at = NULL,
             updated_at = ?
         WHERE id = ?`
      ).run(now, groupId);

      const updated = db.prepare('SELECT * FROM groups WHERE id = ?').get(groupId) as RawGroupRow;
      res.json(hydrateGroupBoard(updated, user));
      return;
    }

    const access = getPaperAccess(user, cleanPaperId);
    if (!access.canRead) {
      res.status(403).json({ error: 'You do not have access to the selected paper' });
      return;
    }

    const paperRow = db
      .prepare('SELECT id, title, deleted_at FROM papers WHERE id = ?')
      .get(cleanPaperId) as { id: string; title: string; deleted_at: string | null } | undefined;
    if (!paperRow || paperRow.deleted_at !== null) {
      res.status(404).json({ error: 'Selected paper not found' });
      return;
    }

    db.prepare(
      `UPDATE groups
       SET reading_now_paper_id = ?,
           reading_now_note = ?,
           reading_now_set_by_user_id = ?,
           reading_now_set_at = ?,
           updated_at = ?
       WHERE id = ?`
    ).run(cleanPaperId, cleanNote, user.id, now, now, groupId);

    const updated = db.prepare('SELECT * FROM groups WHERE id = ?').get(groupId) as RawGroupRow;
    const hydrated = hydrateGroupBoard(updated, user);

    const clearDismissal = db.prepare(
      'DELETE FROM paper_dismissals WHERE paper_id = ? AND user_id = ?'
    );
    for (const member of hydrated.members) {
      if (member.userId === user.id) continue;
      clearDismissal.run(cleanPaperId, member.userId);
      createOrBatchNotification({
        recipientUserId: member.userId,
        actorUserId: user.id,
        actorUsername: user.username,
        type: 'group_reading_now',
        paperId: cleanPaperId,
        paperTitle: paperRow.title,
        groupName: hydrated.name,
      });
    }

    res.json(hydrated);
  });

  router.get('/groups/:id/messages', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const groupId = String(req.params.id);
    const membership = getGroupMembership(user.id, groupId);
    if (!membership || !membership.allowed) {
      res.status(403).json({ error: 'Access denied to this group' });
      return;
    }

    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO group_reads (group_id, user_id, last_read_at)
       VALUES (?, ?, ?)
       ON CONFLICT(group_id, user_id) DO UPDATE SET last_read_at = excluded.last_read_at`
    ).run(groupId, user.id, now);

    const freshGroup = db.prepare('SELECT * FROM groups WHERE id = ?').get(groupId) as RawGroupRow;
    res.json({
      group: hydrateGroupBoard(freshGroup, user),
      messages: listGroupMessages(groupId),
    });
  });

  router.post('/groups/:id/messages', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const groupId = String(req.params.id);
    const membership = getGroupMembership(user.id, groupId);
    if (!membership || !membership.allowed) {
      res.status(403).json({ error: 'Access denied to this group' });
      return;
    }

    const { body, isAnnouncement } = req.body as {
      body?: string;
      isAnnouncement?: boolean;
    };
    const cleanBody = (body || '').trim();
    if (!cleanBody || cleanBody.length > 4000) {
      res.status(400).json({ error: 'Message body is required (max 4,000 characters)' });
      return;
    }

    const canAnnounce =
      membership.group.is_all_members === 1
        ? user.role === 'admin'
        : membership.isGroupAdmin || user.role === 'admin';
    const announcementFlag = Boolean(isAnnouncement) && canAnnounce ? 1 : 0;

    const msgId = crypto.randomUUID();
    const now = new Date().toISOString();

    db.transaction(() => {
      db.prepare(
        `INSERT INTO group_messages (id, group_id, author_id, body, is_announcement, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(msgId, groupId, user.id, cleanBody, announcementFlag, now);

      db.prepare('UPDATE groups SET updated_at = ? WHERE id = ?').run(now, groupId);
      db.prepare(
        `INSERT INTO group_reads (group_id, user_id, last_read_at)
         VALUES (?, ?, ?)
         ON CONFLICT(group_id, user_id) DO UPDATE SET last_read_at = excluded.last_read_at`
      ).run(groupId, user.id, now);
    })();

    const newlyEarnedBadges = syncUserBadges(user.id);

    const createdMsg: GroupMessage = {
      id: msgId,
      groupId,
      authorId: user.id,
      authorUsername: user.username,
      authorDisplayName: user.displayName,
      authorAvatarId: user.avatarId,
      authorRole: user.role,
      body: cleanBody,
      isAnnouncement: Boolean(announcementFlag),
      createdAt: now,
    };

    res.status(201).json({ message: createdMsg, newlyEarnedBadges });
  });

  router.delete(
    '/groups/:id/messages/:messageId',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const user = req.user!;
      const groupId = String(req.params.id);
      const messageId = String(req.params.messageId);

      const membership = getGroupMembership(user.id, groupId);
      if (!membership || !membership.allowed) {
        res.status(403).json({ error: 'Access denied' });
        return;
      }

      const msgRow = db
        .prepare('SELECT id, author_id FROM group_messages WHERE id = ? AND group_id = ?')
        .get(messageId, groupId) as { id: string; author_id: string } | undefined;
      if (!msgRow) {
        res.status(404).json({ error: 'Message not found' });
        return;
      }

      if (msgRow.author_id !== user.id && user.role !== 'admin' && !membership.isGroupAdmin) {
        res.status(403).json({ error: 'Permission denied' });
        return;
      }

      db.prepare('DELETE FROM group_messages WHERE id = ?').run(messageId);
      res.json({ ok: true });
    }
  );

  // ---------------- ACHIEVEMENT BADGES & ADMIN BADGE SETTINGS ----------------
  const ALLOWED_BADGE_CATEGORIES: BadgeCategory[] = [
    'annual_reading',
    'collection',
    'tags',
    'engagement',
  ];
  const ALLOWED_BADGE_METRICS: BadgeMetric[] = [
    'papers_read_year',
    'papers_collected',
    'distinct_tags',
    'papers_rated_or_commented',
    'group_messages',
  ];
  const ALLOWED_BADGE_TIERS: BadgeTier[] = ['bronze', 'silver', 'gold', 'platinum'];
  const ALLOWED_BADGE_ICONS: BadgeIconKey[] = [
    'book',
    'flame',
    'award',
    'library',
    'tag',
    'compass',
    'sparkles',
    'message',
  ];

  router.get('/badges/me', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const rawYear = typeof req.query.year === 'string' ? Number(req.query.year) : undefined;
    const summary = getUserBadgesSummary(
      user.id,
      rawYear && Number.isInteger(rawYear) ? rawYear : undefined
    );
    res.json(summary);
  });

  router.get('/admin/badges', requireAuth, requireAdmin, (_req, res) => {
    res.json(listAllBadgeDefinitions(true));
  });

  router.post('/admin/badges', requireAuth, requireAdmin, (req, res) => {
    const {
      name,
      description,
      category,
      metric,
      threshold,
      tier,
      iconKey,
      colorHex,
      isYearly,
      isEnabled,
      sortOrder,
    } = req.body as {
      name?: string;
      description?: string;
      category?: BadgeCategory;
      metric?: BadgeMetric;
      threshold?: number;
      tier?: BadgeTier;
      iconKey?: BadgeIconKey;
      colorHex?: string;
      isYearly?: boolean;
      isEnabled?: boolean;
      sortOrder?: number;
    };

    const cleanName = (name || '').trim().slice(0, 60);
    if (!cleanName) {
      res.status(400).json({ error: 'Badge name is required' });
      return;
    }

    const nextCategory = ALLOWED_BADGE_CATEGORIES.includes(category as BadgeCategory)
      ? (category as BadgeCategory)
      : 'annual_reading';
    const nextMetric = ALLOWED_BADGE_METRICS.includes(metric as BadgeMetric)
      ? (metric as BadgeMetric)
      : 'papers_read_year';
    const nextThreshold = Math.max(1, Math.min(10000, Math.round(Number(threshold) || 1)));
    const nextTier = ALLOWED_BADGE_TIERS.includes(tier as BadgeTier)
      ? (tier as BadgeTier)
      : 'silver';
    const nextIcon = ALLOWED_BADGE_ICONS.includes(iconKey as BadgeIconKey)
      ? (iconKey as BadgeIconKey)
      : 'award';
    const nextColor =
      typeof colorHex === 'string' && /^#[0-9a-fA-F]{6}$/.test(colorHex.trim())
        ? colorHex.trim()
        : '#1e3a8a';
    const nextYearly =
      nextMetric === 'papers_read_year' ? 1 : isYearly ? 1 : 0;
    const nextEnabled = isEnabled === false ? 0 : 1;
    const nextSort = Number.isFinite(Number(sortOrder)) ? Number(sortOrder) : 200;

    const baseSlug = cleanName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'badge';
    const slug = `${baseSlug}-${crypto.randomBytes(3).toString('hex')}`;
    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO badge_definitions (
         id, slug, name, description, category, metric, threshold, tier,
         icon_key, color_hex, is_yearly, is_enabled, sort_order, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      slug,
      cleanName,
      (description || '').trim().slice(0, 200),
      nextCategory,
      nextMetric,
      nextThreshold,
      nextTier,
      nextIcon,
      nextColor,
      nextYearly,
      nextEnabled,
      nextSort,
      now,
      now
    );

    recalculateAllUsersBadges();
    const row = db
      .prepare(
        `SELECT bd.*, (SELECT COUNT(*) FROM user_badges ub WHERE ub.badge_id = bd.id) AS earned_count
         FROM badge_definitions bd WHERE bd.id = ?`
      )
      .get(id) as Parameters<typeof mapBadgeDefinition>[0];
    res.status(201).json(mapBadgeDefinition(row));
  });

  router.patch('/admin/badges/:id', requireAuth, requireAdmin, (req, res) => {
    const badgeId = String(req.params.id);
    const existing = db
      .prepare('SELECT * FROM badge_definitions WHERE id = ?')
      .get(badgeId) as Parameters<typeof mapBadgeDefinition>[0] | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Badge not found' });
      return;
    }

    const body = req.body as {
      name?: string;
      description?: string;
      category?: BadgeCategory;
      metric?: BadgeMetric;
      threshold?: number;
      tier?: BadgeTier;
      iconKey?: BadgeIconKey;
      colorHex?: string;
      isYearly?: boolean;
      isEnabled?: boolean;
      sortOrder?: number;
    };

    const nextName =
      typeof body.name === 'string' && body.name.trim()
        ? body.name.trim().slice(0, 60)
        : existing.name;
    const nextDesc =
      typeof body.description === 'string'
        ? body.description.trim().slice(0, 200)
        : existing.description;
    const nextCategory = ALLOWED_BADGE_CATEGORIES.includes(body.category as BadgeCategory)
      ? (body.category as BadgeCategory)
      : existing.category;
    const nextMetric = ALLOWED_BADGE_METRICS.includes(body.metric as BadgeMetric)
      ? (body.metric as BadgeMetric)
      : existing.metric;
    const nextThreshold =
      body.threshold !== undefined
        ? Math.max(1, Math.min(10000, Math.round(Number(body.threshold) || 1)))
        : existing.threshold;
    const nextTier = ALLOWED_BADGE_TIERS.includes(body.tier as BadgeTier)
      ? (body.tier as BadgeTier)
      : existing.tier;
    const nextIcon = ALLOWED_BADGE_ICONS.includes(body.iconKey as BadgeIconKey)
      ? (body.iconKey as BadgeIconKey)
      : existing.icon_key;
    const nextColor =
      typeof body.colorHex === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.colorHex.trim())
        ? body.colorHex.trim()
        : existing.color_hex;
    const nextYearly =
      nextMetric === 'papers_read_year'
        ? 1
        : body.isYearly !== undefined
          ? body.isYearly
            ? 1
            : 0
          : existing.is_yearly;
    const nextEnabled =
      body.isEnabled !== undefined ? (body.isEnabled ? 1 : 0) : existing.is_enabled;
    const nextSort =
      body.sortOrder !== undefined && Number.isFinite(Number(body.sortOrder))
        ? Number(body.sortOrder)
        : existing.sort_order;
    const now = new Date().toISOString();

    db.prepare(
      `UPDATE badge_definitions
       SET name = ?, description = ?, category = ?, metric = ?, threshold = ?,
           tier = ?, icon_key = ?, color_hex = ?, is_yearly = ?, is_enabled = ?,
           sort_order = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      nextName,
      nextDesc,
      nextCategory,
      nextMetric,
      nextThreshold,
      nextTier,
      nextIcon,
      nextColor,
      nextYearly,
      nextEnabled,
      nextSort,
      now,
      badgeId
    );

    recalculateAllUsersBadges();
    const updated = db
      .prepare(
        `SELECT bd.*, (SELECT COUNT(*) FROM user_badges ub WHERE ub.badge_id = bd.id) AS earned_count
         FROM badge_definitions bd WHERE bd.id = ?`
      )
      .get(badgeId) as Parameters<typeof mapBadgeDefinition>[0];
    res.json(mapBadgeDefinition(updated));
  });

  router.delete('/admin/badges/:id', requireAuth, requireAdmin, (req, res) => {
    const badgeId = String(req.params.id);
    const info = db.prepare('DELETE FROM badge_definitions WHERE id = ?').run(badgeId);
    if (info.changes === 0) {
      res.status(404).json({ error: 'Badge not found' });
      return;
    }
    res.json({ ok: true });
  });

  router.post('/admin/badges/recalculate', requireAuth, requireAdmin, (_req, res) => {
    const usersUpdated = recalculateAllUsersBadges();
    res.json({ ok: true, usersUpdated });
  });

  // ---------------- JOURNAL RSS FEEDS ----------------
  function mapRssFeedRow(row: {
    id: string;
    user_id: string;
    title: string;
    feed_url: string;
    site_url: string;
    is_enabled: number;
    last_fetched_at: string | null;
    last_error: string;
    entry_count?: number;
    unread_count?: number;
    created_at: string;
    updated_at: string;
  }): RssFeed {
    return {
      id: row.id,
      userId: row.user_id,
      title: row.title,
      feedUrl: row.feed_url,
      siteUrl: row.site_url || '',
      isEnabled: Boolean(row.is_enabled),
      lastFetchedAt: row.last_fetched_at,
      lastError: row.last_error || '',
      entryCount: row.entry_count ?? 0,
      unreadCount: row.unread_count ?? 0,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  function listUserRssFeeds(userId: string): RssFeed[] {
    const rows = db
      .prepare(
        `SELECT f.*,
                (SELECT COUNT(*) FROM rss_entries e WHERE e.feed_id = f.id) AS entry_count,
                (SELECT COUNT(*) FROM rss_entries e WHERE e.feed_id = f.id AND e.is_read = 0) AS unread_count
         FROM rss_feeds f
         WHERE f.user_id = ?
         ORDER BY f.title COLLATE NOCASE ASC`
      )
      .all(userId) as Array<Parameters<typeof mapRssFeedRow>[0]>;
    return rows.map(mapRssFeedRow);
  }

  function mapRssEntryRow(row: {
    id: string;
    feed_id: string;
    feed_title: string;
    guid: string;
    title: string;
    link_url: string;
    author: string;
    summary: string;
    published_at: string;
    is_bookmarked: number;
    is_read: number;
    created_at: string;
  }): RssEntry {
    return {
      id: row.id,
      feedId: row.feed_id,
      feedTitle: row.feed_title,
      guid: row.guid,
      title: row.title,
      linkUrl: row.link_url || '',
      author: row.author || '',
      summary: row.summary || '',
      publishedAt: row.published_at,
      isBookmarked: Boolean(row.is_bookmarked),
      isRead: Boolean(row.is_read),
      createdAt: row.created_at,
    };
  }

  router.get('/rss/feeds', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json(listUserRssFeeds(req.user!.id));
  });

  router.post('/rss/feeds', requireAuth, async (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const { feedUrl, title } = req.body as { feedUrl?: string; title?: string };
    const rawUrl = typeof feedUrl === 'string' ? feedUrl.trim() : '';
    if (!rawUrl) {
      res.status(400).json({ error: 'Feed URL is required' });
      return;
    }

    let safeUrl: URL;
    try {
      safeUrl = await assertSafePublicUrl(rawUrl);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid RSS URL' });
      return;
    }

    const normalizedUrl = safeUrl.toString();
    const duplicate = db
      .prepare('SELECT id FROM rss_feeds WHERE user_id = ? AND feed_url = ?')
      .get(user.id, normalizedUrl);
    if (duplicate) {
      res.status(409).json({ error: 'You are already subscribed to this RSS feed URL' });
      return;
    }

    try {
      const parsed = await fetchAndParseRssFeed(normalizedUrl);
      const feedId = crypto.randomUUID();
      const now = new Date().toISOString();
      const customTitle = typeof title === 'string' && title.trim() ? title.trim().slice(0, 160) : parsed.title;

      let addedEntries = 0;
      db.transaction(() => {
        db.prepare(
          `INSERT INTO rss_feeds (
             id, user_id, title, feed_url, site_url, is_enabled, last_fetched_at, last_error, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, 1, ?, '', ?, ?)`
        ).run(feedId, user.id, customTitle, normalizedUrl, parsed.siteUrl || '', now, now, now);

        const insEntry = db.prepare(
          `INSERT OR IGNORE INTO rss_entries (
             id, feed_id, user_id, guid, title, link_url, author, summary, published_at, is_bookmarked, is_read, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)`
        );
        for (const e of parsed.entries) {
          const info = insEntry.run(
            crypto.randomUUID(),
            feedId,
            user.id,
            e.guid,
            e.title,
            e.linkUrl,
            e.author,
            e.summary,
            e.publishedAt,
            now
          );
          if (info.changes > 0) addedEntries++;
        }
      })();

      const created = listUserRssFeeds(user.id).find((f) => f.id === feedId);
      res.status(201).json({ feed: created, addedEntries });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Could not fetch or parse RSS feed',
      });
    }
  });

  router.patch('/rss/feeds/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const feedId = String(req.params.id);
    const existing = db
      .prepare('SELECT id, title, is_enabled FROM rss_feeds WHERE id = ? AND user_id = ?')
      .get(feedId, user.id) as { id: string; title: string; is_enabled: number } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'RSS feed not found' });
      return;
    }

    const { title, isEnabled } = req.body as { title?: string; isEnabled?: boolean };
    const nextTitle =
      typeof title === 'string' && title.trim() ? title.trim().slice(0, 160) : existing.title;
    const nextEnabled = typeof isEnabled === 'boolean' ? (isEnabled ? 1 : 0) : existing.is_enabled;
    const now = new Date().toISOString();

    db.prepare('UPDATE rss_feeds SET title = ?, is_enabled = ?, updated_at = ? WHERE id = ?').run(
      nextTitle,
      nextEnabled,
      now,
      feedId
    );

    const updated = listUserRssFeeds(user.id).find((f) => f.id === feedId);
    res.json(updated);
  });

  router.delete('/rss/feeds/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const feedId = String(req.params.id);
    const info = db
      .prepare('DELETE FROM rss_feeds WHERE id = ? AND user_id = ?')
      .run(feedId, user.id);
    if (info.changes === 0) {
      res.status(404).json({ error: 'RSS feed not found' });
      return;
    }
    res.json({ ok: true });
  });

  router.post('/rss/refresh', requireAuth, async (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const { feedId } = (req.body || {}) as { feedId?: string };

    const feedsToRefresh = feedId
      ? (db
          .prepare('SELECT id, feed_url FROM rss_feeds WHERE id = ? AND user_id = ?')
          .all(feedId, user.id) as Array<{ id: string; feed_url: string }>)
      : (db
          .prepare('SELECT id, feed_url FROM rss_feeds WHERE user_id = ? AND is_enabled = 1')
          .all(user.id) as Array<{ id: string; feed_url: string }>);

    let refreshedCount = 0;
    let newEntriesCount = 0;

    const insEntry = db.prepare(
      `INSERT OR IGNORE INTO rss_entries (
         id, feed_id, user_id, guid, title, link_url, author, summary, published_at, is_bookmarked, is_read, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)`
    );

    for (const f of feedsToRefresh) {
      const now = new Date().toISOString();
      try {
        const parsed = await fetchAndParseRssFeed(f.feed_url);
        db.transaction(() => {
          for (const e of parsed.entries) {
            const info = insEntry.run(
              crypto.randomUUID(),
              f.id,
              user.id,
              e.guid,
              e.title,
              e.linkUrl,
              e.author,
              e.summary,
              e.publishedAt,
              now
            );
            if (info.changes > 0) newEntriesCount++;
          }
          db.prepare(
            `UPDATE rss_feeds
             SET site_url = CASE WHEN site_url = '' THEN ? ELSE site_url END,
                 last_fetched_at = ?, last_error = '', updated_at = ?
             WHERE id = ?`
          ).run(parsed.siteUrl || '', now, now, f.id);
        })();
        refreshedCount++;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Feed fetch failed';
        db.prepare('UPDATE rss_feeds SET last_error = ?, updated_at = ? WHERE id = ?').run(
          msg.slice(0, 240),
          now,
          f.id
        );
      }
    }

    res.json({
      refreshedCount,
      newEntriesCount,
      feeds: listUserRssFeeds(user.id),
    });
  });

  router.get('/rss/entries', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const feedId = typeof req.query.feedId === 'string' ? req.query.feedId.trim() : '';
    const filter = typeof req.query.filter === 'string' ? req.query.filter : 'all';
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';

    const where: string[] = ['e.user_id = ?'];
    const params: unknown[] = [user.id];

    if (feedId) {
      where.push('e.feed_id = ?');
      params.push(feedId);
    }
    if (filter === 'unread') {
      where.push('e.is_read = 0');
    } else if (filter === 'bookmarked') {
      where.push('e.is_bookmarked = 1');
    }
    if (q) {
      const like = `%${q.replace(/[%_\\]/g, '\\$&')}%`;
      where.push(
        "(e.title LIKE ? ESCAPE '\\' OR e.author LIKE ? ESCAPE '\\' OR e.summary LIKE ? ESCAPE '\\' OR f.title LIKE ? ESCAPE '\\')"
      );
      params.push(like, like, like, like);
    }

    const rows = db
      .prepare(
        `SELECT e.*, f.title AS feed_title
         FROM rss_entries e
         JOIN rss_feeds f ON f.id = e.feed_id
         WHERE ${where.join(' AND ')}
         ORDER BY e.published_at DESC, e.created_at DESC
         LIMIT 200`
      )
      .all(...params) as Array<Parameters<typeof mapRssEntryRow>[0]>;

    res.json(rows.map(mapRssEntryRow));
  });

  router.patch('/rss/entries/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const entryId = String(req.params.id);
    const existing = db
      .prepare('SELECT id, is_bookmarked, is_read FROM rss_entries WHERE id = ? AND user_id = ?')
      .get(entryId, user.id) as { id: string; is_bookmarked: number; is_read: number } | undefined;

    if (!existing) {
      res.status(404).json({ error: 'RSS entry not found' });
      return;
    }

    const { isBookmarked, isRead } = req.body as { isBookmarked?: boolean; isRead?: boolean };
    const nextBookmarked =
      typeof isBookmarked === 'boolean' ? (isBookmarked ? 1 : 0) : existing.is_bookmarked;
    const nextRead = typeof isRead === 'boolean' ? (isRead ? 1 : 0) : existing.is_read;

    db.prepare('UPDATE rss_entries SET is_bookmarked = ?, is_read = ? WHERE id = ?').run(
      nextBookmarked,
      nextRead,
      entryId
    );

    const updated = db
      .prepare(
        `SELECT e.*, f.title AS feed_title
         FROM rss_entries e
         JOIN rss_feeds f ON f.id = e.feed_id
         WHERE e.id = ?`
      )
      .get(entryId) as Parameters<typeof mapRssEntryRow>[0];
    res.json(mapRssEntryRow(updated));
  });

  // ---------------- SUPERVISOR & STUDENT SUPERVISION ----------------
  const ALLOWED_DEGREES: AcademicDegree[] = ['Honours', 'Masters', 'Doctorate', 'Postdoc'];
  const ALLOWED_MILESTONE_CATEGORIES: SupervisorMilestoneCategory[] = [
    'chapter',
    'meeting',
    'reading',
    'submission',
    'report',
    'other',
  ];

  function isValidIsoDateOnly(val: unknown): val is string {
    if (typeof val !== 'string') return false;
    const trimmed = val.trim();
    if (!trimmed) return true;
    return /^\d{4}-\d{2}-\d{2}$/.test(trimmed);
  }

  function isValidTimeOnly(val: unknown): val is string {
    if (typeof val !== 'string') return false;
    const trimmed = val.trim();
    if (!trimmed) return true;
    return /^\d{2}:\d{2}$/.test(trimmed);
  }

  function canManageStudent(actor: UserPublic, _studentId: string): boolean {
    return actor.role === 'admin' || actor.role === 'supervisor';
  }

  function getStudentSupervisionLinks(studentId: string): {
    primarySupervisor: SupervisorBrief | null;
    coSupervisors: SupervisorBrief[];
  } {
    const rows = db
      .prepare(
        `SELECT sl.relationship_type, u.id AS user_id, u.username, u.display_name, u.email, u.avatar_id, u.role
         FROM supervision_links sl
         JOIN users u ON u.id = sl.supervisor_user_id
         WHERE sl.student_user_id = ? AND u.is_active = 1
         ORDER BY CASE WHEN sl.relationship_type = 'primary' THEN 0 ELSE 1 END, u.display_name COLLATE NOCASE ASC`
      )
      .all(studentId) as Array<{
      relationship_type: SupervisionRelationship;
      user_id: string;
      username: string;
      display_name: string;
      email: string;
      avatar_id: string;
      role: UserRole;
    }>;

    let primarySupervisor: SupervisorBrief | null = null;
    const coSupervisors: SupervisorBrief[] = [];

    for (const r of rows) {
      const brief: SupervisorBrief = {
        userId: r.user_id,
        username: r.username,
        displayName: r.display_name,
        email: r.email || '',
        avatarId: normalizeAvatarId(r.avatar_id),
        role: r.role,
        relationshipType: r.relationship_type,
      };
      if (r.relationship_type === 'primary' && !primarySupervisor) {
        primarySupervisor = brief;
      } else {
        coSupervisors.push({ ...brief, relationshipType: 'co_supervisor' });
      }
    }

    return { primarySupervisor, coSupervisors };
  }

  function getStudentReadingActivity(studentId: string): StudentReadingActivitySummary {
    const currentYear = new Date().getFullYear();
    const totals = db
      .prepare(
        `SELECT COUNT(*) AS all_time,
                SUM(CASE WHEN read_year = ? THEN 1 ELSE 0 END) AS this_year,
                MAX(read_at) AS last_read_at
         FROM paper_reads pr
         JOIN papers p ON p.id = pr.paper_id
         WHERE pr.user_id = ? AND p.deleted_at IS NULL`
      )
      .get(currentYear, studentId) as {
      all_time: number;
      this_year: number | null;
      last_read_at: string | null;
    };

    const assignedStats = db
      .prepare(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN pr.paper_id IS NOT NULL THEN 1 ELSE 0 END) AS read_count
         FROM supervisor_paper_assignments spa
         JOIN papers p ON p.id = spa.paper_id
         LEFT JOIN paper_reads pr ON pr.paper_id = spa.paper_id AND pr.user_id = spa.student_user_id
         WHERE spa.student_user_id = ? AND p.deleted_at IS NULL`
      )
      .get(studentId) as { total: number; read_count: number | null };

    return {
      papersReadAllTime: totals.all_time || 0,
      papersReadThisYear: totals.this_year || 0,
      lastReadAt: totals.last_read_at || null,
      assignedTotal: assignedStats.total || 0,
      assignedReadCount: assignedStats.read_count || 0,
    };
  }

  function getStudentAssignedPapers(studentId: string): StudentAssignedPaper[] {
    const rows = db
      .prepare(
        `SELECT spa.id, spa.paper_id, spa.note, spa.assigned_at,
                spa.supervisor_user_id,
                p.title, p.authors_json, p.year, p.venue,
                sup.username AS assigned_by_username,
                sup.display_name AS assigned_by_display_name,
                pr.read_at
         FROM supervisor_paper_assignments spa
         JOIN papers p ON p.id = spa.paper_id
         JOIN users sup ON sup.id = spa.supervisor_user_id
         LEFT JOIN paper_reads pr ON pr.paper_id = spa.paper_id AND pr.user_id = spa.student_user_id
         WHERE spa.student_user_id = ? AND p.deleted_at IS NULL
         ORDER BY spa.assigned_at DESC`
      )
      .all(studentId) as Array<{
      id: string;
      paper_id: string;
      note: string;
      assigned_at: string;
      supervisor_user_id: string;
      title: string;
      authors_json: string;
      year: number | null;
      venue: string;
      assigned_by_username: string;
      assigned_by_display_name: string;
      read_at: string | null;
    }>;

    // Fix query column alias if needed: schema column is supervisor_user_id
    return rows.map((r) => {
      let authors: Author[] = [];
      try {
        authors = JSON.parse(r.authors_json || '[]') as Author[];
      } catch {
        authors = [];
      }
      return {
        id: r.id,
        paperId: r.paper_id,
        title: r.title,
        authors,
        year: r.year,
        venue: r.venue || '',
        note: r.note || '',
        assignedByUserId: r.supervisor_user_id,
        assignedByUsername: r.assigned_by_username,
        assignedByDisplayName: r.assigned_by_display_name,
        assignedAt: r.assigned_at,
        isRead: Boolean(r.read_at),
        readAt: r.read_at,
      };
    });
  }

  function listMilestonesForStudent(studentId: string): SupervisorMilestone[] {
    const rows = db
      .prepare(
        `SELECT m.*,
                sup.username AS supervisor_username, sup.display_name AS supervisor_display_name,
                stu.username AS student_username, stu.display_name AS student_display_name,
                p.title AS linked_paper_title, p.deleted_at AS linked_paper_deleted_at
         FROM supervisor_milestones m
         JOIN users sup ON sup.id = m.supervisor_user_id
         JOIN users stu ON stu.id = m.student_user_id
         LEFT JOIN papers p ON p.id = m.linked_paper_id
         WHERE m.student_user_id = ?
         ORDER BY CASE WHEN m.status = 'pending' THEN 0 ELSE 1 END, m.due_date ASC, m.due_time ASC`
      )
      .all(studentId) as Array<{
      id: string;
      supervisor_user_id: string;
      supervisor_username: string;
      supervisor_display_name: string;
      student_user_id: string;
      student_username: string;
      student_display_name: string;
      title: string;
      category: SupervisorMilestoneCategory;
      due_date: string;
      due_time: string;
      notes: string;
      linked_paper_id: string | null;
      linked_paper_title: string | null;
      linked_paper_deleted_at: string | null;
      status: SupervisorMilestoneStatus;
      completed_at: string | null;
      created_at: string;
      updated_at: string;
    }>;

    return rows.map((m) => ({
      id: m.id,
      supervisorUserId: m.supervisor_user_id,
      supervisorUsername: m.supervisor_username,
      supervisorDisplayName: m.supervisor_display_name,
      studentUserId: m.student_user_id,
      studentUsername: m.student_username,
      studentDisplayName: m.student_display_name,
      title: m.title,
      category: m.category,
      dueDate: m.due_date,
      dueTime: m.due_time || '',
      notes: m.notes || '',
      linkedPaperId: m.linked_paper_deleted_at ? null : m.linked_paper_id,
      linkedPaperTitle: m.linked_paper_deleted_at ? null : m.linked_paper_title,
      status: m.status,
      completedAt: m.completed_at,
      createdAt: m.created_at,
      updatedAt: m.updated_at,
    }));
  }

  function listCompletedDegreesForStudent(studentId: string): SupervisionRecord[] {
    const rows = db
      .prepare(
        `SELECT * FROM supervision_records
         WHERE student_user_id = ?
         ORDER BY completed_date DESC, created_at DESC`
      )
      .all(studentId) as Array<{
      id: string;
      student_user_id: string | null;
      student_username: string;
      student_display_name: string;
      degree: AcademicDegree;
      expected_start_date: string;
      expected_completion_date: string;
      completed_date: string;
      thesis_title: string;
      outcome: string;
      notes: string;
      next_degree: string;
      recorded_by_user_id: string | null;
      created_at: string;
    }>;

    const getMembers = db.prepare(
      `SELECT supervisor_user_id, supervisor_username, supervisor_display_name, relationship_type
       FROM supervision_record_members
       WHERE record_id = ?
       ORDER BY CASE WHEN relationship_type = 'primary' THEN 0 ELSE 1 END, supervisor_display_name COLLATE NOCASE ASC`
    );

    return rows.map((r) => {
      const members = getMembers.all(r.id) as Array<{
        supervisor_user_id: string | null;
        supervisor_username: string;
        supervisor_display_name: string;
        relationship_type: SupervisionRelationship;
      }>;
      const supervisors: SupervisionRecordMember[] = members.map((m) => ({
        supervisorUserId: m.supervisor_user_id,
        supervisorUsername: m.supervisor_username,
        supervisorDisplayName: m.supervisor_display_name,
        relationshipType: m.relationship_type,
      }));
      return {
        id: r.id,
        studentUserId: r.student_user_id,
        studentUsername: r.student_username,
        studentDisplayName: r.student_display_name,
        degree: r.degree,
        expectedStartDate: r.expected_start_date || '',
        expectedCompletionDate: r.expected_completion_date || '',
        completedDate: r.completed_date,
        thesisTitle: r.thesis_title || '',
        outcome: r.outcome || 'Completed',
        notes: r.notes || '',
        nextDegree: r.next_degree || '',
        myRelationship: null,
        supervisors,
        recordedByUserId: r.recorded_by_user_id,
        createdAt: r.created_at,
      };
    });
  }

  function listSupervisionRecordsForViewer(viewer: UserPublic): SupervisionRecord[] {
    const rows =
      viewer.role === 'admin'
        ? (db
            .prepare(
              `SELECT * FROM supervision_records
               ORDER BY completed_date DESC, created_at DESC`
            )
            .all() as Array<{
            id: string;
            student_user_id: string | null;
            student_username: string;
            student_display_name: string;
            degree: AcademicDegree;
            expected_start_date: string;
            expected_completion_date: string;
            completed_date: string;
            thesis_title: string;
            outcome: string;
            notes: string;
            next_degree: string;
            recorded_by_user_id: string | null;
            created_at: string;
          }>)
        : (db
            .prepare(
              `SELECT DISTINCT r.*
               FROM supervision_records r
               LEFT JOIN supervision_record_members srm ON srm.record_id = r.id
               WHERE srm.supervisor_user_id = ? OR r.recorded_by_user_id = ?
               ORDER BY r.completed_date DESC, r.created_at DESC`
            )
            .all(viewer.id, viewer.id) as Array<{
            id: string;
            student_user_id: string | null;
            student_username: string;
            student_display_name: string;
            degree: AcademicDegree;
            expected_start_date: string;
            expected_completion_date: string;
            completed_date: string;
            thesis_title: string;
            outcome: string;
            notes: string;
            next_degree: string;
            recorded_by_user_id: string | null;
            created_at: string;
          }>);

    const getMembers = db.prepare(
      `SELECT supervisor_user_id, supervisor_username, supervisor_display_name, relationship_type
       FROM supervision_record_members
       WHERE record_id = ?
       ORDER BY CASE WHEN relationship_type = 'primary' THEN 0 ELSE 1 END, supervisor_display_name COLLATE NOCASE ASC`
    );

    return rows.map((r) => {
      const members = getMembers.all(r.id) as Array<{
        supervisor_user_id: string | null;
        supervisor_username: string;
        supervisor_display_name: string;
        relationship_type: SupervisionRelationship;
      }>;
      const supervisors: SupervisionRecordMember[] = members.map((m) => ({
        supervisorUserId: m.supervisor_user_id,
        supervisorUsername: m.supervisor_username,
        supervisorDisplayName: m.supervisor_display_name,
        relationshipType: m.relationship_type,
      }));
      const myEntry = supervisors.find((s) => s.supervisorUserId === viewer.id);
      return {
        id: r.id,
        studentUserId: r.student_user_id,
        studentUsername: r.student_username,
        studentDisplayName: r.student_display_name,
        degree: r.degree,
        expectedStartDate: r.expected_start_date || '',
        expectedCompletionDate: r.expected_completion_date || '',
        completedDate: r.completed_date,
        thesisTitle: r.thesis_title || '',
        outcome: r.outcome || 'Completed',
        notes: r.notes || '',
        nextDegree: r.next_degree || '',
        myRelationship: myEntry ? myEntry.relationshipType : null,
        supervisors,
        recordedByUserId: r.recorded_by_user_id,
        createdAt: r.created_at,
      };
    });
  }

  function hydrateSupervisorStudent(
    studentRow: {
      id: string;
      username: string;
      display_name: string;
      email: string;
      avatar_id: string;
      is_active: number;
    },
    viewer: UserPublic
  ): SupervisorStudentRecord {
    const prof = db
      .prepare(
        'SELECT degree, degree_status, completed_at, expected_start_date, expected_completion_date, notes FROM student_profiles WHERE user_id = ?'
      )
      .get(studentRow.id) as
      | {
          degree: AcademicDegree;
          degree_status: DegreeStatus;
          completed_at: string;
          expected_start_date: string;
          expected_completion_date: string;
          notes: string;
        }
      | undefined;

    const { primarySupervisor, coSupervisors } = getStudentSupervisionLinks(studentRow.id);
    const myRelationship: SupervisionRelationship | null =
      primarySupervisor?.userId === viewer.id
        ? 'primary'
        : coSupervisors.some((c) => c.userId === viewer.id)
          ? 'co_supervisor'
          : null;

    // Supervisors and admins can inspect and manage student supervision details while unshared library papers stay private
    const canViewDetails = viewer.role === 'admin' || viewer.role === 'supervisor';

    return {
      studentId: studentRow.id,
      username: studentRow.username,
      displayName: studentRow.display_name,
      email: studentRow.email || '',
      avatarId: normalizeAvatarId(studentRow.avatar_id),
      isActive: Boolean(studentRow.is_active),
      degree: prof?.degree || 'Doctorate',
      degreeStatus: prof?.degree_status === 'completed' ? 'completed' : 'active',
      completedAt: prof?.completed_at || '',
      expectedStartDate: prof?.expected_start_date || '',
      expectedCompletionDate: prof?.expected_completion_date || '',
      notes: canViewDetails ? prof?.notes || '' : '',
      primarySupervisor,
      coSupervisors,
      myRelationship,
      readingActivity: canViewDetails
        ? getStudentReadingActivity(studentRow.id)
        : {
            papersReadAllTime: 0,
            papersReadThisYear: 0,
            lastReadAt: null,
            assignedTotal: 0,
            assignedReadCount: 0,
          },
      assignedPapers: canViewDetails ? getStudentAssignedPapers(studentRow.id) : [],
      milestones: canViewDetails ? listMilestonesForStudent(studentRow.id) : [],
      completedDegrees: canViewDetails ? listCompletedDegreesForStudent(studentRow.id) : [],
    };
  }

  function applySupervisionLinks(
    studentId: string,
    primarySupervisorId: string | null | undefined,
    coSupervisorIds: string[] | undefined
  ): void {
    const cleanPrimary =
      typeof primarySupervisorId === 'string' && primarySupervisorId.trim()
        ? primarySupervisorId.trim()
        : null;

    if (cleanPrimary) {
      const supRow = db
        .prepare(
          "SELECT id FROM users WHERE id = ? AND is_active = 1 AND role IN ('admin', 'supervisor')"
        )
        .get(cleanPrimary);
      if (!supRow) {
        throw new Error('Selected primary supervisor must be an active supervisor or administrator');
      }
    }

    const cleanCoIds = Array.from(
      new Set(
        (Array.isArray(coSupervisorIds) ? coSupervisorIds : [])
          .map((id) => (typeof id === 'string' ? id.trim() : ''))
          .filter((id) => id && id !== cleanPrimary && id !== studentId)
      )
    );

    const checkSup = db.prepare(
      "SELECT id FROM users WHERE id = ? AND is_active = 1 AND role IN ('admin', 'supervisor')"
    );
    for (const coId of cleanCoIds) {
      if (!checkSup.get(coId)) {
        throw new Error('All co-supervisors must be active supervisors or administrators');
      }
    }

    const now = new Date().toISOString();
    db.prepare('DELETE FROM supervision_links WHERE student_user_id = ?').run(studentId);
    const ins = db.prepare(
      'INSERT INTO supervision_links (student_user_id, supervisor_user_id, relationship_type, created_at) VALUES (?, ?, ?, ?)'
    );
    if (cleanPrimary) {
      ins.run(studentId, cleanPrimary, 'primary', now);
    }
    for (const coId of cleanCoIds) {
      ins.run(studentId, coId, 'co_supervisor', now);
    }
  }

  router.get(
    '/supervisor/overview',
    requireAuth,
    requireSupervisorOrAdmin,
    (req: AuthenticatedRequest, res) => {
      const user = req.user!;
      syncDueMilestoneRemindersForUser(user.id);
      const memberRows = db
        .prepare(
          `SELECT id, username, display_name, email, avatar_id, is_active
           FROM users
           WHERE role = 'member'
           ORDER BY is_active DESC, display_name COLLATE NOCASE ASC`
        )
        .all() as Array<{
        id: string;
        username: string;
        display_name: string;
        email: string;
        avatar_id: string;
        is_active: number;
      }>;

      const students = memberRows.map((m) => hydrateSupervisorStudent(m, user));

      const supervisorRows = db
        .prepare(
          `SELECT id, username, display_name, avatar_id, role
           FROM users
           WHERE is_active = 1 AND role IN ('admin', 'supervisor')
           ORDER BY display_name COLLATE NOCASE ASC`
        )
        .all() as Array<{
        id: string;
        username: string;
        display_name: string;
        avatar_id: string;
        role: UserRole;
      }>;

      const allSupervisors: SupervisorOption[] = supervisorRows.map((s) => ({
        id: s.id,
        username: s.username,
        displayName: s.display_name,
        avatarId: normalizeAvatarId(s.avatar_id),
        role: s.role,
      }));

      const paperRows = db
        .prepare(
          `SELECT p.id, p.title, p.authors_json, p.year, p.venue, p.owner_id
           FROM papers p
           WHERE p.deleted_at IS NULL
             AND (
               p.owner_id = ?
               OR p.visibility = 'shared_all'
               OR EXISTS (SELECT 1 FROM paper_shares ps WHERE ps.paper_id = p.id AND ps.user_id = ?)
             )
           ORDER BY CASE WHEN p.owner_id = ? THEN 0 ELSE 1 END, p.added_at DESC
           LIMIT 300`
        )
        .all(user.id, user.id, user.id) as Array<{
        id: string;
        title: string;
        authors_json: string;
        year: number | null;
        venue: string;
      }>;

      const assignablePapers: SupervisorAssignablePaper[] = paperRows.map((p) => {
        let authors: Author[] = [];
        try {
          authors = JSON.parse(p.authors_json || '[]') as Author[];
        } catch {
          authors = [];
        }
        return {
          id: p.id,
          title: p.title,
          authors,
          year: p.year,
          venue: p.venue || '',
        };
      });

      const todayStr = new Date().toISOString().slice(0, 10);
      const teamStudents =
        user.role === 'admin'
          ? students
          : students.filter((s) => s.myRelationship !== null);

      let totalAssignedPapers = 0;
      let completedAssignedPapers = 0;
      let upcomingMilestonesCount = 0;
      let overdueMilestonesCount = 0;

      for (const st of teamStudents) {
        totalAssignedPapers += st.readingActivity.assignedTotal;
        completedAssignedPapers += st.readingActivity.assignedReadCount;
        for (const ms of st.milestones) {
          if (ms.status === 'pending') {
            if (ms.dueDate < todayStr) {
              overdueMilestonesCount++;
            } else {
              upcomingMilestonesCount++;
            }
          }
        }
      }

      const records = listSupervisionRecordsForViewer(user);
      const notificationPreferences = getUserNotificationPreferences(user.id);

      const payload: SupervisorOverviewResponse = {
        students,
        allSupervisors,
        assignablePapers,
        records,
        notificationPreferences,
        summary: {
          supervisedCount: teamStudents.length,
          totalStudents: students.length,
          totalAssignedPapers,
          completedAssignedPapers,
          upcomingMilestonesCount,
          overdueMilestonesCount,
          completedDegreesCount: records.length,
        },
      };

      res.json(payload);
    }
  );

  router.post(
    '/supervisor/students',
    requireAuth,
    requireSupervisorOrAdmin,
    (req: AuthenticatedRequest, res) => {
      const actor = req.user!;
      const {
        username,
        displayName,
        email,
        password,
        degree,
        expectedStartDate,
        expectedCompletionDate,
        notes,
        primarySupervisorId,
        coSupervisorIds,
      } = req.body as {
        username?: string;
        displayName?: string;
        email?: string;
        password?: string;
        degree?: AcademicDegree;
        expectedStartDate?: string;
        expectedCompletionDate?: string;
        notes?: string;
        primarySupervisorId?: string | null;
        coSupervisorIds?: string[];
      };

      const cleanUsername = (username || '').trim().toLowerCase();
      const cleanDisplay = (displayName || '').trim();
      const cleanEmail = (email || '').trim().toLowerCase();
      const nextDegree: AcademicDegree = ALLOWED_DEGREES.includes(degree as AcademicDegree)
        ? (degree as AcademicDegree)
        : 'Doctorate';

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
      if (
        (expectedStartDate !== undefined && !isValidIsoDateOnly(expectedStartDate)) ||
        (expectedCompletionDate !== undefined && !isValidIsoDateOnly(expectedCompletionDate))
      ) {
        res.status(400).json({ error: 'Start and completion dates must be YYYY-MM-DD' });
        return;
      }

      if (db.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE').get(cleanUsername)) {
        res.status(409).json({ error: 'Username already exists' });
        return;
      }
      if (
        cleanEmail &&
        db.prepare("SELECT id FROM users WHERE email != '' AND email = ? COLLATE NOCASE").get(cleanEmail)
      ) {
        res.status(409).json({ error: 'Email address is already in use' });
        return;
      }

      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const recoveryKey = generateRecoveryKey();
      const effectivePrimary =
        primarySupervisorId === undefined
          ? actor.id
          : primarySupervisorId;

      try {
        db.transaction(() => {
          db.prepare(
            `INSERT INTO users (id, username, display_name, email, password_hash, recovery_code_hash, role, is_active, created_at)
             VALUES (?, ?, ?, ?, ?, ?, 'member', 1, ?)`
          ).run(
            id,
            cleanUsername,
            cleanDisplay,
            cleanEmail,
            hashPassword(password),
            hashPassword(recoveryKey),
            now
          );

          db.prepare(
            `INSERT INTO student_profiles (user_id, degree, expected_start_date, expected_completion_date, notes, updated_at)
             VALUES (?, ?, ?, ?, ?, ?)`
          ).run(
            id,
            nextDegree,
            (expectedStartDate || '').trim(),
            (expectedCompletionDate || '').trim(),
            (notes || '').trim().slice(0, 1000),
            now
          );

          applySupervisionLinks(id, effectivePrimary, coSupervisorIds);
        })();
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Could not create student account',
        });
        return;
      }

      const studentRow = db
        .prepare('SELECT id, username, display_name, email, avatar_id, is_active FROM users WHERE id = ?')
        .get(id) as {
        id: string;
        username: string;
        display_name: string;
        email: string;
        avatar_id: string;
        is_active: number;
      };

      res.status(201).json({
        student: hydrateSupervisorStudent(studentRow, actor),
        recoveryKey,
      });
    }
  );

  router.patch(
    '/supervisor/students/:studentId',
    requireAuth,
    requireSupervisorOrAdmin,
    (req: AuthenticatedRequest, res) => {
      const actor = req.user!;
      const studentId = String(req.params.studentId);
      const studentRow = db
        .prepare(
          "SELECT id, username, display_name, email, avatar_id, is_active FROM users WHERE id = ? AND role = 'member'"
        )
        .get(studentId) as
        | {
            id: string;
            username: string;
            display_name: string;
            email: string;
            avatar_id: string;
            is_active: number;
          }
        | undefined;

      if (!studentRow) {
        res.status(404).json({ error: 'Student account not found' });
        return;
      }
      if (!canManageStudent(actor, studentId)) {
        res.status(403).json({ error: 'You are not assigned to this student supervision team' });
        return;
      }

      const {
        degree,
        expectedStartDate,
        expectedCompletionDate,
        notes,
        primarySupervisorId,
        coSupervisorIds,
      } = req.body as {
        degree?: AcademicDegree;
        expectedStartDate?: string;
        expectedCompletionDate?: string;
        notes?: string;
        primarySupervisorId?: string | null;
        coSupervisorIds?: string[];
      };

      if (
        (expectedStartDate !== undefined && !isValidIsoDateOnly(expectedStartDate)) ||
        (expectedCompletionDate !== undefined && !isValidIsoDateOnly(expectedCompletionDate))
      ) {
        res.status(400).json({ error: 'Start and completion dates must be YYYY-MM-DD' });
        return;
      }

      const existingProf = db
        .prepare('SELECT * FROM student_profiles WHERE user_id = ?')
        .get(studentId) as
        | {
            degree: AcademicDegree;
            expected_start_date: string;
            expected_completion_date: string;
            notes: string;
          }
        | undefined;

      const nextDegree: AcademicDegree =
        degree !== undefined
          ? ALLOWED_DEGREES.includes(degree)
            ? degree
            : 'Doctorate'
          : existingProf?.degree || 'Doctorate';
      const nextStart =
        expectedStartDate !== undefined
          ? expectedStartDate.trim()
          : existingProf?.expected_start_date || '';
      const nextComp =
        expectedCompletionDate !== undefined
          ? expectedCompletionDate.trim()
          : existingProf?.expected_completion_date || '';
      const nextNotes =
        notes !== undefined ? notes.trim().slice(0, 1000) : existingProf?.notes || '';
      const now = new Date().toISOString();

      try {
        db.transaction(() => {
          db.prepare(
            `INSERT INTO student_profiles (user_id, degree, expected_start_date, expected_completion_date, notes, updated_at)
             VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT(user_id) DO UPDATE SET
               degree = excluded.degree,
               expected_start_date = excluded.expected_start_date,
               expected_completion_date = excluded.expected_completion_date,
               notes = excluded.notes,
               updated_at = excluded.updated_at`
          ).run(studentId, nextDegree, nextStart, nextComp, nextNotes, now);

          if (primarySupervisorId !== undefined || coSupervisorIds !== undefined) {
            const currentLinks = getStudentSupervisionLinks(studentId);
            const effPrimary =
              primarySupervisorId !== undefined
                ? primarySupervisorId
                : currentLinks.primarySupervisor?.userId ?? null;
            const effCo =
              coSupervisorIds !== undefined
                ? coSupervisorIds
                : currentLinks.coSupervisors.map((c) => c.userId);
            applySupervisionLinks(studentId, effPrimary, effCo);
          }
        })();
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Failed to update student supervision details',
        });
        return;
      }

      res.json(hydrateSupervisorStudent(studentRow, actor));
    }
  );

  router.post(
    '/supervisor/students/:studentId/complete-degree',
    requireAuth,
    requireSupervisorOrAdmin,
    (req: AuthenticatedRequest, res) => {
      const actor = req.user!;
      const studentId = String(req.params.studentId);
      const studentRow = db
        .prepare(
          "SELECT id, username, display_name, email, avatar_id, is_active FROM users WHERE id = ? AND role = 'member'"
        )
        .get(studentId) as
        | {
            id: string;
            username: string;
            display_name: string;
            email: string;
            avatar_id: string;
            is_active: number;
          }
        | undefined;

      if (!studentRow) {
        res.status(404).json({ error: 'Student account not found' });
        return;
      }
      if (!canManageStudent(actor, studentId)) {
        res.status(403).json({ error: 'You are not assigned to this student supervision team' });
        return;
      }

      const {
        completedDate,
        thesisTitle,
        outcome,
        notes,
        enrollNextDegree,
        nextDegree,
        nextStartDate,
        nextCompletionDate,
        nextNotes,
      } = req.body as {
        completedDate?: string;
        thesisTitle?: string;
        outcome?: string;
        notes?: string;
        enrollNextDegree?: boolean;
        nextDegree?: AcademicDegree;
        nextStartDate?: string;
        nextCompletionDate?: string;
        nextNotes?: string;
      };

      const cleanCompletedDate =
        typeof completedDate === 'string' && completedDate.trim()
          ? completedDate.trim()
          : new Date().toISOString().slice(0, 10);

      if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanCompletedDate)) {
        res.status(400).json({ error: 'Completion date must be YYYY-MM-DD' });
        return;
      }
      if (
        (nextStartDate !== undefined && !isValidIsoDateOnly(nextStartDate)) ||
        (nextCompletionDate !== undefined && !isValidIsoDateOnly(nextCompletionDate))
      ) {
        res.status(400).json({ error: 'Next degree dates must be YYYY-MM-DD' });
        return;
      }

      const existingProf = db
        .prepare(
          'SELECT degree, expected_start_date, expected_completion_date, notes FROM student_profiles WHERE user_id = ?'
        )
        .get(studentId) as
        | {
            degree: AcademicDegree;
            expected_start_date: string;
            expected_completion_date: string;
            notes: string;
          }
        | undefined;

      const currentDegree: AcademicDegree = existingProf?.degree || 'Doctorate';
      const currentStart = existingProf?.expected_start_date || '';
      const currentExpectedEnd = existingProf?.expected_completion_date || '';
      const cleanThesisTitle = typeof thesisTitle === 'string' ? thesisTitle.trim().slice(0, 240) : '';
      const cleanOutcome =
        typeof outcome === 'string' && outcome.trim()
          ? outcome.trim().slice(0, 80)
          : 'Completed';
      const cleanNotes =
        typeof notes === 'string' && notes.trim()
          ? notes.trim().slice(0, 1000)
          : existingProf?.notes || '';

      const wantsNext = Boolean(enrollNextDegree);
      const validNextDegree: AcademicDegree = ALLOWED_DEGREES.includes(nextDegree as AcademicDegree)
        ? (nextDegree as AcademicDegree)
        : currentDegree === 'Honours'
          ? 'Masters'
          : currentDegree === 'Masters'
            ? 'Doctorate'
            : 'Postdoc';

      const recordId = crypto.randomUUID();
      const now = new Date().toISOString();

      db.transaction(() => {
        db.prepare(
          `INSERT INTO supervision_records (
             id, student_user_id, student_username, student_display_name, degree,
             expected_start_date, expected_completion_date, completed_date,
             thesis_title, outcome, notes, next_degree, recorded_by_user_id, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          recordId,
          studentRow.id,
          studentRow.username,
          studentRow.display_name,
          currentDegree,
          currentStart,
          currentExpectedEnd,
          cleanCompletedDate,
          cleanThesisTitle,
          cleanOutcome,
          cleanNotes,
          wantsNext ? validNextDegree : '',
          actor.id,
          now
        );

        const { primarySupervisor, coSupervisors } = getStudentSupervisionLinks(studentId);
        const insMember = db.prepare(
          `INSERT OR IGNORE INTO supervision_record_members (
             record_id, supervisor_user_id, supervisor_username, supervisor_display_name, relationship_type
           ) VALUES (?, ?, ?, ?, ?)`
        );

        if (primarySupervisor) {
          insMember.run(
            recordId,
            primarySupervisor.userId,
            primarySupervisor.username,
            primarySupervisor.displayName,
            'primary'
          );
        } else {
          insMember.run(recordId, actor.id, actor.username, actor.displayName, 'primary');
          db.prepare(
            "INSERT OR IGNORE INTO supervision_links (student_user_id, supervisor_user_id, relationship_type, created_at) VALUES (?, ?, 'primary', ?)"
          ).run(studentId, actor.id, now);
        }
        for (const co of coSupervisors) {
          insMember.run(recordId, co.userId, co.username, co.displayName, 'co_supervisor');
        }

        if (wantsNext) {
          db.prepare(
            `INSERT INTO student_profiles (
               user_id, degree, degree_status, completed_at, expected_start_date, expected_completion_date, notes, updated_at
             ) VALUES (?, ?, 'active', '', ?, ?, ?, ?)
             ON CONFLICT(user_id) DO UPDATE SET
               degree = excluded.degree,
               degree_status = 'active',
               completed_at = '',
               expected_start_date = excluded.expected_start_date,
               expected_completion_date = excluded.expected_completion_date,
               notes = excluded.notes,
               updated_at = excluded.updated_at`
          ).run(
            studentId,
            validNextDegree,
            (nextStartDate || cleanCompletedDate).trim(),
            (nextCompletionDate || '').trim(),
            typeof nextNotes === 'string' ? nextNotes.trim().slice(0, 1000) : '',
            now
          );
        } else {
          db.prepare(
            `INSERT INTO student_profiles (
               user_id, degree, degree_status, completed_at, expected_start_date, expected_completion_date, notes, updated_at
             ) VALUES (?, ?, 'completed', ?, ?, ?, ?, ?)
             ON CONFLICT(user_id) DO UPDATE SET
               degree_status = 'completed',
               completed_at = excluded.completed_at,
               updated_at = excluded.updated_at`
          ).run(
            studentId,
            currentDegree,
            cleanCompletedDate,
            currentStart,
            currentExpectedEnd,
            existingProf?.notes || '',
            now
          );
        }
      })();

      const createdRecord = listSupervisionRecordsForViewer(actor).find((r) => r.id === recordId);
      res.status(201).json({
        student: hydrateSupervisorStudent(studentRow, actor),
        record: createdRecord,
      });
    }
  );

  router.post(
    '/supervisor/students/:studentId/enroll-degree',
    requireAuth,
    requireSupervisorOrAdmin,
    (req: AuthenticatedRequest, res) => {
      const actor = req.user!;
      const studentId = String(req.params.studentId);
      const studentRow = db
        .prepare(
          "SELECT id, username, display_name, email, avatar_id, is_active FROM users WHERE id = ? AND role = 'member'"
        )
        .get(studentId) as
        | {
            id: string;
            username: string;
            display_name: string;
            email: string;
            avatar_id: string;
            is_active: number;
          }
        | undefined;

      if (!studentRow) {
        res.status(404).json({ error: 'Student account not found' });
        return;
      }
      if (!canManageStudent(actor, studentId)) {
        res.status(403).json({ error: 'You are not assigned to this student supervision team' });
        return;
      }

      const {
        degree,
        expectedStartDate,
        expectedCompletionDate,
        notes,
        primarySupervisorId,
        coSupervisorIds,
      } = req.body as {
        degree?: AcademicDegree;
        expectedStartDate?: string;
        expectedCompletionDate?: string;
        notes?: string;
        primarySupervisorId?: string | null;
        coSupervisorIds?: string[];
      };

      const nextDegree: AcademicDegree = ALLOWED_DEGREES.includes(degree as AcademicDegree)
        ? (degree as AcademicDegree)
        : 'Doctorate';

      if (
        (expectedStartDate !== undefined && !isValidIsoDateOnly(expectedStartDate)) ||
        (expectedCompletionDate !== undefined && !isValidIsoDateOnly(expectedCompletionDate))
      ) {
        res.status(400).json({ error: 'Start and completion dates must be YYYY-MM-DD' });
        return;
      }

      const now = new Date().toISOString();
      try {
        db.transaction(() => {
          db.prepare(
            `INSERT INTO student_profiles (
               user_id, degree, degree_status, completed_at, expected_start_date, expected_completion_date, notes, updated_at
             ) VALUES (?, ?, 'active', '', ?, ?, ?, ?)
             ON CONFLICT(user_id) DO UPDATE SET
               degree = excluded.degree,
               degree_status = 'active',
               completed_at = '',
               expected_start_date = excluded.expected_start_date,
               expected_completion_date = excluded.expected_completion_date,
               notes = excluded.notes,
               updated_at = excluded.updated_at`
          ).run(
            studentId,
            nextDegree,
            (expectedStartDate || new Date().toISOString().slice(0, 10)).trim(),
            (expectedCompletionDate || '').trim(),
            (notes || '').trim().slice(0, 1000),
            now
          );

          if (primarySupervisorId !== undefined || coSupervisorIds !== undefined) {
            const currentLinks = getStudentSupervisionLinks(studentId);
            const effPrimary =
              primarySupervisorId !== undefined
                ? primarySupervisorId
                : currentLinks.primarySupervisor?.userId ?? null;
            const effCo =
              coSupervisorIds !== undefined
                ? coSupervisorIds
                : currentLinks.coSupervisors.map((c) => c.userId);
            applySupervisionLinks(studentId, effPrimary, effCo);
          }
        })();
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Could not enroll student in new degree',
        });
        return;
      }

      res.json(hydrateSupervisorStudent(studentRow, actor));
    }
  );

  router.post(
    '/supervisor/records',
    requireAuth,
    requireSupervisorOrAdmin,
    (req: AuthenticatedRequest, res) => {
      const actor = req.user!;
      const {
        studentDisplayName,
        studentUsername,
        degree,
        expectedStartDate,
        expectedCompletionDate,
        completedDate,
        thesisTitle,
        outcome,
        notes,
        relationshipType,
      } = req.body as {
        studentDisplayName?: string;
        studentUsername?: string;
        degree?: AcademicDegree;
        expectedStartDate?: string;
        expectedCompletionDate?: string;
        completedDate?: string;
        thesisTitle?: string;
        outcome?: string;
        notes?: string;
        relationshipType?: SupervisionRelationship;
      };

      const cleanDisplay = typeof studentDisplayName === 'string' ? studentDisplayName.trim() : '';
      if (!cleanDisplay) {
        res.status(400).json({ error: 'Student name is required' });
        return;
      }
      const cleanDegree: AcademicDegree = ALLOWED_DEGREES.includes(degree as AcademicDegree)
        ? (degree as AcademicDegree)
        : 'Doctorate';
      const cleanCompletedDate =
        typeof completedDate === 'string' && completedDate.trim()
          ? completedDate.trim()
          : new Date().toISOString().slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanCompletedDate)) {
        res.status(400).json({ error: 'Completed date must be YYYY-MM-DD' });
        return;
      }
      if (
        (expectedStartDate !== undefined && !isValidIsoDateOnly(expectedStartDate)) ||
        (expectedCompletionDate !== undefined && !isValidIsoDateOnly(expectedCompletionDate))
      ) {
        res.status(400).json({ error: 'Start and expected completion dates must be YYYY-MM-DD' });
        return;
      }

      const cleanUserHandle = typeof studentUsername === 'string'
        ? studentUsername.trim().replace(/^@+/, '').toLowerCase()
        : '';
      const matchedStudent = cleanUserHandle
        ? (db
            .prepare("SELECT id, username FROM users WHERE username = ? COLLATE NOCASE AND role = 'member'")
            .get(cleanUserHandle) as { id: string; username: string } | undefined)
        : undefined;

      const recordId = crypto.randomUUID();
      const now = new Date().toISOString();
      const rel: SupervisionRelationship =
        relationshipType === 'co_supervisor' ? 'co_supervisor' : 'primary';

      db.transaction(() => {
        db.prepare(
          `INSERT INTO supervision_records (
             id, student_user_id, student_username, student_display_name, degree,
             expected_start_date, expected_completion_date, completed_date,
             thesis_title, outcome, notes, next_degree, recorded_by_user_id, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?)`
        ).run(
          recordId,
          matchedStudent?.id || null,
          matchedStudent?.username || cleanUserHandle || cleanDisplay.toLowerCase().replace(/[^a-z0-9]+/g, '.'),
          cleanDisplay.slice(0, 80),
          cleanDegree,
          (expectedStartDate || '').trim(),
          (expectedCompletionDate || '').trim(),
          cleanCompletedDate,
          (thesisTitle || '').trim().slice(0, 240),
          (outcome || '').trim().slice(0, 80) || 'Completed',
          (notes || '').trim().slice(0, 1000),
          actor.id,
          now
        );

        db.prepare(
          `INSERT INTO supervision_record_members (
             record_id, supervisor_user_id, supervisor_username, supervisor_display_name, relationship_type
           ) VALUES (?, ?, ?, ?, ?)`
        ).run(recordId, actor.id, actor.username, actor.displayName, rel);
      })();

      const created = listSupervisionRecordsForViewer(actor).find((r) => r.id === recordId);
      res.status(201).json({ record: created });
    }
  );

  router.delete(
    '/supervisor/records/:recordId',
    requireAuth,
    requireSupervisorOrAdmin,
    (req: AuthenticatedRequest, res) => {
      const actor = req.user!;
      const recordId = String(req.params.recordId);
      const existing = db
        .prepare('SELECT id, recorded_by_user_id FROM supervision_records WHERE id = ?')
        .get(recordId) as { id: string; recorded_by_user_id: string | null } | undefined;

      if (!existing) {
        res.status(404).json({ error: 'Supervision record not found' });
        return;
      }

      const isTeamMember = db
        .prepare(
          'SELECT 1 AS hit FROM supervision_record_members WHERE record_id = ? AND supervisor_user_id = ?'
        )
        .get(recordId, actor.id);

      if (actor.role !== 'admin' && existing.recorded_by_user_id !== actor.id && !isTeamMember) {
        res.status(403).json({ error: 'Permission denied for this supervision record' });
        return;
      }

      db.prepare('DELETE FROM supervision_records WHERE id = ?').run(recordId);
      res.json({ ok: true });
    }
  );

  router.post(
    '/supervisor/students/:studentId/assignments',
    requireAuth,
    requireSupervisorOrAdmin,
    (req: AuthenticatedRequest, res) => {
      const actor = req.user!;
      const studentId = String(req.params.studentId);
      const studentRow = db
        .prepare("SELECT id, is_active FROM users WHERE id = ? AND role = 'member'")
        .get(studentId) as { id: string; is_active: number } | undefined;
      if (!studentRow || !studentRow.is_active) {
        res.status(404).json({ error: 'Active student not found' });
        return;
      }
      if (!canManageStudent(actor, studentId)) {
        res.status(403).json({ error: 'You are not assigned to this student supervision team' });
        return;
      }

      const { paperId, note } = req.body as { paperId?: string; note?: string };
      const cleanPaperId = typeof paperId === 'string' ? paperId.trim() : '';
      if (!cleanPaperId) {
        res.status(400).json({ error: 'Select a paper to assign' });
        return;
      }

      const access = getPaperAccess(actor, cleanPaperId);
      if (!access.canRead) {
        res.status(403).json({ error: 'You do not have access to assign that paper' });
        return;
      }

      const paperRow = db
        .prepare('SELECT id, owner_id, title, visibility FROM papers WHERE id = ? AND deleted_at IS NULL')
        .get(cleanPaperId) as
        | { id: string; owner_id: string; title: string; visibility: PaperVisibility }
        | undefined;
      if (!paperRow) {
        res.status(404).json({ error: 'Paper not found' });
        return;
      }

      const now = new Date().toISOString();
      const cleanNote = typeof note === 'string' ? note.trim().slice(0, 400) : '';
      const assignmentId = crypto.randomUUID();

      db.transaction(() => {
        db.prepare(
          `INSERT INTO supervisor_paper_assignments (id, supervisor_user_id, student_user_id, paper_id, note, assigned_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(student_user_id, paper_id) DO UPDATE SET
             supervisor_user_id = excluded.supervisor_user_id,
             note = excluded.note,
             assigned_at = excluded.assigned_at`
        ).run(assignmentId, actor.id, studentId, cleanPaperId, cleanNote, now);

        // Ensure student can immediately access the assigned paper
        db.prepare('DELETE FROM paper_dismissals WHERE paper_id = ? AND user_id = ?').run(
          cleanPaperId,
          studentId
        );
        if (paperRow.owner_id !== studentId && paperRow.visibility !== 'shared_all') {
          db.prepare(
            `INSERT OR IGNORE INTO paper_shares (paper_id, user_id, permission, shared_by_user_id, created_at)
             VALUES (?, ?, 'read', ?, ?)`
          ).run(cleanPaperId, studentId, actor.id, now);
          if (paperRow.visibility === 'private') {
            db.prepare("UPDATE papers SET visibility = 'restricted', updated_at = ? WHERE id = ?").run(
              now,
              cleanPaperId
            );
          }
        }

        // If unassigned so far, automatically attach acting supervisor as primary so details remain visible
        const hasAnyLink = db
          .prepare('SELECT 1 AS hit FROM supervision_links WHERE student_user_id = ? LIMIT 1')
          .get(studentId);
        if (!hasAnyLink) {
          db.prepare(
            "INSERT INTO supervision_links (student_user_id, supervisor_user_id, relationship_type, created_at) VALUES (?, ?, 'primary', ?)"
          ).run(studentId, actor.id, now);
        }
      })();

      createOrBatchNotification({
        recipientUserId: studentId,
        actorUserId: actor.id,
        actorUsername: actor.username,
        type: 'paper_shared',
        paperId: cleanPaperId,
        paperTitle: paperRow.title,
      });

      const assignments = getStudentAssignedPapers(studentId);
      res.status(201).json({
        assignedPapers: assignments,
        readingActivity: getStudentReadingActivity(studentId),
      });
    }
  );

  router.delete(
    '/supervisor/students/:studentId/assignments/:paperId',
    requireAuth,
    requireSupervisorOrAdmin,
    (req: AuthenticatedRequest, res) => {
      const actor = req.user!;
      const studentId = String(req.params.studentId);
      const paperId = String(req.params.paperId);
      if (!canManageStudent(actor, studentId)) {
        res.status(403).json({ error: 'You are not assigned to this student supervision team' });
        return;
      }

      db.prepare(
        'DELETE FROM supervisor_paper_assignments WHERE student_user_id = ? AND paper_id = ?'
      ).run(studentId, paperId);

      res.json({
        ok: true,
        assignedPapers: getStudentAssignedPapers(studentId),
        readingActivity: getStudentReadingActivity(studentId),
      });
    }
  );

  router.post(
    '/supervisor/milestones',
    requireAuth,
    requireSupervisorOrAdmin,
    (req: AuthenticatedRequest, res) => {
      const actor = req.user!;
      const { studentUserId, title, category, dueDate, dueTime, notes, linkedPaperId } = req.body as {
        studentUserId?: string;
        title?: string;
        category?: SupervisorMilestoneCategory;
        dueDate?: string;
        dueTime?: string;
        notes?: string;
        linkedPaperId?: string | null;
      };

      const cleanStudentId = typeof studentUserId === 'string' ? studentUserId.trim() : '';
      const cleanTitle = typeof title === 'string' ? title.trim().slice(0, 200) : '';
      const cleanCategory: SupervisorMilestoneCategory = ALLOWED_MILESTONE_CATEGORIES.includes(
        category as SupervisorMilestoneCategory
      )
        ? (category as SupervisorMilestoneCategory)
        : 'other';

      if (!cleanStudentId || !cleanTitle) {
        res.status(400).json({ error: 'Student and deadline title are required' });
        return;
      }
      if (!dueDate || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate.trim())) {
        res.status(400).json({ error: 'A valid due date (YYYY-MM-DD) is required' });
        return;
      }
      if (dueTime !== undefined && !isValidTimeOnly(dueTime)) {
        res.status(400).json({ error: 'Due time must be formatted as HH:MM' });
        return;
      }

      const studentRow = db
        .prepare("SELECT id, display_name FROM users WHERE id = ? AND role = 'member' AND is_active = 1")
        .get(cleanStudentId) as { id: string; display_name: string } | undefined;
      if (!studentRow) {
        res.status(404).json({ error: 'Active student not found' });
        return;
      }
      if (!canManageStudent(actor, cleanStudentId)) {
        res.status(403).json({ error: 'You are not assigned to this student supervision team' });
        return;
      }

      let safePaperId: string | null = null;
      if (typeof linkedPaperId === 'string' && linkedPaperId.trim()) {
        const pId = linkedPaperId.trim();
        if (!getPaperAccess(actor, pId).canRead) {
          res.status(403).json({ error: 'You do not have access to the selected linked paper' });
          return;
        }
        const pRow = db
          .prepare('SELECT id, owner_id, visibility FROM papers WHERE id = ? AND deleted_at IS NULL')
          .get(pId) as { id: string; owner_id: string; visibility: PaperVisibility } | undefined;
        if (!pRow) {
          res.status(404).json({ error: 'Linked paper not found' });
          return;
        }
        safePaperId = pId;
      }

      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const cleanDueDate = dueDate.trim();
      const cleanDueTime = typeof dueTime === 'string' ? dueTime.trim() : '';
      const cleanNotes = typeof notes === 'string' ? notes.trim().slice(0, 1000) : '';

      db.transaction(() => {
        db.prepare(
          `INSERT INTO supervisor_milestones (
             id, supervisor_user_id, student_user_id, title, category, due_date, due_time,
             notes, linked_paper_id, status, completed_at, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, ?, ?)`
        ).run(
          id,
          actor.id,
          cleanStudentId,
          cleanTitle,
          cleanCategory,
          cleanDueDate,
          cleanDueTime,
          cleanNotes,
          safePaperId,
          now,
          now
        );

        // If student had no supervision link yet, attach acting supervisor as primary
        const hasAnyLink = db
          .prepare('SELECT 1 AS hit FROM supervision_links WHERE student_user_id = ? LIMIT 1')
          .get(cleanStudentId);
        if (!hasAnyLink) {
          db.prepare(
            "INSERT INTO supervision_links (student_user_id, supervisor_user_id, relationship_type, created_at) VALUES (?, ?, 'primary', ?)"
          ).run(cleanStudentId, actor.id, now);
        }

        if (safePaperId) {
          db.prepare('DELETE FROM paper_dismissals WHERE paper_id = ? AND user_id = ?').run(
            safePaperId,
            cleanStudentId
          );
          const pRow = db
            .prepare('SELECT owner_id, visibility FROM papers WHERE id = ?')
            .get(safePaperId) as { owner_id: string; visibility: PaperVisibility };
          if (pRow.owner_id !== cleanStudentId && pRow.visibility !== 'shared_all') {
            db.prepare(
              `INSERT OR IGNORE INTO paper_shares (paper_id, user_id, permission, shared_by_user_id, created_at)
               VALUES (?, ?, 'read', ?, ?)`
            ).run(safePaperId, cleanStudentId, actor.id, now);
            if (pRow.visibility === 'private') {
              db.prepare("UPDATE papers SET visibility = 'restricted', updated_at = ? WHERE id = ?").run(
                now,
                safePaperId
              );
            }
          }
        }
      })();

      const studentPrefs = getUserNotificationPreferences(cleanStudentId);
      if (studentPrefs.notifyOnDeadlineCreated) {
        createOrBatchNotification({
          recipientUserId: cleanStudentId,
          actorUserId: actor.id,
          actorUsername: actor.username,
          type: 'supervisor_milestone',
          paperId: safePaperId,
          paperTitle: cleanTitle,
          milestoneSummary: `@${actor.username} set ${cleanCategory} date: "${cleanTitle}" (${cleanDueDate}${cleanDueTime ? ` ${cleanDueTime}` : ''})`,
        });
      }

      // Notify team co-supervisors / primary supervisor (plus actor if self-notifications enabled)
      const { primarySupervisor, coSupervisors } = getStudentSupervisionLinks(cleanStudentId);
      const teamSupervisorIds = new Set<string>(
        [primarySupervisor?.userId, ...coSupervisors.map((c) => c.userId)].filter(
          (uid): uid is string => Boolean(uid)
        )
      );
      teamSupervisorIds.add(actor.id);

      for (const supId of teamSupervisorIds) {
        const supPrefs = getUserNotificationPreferences(supId);
        if (supId === actor.id && !supPrefs.includeSelfCreated) continue;
        if (!supPrefs.notifyOnDeadlineCreated) continue;
        if (supId !== actor.id) {
          createOrBatchNotification({
            recipientUserId: supId,
            actorUserId: actor.id,
            actorUsername: actor.username,
            type: 'supervisor_milestone',
            paperId: safePaperId,
            paperTitle: cleanTitle,
            milestoneSummary: `@${actor.username} scheduled ${cleanCategory} for ${studentRow.display_name}: "${cleanTitle}" (${cleanDueDate}${cleanDueTime ? ` ${cleanDueTime}` : ''})`,
          });
        }
      }

      // Trigger immediate reminder check if this date is already within reminder window or overdue
      syncDueMilestoneRemindersForUser(cleanStudentId);
      for (const supId of teamSupervisorIds) {
        syncDueMilestoneRemindersForUser(supId);
      }

      const created = listMilestonesForStudent(cleanStudentId).find((m) => m.id === id);
      res.status(201).json({ milestone: created });
    }
  );

  router.patch('/supervisor/milestones/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const actor = req.user!;
    const milestoneId = String(req.params.id);
    const existing = db
      .prepare('SELECT * FROM supervisor_milestones WHERE id = ?')
      .get(milestoneId) as
      | {
          id: string;
          supervisor_user_id: string;
          student_user_id: string;
          title: string;
          category: SupervisorMilestoneCategory;
          due_date: string;
          due_time: string;
          notes: string;
          linked_paper_id: string | null;
          status: SupervisorMilestoneStatus;
          completed_at: string | null;
        }
      | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Deadline / milestone not found' });
      return;
    }

    const isStudentSelf = existing.student_user_id === actor.id;
    const isSupervisorManager =
      (actor.role === 'admin' || actor.role === 'supervisor') &&
      canManageStudent(actor, existing.student_user_id);

    if (!isStudentSelf && !isSupervisorManager) {
      res.status(403).json({ error: 'Permission denied for this deadline' });
      return;
    }

    const { title, category, dueDate, dueTime, notes, linkedPaperId, status } = req.body as {
      title?: string;
      category?: SupervisorMilestoneCategory;
      dueDate?: string;
      dueTime?: string;
      notes?: string;
      linkedPaperId?: string | null;
      status?: SupervisorMilestoneStatus;
    };

    const nextStatus: SupervisorMilestoneStatus =
      status === 'completed' ? 'completed' : status === 'pending' ? 'pending' : existing.status;
    const nextCompletedAt =
      nextStatus === 'completed' ? existing.completed_at || new Date().toISOString() : null;
    const now = new Date().toISOString();

    const notifyTeamCompletion = (completedNow: boolean, labelTitle: string, paperIdForNotif: string | null) => {
      const { primarySupervisor, coSupervisors } = getStudentSupervisionLinks(existing.student_user_id);
      const studentInfo = db
        .prepare('SELECT display_name FROM users WHERE id = ?')
        .get(existing.student_user_id) as { display_name?: string } | undefined;
      const stuName = studentInfo?.display_name || 'Student';
      const supIds = new Set<string>(
        [existing.supervisor_user_id, primarySupervisor?.userId, ...coSupervisors.map((c) => c.userId)].filter(
          (id): id is string => Boolean(id)
        )
      );
      for (const supId of supIds) {
        if (supId === actor.id) continue;
        if (!getUserNotificationPreferences(supId).notifyOnDeadlineCompleted) continue;
        createOrBatchNotification({
          recipientUserId: supId,
          actorUserId: actor.id,
          actorUsername: actor.username,
          type: 'supervisor_milestone',
          paperId: paperIdForNotif,
          paperTitle: labelTitle,
          milestoneSummary: completedNow
            ? `${stuName} completed "${labelTitle}"`
            : `${stuName} reopened "${labelTitle}"`,
        });
      }
      if (actor.id !== existing.student_user_id) {
        if (getUserNotificationPreferences(existing.student_user_id).notifyOnDeadlineCompleted) {
          createOrBatchNotification({
            recipientUserId: existing.student_user_id,
            actorUserId: actor.id,
            actorUsername: actor.username,
            type: 'supervisor_milestone',
            paperId: paperIdForNotif,
            paperTitle: labelTitle,
            milestoneSummary: completedNow
              ? `@${actor.username} marked "${labelTitle}" completed`
              : `@${actor.username} reopened "${labelTitle}"`,
          });
        }
      }
    };

    if (!isSupervisorManager) {
      db.prepare(
        'UPDATE supervisor_milestones SET status = ?, completed_at = ?, updated_at = ? WHERE id = ?'
      ).run(nextStatus, nextCompletedAt, now, milestoneId);
      if (nextStatus !== existing.status) {
        notifyTeamCompletion(nextStatus === 'completed', existing.title, existing.linked_paper_id);
      }
      const updated = listMilestonesForStudent(existing.student_user_id).find(
        (m) => m.id === milestoneId
      );
      res.json({ milestone: updated });
      return;
    }

    const nextTitle =
      typeof title === 'string' && title.trim() ? title.trim().slice(0, 200) : existing.title;
    const nextCategory = ALLOWED_MILESTONE_CATEGORIES.includes(
      category as SupervisorMilestoneCategory
    )
      ? (category as SupervisorMilestoneCategory)
      : existing.category;
    if (dueDate !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate.trim())) {
      res.status(400).json({ error: 'Due date must be YYYY-MM-DD' });
      return;
    }
    if (dueTime !== undefined && !isValidTimeOnly(dueTime)) {
      res.status(400).json({ error: 'Due time must be HH:MM' });
      return;
    }
    const nextDueDate = dueDate !== undefined ? dueDate.trim() : existing.due_date;
    const nextDueTime = dueTime !== undefined ? dueTime.trim() : existing.due_time;
    const nextNotes =
      notes !== undefined ? notes.trim().slice(0, 1000) : existing.notes;
    const nextLinkedPaper =
      linkedPaperId === undefined
        ? existing.linked_paper_id
        : typeof linkedPaperId === 'string' && linkedPaperId.trim()
          ? linkedPaperId.trim()
          : null;

    if (nextLinkedPaper && !getPaperAccess(actor, nextLinkedPaper).canRead) {
      res.status(403).json({ error: 'You do not have access to the selected linked paper' });
      return;
    }

    db.transaction(() => {
      db.prepare(
        `UPDATE supervisor_milestones
         SET title = ?, category = ?, due_date = ?, due_time = ?, notes = ?,
             linked_paper_id = ?, status = ?, completed_at = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        nextTitle,
        nextCategory,
        nextDueDate,
        nextDueTime,
        nextNotes,
        nextLinkedPaper,
        nextStatus,
        nextCompletedAt,
        now,
        milestoneId
      );

      if (nextLinkedPaper && nextLinkedPaper !== existing.linked_paper_id) {
        db.prepare('DELETE FROM paper_dismissals WHERE paper_id = ? AND user_id = ?').run(
          nextLinkedPaper,
          existing.student_user_id
        );
        const pRow = db
          .prepare('SELECT owner_id, visibility FROM papers WHERE id = ?')
          .get(nextLinkedPaper) as { owner_id: string; visibility: PaperVisibility } | undefined;
        if (pRow && pRow.owner_id !== existing.student_user_id && pRow.visibility !== 'shared_all') {
          db.prepare(
            `INSERT OR IGNORE INTO paper_shares (paper_id, user_id, permission, shared_by_user_id, created_at)
             VALUES (?, ?, 'read', ?, ?)`
          ).run(nextLinkedPaper, existing.student_user_id, actor.id, now);
          if (pRow.visibility === 'private') {
            db.prepare("UPDATE papers SET visibility = 'restricted', updated_at = ? WHERE id = ?").run(
              now,
              nextLinkedPaper
            );
          }
        }
      }
    })();

    if (nextStatus !== existing.status) {
      notifyTeamCompletion(nextStatus === 'completed', nextTitle, nextLinkedPaper);
    }
    if (nextDueDate !== existing.due_date && nextStatus === 'pending') {
      syncDueMilestoneRemindersForUser(existing.student_user_id);
      syncDueMilestoneRemindersForUser(actor.id);
    }

    const updated = listMilestonesForStudent(existing.student_user_id).find(
      (m) => m.id === milestoneId
    );
    res.json({ milestone: updated });
  });

  router.delete(
    '/supervisor/milestones/:id',
    requireAuth,
    requireSupervisorOrAdmin,
    (req: AuthenticatedRequest, res) => {
      const actor = req.user!;
      const milestoneId = String(req.params.id);
      const existing = db
        .prepare('SELECT id, student_user_id FROM supervisor_milestones WHERE id = ?')
        .get(milestoneId) as { id: string; student_user_id: string } | undefined;

      if (!existing) {
        res.status(404).json({ error: 'Milestone not found' });
        return;
      }
      if (!canManageStudent(actor, existing.student_user_id)) {
        res.status(403).json({ error: 'Permission denied' });
        return;
      }

      db.prepare('DELETE FROM supervisor_milestones WHERE id = ?').run(milestoneId);
      res.json({ ok: true });
    }
  );

  router.get('/supervision/me', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    syncDueMilestoneRemindersForUser(user.id);
    const prof = db
      .prepare(
        'SELECT degree, degree_status, completed_at, expected_start_date, expected_completion_date, notes FROM student_profiles WHERE user_id = ?'
      )
      .get(user.id) as
      | {
          degree: AcademicDegree;
          degree_status: DegreeStatus;
          completed_at: string;
          expected_start_date: string;
          expected_completion_date: string;
          notes: string;
        }
      | undefined;

    const { primarySupervisor, coSupervisors } = getStudentSupervisionLinks(user.id);
    const payload: StudentSupervisionOverview = {
      profile: {
        degree: prof?.degree || 'Doctorate',
        degreeStatus: prof?.degree_status === 'completed' ? 'completed' : 'active',
        completedAt: prof?.completed_at || '',
        expectedStartDate: prof?.expected_start_date || '',
        expectedCompletionDate: prof?.expected_completion_date || '',
        notes: prof?.notes || '',
      },
      primarySupervisor,
      coSupervisors,
      readingActivity: getStudentReadingActivity(user.id),
      assignedPapers: getStudentAssignedPapers(user.id),
      milestones: listMilestonesForStudent(user.id),
      completedDegrees: listCompletedDegreesForStudent(user.id),
      notificationPreferences: getUserNotificationPreferences(user.id),
    };

    res.json(payload);
  });

  // ---------------- ADMIN METADATA BACKUPS & RESTORE ----------------
  router.get('/admin/backups', requireAuth, requireAdmin, (_req, res) => {
    const data: BackupListResponse = listRetainedBackups();
    res.json(data);
  });

  router.post('/admin/backups', requireAuth, requireAdmin, (_req, res) => {
    const snapshot = saveBackupSnapshotToDisk('manual');
    const listing = listRetainedBackups();
    res.status(201).json({ snapshot, ...listing });
  });

  router.get('/admin/backups/export', requireAuth, requireAdmin, (_req, res) => {
    const { filename, buffer } = exportMetadataBackupBuffer('manual');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(buffer);
  });

  router.get('/admin/backups/:filename/download', requireAuth, requireAdmin, (req, res) => {
    const filename = String(req.params.filename || '');
    if (!isValidBackupFilename(filename)) {
      res.status(400).json({ error: 'Invalid backup filename' });
      return;
    }
    try {
      const { buffer } = readRetainedBackupFile(filename);
      const isGzip = filename.endsWith('.gz');
      res.setHeader(
        'Content-Type',
        isGzip ? 'application/gzip' : 'application/json; charset=utf-8'
      );
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.send(buffer);
    } catch (err) {
      res.status(404).json({
        error: err instanceof Error ? err.message : 'Backup file not found',
      });
    }
  });

  router.post('/admin/backups/:filename/restore', requireAuth, requireAdmin, (req, res) => {
    const filename = String(req.params.filename || '');
    if (!isValidBackupFilename(filename)) {
      res.status(400).json({ error: 'Invalid backup filename' });
      return;
    }
    try {
      const { buffer } = readRetainedBackupFile(filename);
      const payload = parseAndValidateBackupBuffer(buffer);
      const token = extractBearerToken(req);
      const result: BackupRestoreResult = restoreMetadataBackup(
        payload,
        token ? hashToken(token) : undefined
      );
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to restore backup snapshot',
      });
    }
  });

  router.post(
    '/admin/backups/restore',
    requireAuth,
    requireAdmin,
    backupUpload.single('backup'),
    (req, res) => {
      try {
        let rawBuffer: Buffer | null = null;
        if (req.file?.buffer) {
          rawBuffer = req.file.buffer;
        } else if (req.body && typeof req.body === 'object' && Object.keys(req.body).length > 0) {
          rawBuffer = Buffer.from(JSON.stringify(req.body), 'utf8');
        }
        if (!rawBuffer) {
          res.status(400).json({ error: 'Upload a valid Folio backup file (.json or .json.gz)' });
          return;
        }
        const payload = parseAndValidateBackupBuffer(rawBuffer);
        const token = extractBearerToken(req);
        const result: BackupRestoreResult = restoreMetadataBackup(
          payload,
          token ? hashToken(token) : undefined
        );
        res.json(result);
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Failed to validate or restore backup',
        });
      }
    }
  );

  router.delete('/admin/backups/:filename', requireAuth, requireAdmin, (req, res) => {
    const filename = String(req.params.filename || '');
    if (!isValidBackupFilename(filename)) {
      res.status(400).json({ error: 'Invalid backup filename' });
      return;
    }
    try {
      deleteRetainedBackupFile(filename);
      res.json({ ok: true, ...listRetainedBackups() });
    } catch (err) {
      res.status(404).json({
        error: err instanceof Error ? err.message : 'Backup file not found',
      });
    }
  });

  return router;
}
