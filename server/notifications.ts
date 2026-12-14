import crypto from 'crypto';
import { db } from './db.ts';
import type { NotificationItem, NotificationType } from '../src/types/folio.ts';

const BATCH_WINDOW_MS = 30 * 60 * 1000;
const MAX_NOTIFICATIONS_PER_USER = 30;

export function createOrBatchNotification(params: {
  recipientUserId: string;
  actorUserId: string;
  actorUsername: string;
  type: NotificationType;
  paperId: string | null;
  paperTitle: string;
  commentId?: string | null;
  groupName?: string;
  milestoneSummary?: string;
}): void {
  const {
    recipientUserId,
    actorUserId,
    actorUsername,
    type,
    paperId,
    paperTitle,
    commentId = null,
    groupName,
    milestoneSummary,
  } = params;

  if (!recipientUserId || recipientUserId === actorUserId) return;

  const now = new Date();
  const nowIso = now.toISOString();
  const cutoffIso = new Date(now.getTime() - BATCH_WINDOW_MS).toISOString();

  // Check if there is already an unread notification from the same actor and type within the batching window,
  // or if the user already has >= 3 unread notifications of this type (to prevent flooding).
  // Supervisor milestones are stored individually so every date/deadline remains visible.
  const existingFromActor =
    type === 'supervisor_milestone'
      ? undefined
      : (db
          .prepare(
            `SELECT id, paper_id, paper_title, batch_count
             FROM notifications
             WHERE recipient_user_id = ? AND actor_user_id = ? AND type = ? AND is_read = 0 AND updated_at >= ?
             ORDER BY updated_at DESC
             LIMIT 1`
          )
          .get(recipientUserId, actorUserId, type, cutoffIso) as
          | { id: string; paper_id: string | null; paper_title: string; batch_count: number }
          | undefined);

  const existingAnyUnread =
    type === 'supervisor_milestone'
      ? undefined
      : existingFromActor ??
        (() => {
          const unreadCount = db
            .prepare(
              'SELECT COUNT(*) AS c FROM notifications WHERE recipient_user_id = ? AND type = ? AND is_read = 0'
            )
            .get(recipientUserId, type) as { c: number };
          if (unreadCount.c < 3) return undefined;
          return db
            .prepare(
              `SELECT id, paper_id, paper_title, batch_count
               FROM notifications
               WHERE recipient_user_id = ? AND type = ? AND is_read = 0
               ORDER BY updated_at DESC
               LIMIT 1`
            )
            .get(recipientUserId, type) as
            | { id: string; paper_id: string | null; paper_title: string; batch_count: number }
            | undefined;
        })();

  const shortTitle =
    paperTitle.length > 64 ? `${paperTitle.slice(0, 61).trim()}...` : paperTitle;

  if (existingAnyUnread) {
    const nextCount = existingAnyUnread.batch_count + 1;
    let summary: string;

    if (type === 'paper_shared') {
      summary = `@${actorUsername} shared ${nextCount} papers with you (latest: "${shortTitle}")`;
    } else if (type === 'group_reading_now') {
      summary = `@${actorUsername} updated Reading Now${groupName ? ` in ${groupName}` : ''} (${nextCount} updates · latest: "${shortTitle}")`;
    } else if (existingAnyUnread.paper_id === paperId) {
      summary = `@${actorUsername} mentioned you ${nextCount} times on "${shortTitle}"`;
    } else {
      summary = `@${actorUsername} tagged you in ${nextCount} comments (latest: "${shortTitle}")`;
    }

    // If batched across multiple distinct papers, keep paper_id null for paper_shared so clicking opens Shared With Me
    const nextPaperId =
      existingAnyUnread.paper_id === paperId ? paperId : type === 'group_reading_now' ? paperId : null;

    db.prepare(
      `UPDATE notifications
       SET paper_id = ?, paper_title = ?, comment_id = ?, summary = ?, batch_count = ?, updated_at = ?
       WHERE id = ?`
    ).run(nextPaperId, paperTitle, commentId, summary, nextCount, nowIso, existingAnyUnread.id);
    return;
  }

  const singleSummary =
    type === 'paper_shared'
      ? `@${actorUsername} shared "${shortTitle}" with you`
      : type === 'group_reading_now'
        ? `@${actorUsername} set Reading Now${groupName ? ` in ${groupName}` : ''}: "${shortTitle}"`
        : type === 'supervisor_milestone'
          ? milestoneSummary || `@${actorUsername} scheduled "${shortTitle}"`
          : `@${actorUsername} mentioned you in a comment on "${shortTitle}"`;

  db.prepare(
    `INSERT INTO notifications (
      id, recipient_user_id, actor_user_id, type, paper_id, paper_title,
      comment_id, summary, batch_count, is_read, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?)`
  ).run(
    crypto.randomUUID(),
    recipientUserId,
    actorUserId,
    type,
    paperId,
    paperTitle,
    commentId,
    singleSummary,
    nowIso,
    nowIso
  );

  // Cap stored notifications per user (prune oldest read items first, then oldest overall)
  const totalRow = db
    .prepare('SELECT COUNT(*) AS c FROM notifications WHERE recipient_user_id = ?')
    .get(recipientUserId) as { c: number };
  if (totalRow.c > MAX_NOTIFICATIONS_PER_USER) {
    const excess = totalRow.c - MAX_NOTIFICATIONS_PER_USER;
    db.prepare(
      `DELETE FROM notifications
       WHERE id IN (
         SELECT id FROM notifications
         WHERE recipient_user_id = ?
         ORDER BY is_read DESC, updated_at ASC
         LIMIT ?
       )`
    ).run(recipientUserId, excess);
  }
}

export function getNotificationsForUser(userId: string): {
  unreadCount: number;
  notifications: NotificationItem[];
} {
  const unreadRow = db
    .prepare(
      'SELECT COUNT(*) AS c FROM notifications WHERE recipient_user_id = ? AND is_read = 0'
    )
    .get(userId) as { c: number };

  const rows = db
    .prepare(
      `SELECT n.id, n.type, COALESCE(u.username, 'system') AS actor_username,
              COALESCE(u.display_name, 'System') AS actor_display_name,
              n.paper_id, n.paper_title, n.comment_id, n.summary,
              n.batch_count, n.is_read, n.created_at, n.updated_at
       FROM notifications n
       LEFT JOIN users u ON u.id = n.actor_user_id
       WHERE n.recipient_user_id = ?
       ORDER BY n.is_read ASC, n.updated_at DESC
       LIMIT 25`
    )
    .all(userId) as Array<{
    id: string;
    type: NotificationType;
    actor_username: string;
    actor_display_name: string;
    paper_id: string | null;
    paper_title: string;
    comment_id: string | null;
    summary: string;
    batch_count: number;
    is_read: number;
    created_at: string;
    updated_at: string;
  }>;

  return {
    unreadCount: unreadRow.c,
    notifications: rows.map((r) => ({
      id: r.id,
      type: r.type,
      actorUsername: r.actor_username,
      actorDisplayName: r.actor_display_name,
      paperId: r.paper_id,
      paperTitle: r.paper_title,
      commentId: r.comment_id,
      summary: r.summary,
      batchCount: r.batch_count,
      isRead: Boolean(r.is_read),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    })),
  };
}
