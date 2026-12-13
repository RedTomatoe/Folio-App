import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { db, mapUserRowToPublic, type RawUserRow } from './db.ts';
import type { UserPublic } from '../src/types/folio.ts';

export interface AuthenticatedRequest extends Request {
  user?: UserPublic;
  sessionTokenHash?: string;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function randomCodeGroup(length: number): string {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return out;
}

export function generateRecoveryKey(): string {
  return `FOLIO-${randomCodeGroup(4)}-${randomCodeGroup(4)}-${randomCodeGroup(4)}`;
}

export function generateResetCode(): string {
  return `RST-${randomCodeGroup(4)}-${randomCodeGroup(4)}`;
}

export function normalizeRecoveryCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

export function createSession(userId: string): string {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const expires = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  db.prepare(
    'INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)'
  ).run(tokenHash, userId, expires.toISOString(), now.toISOString());
  return rawToken;
}

export function getUserFromToken(
  rawToken: string | undefined
): { user: UserPublic; tokenHash: string } | null {
  if (!rawToken) return null;
  const tokenHash = hashToken(rawToken);
  const row = db
    .prepare(
      `SELECT u.id, u.username, u.display_name, u.email, u.role, u.is_active,
              u.avatar_id, u.default_citation_template_id, u.default_collection,
              u.folder_structure, u.naming_pattern, u.gemini_key_hint,
              CASE WHEN u.encrypted_gemini_key IS NOT NULL AND u.encrypted_gemini_key != '' THEN 1 ELSE 0 END AS has_gemini_key,
              u.created_at, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash) as (RawUserRow & { expires_at: string }) | undefined;

  if (!row) return null;
  if (!row.is_active || new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    return null;
  }
  return {
    tokenHash,
    user: mapUserRowToPublic(row),
  };
}

export function extractBearerToken(req: Request): string | undefined {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return undefined;
  return header.slice(7).trim();
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  const result = getUserFromToken(token);
  if (!result) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  req.user = result.user;
  req.sessionTokenHash = result.tokenHash;
  next();
}

export function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  if (req.user.role !== 'admin') {
    res.status(403).json({ error: 'Administrator access required' });
    return;
  }
  next();
}

export function requireSupervisorOrAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  if (req.user.role !== 'admin' && req.user.role !== 'supervisor') {
    res.status(403).json({ error: 'Supervisor or administrator access required' });
    return;
  }
  next();
}

export function getUserCount(): number {
  const row = db.prepare('SELECT COUNT(*) AS count FROM users').get() as { count: number };
  return row.count;
}

export function getFirstAdminId(): string | null {
  const row = db
    .prepare(
      "SELECT id FROM users WHERE role = 'admin' AND is_active = 1 ORDER BY created_at ASC LIMIT 1"
    )
    .get() as { id: string } | undefined;
  if (row) return row.id;
  const anyUser = db.prepare('SELECT id FROM users ORDER BY created_at ASC LIMIT 1').get() as
    | { id: string }
    | undefined;
  return anyUser ? anyUser.id : null;
}

export function getPaperAccess(
  user: UserPublic,
  paperId: string
): { canRead: boolean; canEdit: boolean; mentionShared: boolean } {
  const paper = db
    .prepare('SELECT id, owner_id, visibility, deleted_at FROM papers WHERE id = ?')
    .get(paperId) as
    | { id: string; owner_id: string; visibility: string; deleted_at: string | null }
    | undefined;
  if (!paper || paper.deleted_at !== null) {
    return { canRead: false, canEdit: false, mentionShared: false };
  }
  if (paper.owner_id === user.id) {
    return { canRead: true, canEdit: true, mentionShared: false };
  }

  const dismissed = db
    .prepare('SELECT 1 AS hit FROM paper_dismissals WHERE paper_id = ? AND user_id = ? LIMIT 1')
    .get(paperId, user.id) as { hit: number } | undefined;
  if (dismissed) {
    return { canRead: false, canEdit: false, mentionShared: false };
  }

  const share = db
    .prepare('SELECT permission FROM paper_shares WHERE paper_id = ? AND user_id = ?')
    .get(paperId, user.id) as { permission: 'read' | 'edit' } | undefined;

  const mention = db
    .prepare(
      `SELECT 1 AS hit
       FROM comment_mentions cm
       JOIN comments c ON c.id = cm.comment_id
       WHERE c.paper_id = ? AND cm.mentioned_user_id = ?
       LIMIT 1`
    )
    .get(paperId, user.id) as { hit: number } | undefined;

  const groupShared = db
    .prepare(
      `SELECT 1 AS hit
       FROM groups g
       WHERE g.reading_now_paper_id = ?
         AND (
           g.is_all_members = 1
           OR EXISTS (
             SELECT 1 FROM group_members gm
             WHERE gm.group_id = g.id AND gm.user_id = ?
           )
         )
       LIMIT 1`
    )
    .get(paperId, user.id) as { hit: number } | undefined;

  const mentionShared = Boolean(mention);
  const canRead =
    paper.visibility === 'shared_all' ||
    Boolean(share) ||
    mentionShared ||
    Boolean(groupShared);
  const canEdit = share?.permission === 'edit';
  return { canRead, canEdit, mentionShared };
}
