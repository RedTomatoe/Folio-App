import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Bookmark,
  Check,
  ExternalLink,
  Pencil,
  Plus,
  RefreshCw,
  Rss,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type { RssEntry, RssFeed } from '../types/folio.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';

interface RssFeedsViewProps {
  onNotify: (msg: string) => void;
}

function toSafeHttpUrl(raw: string): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function RssFeedsView({ onNotify }: RssFeedsViewProps) {
  const [feeds, setFeeds] = useState<RssFeed[]>([]);
  const [entries, setEntries] = useState<RssEntry[]>([]);
  const [loadingFeeds, setLoadingFeeds] = useState(true);
  const [loadingEntries, setLoadingEntries] = useState(true);

  const [selectedFeedId, setSelectedFeedId] = useState<string>('');
  const [entryFilter, setEntryFilter] = useState<'all' | 'bookmarked' | 'unread'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');

  // Add Feed form
  const [newFeedUrl, setNewFeedUrl] = useState('');
  const [newFeedTitle, setNewFeedTitle] = useState('');
  const [addingFeed, setAddingFeed] = useState(false);

  // Refresh & Inline Rename state
  const [refreshing, setRefreshing] = useState(false);
  const [editingFeedId, setEditingFeedId] = useState<string | null>(null);
  const [editFeedTitle, setEditFeedTitle] = useState('');
  const [pendingDeleteFeed, setPendingDeleteFeed] = useState<RssFeed | null>(null);
  const [deletingFeed, setDeletingFeed] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(searchQuery), 180);
    return () => clearTimeout(t);
  }, [searchQuery]);

  const loadFeeds = useCallback(async () => {
    setLoadingFeeds(true);
    try {
      const list = await api.getRssFeeds();
      setFeeds(list);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not load RSS feeds');
    } finally {
      setLoadingFeeds(false);
    }
  }, [onNotify]);

  const loadEntries = useCallback(async () => {
    setLoadingEntries(true);
    try {
      const list = await api.getRssEntries({
        feedId: selectedFeedId || undefined,
        filter: entryFilter,
        q: debouncedQuery || undefined,
      });
      setEntries(list);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not load feed entries');
    } finally {
      setLoadingEntries(false);
    }
  }, [selectedFeedId, entryFilter, debouncedQuery, onNotify]);

  useEffect(() => {
    void loadFeeds();
  }, [loadFeeds]);

  useEffect(() => {
    void loadEntries();
  }, [loadEntries]);

  async function handleAddFeed(e: React.FormEvent) {
    e.preventDefault();
    if (!newFeedUrl.trim()) return;
    setAddingFeed(true);
    try {
      const res = await api.addRssFeed(newFeedUrl.trim(), newFeedTitle.trim() || undefined);
      setNewFeedUrl('');
      setNewFeedTitle('');
      setSelectedFeedId(res.feed.id);
      await Promise.all([loadFeeds(), loadEntries()]);
      onNotify(`Subscribed to "${res.feed.title}" (${res.addedCount} articles loaded)`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not subscribe to RSS feed');
    } finally {
      setAddingFeed(false);
    }
  }

  async function handleRefreshFeeds(feedId?: string) {
    setRefreshing(true);
    try {
      const res = await api.refreshRssFeeds(feedId);
      setFeeds(res.feeds);
      await loadEntries();
      onNotify(
        res.newEntriesCount > 0
          ? `Refreshed ${res.refreshedCount} feed(s): ${res.newEntriesCount} new article${
              res.newEntriesCount === 1 ? '' : 's'
            }`
          : `Checked ${res.refreshedCount} feed(s); all up to date`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not refresh RSS feeds');
    } finally {
      setRefreshing(false);
    }
  }

  async function handleToggleFeedEnabled(feed: RssFeed) {
    try {
      const updated = await api.updateRssFeed(feed.id, { isEnabled: !feed.isEnabled });
      setFeeds((prev) => prev.map((f) => (f.id === feed.id ? updated : f)));
      onNotify(updated.isEnabled ? `Enabled "${updated.title}"` : `Paused "${updated.title}"`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update feed');
    }
  }

  async function handleSaveFeedRename(feedId: string) {
    const clean = editFeedTitle.trim();
    if (!clean) return;
    try {
      const updated = await api.updateRssFeed(feedId, { title: clean });
      setFeeds((prev) => prev.map((f) => (f.id === feedId ? updated : f)));
      setEditingFeedId(null);
      await loadEntries();
      onNotify(`Renamed feed to "${updated.title}"`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not rename feed');
    }
  }

  async function handleConfirmDeleteFeed() {
    if (!pendingDeleteFeed) return;
    setDeletingFeed(true);
    try {
      await api.deleteRssFeed(pendingDeleteFeed.id);
      if (selectedFeedId === pendingDeleteFeed.id) {
        setSelectedFeedId('');
      }
      setPendingDeleteFeed(null);
      await Promise.all([loadFeeds(), loadEntries()]);
      onNotify('Unsubscribed from journal feed');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not remove feed');
    } finally {
      setDeletingFeed(false);
    }
  }

  async function handleToggleBookmark(entry: RssEntry) {
    try {
      const updated = await api.updateRssEntry(entry.id, { isBookmarked: !entry.isBookmarked });
      setEntries((prev) => {
        const next = prev.map((e) => (e.id === entry.id ? updated : e));
        return entryFilter === 'bookmarked' && !updated.isBookmarked
          ? next.filter((e) => e.id !== entry.id)
          : next;
      });
      onNotify(updated.isBookmarked ? 'Bookmarked article in RSS view' : 'Removed bookmark');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update bookmark');
    }
  }

  async function handleToggleRead(entry: RssEntry) {
    try {
      const updated = await api.updateRssEntry(entry.id, { isRead: !entry.isRead });
      setEntries((prev) => {
        const next = prev.map((e) => (e.id === entry.id ? updated : e));
        return entryFilter === 'unread' && updated.isRead
          ? next.filter((e) => e.id !== entry.id)
          : next;
      });
      void loadFeeds();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update read status');
    }
  }

  async function handleOpenArticle(entry: RssEntry) {
    if (!entry.isRead) {
      try {
        const updated = await api.updateRssEntry(entry.id, { isRead: true });
        setEntries((prev) => prev.map((e) => (e.id === entry.id ? updated : e)));
        void loadFeeds();
      } catch {
        // Ignore read-tracking failure when opening external link
      }
    }
  }

  const totalUnread = useMemo(
    () => feeds.reduce((acc, f) => acc + (f.unreadCount || 0), 0),
    [feeds]
  );

  return (
    <div className="flex-1 flex min-h-0 bg-white overflow-hidden">
      {/* Left: Journal RSS Subscriptions & Customization */}
      <aside className="w-80 bg-slate-50 border-r border-slate-200 flex flex-col shrink-0 overflow-y-auto">
        <div className="p-5 space-y-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Rss className="w-4 h-4 text-blue-900" />
              <h2 className="font-display text-sm font-semibold text-slate-900">Journal Feeds</h2>
            </div>
            <button
              type="button"
              disabled={refreshing || feeds.length === 0}
              onClick={() => void handleRefreshFeeds()}
              title="Refresh all enabled journal feeds"
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 disabled:opacity-50 rounded-md cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>

          {/* Add Journal RSS Feed Form */}
          <form
            onSubmit={handleAddFeed}
            className="p-3.5 bg-white border border-slate-200 rounded-lg space-y-2.5"
          >
            <div className="text-xs font-semibold text-slate-900">Subscribe to Journal RSS</div>
            <input
              type="url"
              required
              value={newFeedUrl}
              onChange={(e) => setNewFeedUrl(e.target.value)}
              placeholder="https://journal.org/rss/current.xml"
              className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded text-slate-900 focus:bg-white focus:outline-none focus:border-blue-900"
            />
            <input
              type="text"
              value={newFeedTitle}
              onChange={(e) => setNewFeedTitle(e.target.value)}
              placeholder="Custom title (optional)"
              className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded text-slate-900 focus:bg-white focus:outline-none focus:border-blue-900"
            />
            <button
              type="submit"
              disabled={addingFeed || !newFeedUrl.trim()}
              className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 px-3 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-md cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              {addingFeed ? 'Subscribing...' : 'Add Journal Feed'}
            </button>
          </form>

          {/* Feed Filter List */}
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => setSelectedFeedId('')}
              className={`w-full flex items-center justify-between px-3 py-2 text-xs rounded-md cursor-pointer transition-colors ${
                selectedFeedId === ''
                  ? 'bg-white text-blue-900 font-semibold border border-slate-200'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              <span>All Subscribed Journals</span>
              <span className="font-mono tabular-nums text-slate-400">{totalUnread}</span>
            </button>

            {loadingFeeds ? (
              <div className="py-6 text-center text-xs text-slate-400">Loading feeds...</div>
            ) : feeds.length === 0 ? (
              <p className="px-3 py-4 text-xs text-slate-500 leading-relaxed">
                No feeds added yet. Paste any academic journal RSS or Atom URL above to follow new
                issues and preprints.
              </p>
            ) : (
              <div className="space-y-1.5 pt-1">
                {feeds.map((feed) => {
                  const active = selectedFeedId === feed.id;
                  const isEditing = editingFeedId === feed.id;
                  return (
                    <div
                      key={feed.id}
                      className={`p-2.5 rounded-lg border transition-colors ${
                        active
                          ? 'bg-white border-blue-900'
                          : 'bg-white/70 border-slate-200 hover:bg-white'
                      }`}
                    >
                      {isEditing ? (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            autoFocus
                            value={editFeedTitle}
                            onChange={(e) => setEditFeedTitle(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void handleSaveFeedRename(feed.id);
                              } else if (e.key === 'Escape') {
                                setEditingFeedId(null);
                              }
                            }}
                            className="flex-1 px-2 py-1 text-xs border border-slate-300 rounded text-slate-900"
                          />
                          <button
                            type="button"
                            onClick={() => void handleSaveFeedRename(feed.id)}
                            className="p-1 text-emerald-700 hover:bg-emerald-50 rounded cursor-pointer"
                            title="Save title"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingFeedId(null)}
                            className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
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
                                className={`text-xs font-medium truncate ${
                                  feed.isEnabled ? 'text-slate-900' : 'text-slate-400 line-through'
                                }`}
                              >
                                {feed.title}
                              </div>
                              <div className="text-[11px] font-mono text-slate-400 truncate mt-0.5">
                                {feed.feedUrl}
                              </div>
                            </button>
                            <span className="font-mono text-[11px] tabular-nums text-slate-500 shrink-0">
                              {feed.unreadCount}
                            </span>
                          </div>

                          {feed.lastError && (
                            <div className="mt-1.5 flex items-start gap-1 text-[11px] text-amber-700">
                              <AlertCircle className="w-3 h-3 shrink-0 mt-0.5" />
                              <span className="line-clamp-2">{feed.lastError}</span>
                            </div>
                          )}

                          <div className="mt-2 pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
                            <label className="inline-flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={feed.isEnabled}
                                onChange={() => void handleToggleFeedEnabled(feed)}
                                className="rounded border-slate-300 text-blue-900"
                              />
                              <span>{feed.isEnabled ? 'Active' : 'Paused'}</span>
                            </label>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => void handleRefreshFeeds(feed.id)}
                                title="Refresh this feed"
                                className="p-1 text-slate-400 hover:text-blue-900 rounded cursor-pointer"
                              >
                                <RefreshCw className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingFeedId(feed.id);
                                  setEditFeedTitle(feed.title);
                                }}
                                title="Rename feed"
                                className="p-1 text-slate-400 hover:text-blue-900 rounded cursor-pointer"
                              >
                                <Pencil className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setPendingDeleteFeed(feed)}
                                title="Remove feed"
                                className="p-1 text-slate-400 hover:text-red-700 rounded cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </aside>

      {/* Right: Journal Feed Stream */}
      <main className="flex-1 flex flex-col min-w-0 min-h-0">
        <div className="px-6 py-4 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                { id: 'all', label: 'All Articles' },
                { id: 'unread', label: 'Unread' },
                { id: 'bookmarked', label: 'Bookmarked' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setEntryFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  entryFilter === tab.id
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative w-72 max-w-full">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search titles, authors, or abstracts..."
              className="w-full pl-8 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-blue-900"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto">
          {loadingEntries ? (
            <div className="p-10 text-center text-xs text-slate-500">Loading journal feed...</div>
          ) : entries.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center p-10 text-center max-w-md mx-auto">
              <Rss className="w-9 h-9 text-slate-300 mb-3" />
              <h3 className="font-display text-base font-semibold text-slate-900">
                {feeds.length === 0
                  ? 'Subscribe to your favourite academic journals'
                  : entryFilter === 'bookmarked'
                    ? 'No bookmarked RSS articles yet'
                    : entryFilter === 'unread'
                      ? 'All caught up on unread feed items'
                      : 'No matching RSS entries found'}
              </h3>
              <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                {feeds.length === 0
                  ? 'Enter a journal RSS or Atom feed link in the sidebar to follow new publications, open full articles, and bookmark papers to read later.'
                  : 'Try switching feed filters, refreshing subscribed journals, or adjusting your search query.'}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {entries.map((entry) => {
                const safeHref = toSafeHttpUrl(entry.linkUrl);
                const publishedLabel = entry.publishedAt
                  ? new Date(entry.publishedAt).toLocaleDateString()
                  : '';
                return (
                  <article
                    key={entry.id}
                    className={`px-6 py-4 transition-colors ${
                      entry.isRead ? 'bg-slate-50/40' : 'bg-white hover:bg-slate-50/60'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                          <span className="font-medium text-blue-900">{entry.feedTitle}</span>
                          {entry.author && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="truncate max-w-xs">{entry.author}</span>
                            </>
                          )}
                          {publishedLabel && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">{publishedLabel}</span>
                            </>
                          )}
                          {!entry.isRead && (
                            <span className="inline-block w-1.5 h-1.5 rounded-full bg-blue-900 ml-1" />
                          )}
                        </div>

                        <h3
                          className={`text-sm leading-snug ${
                            entry.isRead ? 'font-medium text-slate-700' : 'font-semibold text-slate-900'
                          }`}
                        >
                          {safeHref ? (
                            <a
                              href={safeHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={() => void handleOpenArticle(entry)}
                              className="hover:text-blue-900 hover:underline"
                            >
                              {entry.title}
                            </a>
                          ) : (
                            entry.title
                          )}
                        </h3>

                        {entry.summary && (
                          <p className="text-xs text-slate-600 leading-relaxed line-clamp-3">
                            {entry.summary}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0 pt-0.5">
                        {safeHref && (
                          <a
                            href={safeHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => void handleOpenArticle(entry)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-md whitespace-nowrap shrink-0"
                          >
                            Open Article
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleToggleBookmark(entry)}
                          title={entry.isBookmarked ? 'Remove bookmark' : 'Bookmark in RSS view'}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                            entry.isBookmarked
                              ? 'bg-amber-50 text-amber-900 border-amber-200 hover:bg-amber-100'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <Bookmark
                            className={`w-3.5 h-3.5 ${
                              entry.isBookmarked ? 'fill-amber-500 text-amber-600' : ''
                            }`}
                          />
                          {entry.isBookmarked ? 'Bookmarked' : 'Bookmark'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleToggleRead(entry)}
                          className="px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          {entry.isRead ? 'Mark Unread' : 'Mark Read'}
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
        open={Boolean(pendingDeleteFeed)}
        title="Remove Journal Feed"
        description={
          pendingDeleteFeed
            ? `Unsubscribe from "${pendingDeleteFeed.title}" and remove its cached RSS articles?`
            : ''
        }
        confirmLabel="Remove Feed"
        busy={deletingFeed}
        onCancel={() => setPendingDeleteFeed(null)}
        onConfirm={() => void handleConfirmDeleteFeed()}
      />
    </div>
  );
}
