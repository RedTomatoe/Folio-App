import crypto from 'crypto';
import { db } from './db.ts';
import type {
  BadgeCategory,
  BadgeDefinition,
  BadgeIconKey,
  BadgeMetric,
  BadgeTier,
  UserBadgeProgressItem,
  UserBadgesSummary,
  UserEarnedBadge,
} from '../src/types/folio.ts';

interface RawBadgeDefRow {
  id: string;
  slug: string;
  name: string;
  description: string;
  category: BadgeCategory;
  metric: BadgeMetric;
  threshold: number;
  tier: BadgeTier;
  icon_key: BadgeIconKey;
  color_hex: string;
  is_yearly: number;
  is_enabled: number;
  sort_order: number;
  earned_count?: number;
  created_at: string;
  updated_at: string;
}

export function mapBadgeDefinition(row: RawBadgeDefRow): BadgeDefinition {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description || '',
    category: row.category,
    metric: row.metric,
    threshold: row.threshold,
    tier: row.tier,
    iconKey: row.icon_key,
    colorHex: row.color_hex || '#1e3a8a',
    isYearly: Boolean(row.is_yearly),
    isEnabled: Boolean(row.is_enabled),
    sortOrder: row.sort_order ?? 0,
    ...(typeof row.earned_count === 'number' ? { earnedCount: row.earned_count } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listAllBadgeDefinitions(includeCounts = false): BadgeDefinition[] {
  const sql = includeCounts
    ? `SELECT bd.*,
              (SELECT COUNT(*) FROM user_badges ub WHERE ub.badge_id = bd.id) AS earned_count
       FROM badge_definitions bd
       ORDER BY bd.sort_order ASC, bd.created_at ASC`
    : `SELECT bd.*
       FROM badge_definitions bd
       ORDER BY bd.sort_order ASC, bd.created_at ASC`;
  const rows = db.prepare(sql).all() as RawBadgeDefRow[];
  return rows.map(mapBadgeDefinition);
}

interface UserMetricSnapshot {
  yearlyReads: Map<number, number>;
  papersReadAllTime: number;
  papersCollected: number;
  distinctTags: number;
  papersRatedOrCommented: number;
  groupMessages: number;
}

function getUserMetricsSnapshot(userId: string): UserMetricSnapshot {
  const yearlyRows = db
    .prepare(
      `SELECT pr.read_year AS yr, COUNT(*) AS cnt
       FROM paper_reads pr
       JOIN papers p ON p.id = pr.paper_id
       WHERE pr.user_id = ? AND p.deleted_at IS NULL
       GROUP BY pr.read_year`
    )
    .all(userId) as Array<{ yr: number; cnt: number }>;

  const yearlyReads = new Map<number, number>();
  let papersReadAllTime = 0;
  for (const r of yearlyRows) {
    yearlyReads.set(r.yr, r.cnt);
    papersReadAllTime += r.cnt;
  }

  const collectedRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM papers WHERE owner_id = ? AND deleted_at IS NULL')
    .get(userId) as { cnt: number };

  const tagsRow = db
    .prepare(
      `SELECT COUNT(DISTINCT pt.tag_id) AS cnt
       FROM paper_tags pt
       JOIN papers p ON p.id = pt.paper_id
       WHERE p.deleted_at IS NULL
         AND (
           p.owner_id = ?
           OR p.visibility = 'shared_all'
           OR EXISTS (SELECT 1 FROM paper_shares ps WHERE ps.paper_id = p.id AND ps.user_id = ?)
         )`
    )
    .get(userId, userId) as { cnt: number };

  const engagedRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM (
         SELECT paper_id FROM paper_ratings WHERE user_id = ?
         UNION
         SELECT paper_id FROM comments WHERE author_id = ?
       ) e`
    )
    .get(userId, userId) as { cnt: number };

  const groupMsgRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM group_messages WHERE author_id = ?')
    .get(userId) as { cnt: number };

  return {
    yearlyReads,
    papersReadAllTime,
    papersCollected: collectedRow.cnt,
    distinctTags: tagsRow.cnt,
    papersRatedOrCommented: engagedRow.cnt,
    groupMessages: groupMsgRow.cnt,
  };
}

function getMetricValueForYear(
  snapshot: UserMetricSnapshot,
  metric: BadgeMetric,
  year: number
): number {
  switch (metric) {
    case 'papers_read_year':
      return snapshot.yearlyReads.get(year) ?? 0;
    case 'papers_collected':
      return snapshot.papersCollected;
    case 'distinct_tags':
      return snapshot.distinctTags;
    case 'papers_rated_or_commented':
      return snapshot.papersRatedOrCommented;
    case 'group_messages':
      return snapshot.groupMessages;
    default:
      return 0;
  }
}

export function syncUserBadges(userId: string): UserEarnedBadge[] {
  const defs = listAllBadgeDefinitions().filter((d) => d.isEnabled);
  const snapshot = getUserMetricsSnapshot(userId);
  const currentYear = new Date().getFullYear();

  const yearsSet = new Set<number>([currentYear, ...snapshot.yearlyReads.keys()]);
  const years = Array.from(yearsSet).sort((a, b) => a - b);

  const existingRows = db
    .prepare('SELECT id, badge_id, award_year, progress_value, earned_at FROM user_badges WHERE user_id = ?')
    .all(userId) as Array<{
    id: string;
    badge_id: string;
    award_year: number;
    progress_value: number;
    earned_at: string;
  }>;

  const existingMap = new Map<string, { id: string; earned_at: string }>();
  for (const row of existingRows) {
    existingMap.set(`${row.badge_id}:${row.award_year}`, {
      id: row.id,
      earned_at: row.earned_at,
    });
  }

  const shouldExistKeys = new Set<string>();
  const newlyEarned: UserEarnedBadge[] = [];
  const now = new Date().toISOString();

  const insertStmt = db.prepare(
    `INSERT INTO user_badges (id, user_id, badge_id, award_year, progress_value, earned_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  );
  const updateProgressStmt = db.prepare(
    'UPDATE user_badges SET progress_value = ? WHERE id = ?'
  );

  db.transaction(() => {
    for (const def of defs) {
      if (def.isYearly || def.metric === 'papers_read_year') {
        for (const yr of years) {
          const val = getMetricValueForYear(snapshot, def.metric, yr);
          const key = `${def.id}:${yr}`;
          if (val >= def.threshold) {
            shouldExistKeys.add(key);
            const prev = existingMap.get(key);
            if (!prev) {
              const id = crypto.randomUUID();
              insertStmt.run(id, userId, def.id, yr, val, now);
              newlyEarned.push({
                id,
                badgeId: def.id,
                awardYear: yr,
                progressValue: val,
                earnedAt: now,
                badge: def,
              });
            } else {
              updateProgressStmt.run(val, prev.id);
            }
          }
        }
      } else {
        const val = getMetricValueForYear(snapshot, def.metric, currentYear);
        const key = `${def.id}:0`;
        if (val >= def.threshold) {
          shouldExistKeys.add(key);
          const prev = existingMap.get(key);
          if (!prev) {
            const id = crypto.randomUUID();
            insertStmt.run(id, userId, def.id, 0, val, now);
            newlyEarned.push({
              id,
              badgeId: def.id,
              awardYear: 0,
              progressValue: val,
              earnedAt: now,
              badge: def,
            });
          } else {
            updateProgressStmt.run(val, prev.id);
          }
        }
      }
    }

    // Remove awards whose live count dropped below threshold (or disabled definitions)
    const delStmt = db.prepare('DELETE FROM user_badges WHERE id = ?');
    for (const row of existingRows) {
      const key = `${row.badge_id}:${row.award_year}`;
      if (!shouldExistKeys.has(key)) {
        delStmt.run(row.id);
      }
    }
  })();

  return newlyEarned;
}

export function recalculateAllUsersBadges(): number {
  const users = db
    .prepare('SELECT id FROM users WHERE is_active = 1')
    .all() as Array<{ id: string }>;
  for (const u of users) {
    syncUserBadges(u.id);
  }
  return users.length;
}

export function getUserBadgesSummary(userId: string, requestedYear?: number): UserBadgesSummary {
  syncUserBadges(userId);

  const defs = listAllBadgeDefinitions().filter((d) => d.isEnabled);
  const defMap = new Map(defs.map((d) => [d.id, d]));
  const snapshot = getUserMetricsSnapshot(userId);
  const currentYear = new Date().getFullYear();

  const earnedRows = db
    .prepare(
      `SELECT id, badge_id, award_year, progress_value, earned_at
       FROM user_badges
       WHERE user_id = ?
       ORDER BY award_year DESC, earned_at DESC`
    )
    .all(userId) as Array<{
    id: string;
    badge_id: string;
    award_year: number;
    progress_value: number;
    earned_at: string;
  }>;

  const yearSet = new Set<number>([currentYear, ...snapshot.yearlyReads.keys()]);
  for (const er of earnedRows) {
    if (er.award_year > 0) yearSet.add(er.award_year);
  }
  const availableYears = Array.from(yearSet).sort((a, b) => b - a);
  const selectedYear =
    requestedYear && availableYears.includes(requestedYear) ? requestedYear : currentYear;

  const earnedByKey = new Map<string, (typeof earnedRows)[number]>();
  const earnedBadges: UserEarnedBadge[] = [];
  for (const er of earnedRows) {
    earnedByKey.set(`${er.badge_id}:${er.award_year}`, er);
    const badge = defMap.get(er.badge_id);
    if (badge) {
      earnedBadges.push({
        id: er.id,
        badgeId: er.badge_id,
        awardYear: er.award_year,
        progressValue: er.progress_value,
        earnedAt: er.earned_at,
        badge,
      });
    }
  }

  const items: UserBadgeProgressItem[] = defs.map((badge) => {
    const awardYear = badge.isYearly || badge.metric === 'papers_read_year' ? selectedYear : 0;
    const currentValue = getMetricValueForYear(snapshot, badge.metric, selectedYear);
    const earnedRec = earnedByKey.get(`${badge.id}:${awardYear}`);
    const percent = Math.min(100, Math.round((currentValue / Math.max(1, badge.threshold)) * 100));
    return {
      badge,
      awardYear,
      earned: Boolean(earnedRec),
      earnedAt: earnedRec ? earnedRec.earned_at : null,
      currentValue,
      threshold: badge.threshold,
      percent,
    };
  });

  const yearlyBreakdown = availableYears.map((yr) => ({
    year: yr,
    count: snapshot.yearlyReads.get(yr) ?? 0,
  }));

  return {
    selectedYear,
    availableYears,
    stats: {
      papersReadThisYear: snapshot.yearlyReads.get(selectedYear) ?? 0,
      papersReadAllTime: snapshot.papersReadAllTime,
      papersCollected: snapshot.papersCollected,
      distinctTags: snapshot.distinctTags,
      papersRatedOrCommented: snapshot.papersRatedOrCommented,
      groupMessages: snapshot.groupMessages,
    },
    yearlyBreakdown,
    items,
    earnedBadges,
  };
}
