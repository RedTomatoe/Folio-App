import crypto from 'crypto';
import { db } from './db.ts';
import type {
  NotificationItem,
  NotificationPreferences,
  NotificationType,
} from '../src/types/folio.ts';

const BATCH_WINDOW_MS = 30 * 60 * 1000;
const MAX_NOTIFICATIONS_PER_USER = 30;

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  notifyOnDeadlineCreated: true,
  notifyOnDeadlineCompleted: true,
  notifyUpcomingDeadlines: true,
  reminderDaysBefore: 3,
  notifyOverdueDeadlines: true,
  includeSelfCreated: true,
};

export function getUserNotificationPreferences(userId: string): NotificationPreferences {
  const row = db
    .prepare(
      `SELECT notify_on_deadline_created, notify_on_deadline_completed,
              notify_upcoming_deadlines, reminder_days_before,
              notify_overdue_deadlines, include_self_created
       FROM notification_preferences
       WHERE user_id = ?`
    )
    .get(userId) as
    | {
        notify_on_deadline_created: number;
        notify_on_deadline_completed: number;
        notify_upcoming_deadlines: number;
        reminder_days_before: number;
        notify_overdue_deadlines: number;
        include_self_created: number;
      }
    | undefined;

  if (!row) {
    return { ...DEFAULT_NOTIFICATION_PREFERENCES };
  }

  return {
    notifyOnDeadlineCreated: Boolean(row.notify_on_deadline_created),
    notifyOnDeadlineCompleted: Boolean(row.notify_on_deadline_completed),
    notifyUpcomingDeadlines: Boolean(row.notify_upcoming_deadlines),
    reminderDaysBefore: Math.min(30, Math.max(0, Number(row.reminder_days_before) || 0)),
    notifyOverdueDeadlines: Boolean(row.notify_overdue_deadlines),
    includeSelfCreated: Boolean(row.include_self_created),
  };
}

export function updateUserNotificationPreferences(
  userId: string,
  patch: Partial<NotificationPreferences>
): NotificationPreferences {
  const current = getUserNotificationPreferences(userId);
  const next: NotificationPreferences = {
    notifyOnDeadlineCreated:
      typeof patch.notifyOnDeadlineCreated === 'boolean'
        ? patch.notifyOnDeadlineCreated
        : current.notifyOnDeadlineCreated,
    notifyOnDeadlineCompleted:
      typeof patch.notifyOnDeadlineCompleted === 'boolean'
        ? patch.notifyOnDeadlineCompleted
        : current.notifyOnDeadlineCompleted,
    notifyUpcomingDeadlines:
      typeof patch.notifyUpcomingDeadlines === 'boolean'
        ? patch.notifyUpcomingDeadlines
        : current.notifyUpcomingDeadlines,
    reminderDaysBefore:
      typeof patch.reminderDaysBefore === 'number' && !Number.isNaN(patch.reminderDaysBefore)
        ? Math.min(30, Math.max(0, Math.round(patch.reminderDaysBefore)))
        : current.reminderDaysBefore,
    notifyOverdueDeadlines:
      typeof patch.notifyOverdueDeadlines === 'boolean'
        ? patch.notifyOverdueDeadlines
        : current.notifyOverdueDeadlines,
    includeSelfCreated:
      typeof patch.includeSelfCreated === 'boolean'
        ? patch.includeSelfCreated
        : current.includeSelfCreated,
  };

  db.prepare(
    `INSERT INTO notification_preferences (
       user_id, notify_on_deadline_created, notify_on_deadline_completed,
       notify_upcoming_deadlines, reminder_days_before,
       notify_overdue_deadlines, include_self_created, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       notify_on_deadline_created = excluded.notify_on_deadline_created,
       notify_on_deadline_completed = excluded.notify_on_deadline_completed,
       notify_upcoming_deadlines = excluded.notify_upcoming_deadlines,
       reminder_days_before = excluded.reminder_days_before,
       notify_overdue_deadlines = excluded.notify_overdue_deadlines,
       include_self_created = excluded.include_self_created,
       updated_at = excluded.updated_at`
  ).run(
    userId,
    next.notifyOnDeadlineCreated ? 1 : 0,
    next.notifyOnDeadlineCompleted ? 1 : 0,
    next.notifyUpcomingDeadlines ? 1 : 0,
    next.reminderDaysBefore,
    next.notifyOverdueDeadlines ? 1 : 0,
    next.includeSelfCreated ? 1 : 0,
    new Date().toISOString()
  );

  return next;
}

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
  allowSelf?: boolean;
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
    allowSelf = false,
  } = params;

  if (!recipientUserId || (!allowSelf && recipientUserId === actorUserId)) return;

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

