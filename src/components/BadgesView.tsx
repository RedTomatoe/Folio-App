import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Award,
  BookOpen,
  Calendar,
  Compass,
  Flame,
  Library,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { api } from '../lib/api.ts';
import type {
  BadgeCategory,
  BadgeDefinition,
  BadgeIconKey,
  BadgeMetric,
  BadgeTier,
  UserBadgeProgressItem,
  UserBadgesSummary,
  UserPublic,
} from '../types/folio.ts';

interface BadgesViewProps {
  currentUser: UserPublic;
  onNotify: (msg: string) => void;
}

const CATEGORY_LABELS: Record<BadgeCategory, string> = {
  annual_reading: 'Annual Reading Series',
  collection: 'Collection Milestones',
  tags: 'Tag Mastery',
  engagement: 'Community & Review',
};

const METRIC_LABELS: Record<BadgeMetric, string> = {
  papers_read_year: 'Papers Read in Year',
  papers_collected: 'Total Papers Collected',
  distinct_tags: 'Distinct Tags Used',
  papers_rated_or_commented: 'Papers Rated or Commented',
  group_messages: 'Group Board Posts',
};

const TIER_LABELS: Record<BadgeTier, string> = {
  bronze: 'Bronze',
  silver: 'Silver',
  gold: 'Gold',
  platinum: 'Platinum',
};

const ICON_OPTIONS: Array<{ key: BadgeIconKey; label: string }> = [
  { key: 'book', label: 'Book' },
  { key: 'flame', label: 'Flame' },
  { key: 'award', label: 'Award' },
  { key: 'library', label: 'Library' },
  { key: 'tag', label: 'Tag' },
  { key: 'compass', label: 'Compass' },
  { key: 'sparkles', label: 'Sparkles' },
  { key: 'message', label: 'Message' },
];

const COLOR_PRESETS = [
  '#1e3a8a',
  '#0f766e',
  '#b45309',
  '#7c2d12',
  '#6d28d9',
  '#be123c',
  '#0369a1',
  '#334155',
];

function BadgeEmblem({
  iconKey,
  colorHex,
  earned,
}: {
  iconKey: BadgeIconKey;
  colorHex: string;
  earned: boolean;
}) {
  const Icon =
    iconKey === 'flame'
      ? Flame
      : iconKey === 'award'
        ? Award
        : iconKey === 'library'
          ? Library
          : iconKey === 'tag'
            ? Tag
            : iconKey === 'compass'
              ? Compass
              : iconKey === 'sparkles'
                ? Sparkles
                : iconKey === 'message'
                  ? MessageSquare
                  : BookOpen;

  return (
    <span
      className={`w-10 h-10 rounded-full inline-flex items-center justify-center shrink-0 border ${
        earned ? 'text-white border-black/10 shadow-xs' : 'bg-slate-100 text-slate-400 border-slate-200'
      }`}
      style={earned ? { backgroundColor: colorHex || '#1e3a8a' } : undefined}
    >
      <Icon className="w-5 h-5" />
    </span>
  );
}

