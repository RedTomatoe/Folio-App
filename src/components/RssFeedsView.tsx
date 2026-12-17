import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Bookmark,
  Check,
  CheckCircle2,
  Circle,
  Edit3,
  ExternalLink,
  Menu,
  Plus,
  Power,
  RefreshCw,
  Rss,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { api } from '../lib/api.ts';
import type { RssEntry, RssFeed } from '../types/folio.ts';

interface RssFeedsViewProps {
  onNotify: (msg: string) => void;
}

function getSafeHttpUrl(rawUrl: string): string | null {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function formatEntryDate(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  const ts = Date.parse(trimmed);
  if (!Number.isFinite(ts)) return trimmed;
  return new Date(ts).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export const RssFeedsView: React.FC<RssFeedsViewProps> = ({ onNotify }) => {
  const [feeds, setFeeds] = useState<RssFeed[]>([]);
  const [entries, setEntries] = useState<RssEntry[]>([]);
  const [loadingFeeds, setLoadingFeeds] = useState(true);
  const [loadingEntries, setLoadingEntries] = useState(true);

  const [selectedFeedId, setSelectedFeedId] = useState<string | null>(null);
  const [filterMode, setFilterMode] = useState<'all' | 'unread' | 'bookmarked'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [mobileFeedsOpen, setMobileFeedsOpen] = useState(false);

  // Add feed form
  const [newFeedUrl, setNewFeedUrl] = useState('');
  const [newFeedTitle, setNewFeedTitle] = useState('');
  const [addingFeed, setAddingFeed] = useState(false);
  const [feedFormError, setFeedFormError] = useState('');

  // Inline rename & refresh
  const [editingFeedId, setEditingFeedId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [savingFeedId, setSavingFeedId] = useState<string | null>(null);
  const [refreshingAll, setRefreshingAll] = useState(false);
  const [refreshingFeedId, setRefreshingFeedId] = useState<string | null>(null);

  // Delete dialog
  const [confirmDeleteFeed, setConfirmDeleteFeed] = useState<RssFeed | null>(null);
  const [deletingFeed, setDeletingFeed] = useState(false);

  const loadFeeds = useCallback(async () => {
    setLoadingFeeds(true);
    try {
      const list = await api.getRssFeeds();
      setFeeds(list);
      setSelectedFeedId((prev) => (prev && !list.some((f) => f.id === prev) ? null : prev));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load RSS feeds');
    } finally {
      setLoadingFeeds(false);
    }
  }, [onNotify]);

  const loadEntries = useCallback(async () => {
    setLoadingEntries(true);
    try {
      const list = await api.getRssEntries({
        feedId: selectedFeedId || undefined,
        filter: filterMode,
        q: searchQuery.trim() || undefined,
      });
      setEntries(list);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load journal entries');
    } finally {
      setLoadingEntries(false);
    }
  }, [selectedFeedId, filterMode, searchQuery, onNotify]);

  useEffect(() => {
    void loadFeeds();
  }, [loadFeeds]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadEntries();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [loadEntries]);

  const totalUnread = useMemo(
    () => feeds.reduce((sum, f) => sum + (f.unreadCount || 0), 0),
    [feeds]
  );

  const selectedFeed = useMemo(
    () => feeds.find((f) => f.id === selectedFeedId) || null,
    [feeds, selectedFeedId]
  );

  async function handleAddFeed(e: React.FormEvent) {
    e.preventDefault();
    const urlTrimmed = newFeedUrl.trim();
    if (!urlTrimmed) {
      setFeedFormError('Enter an RSS or Atom feed URL.');
      return;
    }
    setAddingFeed(true);
    setFeedFormError('');
    try {
      const res = await api.addRssFeed({
        feedUrl: urlTrimmed,
        title: newFeedTitle.trim() || undefined,
      });
      setNewFeedUrl('');
      setNewFeedTitle('');
      await Promise.all([loadFeeds(), loadEntries()]);
      setSelectedFeedId(res.feed.id);
      onNotify(`Subscribed to ${res.feed.title} (${res.addedEntries} items loaded)`);
    } catch (err) {
      setFeedFormError(err instanceof Error ? err.message : 'Failed to add RSS feed');
    } finally {
      setAddingFeed(false);
    }
  }

  async function handleRefresh(feedId?: string) {
    if (feedId) {
      setRefreshingFeedId(feedId);
    } else {
      setRefreshingAll(true);
    }
    try {
      const res = await api.refreshRssFeeds(feedId);
      setFeeds(res.feeds);
      await loadEntries();
      onNotify(
        res.newEntriesCount > 0
          ? `Fetched ${res.newEntriesCount} new article${res.newEntriesCount === 1 ? '' : 's'}`
          : 'Feeds are up to date'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to refresh feeds');
    } finally {
      setRefreshingAll(false);
      setRefreshingFeedId(null);
    }
  }

  async function handleToggleFeedEnabled(feed: RssFeed) {
    setSavingFeedId(feed.id);
    try {
      const updated = await api.updateRssFeed(feed.id, { isEnabled: !feed.isEnabled });
      setFeeds((prev) => prev.map((f) => (f.id === feed.id ? updated : f)));
      onNotify(updated.isEnabled ? `Enabled "${updated.title}"` : `Paused "${updated.title}"`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update feed');
    } finally {
      setSavingFeedId(null);
    }
  }

  async function handleSaveRename(feed: RssFeed) {
    const clean = editingTitle.trim();
    if (!clean) return;
    setSavingFeedId(feed.id);
    try {
      const updated = await api.updateRssFeed(feed.id, { title: clean });
      setFeeds((prev) => prev.map((f) => (f.id === feed.id ? updated : f)));
      setEditingFeedId(null);
      await loadEntries();
      onNotify('Updated feed title');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not rename feed');
    } finally {
      setSavingFeedId(null);
    }
  }

  async function handleConfirmDeleteFeed() {
    if (!confirmDeleteFeed) return;
    setDeletingFeed(true);
    try {
      await api.deleteRssFeed(confirmDeleteFeed.id);
      const removedId = confirmDeleteFeed.id;
      const removedTitle = confirmDeleteFeed.title;
      setConfirmDeleteFeed(null);
      if (selectedFeedId === removedId) {
        setSelectedFeedId(null);
      }
      await Promise.all([loadFeeds(), loadEntries()]);
      onNotify(`Unsubscribed from ${removedTitle}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to remove feed');
    } finally {
      setDeletingFeed(false);
    }
  }

  async function handleUpdateEntry(
    entry: RssEntry,
    patch: { isBookmarked?: boolean; isRead?: boolean }
  ) {
    try {
      const updated = await api.updateRssEntry(entry.id, patch);
      setEntries((prev) => {
        const next = prev.map((item) => (item.id === entry.id ? updated : item));
        if (filterMode === 'unread' && updated.isRead) {
          return next.filter((item) => item.id !== entry.id);
        }
        if (filterMode === 'bookmarked' && !updated.isBookmarked) {
          return next.filter((item) => item.id !== entry.id);
        }
        return next;
      });
      if (patch.isRead !== undefined) {
        const delta = updated.isRead === entry.isRead ? 0 : updated.isRead ? -1 : 1;
        if (delta !== 0) {
          setFeeds((prev) =>
            prev.map((f) =>
              f.id === entry.feedId
                ? { ...f, unreadCount: Math.max(0, (f.unreadCount || 0) + delta) }
                : f
            )
          );
        }
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update article status');
    }
  }

  return (
    <div className="flex-1 min-h-0 flex bg-slate-50 overflow-hidden relative">
      {/* Desktop Left Sidebar: Feed Subscriptions */}
      <aside className="hidden lg:flex w-80 shrink-0 border-r border-slate-200 bg-white flex-col min-h-0">
        <div className="px-4 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Rss className="w-4 h-4 text-blue-900 shrink-0" />
            <h2 className="font-display text-sm font-semibold text-slate-900 truncate">
              Journal RSS Feeds
            </h2>
          </div>
          <button
            type="button"
            disabled={refreshingAll || feeds.length === 0}
            onClick={() => void handleRefresh()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-md cursor-pointer shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshingAll ? 'animate-spin' : ''}`} />
            Refresh All
          </button>
        </div>

        {/* Add Feed Form */}
        <form onSubmit={handleAddFeed} className="p-3.5 border-b border-slate-200 space-y-2 shrink-0 bg-slate-50/70">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Add Journal Feed URL
          </div>
          <input
            type="url"
            required
            value={newFeedUrl}
            onChange={(e) => {
              setNewFeedUrl(e.target.value);
              if (feedFormError) setFeedFormError('');
            }}
            placeholder="https://journal.example.org/rss.xml"
            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-900"
          />
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={newFeedTitle}
              onChange={(e) => setNewFeedTitle(e.target.value)}
              placeholder="Custom title (optional)"
              className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-900"
            />
            <button
              type="submit"
              disabled={addingFeed}
              className="h-8 px-3 rounded-md bg-blue-900 hover:bg-blue-800 disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              {addingFeed ? 'Adding...' : 'Add'}
            </button>
          </div>
          {feedFormError && (
            <div className="text-[11px] text-red-700 bg-red-50 border border-red-200 rounded px-2 py-1.5 flex items-start gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{feedFormError}</span>
            </div>
          )}
        </form>

        {/* Feeds Navigation */}
        <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-1">
          <button
            type="button"
            onClick={() => setSelectedFeedId(null)}
            className={`w-full px-2.5 py-2 rounded-md text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
              selectedFeedId === null
                ? 'bg-blue-50 text-blue-950 font-semibold border border-blue-200'
                : 'text-slate-700 hover:bg-slate-50'
            }`}
          >
            <span className="truncate">All Journal Feeds</span>
            <span className="font-mono text-[11px] tabular-nums text-slate-500">
              {totalUnread > 0 ? `${totalUnread} unread` : `${feeds.length}`}
            </span>
          </button>

          {loadingFeeds && feeds.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-400">Loading feeds...</div>
          ) : feeds.length === 0 ? (
            <div className="px-3 py-6 text-center text-xs text-slate-500 space-y-1">
              <p className="font-medium text-slate-700">No feeds subscribed yet</p>
              <p>Paste an RSS or Atom URL from Nature, Science, arXiv, or your field&apos;s journals above.</p>
            </div>
          ) : (
            feeds.map((feed) => {
              const active = selectedFeedId === feed.id;
              const isEditing = editingFeedId === feed.id;
              const isBusy = savingFeedId === feed.id || refreshingFeedId === feed.id;
              return (
                <div
                  key={feed.id}
                  className={`rounded-md border p-2 transition-colors ${
                    active
                      ? 'bg-blue-50/70 border-blue-200'
                      : 'bg-white border-transparent hover:bg-slate-50 hover:border-slate-200'
                  }`}
                >
                  {isEditing ? (
                    <div className="flex items-center gap-1">
                      <input
                        type="text"
                        value={editingTitle}
                        onChange={(e) => setEditingTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void handleSaveRename(feed);
                          } else if (e.key === 'Escape') {
                            setEditingFeedId(null);
                          }
                        }}
                        autoFocus
                        className="flex-1 min-w-0 px-2 py-1 text-xs bg-white border border-slate-300 rounded focus:outline-none focus:border-blue-900"
                      />
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleSaveRename(feed)}
                        className="p-1 text-emerald-700 hover:bg-emerald-50 rounded cursor-pointer"
                        title="Save title"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingFeedId(null)}
                        className="p-1 text-slate-500 hover:bg-slate-100 rounded cursor-pointer"
                        title="Cancel"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedFeedId(feed.id)}
                          className="min-w-0 flex-1 text-left cursor-pointer"
                        >
                          <div
                            className={`text-xs truncate ${
                              active ? 'font-semibold text-blue-950' : 'font-medium text-slate-800'
                            } ${!feed.isEnabled ? 'opacity-60' : ''}`}
                          >
                            {feed.title || feed.feedUrl}
                          </div>
                          <div className="text-[11px] text-slate-400 truncate font-mono mt-0.5">
                            {feed.feedUrl}
                          </div>
                        </button>
                        <span className="font-mono text-[11px] tabular-nums text-blue-900 font-semibold shrink-0">
                          {feed.unreadCount > 0 ? feed.unreadCount : ''}
                        </span>
                      </div>

                      {feed.lastError && (
                        <div className="mt-1.5 text-[11px] text-red-700 bg-red-50 border border-red-200 rounded px-2 py-1 line-clamp-2">
                          {feed.lastError}
                        </div>
                      )}

                      <div className="mt-2 pt-1.5 border-t border-slate-100 flex items-center justify-between gap-1 text-[11px] text-slate-500">
                        <span className="truncate">
                          {feed.entryCount} item{feed.entryCount === 1 ? '' : 's'}
                          {!feed.isEnabled ? ' · Paused' : ''}
                        </span>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleToggleFeedEnabled(feed)}
                            title={feed.isEnabled ? 'Pause feed auto-refresh' : 'Resume feed'}
                            className={`p-1 rounded hover:bg-slate-100 cursor-pointer ${
                              feed.isEnabled ? 'text-emerald-700' : 'text-slate-400'
                            }`}
                          >
                            <Power className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleRefresh(feed.id)}
                            title="Refresh this feed"
                            className="p-1 rounded text-slate-500 hover:text-blue-900 hover:bg-slate-100 cursor-pointer"
                          >
                            <RefreshCw
                              className={`w-3 h-3 ${
                                refreshingFeedId === feed.id ? 'animate-spin' : ''
                              }`}
                            />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingFeedId(feed.id);
                              setEditingTitle(feed.title);
                            }}
                            title="Rename feed"
                            className="p-1 rounded text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                          >
                            <Edit3 className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteFeed(feed)}
                            title="Unsubscribe"
                            className="p-1 rounded text-slate-400 hover:text-red-700 hover:bg-red-50 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* Mobile / Tablet Feeds Drawer */}
      {mobileFeedsOpen && (
        <div className="lg:hidden fixed inset-0 z-40 flex" role="dialog" aria-modal="true">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileFeedsOpen(false)}
          />
          <aside className="relative z-10 w-80 max-w-[88vw] h-full bg-white border-r border-slate-200 flex flex-col min-h-0 shadow-xl">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <Rss className="w-4 h-4 text-blue-900" />
                <span className="font-display text-sm font-semibold text-slate-900">
                  Journal RSS Feeds
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileFeedsOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 border-b border-slate-200 flex items-center justify-between bg-slate-50 shrink-0">
              <span className="text-xs text-slate-600">{feeds.length} subscribed</span>
              <button
                type="button"
                disabled={refreshingAll || feeds.length === 0}
                onClick={() => void handleRefresh()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-md cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshingAll ? 'animate-spin' : ''}`} />
                Refresh All
              </button>
            </div>
            <form onSubmit={handleAddFeed} className="p-3 border-b border-slate-200 space-y-2 shrink-0 bg-slate-50/70">
              <input
                type="url"
                required
                value={newFeedUrl}
                onChange={(e) => {
                  setNewFeedUrl(e.target.value);
                  if (feedFormError) setFeedFormError('');
                }}
                placeholder="https://journal.example.org/rss.xml"
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-900"
              />
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={newFeedTitle}
                  onChange={(e) => setNewFeedTitle(e.target.value)}
                  placeholder="Custom title (optional)"
                  className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-900"
                />
                <button
                  type="submit"
                  disabled={addingFeed}
                  className="h-8 px-3 rounded-md bg-blue-900 hover:bg-blue-800 disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {addingFeed ? 'Adding...' : 'Add'}
                </button>
              </div>
              {feedFormError && (
                <div className="text-[11px] text-red-700 bg-red-50 border border-red-200 rounded px-2 py-1.5">
                  {feedFormError}
                </div>
              )}
            </form>
            <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-1">
              <button
                type="button"
                onClick={() => {
                  setSelectedFeedId(null);
                  setMobileFeedsOpen(false);
                }}
                className={`w-full px-2.5 py-2 rounded-md text-xs flex items-center justify-between gap-2 cursor-pointer ${
                  selectedFeedId === null
                    ? 'bg-blue-50 text-blue-950 font-semibold border border-blue-200'
                    : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                <span className="truncate">All Journal Feeds</span>
                <span className="font-mono text-[11px] tabular-nums text-slate-500">
                  {totalUnread > 0 ? `${totalUnread} unread` : `${feeds.length}`}
                </span>
              </button>
              {feeds.map((feed) => {
                const active = selectedFeedId === feed.id;
                return (
                  <button
                    key={feed.id}
                    type="button"
                    onClick={() => {
                      setSelectedFeedId(feed.id);
                      setMobileFeedsOpen(false);
                    }}
                    className={`w-full px-2.5 py-2 rounded-md text-xs flex items-center justify-between gap-2 text-left cursor-pointer ${
                      active
                        ? 'bg-blue-50/70 border border-blue-200 font-semibold text-blue-950'
                        : 'text-slate-800 hover:bg-slate-50'
                    }`}
                  >
                    <span className="truncate">{feed.title || feed.feedUrl}</span>
                    {feed.unreadCount > 0 && (
                      <span className="font-mono text-[11px] tabular-nums text-blue-900 font-semibold shrink-0">
                        {feed.unreadCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </aside>
        </div>
      )}

      {/* Main Reader Pane */}
      <main className="flex-1 min-w-0 min-h-0 flex flex-col">
        {/* Reader Toolbar */}
        <div className="px-4 sm:px-6 py-3.5 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="min-w-0 flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileFeedsOpen(true)}
              className="lg:hidden inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md shrink-0 cursor-pointer"
            >
              <Menu className="w-3.5 h-3.5" />
              Feeds
            </button>
            <div className="min-w-0">
              <h1 className="font-display text-base font-semibold text-slate-900 truncate">
                {selectedFeed ? selectedFeed.title : 'All Journal Feeds'}
              </h1>
              <p className="text-xs text-slate-500">
                {entries.length} article{entries.length === 1 ? '' : 's'} shown
                {selectedFeed?.lastFetchedAt
                  ? ` · Last updated ${new Date(selectedFeed.lastFetchedAt).toLocaleString()}`
                  : ''}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
            <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5">
              {(['all', 'unread', 'bookmarked'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setFilterMode(mode)}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer capitalize ${
                    filterMode === mode
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>

            <div className="relative flex-1 sm:flex-initial">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter articles..."
                className="pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md w-full sm:w-56 focus:outline-none focus:border-blue-900"
              />
            </div>
          </div>
        </div>

        {/* Entries Feed */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6">
          {loadingEntries ? (
            <div className="py-12 text-center text-xs text-slate-500">Loading articles...</div>
          ) : entries.length === 0 ? (
            <div className="max-w-md mx-auto py-16 text-center space-y-2">
              <Rss className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-sm font-medium text-slate-800">
                {feeds.length === 0
                  ? 'Subscribe to your favourite academic journals'
                  : 'No articles match the current view'}
              </p>
              <p className="text-xs text-slate-500">
                {feeds.length === 0
                  ? 'Add an RSS or Atom feed link in the left panel to follow new issues and preprints.'
                  : 'Try switching filters between All, Unread, and Bookmarked, or refreshing your feeds.'}
              </p>
            </div>
          ) : (
            <div className="max-w-4xl mx-auto space-y-3">
              {entries.map((entry) => {
                const safeUrl = getSafeHttpUrl(entry.linkUrl);
                return (
                  <article
                    key={entry.id}
                    className={`bg-white border rounded-xl p-4 transition-colors ${
                      entry.isRead ? 'border-slate-200' : 'border-blue-200 shadow-xs'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-slate-500">
                          {!entry.isRead && (
                            <span
                              className="w-2 h-2 rounded-full bg-blue-900 shrink-0"
                              title="Unread"
                            />
                          )}
                          <span className="font-semibold text-blue-900">{entry.feedTitle}</span>
                          {entry.author && (
                            <>
                              <span className="text-slate-300" aria-hidden="true">
                                ·
                              </span>
                              <span className="truncate max-w-xs">{entry.author}</span>
                            </>
                          )}
                          {entry.publishedAt && (
                            <>
                              <span className="text-slate-300" aria-hidden="true">
                                ·
                              </span>
                              <span className="tabular-nums">
                                {formatEntryDate(entry.publishedAt)}
                              </span>
                            </>
                          )}
                        </div>

                        {safeUrl ? (
                          <a
                            href={safeUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => {
                              if (!entry.isRead) {
                                void handleUpdateEntry(entry, { isRead: true });
                              }
                            }}
                            className={`block font-display text-[15px] leading-snug hover:text-blue-900 hover:underline ${
                              entry.isRead
                                ? 'font-medium text-slate-800'
                                : 'font-semibold text-slate-950'
                            }`}
                          >
                            {entry.title}
                          </a>
                        ) : (
                          <h3
                            className={`font-display text-[15px] leading-snug ${
                              entry.isRead
                                ? 'font-medium text-slate-800'
                                : 'font-semibold text-slate-950'
                            }`}
                          >
                            {entry.title}
                          </h3>
                        )}

                        {entry.summary && (
                          <p className="text-xs text-slate-600 leading-relaxed line-clamp-4">
                            {entry.summary}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="mt-3 pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        {safeUrl ? (
                          <a
                            href={safeUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => {
                              if (!entry.isRead) {
                                void handleUpdateEntry(entry, { isRead: true });
                              }
                            }}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-blue-900 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md"
                          >
                            Open Article
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        ) : (
                          <span className="text-[11px] text-slate-400">No external link</span>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            void handleUpdateEntry(entry, { isBookmarked: !entry.isBookmarked })
                          }
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border cursor-pointer ${
                            entry.isBookmarked
                              ? 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <Bookmark
                            className={`w-3.5 h-3.5 ${entry.isBookmarked ? 'fill-amber-500' : ''}`}
                          />
                          {entry.isBookmarked ? 'Bookmarked' : 'Bookmark'}
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleUpdateEntry(entry, { isRead: !entry.isRead })}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border cursor-pointer ${
                            entry.isRead
                              ? 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                              : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          {entry.isRead ? (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                              Read
                            </>
                          ) : (
                            <>
                              <Circle className="w-3.5 h-3.5 text-slate-400" />
                              Mark Read
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </main>

      <ConfirmDialog
        open={confirmDeleteFeed !== null}
        title="Unsubscribe from Journal Feed"
        description={`Remove "${confirmDeleteFeed?.title || ''}" and all cached entries (including bookmarks) from your feed reader?`}
        confirmLabel="Unsubscribe"
        busy={deletingFeed}
        onConfirm={() => void handleConfirmDeleteFeed()}
        onCancel={() => setConfirmDeleteFeed(null)}
      />
    </div>
  );
};