function dayDiffIso(fromIso: string, toIso: string): number {
  const fromMs = Date.parse(`${fromIso}T00:00:00Z`);
  const toMs = Date.parse(`${toIso}T00:00:00Z`);
  if (Number.isNaN(fromMs) || Number.isNaN(toMs)) return 9999;
  return Math.round((toMs - fromMs) / 86400000);
}

export function syncDueMilestoneRemindersForUser(userId: string): void {
  const prefs = getUserNotificationPreferences(userId);
  if (!prefs.notifyUpcomingDeadlines && !prefs.notifyOverdueDeadlines) return;

  const todayIso = new Date().toISOString().slice(0, 10);
  const rows = db
    .prepare(
      `SELECT DISTINCT m.id, m.supervisor_user_id, m.student_user_id, m.title, m.category,
              m.due_date, m.due_time, m.linked_paper_id,
              sup.username AS supervisor_username,
              stu.display_name AS student_display_name
       FROM supervisor_milestones m
       JOIN users sup ON sup.id = m.supervisor_user_id
       JOIN users stu ON stu.id = m.student_user_id
       LEFT JOIN supervision_links sl
         ON sl.student_user_id = m.student_user_id AND sl.supervisor_user_id = ?
       WHERE m.status = 'pending'
         AND stu.is_active = 1
         AND (
           m.student_user_id = ?
           OR m.supervisor_user_id = ?
           OR sl.supervisor_user_id IS NOT NULL
         )`
    )
    .all(userId, userId, userId) as Array<{
    id: string;
    supervisor_user_id: string;
    student_user_id: string;
    title: string;
    category: string;
    due_date: string;
    due_time: string;
    linked_paper_id: string | null;
    supervisor_username: string;
    student_display_name: string;
  }>;

  const checkDispatched = db.prepare(
    `SELECT 1 AS hit FROM milestone_reminder_dispatches
     WHERE milestone_id = ? AND recipient_user_id = ? AND stage = ? AND due_date_snapshot = ?`
  );
  const insertDispatch = db.prepare(
    `INSERT OR IGNORE INTO milestone_reminder_dispatches
     (milestone_id, recipient_user_id, stage, due_date_snapshot, dispatched_at)
     VALUES (?, ?, ?, ?, ?)`
  );

  const nowIso = new Date().toISOString();

  for (const m of rows) {
    const isStudentRecipient = m.student_user_id === userId;
    if (!isStudentRecipient && !prefs.includeSelfCreated && m.supervisor_user_id === userId) {
      continue;
    }

    const daysUntil = dayDiffIso(todayIso, m.due_date);
    let stage: 'upcoming' | 'overdue' | null = null;
    if (daysUntil < 0 && prefs.notifyOverdueDeadlines) {
      stage = 'overdue';
    } else if (
      daysUntil >= 0 &&
      daysUntil <= prefs.reminderDaysBefore &&
      prefs.notifyUpcomingDeadlines
    ) {
      stage = 'upcoming';
    }

    if (!stage) continue;

    if (checkDispatched.get(m.id, userId, stage, m.due_date)) continue;

    const shortTitle = m.title.length > 56 ? `${m.title.slice(0, 53).trim()}...` : m.title;
    const timeSuffix = m.due_time ? ` at ${m.due_time}` : '';
    let summary: string;
    if (stage === 'overdue') {
      const daysAgo = Math.abs(daysUntil);
      summary = isStudentRecipient
        ? `Overdue (${daysAgo}d): ${m.category} "${shortTitle}" was due ${m.due_date}${timeSuffix}`
        : `Overdue (${daysAgo}d) for ${m.student_display_name}: ${m.category} "${shortTitle}" (${m.due_date}${timeSuffix})`;
    } else if (daysUntil === 0) {
      summary = isStudentRecipient
        ? `Due today: ${m.category} "${shortTitle}" (${m.due_date}${timeSuffix})`
        : `Due today for ${m.student_display_name}: ${m.category} "${shortTitle}" (${m.due_date}${timeSuffix})`;
    } else {
      summary = isStudentRecipient
        ? `Upcoming in ${daysUntil}d: ${m.category} "${shortTitle}" (${m.due_date}${timeSuffix})`
        : `Upcoming in ${daysUntil}d for ${m.student_display_name}: ${m.category} "${shortTitle}" (${m.due_date}${timeSuffix})`;
    }

    createOrBatchNotification({
      recipientUserId: userId,
      actorUserId: m.supervisor_user_id,
      actorUsername: m.supervisor_username,
      type: 'supervisor_milestone',
      paperId: m.linked_paper_id,
      paperTitle: m.title,
      milestoneSummary: summary,
      allowSelf: true,
    });

    insertDispatch.run(m.id, userId, stage, m.due_date, nowIso);
  }
}

export function getNotificationsForUser(userId: string): {
  unreadCount: number;
  notifications: NotificationItem[];
} {
  syncDueMilestoneRemindersForUser(userId);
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