export function BadgesView({ currentUser, onNotify }: BadgesViewProps) {
  const [tab, setTab] = useState<'my' | 'admin'>('my');
  const [selectedYear, setSelectedYear] = useState<number>(new Date().getFullYear());
  const [summary, setSummary] = useState<UserBadgesSummary | null>(null);
  const [loadingMy, setLoadingMy] = useState(true);

  // Admin state
  const [adminBadges, setAdminBadges] = useState<BadgeDefinition[]>([]);
  const [loadingAdmin, setLoadingAdmin] = useState(false);
  const [recalculating, setRecalculating] = useState(false);
  const [editingBadge, setEditingBadge] = useState<BadgeDefinition | 'new' | null>(null);
  const [confirmDeleteBadge, setConfirmDeleteBadge] = useState<BadgeDefinition | null>(null);
  const [deletingBadge, setDeletingBadge] = useState(false);

  // Badge form draft
  const [draftName, setDraftName] = useState('');
  const [draftDesc, setDraftDesc] = useState('');
  const [draftCategory, setDraftCategory] = useState<BadgeCategory>('annual_reading');
  const [draftMetric, setDraftMetric] = useState<BadgeMetric>('papers_read_year');
  const [draftThreshold, setDraftThreshold] = useState('10');
  const [draftTier, setDraftTier] = useState<BadgeTier>('silver');
  const [draftIcon, setDraftIcon] = useState<BadgeIconKey>('award');
  const [draftColor, setDraftColor] = useState('#1e3a8a');
  const [draftYearly, setDraftYearly] = useState(true);
  const [draftEnabled, setDraftEnabled] = useState(true);
  const [draftSortOrder, setDraftSortOrder] = useState('100');
  const [savingBadge, setSavingBadge] = useState(false);

  const loadMyBadges = useCallback(
    async (yr: number) => {
      setLoadingMy(true);
      try {
        const res = await api.getMyBadges(yr);
        setSummary(res);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Could not load badges');
      } finally {
        setLoadingMy(false);
      }
    },
    [onNotify]
  );

  const loadAdminBadges = useCallback(async () => {
    if (currentUser.role !== 'admin') return;
    setLoadingAdmin(true);
    try {
      const list = await api.getAdminBadges();
      setAdminBadges(list);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not load badge settings');
    } finally {
      setLoadingAdmin(false);
    }
  }, [currentUser.role, onNotify]);

  useEffect(() => {
    void loadMyBadges(selectedYear);
  }, [selectedYear, loadMyBadges]);

  useEffect(() => {
    if (tab === 'admin' && currentUser.role === 'admin') {
      void loadAdminBadges();
    }
  }, [tab, currentUser.role, loadAdminBadges]);

  const groupedItems = useMemo(() => {
    const groups: Record<BadgeCategory, UserBadgeProgressItem[]> = {
      annual_reading: [],
      collection: [],
      tags: [],
      engagement: [],
    };
    if (!summary) return groups;
    for (const item of summary.items) {
      groups[item.badge.category]?.push(item);
    }
    return groups;
  }, [summary]);

  function openNewBadgeModal() {
    setEditingBadge('new');
    setDraftName('');
    setDraftDesc('');
    setDraftCategory('annual_reading');
    setDraftMetric('papers_read_year');
    setDraftThreshold('10');
    setDraftTier('silver');
    setDraftIcon('award');
    setDraftColor('#1e3a8a');
    setDraftYearly(true);
    setDraftEnabled(true);
    setDraftSortOrder('200');
  }

  function openEditBadgeModal(badge: BadgeDefinition) {
    setEditingBadge(badge);
    setDraftName(badge.name);
    setDraftDesc(badge.description);
    setDraftCategory(badge.category);
    setDraftMetric(badge.metric);
    setDraftThreshold(String(badge.threshold));
    setDraftTier(badge.tier);
    setDraftIcon(badge.iconKey);
    setDraftColor(badge.colorHex || '#1e3a8a');
    setDraftYearly(badge.isYearly);
    setDraftEnabled(badge.isEnabled);
    setDraftSortOrder(String(badge.sortOrder));
  }

  async function handleSaveBadgeForm(e: React.FormEvent) {
    e.preventDefault();
    if (!draftName.trim()) return;
    setSavingBadge(true);
    try {
      const payload = {
        name: draftName.trim(),
        description: draftDesc.trim(),
        category: draftCategory,
        metric: draftMetric,
        threshold: Math.max(1, Math.round(Number(draftThreshold) || 1)),
        tier: draftTier,
        iconKey: draftIcon,
        colorHex: draftColor,
        isYearly: draftMetric === 'papers_read_year' ? true : draftYearly,
        isEnabled: draftEnabled,
        sortOrder: Math.round(Number(draftSortOrder) || 100),
      };
      if (editingBadge === 'new') {
        await api.createAdminBadge(payload);
        onNotify(`Created badge "${payload.name}" and updated member awards`);
      } else if (editingBadge) {
        await api.updateAdminBadge(editingBadge.id, payload);
        onNotify(`Updated badge "${payload.name}" and synced awards`);
      }
      setEditingBadge(null);
      await Promise.all([loadAdminBadges(), loadMyBadges(selectedYear)]);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save badge');
    } finally {
      setSavingBadge(false);
    }
  }

  async function handleToggleBadgeEnabled(badge: BadgeDefinition) {
    try {
      await api.updateAdminBadge(badge.id, { isEnabled: !badge.isEnabled });
      await Promise.all([loadAdminBadges(), loadMyBadges(selectedYear)]);
      onNotify(
        badge.isEnabled
          ? `Disabled "${badge.name}"`
          : `Enabled "${badge.name}" and updated awards`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update badge');
    }
  }

  async function handleConfirmDeleteBadge() {
    if (!confirmDeleteBadge) return;
    setDeletingBadge(true);
    try {
      await api.deleteAdminBadge(confirmDeleteBadge.id);
      const removed = confirmDeleteBadge.name;
      setConfirmDeleteBadge(null);
      await Promise.all([loadAdminBadges(), loadMyBadges(selectedYear)]);
      onNotify(`Deleted badge "${removed}"`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete badge');
    } finally {
      setDeletingBadge(false);
    }
  }

  async function handleRecalculateAll() {
    setRecalculating(true);
    try {
      const res = await api.recalculateBadges();
      await Promise.all([loadAdminBadges(), loadMyBadges(selectedYear)]);
      onNotify(`Recalculated badges across ${res.usersUpdated} active user(s)`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not recalculate badges');
    } finally {
      setRecalculating(false);
    }
  }

  const earnedInViewCount = useMemo(
    () => (summary ? summary.items.filter((i) => i.earned).length : 0),
    [summary]
  );

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-8 py-5 sm:py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-900">
            Reading Progress &amp; Badges
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Mark papers as read to earn annual reading badges alongside library collection and
            taxonomy milestones.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {currentUser.role === 'admin' && (
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setTab('my')}
                className={`px-3 py-1.5 rounded-md font-medium transition-colors cursor-pointer ${
                  tab === 'my' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                My Badges
              </button>
              <button
                type="button"
                onClick={() => setTab('admin')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-medium transition-colors cursor-pointer ${
                  tab === 'admin'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                Badge Settings
              </button>
            </div>
          )}
        </div>
      </div>

      {tab === 'my' && (
        <div className="space-y-8">
          {/* Year Switcher & KPI Summary */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <Calendar className="w-4 h-4 text-blue-900" />
              <label htmlFor="badge-year-select" className="text-xs font-medium text-slate-700">
                Reading Year
              </label>
              <select
                id="badge-year-select"
                value={selectedYear}
                onChange={(e) => setSelectedYear(Number(e.target.value))}
                className="px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md text-slate-900"
              >
                {(summary?.availableYears || [selectedYear]).map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>

            {summary && (
              <div className="text-xs text-slate-600">
                Unlocked{' '}
                <span className="font-mono font-semibold text-slate-900">
                  {earnedInViewCount} / {summary.items.length}
                </span>{' '}
                active badges for {summary.selectedYear}
              </div>
            )}
          </div>

          {loadingMy || !summary ? (
            <div className="p-10 text-center text-xs text-slate-500 border border-slate-200 rounded-xl bg-white">
              Loading your reading progress and badges...
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <div className="text-xs text-slate-500">Papers Read ({summary.selectedYear})</div>
                  <div className="font-display text-2xl font-semibold text-slate-900 mt-1 font-mono tabular-nums">
                    {summary.stats.papersReadThisYear}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <div className="text-xs text-slate-500">All-Time Papers Read</div>
                  <div className="font-display text-2xl font-semibold text-slate-900 mt-1 font-mono tabular-nums">
                    {summary.stats.papersReadAllTime}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <div className="text-xs text-slate-500">Papers Collected</div>
                  <div className="font-display text-2xl font-semibold text-slate-900 mt-1 font-mono tabular-nums">
                    {summary.stats.papersCollected}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <div className="text-xs text-slate-500">Distinct Tags Applied</div>
                  <div className="font-display text-2xl font-semibold text-slate-900 mt-1 font-mono tabular-nums">
                    {summary.stats.distinctTags}
                  </div>
                </div>
              </div>

              {summary.yearlyBreakdown.length > 0 && (
                <div className="bg-slate-50 border border-slate-200 rounded-xl px-5 py-3.5 flex flex-wrap items-center gap-4 text-xs">
                  <span className="font-semibold text-slate-700">Reading History:</span>
                  {summary.yearlyBreakdown.map((yb) => (
                    <button
                      key={yb.year}
                      type="button"
                      onClick={() => setSelectedYear(yb.year)}
                      className={`font-mono tabular-nums cursor-pointer ${
                        yb.year === summary.selectedYear
                          ? 'text-blue-900 font-semibold underline'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {yb.year}: {yb.count} {yb.count === 1 ? 'paper' : 'papers'}
                    </button>
                  ))}
                </div>
              )}

              {(Object.keys(CATEGORY_LABELS) as BadgeCategory[]).map((cat) => {
                const items = groupedItems[cat];
                if (!items || items.length === 0) return null;
                return (
                  <section key={cat} className="space-y-3">
                    <h2 className="font-display text-base font-semibold text-slate-900">
                      {CATEGORY_LABELS[cat]}
                    </h2>
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                      {items.map((item) => {
                        const { badge } = item;
                        return (
                          <div
                            key={`${badge.id}-${item.awardYear}`}
                            className={`rounded-xl border p-4 flex flex-col justify-between gap-3 transition-colors ${
                              item.earned
                                ? 'bg-white border-slate-200 shadow-xs'
                                : 'bg-slate-50/70 border-slate-200/80'
                            }`}
                          >
                            <div className="flex items-start gap-3">
                              <BadgeEmblem
                                iconKey={badge.iconKey}
                                colorHex={badge.colorHex}
                                earned={item.earned}
                              />
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center justify-between gap-2">
                                  <h3
                                    className={`text-sm font-semibold truncate ${
                                      item.earned ? 'text-slate-950' : 'text-slate-700'
                                    }`}
                                  >
                                    {badge.name}
                                  </h3>
                                  <span className="text-[11px] font-medium text-slate-500 shrink-0">
                                    {TIER_LABELS[badge.tier]}
                                  </span>
                                </div>
                                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                                  {badge.description}
                                </p>
                              </div>
                            </div>

                            <div className="space-y-1.5 pt-1">
                              <div className="h-1.5 w-full bg-slate-200 rounded-full overflow-hidden">
                                <div
                                  className="h-full rounded-full transition-all"
                                  style={{
                                    width: `${item.percent}%`,
                                    backgroundColor: item.earned
                                      ? badge.colorHex || '#1e3a8a'
                                      : '#94a3b8',
                                  }}
                                />
                              </div>
                              <div className="flex items-center justify-between text-[11px] text-slate-500">
                                <span className="font-mono tabular-nums">
                                  {Math.min(item.currentValue, item.threshold)} / {item.threshold}
                                  {badge.isYearly ? ` · ${item.awardYear}` : ''}
                                </span>
                                {item.earned && item.earnedAt ? (
                                  <span className="font-medium text-emerald-700">
                                    Earned {new Date(item.earnedAt).toLocaleDateString()}
                                  </span>
                                ) : (
                                  <span>{item.percent}%</span>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                );
              })}
            </>
          )}
        </div>
      )}

      {tab === 'admin' && currentUser.role === 'admin' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-xl p-4">
            <div className="text-xs text-slate-600">
              Configure thresholds, categories, emblems, or create custom badges. Changes
              automatically recalculate earned badges across all users.
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={recalculating}
                onClick={() => void handleRecalculateAll()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-50 rounded-lg cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${recalculating ? 'animate-spin' : ''}`} />
                {recalculating ? 'Recalculating...' : 'Recalculate All Users'}
              </button>
              <button
                type="button"
                onClick={openNewBadgeModal}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-lg cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                New Badge
              </button>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {loadingAdmin ? (
              <div className="p-8 text-center text-xs text-slate-500">Loading badge rules...</div>
            ) : adminBadges.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No badges configured yet.
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {adminBadges.map((b) => (
                  <div
                    key={b.id}
                    className={`px-5 py-3.5 flex flex-wrap items-center justify-between gap-4 ${
                      b.isEnabled ? '' : 'bg-slate-50/80 opacity-75'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <BadgeEmblem
                        iconKey={b.iconKey}
                        colorHex={b.colorHex}
                        earned={b.isEnabled}
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-slate-900">{b.name}</span>
                          <span className="text-xs text-slate-500">· {TIER_LABELS[b.tier]}</span>
                          {!b.isEnabled && (
                            <span className="text-[11px] font-medium text-amber-700">
                              · Disabled
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-600 mt-0.5 truncate">{b.description}</p>
                        <div className="text-[11px] text-slate-500 mt-1 flex flex-wrap items-center gap-2">
                          <span>{METRIC_LABELS[b.metric]}</span>
                          <span>·</span>
                          <span className="font-mono">Target ≥ {b.threshold}</span>
                          <span>·</span>
                          <span>{b.isYearly ? 'Yearly Award' : 'Milestone'}</span>
                          <span>·</span>
                          <span className="font-mono tabular-nums">
                            {b.earnedCount ?? 0} awarded
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleToggleBadgeEnabled(b)}
                        className="px-2.5 py-1.5 text-xs font-medium border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 rounded-md cursor-pointer"
                      >
                        {b.isEnabled ? 'Disable' : 'Enable'}
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditBadgeModal(b)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 rounded-md cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" />
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteBadge(b)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-red-200 bg-white hover:bg-red-50 text-red-700 rounded-md cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Create / Edit Badge Modal */}
      {editingBadge && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleSaveBadgeForm}
            className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-slate-900">
                {editingBadge === 'new' ? 'Create Badge' : `Edit Badge: ${editingBadge.name}`}
              </h3>
              <button
                type="button"
                disabled={savingBadge}
                onClick={() => setEditingBadge(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto flex-1 text-xs">
              <div className="flex items-center gap-3 p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <BadgeEmblem iconKey={draftIcon} colorHex={draftColor} earned={draftEnabled} />
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900 truncate">
                    {draftName.trim() || 'Badge Preview'}
                  </div>
                  <div className="text-xs text-slate-500 truncate">
                    {draftDesc.trim() || 'Enter a short description below'}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Badge Name</label>
                  <input
                    type="text"
                    required
                    maxLength={60}
                    value={draftName}
                    onChange={(e) => setDraftName(e.target.value)}
                    placeholder="e.g. Literature Explorer"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Tier</label>
                  <select
                    value={draftTier}
                    onChange={(e) => setDraftTier(e.target.value as BadgeTier)}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-md"
                  >
                    <option value="bronze">Bronze</option>
                    <option value="silver">Silver</option>
                    <option value="gold">Gold</option>
                    <option value="platinum">Platinum</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Description</label>
                <input
                  type="text"
                  maxLength={200}
                  value={draftDesc}
                  onChange={(e) => setDraftDesc(e.target.value)}
                  placeholder="Read 10 papers in a single calendar year"
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-md"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Category</label>
                  <select
                    value={draftCategory}
                    onChange={(e) => setDraftCategory(e.target.value as BadgeCategory)}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-md"
                  >
                    {(Object.keys(CATEGORY_LABELS) as BadgeCategory[]).map((k) => (
                      <option key={k} value={k}>
                        {CATEGORY_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Metric</label>
                  <select
                    value={draftMetric}
                    onChange={(e) => {
                      const next = e.target.value as BadgeMetric;
                      setDraftMetric(next);
                      if (next === 'papers_read_year') setDraftYearly(true);
                    }}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-md"
                  >
                    {(Object.keys(METRIC_LABELS) as BadgeMetric[]).map((k) => (
                      <option key={k} value={k}>
                        {METRIC_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Threshold (Target)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={10000}
                    required
                    value={draftThreshold}
                    onChange={(e) => setDraftThreshold(e.target.value)}
                    className="w-full px-3 py-2 font-mono bg-white border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Emblem Icon</label>
                  <select
                    value={draftIcon}
                    onChange={(e) => setDraftIcon(e.target.value as BadgeIconKey)}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-md"
                  >
                    {ICON_OPTIONS.map((opt) => (
                      <option key={opt.key} value={opt.key}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Sort Order</label>
                  <input
                    type="number"
                    value={draftSortOrder}
                    onChange={(e) => setDraftSortOrder(e.target.value)}
                    className="w-full px-3 py-2 font-mono bg-white border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1.5">Medal Color</label>
                <div className="flex flex-wrap items-center gap-2">
                  {COLOR_PRESETS.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setDraftColor(hex)}
                      aria-label={`Select color ${hex}`}
                      className={`w-7 h-7 rounded-full border cursor-pointer ${
                        draftColor.toLowerCase() === hex.toLowerCase()
                          ? 'ring-2 ring-offset-1 ring-slate-900 border-white'
                          : 'border-black/15'
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                  <input
                    type="color"
                    value={draftColor}
                    onChange={(e) => setDraftColor(e.target.value)}
                    className="w-8 h-7 p-0 border border-slate-300 rounded cursor-pointer"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-6 pt-1">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draftEnabled}
                    onChange={(e) => setDraftEnabled(e.target.checked)}
                    className="rounded border-slate-300 text-blue-900"
                  />
                  <span>Enabled (active for users)</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={draftMetric === 'papers_read_year'}
                    checked={draftMetric === 'papers_read_year' ? true : draftYearly}
                    onChange={(e) => setDraftYearly(e.target.checked)}
                    className="rounded border-slate-300 text-blue-900"
                  />
                  <span>Track yearly (per calendar year)</span>
                </label>
              </div>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={savingBadge}
                onClick={() => setEditingBadge(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-200 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingBadge || !draftName.trim()}
                className="px-4 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-lg cursor-pointer"
              >
                {savingBadge ? 'Saving...' : 'Save Badge'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmDeleteBadge)}
        title="Delete Badge"
        description={`Delete "${confirmDeleteBadge?.name || ''}"? This also removes previously recorded awards for this badge.`}
        confirmLabel="Delete Badge"
        busy={deletingBadge}
        onCancel={() => setConfirmDeleteBadge(null)}
        onConfirm={() => void handleConfirmDeleteBadge()}
      />
    </div>
  );
}
