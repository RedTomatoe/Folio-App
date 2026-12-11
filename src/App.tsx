/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  AtSign,
  BookOpen,
  ChevronDown,
  FilePlus2,
  Folder,
  FolderSync,
  KeyRound,
  LogOut,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  Search,
  Share2,
  Star,
  Upload,
  User as UserIcon,
} from 'lucide-react';
import { CitationStudioView } from './components/CitationStudioView.tsx';
import { GoogleScholarView } from './components/GoogleScholarView.tsx';
import { NotificationsBox } from './components/NotificationsBox.tsx';
import { PaperInspector } from './components/PaperInspector.tsx';
import { PdfReaderPane, type PendingTextSelection } from './components/PdfReaderPane.tsx';
import { SettingsView } from './components/SettingsView.tsx';
import { UploadModal } from './components/UploadModal.tsx';
import { UserManagementView } from './components/UserManagementView.tsx';
import { WelcomeAuthPage } from './components/WelcomeAuthPage.tsx';
import { api, setAuthToken } from './lib/api.ts';
import { formatAuthorsSummary } from './lib/citationFormatter.ts';
import { signOutGoogleDrive } from './lib/googleDriveAuth.tsx';
import type {
  CitationTemplate,
  HighlightColor,
  LibrarySettings,
  NotificationItem,
  PaperComment,
  PaperRatingEntry,
  PaperRatingSummary,
  PaperRecord,
  PdfHighlight,
  UserPublic,
} from './types/folio.ts';

type NavView = 'library' | 'scholar' | 'citations' | 'users' | 'settings';
type LibraryScope = 'all' | 'favourites' | 'mine' | 'shared' | 'mentions' | 'review';

export default function App() {
  const [authChecked, setAuthChecked] = useState(false);
  const [needsAdminSetup, setNeedsAdminSetup] = useState(false);
  const [currentUser, setCurrentUser] = useState<UserPublic | null>(null);

  const [navView, setNavView] = useState<NavView>('library');
  const [scope, setScope] = useState<LibraryScope>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [selectedYear, setSelectedYear] = useState<number | null>(null);
  const [selectedTag, setSelectedTag] = useState<string>('');
  const [selectedFolder, setSelectedFolder] = useState<string>('');
  const [sortBy, setSortBy] = useState<'addedAt' | 'year' | 'title' | 'author' | 'rating'>('addedAt');

  const [papers, setPapers] = useState<PaperRecord[]>([]);
  const [loadingPapers, setLoadingPapers] = useState(false);
  const [facets, setFacets] = useState<{
    counts: {
      all: number;
      favourites: number;
      mine: number;
      shared: number;
      mentions: number;
      review: number;
    };
    years: Array<{ year: number; count: number }>;
    tags: Array<{ name: string; count: number }>;
    folders: Array<{ name: string; count: number }>;
  }>({
    counts: { all: 0, favourites: 0, mine: 0, shared: 0, mentions: 0, review: 0 },
    years: [],
    tags: [],
    folders: [],
  });

  const [selectedPaper, setSelectedPaper] = useState<PaperRecord | null>(null);
  const [selectedComments, setSelectedComments] = useState<PaperComment[]>([]);
  const [selectedHighlights, setSelectedHighlights] = useState<PdfHighlight[]>([]);
  const [selectedRatings, setSelectedRatings] = useState<PaperRatingEntry[]>([]);
  const [pendingQuote, setPendingQuote] = useState<PendingTextSelection | null>(null);
  const [pdfFocusLocation, setPdfFocusLocation] = useState<{
    pageNumber: number;
    highlightId?: string | null;
    nonce: number;
  } | null>(null);
  const [readerExpanded, setReaderExpanded] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [requestedTab, setRequestedTab] = useState<{
    tab: 'metadata' | 'notes' | 'ratings' | 'sharing' | 'cite';
    nonce: number;
  } | null>(null);

  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);

  const [userDirectory, setUserDirectory] = useState<UserPublic[]>([]);
  const [templates, setTemplates] = useState<CitationTemplate[]>([]);
  const [settings, setSettings] = useState<LibrarySettings | null>(null);

  const [showUploadModal, setShowUploadModal] = useState(false);
  const [seedingSample, setSeedingSample] = useState(false);
  const [scanningInbox, setScanningInbox] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const notify = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 3600);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(searchQuery), 180);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    api
      .authStatus()
      .then((status) => {
        setNeedsAdminSetup(status.needsAdminSetup);
        setCurrentUser(status.user);
        setAuthChecked(true);
      })
      .catch(() => {
        setAuthChecked(true);
      });
  }, []);

  const loadNotifications = useCallback(async () => {
    if (!currentUser) return;
    try {
      const data = await api.getNotifications();
      setNotifications(data.notifications);
      setUnreadCount(data.unreadCount);
    } catch {
      // Ignore transient polling errors
    }
  }, [currentUser]);

  const loadWorkspaceBasics = useCallback(async () => {
    if (!currentUser) return;
    try {
      const [dir, tpls, cfg, facetData, notifData] = await Promise.all([
        api.getUserDirectory(),
        api.getCitationTemplates(),
        api.getSettings(),
        api.getFacets(),
        api.getNotifications(),
      ]);
      setUserDirectory(dir);
      setTemplates(tpls);
      setSettings(cfg);
      setFacets(facetData);
      setNotifications(notifData.notifications);
      setUnreadCount(notifData.unreadCount);
    } catch {
      // Ignore transient errors
    }
  }, [currentUser]);

  const loadPapers = useCallback(async () => {
    if (!currentUser) return;
    setLoadingPapers(true);
    try {
      const [list, facetData] = await Promise.all([
        api.listPapers({
          q: debouncedQuery,
          scope,
          year: selectedYear,
          tag: selectedTag,
          folder: selectedFolder,
          sort: sortBy,
        }),
        api.getFacets(),
      ]);
      setPapers(list);
      setFacets(facetData);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load library');
    } finally {
      setLoadingPapers(false);
    }
  }, [currentUser, debouncedQuery, scope, selectedYear, selectedTag, selectedFolder, sortBy, notify]);

  useEffect(() => {
    if (currentUser) {
      void loadWorkspaceBasics();
    }
  }, [currentUser, loadWorkspaceBasics]);

  useEffect(() => {
    if (!currentUser) return;
    const interval = setInterval(() => {
      void loadNotifications();
    }, 20000);
    return () => clearInterval(interval);
  }, [currentUser, loadNotifications]);

  useEffect(() => {
    if (currentUser) {
      void loadPapers();
    }
  }, [currentUser, loadPapers]);

  async function openPaper(paper: PaperRecord) {
    setSelectedPaper(paper);
    setSelectedHighlights([]);
    setSelectedRatings([]);
    setPendingQuote(null);
    setPdfFocusLocation(null);
    setReaderExpanded(false);
    setRequestedTab({ tab: 'metadata', nonce: Date.now() });
    try {
      const detail = await api.getPaper(paper.id);
      setSelectedPaper(detail.paper);
      setSelectedComments(detail.comments);
      setSelectedHighlights(detail.highlights || []);
      setSelectedRatings(detail.ratings || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not open paper');
    }
  }

  async function handleOpenPaperById(paperId: string) {
    setNavView('library');
    setSelectedHighlights([]);
    setSelectedRatings([]);
    setPendingQuote(null);
    setPdfFocusLocation(null);
    setReaderExpanded(false);
    setRequestedTab({ tab: 'metadata', nonce: Date.now() });
    try {
      const detail = await api.getPaper(paperId);
      setSelectedPaper(detail.paper);
      setSelectedComments(detail.comments);
      setSelectedHighlights(detail.highlights || []);
      setSelectedRatings(detail.ratings || []);
      void loadPapers();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not open imported paper');
    }
  }

  async function handleTogglePin(paper: PaperRecord) {
    const nextPinned = !paper.isPinned;
    try {
      const res = nextPinned ? await api.pinPaper(paper.id) : await api.unpinPaper(paper.id);
      setSelectedPaper((prev) =>
        prev && prev.id === paper.id
          ? { ...prev, isPinned: res.isPinned, pinnedAt: res.pinnedAt }
          : prev
      );
      await loadPapers();
      notify(res.isPinned ? 'Pinned to Favourites' : 'Removed from Favourites');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update favourite');
    }
  }

  async function handleCreateHighlight(sel: PendingTextSelection, color: HighlightColor) {
    if (!selectedPaper) return;
    try {
      const created = await api.addHighlight(selectedPaper.id, {
        pageNumber: sel.pageNumber,
        selectedText: sel.selectedText,
        rects: sel.rects,
        color,
      });
      setSelectedHighlights((prev) => [...prev, created]);
      notify(`Highlighted passage on page ${sel.pageNumber}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save highlight');
    }
  }

  async function handleDeleteHighlight(highlightId: string) {
    try {
      await api.deleteHighlight(highlightId);
      setSelectedHighlights((prev) => prev.filter((h) => h.id !== highlightId));
      notify('Highlight removed');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not remove highlight');
    }
  }

  async function handleSelectNotification(item: NotificationItem) {
    setNotificationsOpen(false);
    if (!item.isRead) {
      try {
        const updated = await api.markNotificationsRead({ ids: [item.id] });
        setNotifications(updated.notifications);
        setUnreadCount(updated.unreadCount);
      } catch {
        // Ignore
      }
    }

    setNavView('library');

    if (item.paperId) {
      try {
        const detail = await api.getPaper(item.paperId);
        setSelectedPaper(detail.paper);
        setSelectedComments(detail.comments);
        setSelectedHighlights(detail.highlights || []);
        setSelectedRatings(detail.ratings || []);
        setPendingQuote(null);
        setReaderExpanded(false);
        setRequestedTab({
          tab: item.type === 'comment_mention' ? 'notes' : 'metadata',
          nonce: Date.now(),
        });
        return;
      } catch {
        // Fall through to filtered library view if paper was removed
      }
    }

    setSelectedPaper(null);
    setScope(item.type === 'comment_mention' ? 'mentions' : 'shared');
  }

  async function handleMarkAllNotificationsRead() {
    try {
      const updated = await api.markNotificationsRead({ all: true });
      setNotifications(updated.notifications);
      setUnreadCount(updated.unreadCount);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to mark notifications read');
    }
  }

  async function handleClearReadNotifications() {
    try {
      const updated = await api.clearReadNotifications();
      setNotifications(updated.notifications);
      setUnreadCount(updated.unreadCount);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to clear notifications');
    }
  }

  async function handleSignOut() {
    try {
      await api.logout();
    } catch {
      // Ignore
    }
    void signOutGoogleDrive();
    setAuthToken(null);
    setCurrentUser(null);
    setSelectedPaper(null);
    setSelectedComments([]);
    setSelectedHighlights([]);
    setSelectedRatings([]);
    setPendingQuote(null);
    setPdfFocusLocation(null);
    setPapers([]);
    setScope('all');
    setSearchQuery('');
    setDebouncedQuery('');
    setSelectedYear(null);
    setSelectedTag('');
    setSelectedFolder('');
    setNotifications([]);
    setUnreadCount(0);
    setNotificationsOpen(false);
    setProfileMenuOpen(false);
    setNavView('library');
  }

  async function handleTrySample() {
    setSeedingSample(true);
    try {
      const res = await api.ingestSample();
      await loadPapers();
      notify(res.result.message);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not add sample PDF');
    } finally {
      setSeedingSample(false);
    }
  }

  async function handleQuickScan() {
    setScanningInbox(true);
    try {
      const res = await api.scanInbox();
      await loadPapers();
      notify(
        res.results.length > 0
          ? `Ingested ${res.results.length} PDF(s) from shared folder`
          : 'No new PDFs in shared inbox folder'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Inbox scan failed');
    } finally {
      setScanningInbox(false);
    }
  }

  if (!authChecked) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center text-sm text-slate-500">
        Loading Folio...
      </div>
    );
  }

  if (!currentUser) {
    return (
      <WelcomeAuthPage
        needsAdminSetup={needsAdminSetup}
        onAuthenticated={(user) => {
          setNeedsAdminSetup(false);
          setCurrentUser(user);
        }}
      />
    );
  }

  const availableTagNames = facets.tags.map((t) => t.name);

  return (
    <div className="h-screen flex flex-col bg-white text-slate-900 overflow-hidden">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="h-14 px-6 border-b border-slate-200 bg-white flex items-center justify-between gap-8 shrink-0">
        {/* Zone 1: Single text element wordmark */}
        <button
          type="button"
          onClick={() => {
            setNavView('library');
            setSelectedPaper(null);
          }}
          className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
        >
          Folio
        </button>

        {/* Zone 2: Clean single-line text navigation links */}
        <nav className="flex items-center gap-6 text-sm font-medium text-slate-600 overflow-x-auto">
          <button
            type="button"
            onClick={() => setNavView('library')}
            className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
              navView === 'library'
                ? 'border-blue-900 text-slate-900'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            Library
          </button>
          <button
            type="button"
            onClick={() => setNavView('scholar')}
            className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
              navView === 'scholar'
                ? 'border-blue-900 text-slate-900'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            Google Scholar
          </button>
          <button
            type="button"
            onClick={() => setNavView('citations')}
            className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
              navView === 'citations'
                ? 'border-blue-900 text-slate-900'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            Citations
          </button>
          {currentUser.role === 'admin' && (
            <button
              type="button"
              onClick={() => setNavView('users')}
              className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
                navView === 'users'
                  ? 'border-blue-900 text-slate-900'
                  : 'border-transparent hover:text-slate-900'
              }`}
            >
              Users
            </button>
          )}
          <button
            type="button"
            onClick={() => setNavView('settings')}
            className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
              navView === 'settings'
                ? 'border-blue-900 text-slate-900'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            Settings
          </button>
        </nav>

        {/* Zone 3: Upload action + Top-Right Profile & Sign Out */}
        <div className="flex items-center gap-3 shrink-0 relative">
          <button
            type="button"
            onClick={() => setShowUploadModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            Upload PDF
          </button>

          <div className="h-5 w-px bg-slate-200" aria-hidden="true" />

          <div className="relative flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setProfileMenuOpen((v) => !v)}
              className="inline-flex items-center gap-2 px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <UserIcon className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <span className="font-medium text-slate-900 max-w-[140px] truncate">
                {currentUser.displayName}
              </span>
              <span className="hidden md:inline font-mono text-slate-400">
                @{currentUser.username}
              </span>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            </button>

            <button
              type="button"
              onClick={handleSignOut}
              title="Sign out"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>

            {profileMenuOpen && (
              <>
                <div
                  className="fixed inset-0 z-30"
                  onClick={() => setProfileMenuOpen(false)}
                />
                <div className="absolute right-0 top-11 z-40 w-64 bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200 bg-slate-50">
                    <div className="text-xs font-semibold text-slate-900 truncate">
                      {currentUser.displayName}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      <span className="font-mono">@{currentUser.username}</span> ·{' '}
                      {currentUser.role === 'admin' ? 'Administrator' : 'Member'}
                    </div>
                    {currentUser.email && (
                      <div className="text-[11px] text-slate-500 truncate mt-0.5">
                        {currentUser.email}
                      </div>
                    )}
                  </div>
                  <div className="p-1.5 space-y-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        setNavView('settings');
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-left text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
                    >
                      <KeyRound className="w-3.5 h-3.5 text-slate-500" />
                      Profile, Drive & Security
                    </button>
                    <button
                      type="button"
                      onClick={handleSignOut}
                      className="w-full flex items-center gap-2 px-3 py-2 text-left text-red-700 hover:bg-red-50 rounded-md cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      Sign Out
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      {navView === 'library' && (
        <div className="flex-1 flex min-h-0">
          {/* Left Facet Sidebar */}
          {!readerExpanded && sidebarCollapsed && (
            <div className="w-11 bg-slate-50 border-r border-slate-200 flex flex-col items-center py-3 shrink-0">
              <button
                type="button"
                onClick={() => setSidebarCollapsed(false)}
                title="Expand Collections sidebar"
                className="p-2 text-slate-600 hover:text-slate-900 hover:bg-slate-200/70 rounded-md transition-colors cursor-pointer"
              >
                <PanelLeftOpen className="w-4 h-4" />
              </button>
            </div>
          )}

          {!readerExpanded && !sidebarCollapsed && (
            <aside className="w-64 bg-slate-50 border-r border-slate-200 flex flex-col shrink-0 overflow-y-auto">
              <div className="p-4 space-y-6">
                {unreadCount > 0 && (
                  <div className="p-3 bg-white border border-blue-200 rounded-lg space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-blue-900 tabular-nums">
                        {unreadCount} new {unreadCount === 1 ? 'alert' : 'alerts'}
                      </span>
                      <button
                        type="button"
                        onClick={handleMarkAllNotificationsRead}
                        className="text-[11px] text-slate-500 hover:text-slate-800 cursor-pointer"
                      >
                        Dismiss
                      </button>
                    </div>
                    <div className="space-y-1.5">
                      {notifications
                        .filter((n) => !n.isRead)
                        .slice(0, 2)
                        .map((n) => (
                          <button
                            key={n.id}
                            type="button"
                            onClick={() => void handleSelectNotification(n)}
                            className="w-full text-left text-[11px] text-slate-700 hover:text-blue-900 leading-snug line-clamp-2 cursor-pointer"
                          >
                            {n.summary}
                          </button>
                        ))}
                    </div>
                  </div>
                )}

                <div>
                  <div className="flex items-center justify-between px-2.5 mb-2">
                    <h2 className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
                      Collections
                    </h2>
                    <button
                      type="button"
                      onClick={() => setSidebarCollapsed(true)}
                      title="Collapse sidebar"
                      className="p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 rounded transition-colors cursor-pointer"
                    >
                      <PanelLeftClose className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="space-y-0.5 text-xs">
                    {(
                      [
                        { id: 'all', label: 'All Accessible', count: facets.counts.all },
                        { id: 'favourites', label: 'Favourites', count: facets.counts.favourites },
                        { id: 'mine', label: 'My Library', count: facets.counts.mine },
                        { id: 'shared', label: 'Shared With Me', count: facets.counts.shared },
                        { id: 'mentions', label: '@Mentions', count: facets.counts.mentions },
                        { id: 'review', label: 'Needs Review', count: facets.counts.review },
                      ] as const
                    ).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setScope(item.id);
                          setSelectedPaper(null);
                        }}
                        className={`w-full flex items-center justify-between px-2.5 py-2 rounded-md transition-colors cursor-pointer ${
                          scope === item.id
                            ? 'bg-white text-blue-900 font-semibold border border-slate-200'
                            : 'text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5 truncate">
                          {item.id === 'favourites' && (
                            <Pin className="w-3.5 h-3.5 text-blue-900 shrink-0" />
                          )}
                          <span className="truncate">{item.label}</span>
                        </span>
                        <span className="font-mono tabular-nums text-slate-400">
                          {item.count}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                {facets.folders.length > 0 && (
                  <div>
                    <div className="flex items-center justify-between px-2.5 mb-2">
                      <h2 className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
                        Folders
                      </h2>
                      {selectedFolder && (
                        <button
                          type="button"
                          onClick={() => setSelectedFolder('')}
                          className="text-xs text-blue-900 hover:underline cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                    <div className="space-y-0.5 text-xs">
                      {facets.folders.map((f) => (
                        <button
                          key={f.name}
                          type="button"
                          onClick={() =>
                            setSelectedFolder((prev) => (prev === f.name ? '' : f.name))
                          }
                          className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                            selectedFolder === f.name
                              ? 'bg-white text-blue-900 font-semibold border border-slate-200'
                              : 'text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          <span className="inline-flex items-center gap-1.5 truncate">
                            <Folder className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span className="truncate">{f.name}</span>
                          </span>
                          <span className="font-mono tabular-nums text-slate-400">
                            {f.count}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {facets.years.length > 0 && (
                  <div>
                    <div className="flex items-center justify-between px-2.5 mb-2">
                      <h2 className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
                        Years
                      </h2>
                      {selectedYear && (
                        <button
                          type="button"
                          onClick={() => setSelectedYear(null)}
                          className="text-xs text-blue-900 hover:underline cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                    <div className="space-y-0.5 text-xs">
                      {facets.years.slice(0, 8).map((y) => (
                        <button
                          key={y.year}
                          type="button"
                          onClick={() =>
                            setSelectedYear((prev) => (prev === y.year ? null : y.year))
                          }
                          className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                            selectedYear === y.year
                              ? 'bg-white text-blue-900 font-semibold border border-slate-200'
                              : 'text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          <span className="font-mono tabular-nums">{y.year}</span>
                          <span className="font-mono tabular-nums text-slate-400">
                            {y.count}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {facets.tags.length > 0 && (
                  <div>
                    <div className="flex items-center justify-between px-2.5 mb-2">
                      <h2 className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
                        Tags
                      </h2>
                      {selectedTag && (
                        <button
                          type="button"
                          onClick={() => setSelectedTag('')}
                          className="text-xs text-blue-900 hover:underline cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                    <div className="space-y-0.5 text-xs">
                      {facets.tags.map((t) => (
                        <button
                          key={t.name}
                          type="button"
                          onClick={() =>
                            setSelectedTag((prev) => (prev === t.name ? '' : t.name))
                          }
                          className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                            selectedTag === t.name
                              ? 'bg-white text-blue-900 font-semibold border border-slate-200'
                              : 'text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          <span className="truncate">#{t.name}</span>
                          <span className="font-mono tabular-nums text-slate-400">
                            {t.count}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </aside>
          )}

          {/* Center / Split-Pane Workspace */}
          <main className="flex-1 flex flex-col min-w-0 min-h-0">
            {!selectedPaper ? (
              <>
                {/* Search & Sort Toolbar */}
                <div className="px-6 py-3.5 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-4 shrink-0">
                  <div className="relative flex-1 min-w-[240px] max-w-xl">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search titles, authors, tags, comments, DOI, or full text..."
                      className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-blue-900"
                    />
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <select
                      value={sortBy}
                      onChange={(e) =>
                        setSortBy(
                          e.target.value as 'addedAt' | 'year' | 'title' | 'author' | 'rating'
                        )
                      }
                      className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-700"
                    >
                      <option value="addedAt">Sort: Recently Added</option>
                      <option value="rating">Sort: Highest Rated</option>
                      <option value="year">Sort: Publication Year</option>
                      <option value="title">Sort: Title A–Z</option>
                      <option value="author">Sort: Author</option>
                    </select>

                    <button
                      type="button"
                      onClick={handleQuickScan}
                      disabled={scanningInbox}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <FolderSync
                        className={`w-3.5 h-3.5 ${scanningInbox ? 'animate-spin' : ''}`}
                      />
                      {scanningInbox ? 'Scanning...' : 'Scan Inbox'}
                    </button>

                    <NotificationsBox
                      open={notificationsOpen}
                      onToggle={() => setNotificationsOpen((v) => !v)}
                      onClose={() => setNotificationsOpen(false)}
                      notifications={notifications}
                      unreadCount={unreadCount}
                      onSelectNotification={(item) => void handleSelectNotification(item)}
                      onMarkAllRead={() => void handleMarkAllNotificationsRead()}
                      onClearRead={() => void handleClearReadNotifications()}
                    />
                  </div>
                </div>

                {/* High-Density Paper List */}
                <div className="flex-1 overflow-y-auto">
                  {loadingPapers ? (
                    <div className="divide-y divide-slate-200">
                      {Array.from({ length: 6 }).map((_, idx) => (
                        <div key={idx} className="px-6 py-4 flex items-center justify-between gap-4">
                          <div className="space-y-2 flex-1">
                            <div className="h-4 bg-slate-100 rounded w-2/3" />
                            <div className="h-3 bg-slate-100 rounded w-1/3" />
                          </div>
                          <div className="h-3 bg-slate-100 rounded w-16" />
                        </div>
                      ))}
                    </div>
                  ) : papers.length === 0 ? (
                    <div className="h-full flex flex-col items-center justify-center p-10 text-center max-w-lg mx-auto">
                      <BookOpen className="w-9 h-9 text-slate-300 mb-3" />
                      <h3 className="font-display text-base font-semibold text-slate-900">
                        {debouncedQuery || selectedYear || selectedTag || selectedFolder
                          ? 'No matching papers found'
                          : 'Your research library is ready'}
                      </h3>
                      <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                        {debouncedQuery || selectedYear || selectedTag || selectedFolder
                          ? 'Try clearing your active search query or sidebar filters.'
                          : `Drop PDFs into the shared inbox folder (${settings?.inboxDir || './data/inbox'}), upload files directly, or load a sample academic paper to explore renaming, reading, tagging, and citations.`}
                      </p>
                      {!debouncedQuery && !selectedYear && !selectedTag && !selectedFolder && (
                        <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                          <button
                            type="button"
                            onClick={() => setShowUploadModal(true)}
                            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-lg cursor-pointer"
                          >
                            <Upload className="w-3.5 h-3.5" />
                            Upload PDF
                          </button>
                          <button
                            type="button"
                            onClick={handleTrySample}
                            disabled={seedingSample}
                            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                          >
                            <FilePlus2 className="w-3.5 h-3.5" />
                            {seedingSample ? 'Ingesting Sample...' : 'Try Sample Academic PDF'}
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-200">
                      {papers.map((paper) => (
                        <div
                          key={paper.id}
                          onClick={() => void openPaper(paper)}
                          className={`px-6 py-3.5 hover:bg-slate-50 cursor-pointer transition-colors flex items-start justify-between gap-6 ${
                            paper.isPinned ? 'bg-blue-50/25' : ''
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              {paper.isPinned && (
                                <Pin
                                  className="w-3.5 h-3.5 fill-blue-900 text-blue-900 shrink-0"
                                  aria-label="Pinned favourite"
                                />
                              )}
                              <h3 className="text-sm font-semibold text-slate-900 truncate">
                                {paper.title}
                              </h3>
                              {paper.needsReview && (
                                <span
                                  title="Needs metadata review"
                                  className="inline-flex items-center gap-1 text-xs text-amber-700 shrink-0"
                                >
                                  <AlertCircle className="w-3.5 h-3.5" />
                                  Review
                                </span>
                              )}
                            </div>

                            {/* Zero-pill metadata line with clean typographic separators */}
                            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600">
                              <span>{formatAuthorsSummary(paper.authors)}</span>
                              <span className="text-slate-300" aria-hidden="true">
                                ·
                              </span>
                              <span className="font-mono tabular-nums text-slate-700">
                                {paper.year || 'n.d.'}
                              </span>
                              {paper.venue && (
                                <>
                                  <span className="text-slate-300" aria-hidden="true">
                                    ·
                                  </span>
                                  <span className="truncate max-w-xs">{paper.venue}</span>
                                </>
                              )}
                              {paper.tags.length > 0 && (
                                <>
                                  <span className="text-slate-300" aria-hidden="true">
                                    ·
                                  </span>
                                  <span className="text-slate-500">
                                    {paper.tags.map((t) => `#${t}`).join('  ')}
                                  </span>
                                </>
                              )}
                            </div>

                            <div className="mt-1 font-mono text-[11px] text-slate-400 truncate">
                              {paper.filePath}
                            </div>
                          </div>

                          <div className="flex items-center gap-4 text-xs text-slate-500 shrink-0 pt-0.5">
                            {paper.ratingSummary?.avgOverall !== null &&
                              paper.ratingSummary?.avgOverall !== undefined && (
                                <span
                                  title={`Quality ${paper.ratingSummary.avgQuality} · Interest ${paper.ratingSummary.avgInterest} · Applicability ${paper.ratingSummary.avgApplicability}`}
                                  className="inline-flex items-center gap-1 font-mono tabular-nums text-slate-700"
                                >
                                  <Star className="w-3.5 h-3.5 fill-amber-500 text-amber-500" />
                                  {paper.ratingSummary.avgOverall.toFixed(1)}
                                </span>
                              )}
                            {paper.mentionSharedWithMe && (
                              <span className="inline-flex items-center gap-1 text-blue-900 font-medium">
                                <AtSign className="w-3.5 h-3.5" />
                                Mentioned
                              </span>
                            )}
                            {paper.visibility !== 'private' && (
                              <span
                                title={
                                  paper.visibility === 'shared_all'
                                    ? 'Shared with workspace'
                                    : 'Shared with selected users'
                                }
                                className="inline-flex items-center gap-1 text-slate-500"
                              >
                                <Share2 className="w-3.5 h-3.5" />
                              </span>
                            )}
                            <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                              <MessageSquare className="w-3.5 h-3.5 text-slate-400" />
                              {paper.commentCount}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleTogglePin(paper);
                              }}
                              title={
                                paper.isPinned
                                  ? 'Unpin from Favourites'
                                  : 'Pin to top & Favourites'
                              }
                              className={`p-1 rounded transition-colors cursor-pointer ${
                                paper.isPinned
                                  ? 'text-blue-900 bg-blue-50 hover:bg-blue-100'
                                  : 'text-slate-400 hover:text-blue-900 hover:bg-slate-100'
                              }`}
                            >
                              <Pin
                                className={`w-3.5 h-3.5 ${
                                  paper.isPinned ? 'fill-blue-900 text-blue-900' : ''
                                }`}
                              />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            ) : (
              /* Split-Pane PDF Reader + Tabbed Inspector */
              <div className="flex-1 flex min-h-0">
                <div className={`${readerExpanded ? 'w-full' : 'w-[56%]'} h-full min-w-0`}>
                  <PdfReaderPane
                    paper={selectedPaper}
                    currentUser={currentUser}
                    highlights={selectedHighlights}
                    comments={selectedComments}
                    focusLocation={pdfFocusLocation}
                    isExpanded={readerExpanded}
                    onToggleExpand={() => setReaderExpanded((v) => !v)}
                    onClose={() => {
                      setSelectedPaper(null);
                      setSelectedHighlights([]);
                      setSelectedRatings([]);
                      setPendingQuote(null);
                      setReaderExpanded(false);
                    }}
                    onCreateHighlight={handleCreateHighlight}
                    onDeleteHighlight={handleDeleteHighlight}
                    onPinCommentToSelection={(sel) => {
                      setPendingQuote(sel);
                      setReaderExpanded(false);
                      setRequestedTab({ tab: 'notes', nonce: Date.now() });
                    }}
                    onOpenCommentTab={() => {
                      setReaderExpanded(false);
                      setRequestedTab({ tab: 'notes', nonce: Date.now() });
                    }}
                  />
                </div>
                {!readerExpanded && (
                  <div className="w-[44%] h-full min-w-0">
                    <PaperInspector
                      paper={selectedPaper}
                      comments={selectedComments}
                      ratings={selectedRatings}
                      currentUser={currentUser}
                      userDirectory={userDirectory}
                      availableTags={availableTagNames}
                      templates={templates}
                      settings={settings}
                      requestedTab={requestedTab}
                      pendingQuote={pendingQuote}
                      onClearPendingQuote={() => setPendingQuote(null)}
                      onHighlightAdded={(hl) => setSelectedHighlights((prev) => [...prev, hl])}
                      onCommentDeletedCleanup={(commentId) =>
                        setSelectedHighlights((prev) =>
                          prev.filter((h) => h.commentId !== commentId)
                        )
                      }
                      onJumpToPdfQuote={(pageNumber, commentId) => {
                        const matchedHl = commentId
                          ? selectedHighlights.find((h) => h.commentId === commentId)
                          : undefined;
                        setPdfFocusLocation({
                          pageNumber,
                          highlightId: matchedHl?.id ?? null,
                          nonce: Date.now(),
                        });
                      }}
                      onPaperUpdated={(updated) => {
                        setSelectedPaper(updated);
                        setPapers((prev) =>
                          prev.map((p) => (p.id === updated.id ? updated : p))
                        );
                        void api.getFacets().then(setFacets).catch(() => {});
                      }}
                      onPaperDeleted={(deletedId) => {
                        setSelectedPaper(null);
                        setSelectedHighlights([]);
                        setSelectedRatings([]);
                        setPendingQuote(null);
                        setPapers((prev) => prev.filter((p) => p.id !== deletedId));
                        void api.getFacets().then(setFacets).catch(() => {});
                      }}
                      onCommentsChanged={setSelectedComments}
                      onRatingsUpdated={(summary: PaperRatingSummary, list: PaperRatingEntry[]) => {
                        setSelectedRatings(list);
                        setSelectedPaper((prev) =>
                          prev ? { ...prev, ratingSummary: summary } : prev
                        );
                        setPapers((prev) =>
                          prev.map((p) =>
                            selectedPaper && p.id === selectedPaper.id
                              ? { ...p, ratingSummary: summary }
                              : p
                          )
                        );
                      }}
                      onTogglePin={(p) => void handleTogglePin(p)}
                      onOpenSettings={() => setNavView('settings')}
                      onNotify={notify}
                    />
                  </div>
                )}
              </div>
            )}
          </main>
        </div>
      )}

      {navView === 'scholar' && (
        <div className="flex-1 overflow-y-auto bg-white">
          <GoogleScholarView
            onPaperImported={() => void loadPapers()}
            onOpenPaperById={(paperId) => void handleOpenPaperById(paperId)}
            onNotify={notify}
          />
        </div>
      )}

      {navView === 'citations' && (
        <div className="flex-1 overflow-y-auto bg-white">
          <CitationStudioView
            papers={papers}
            templates={templates}
            onTemplatesChanged={() => void loadWorkspaceBasics()}
            onNotify={notify}
          />
        </div>
      )}

      {navView === 'users' && currentUser.role === 'admin' && (
        <div className="flex-1 overflow-y-auto bg-white">
          <UserManagementView
            currentUser={currentUser}
            onUsersChanged={() => void loadWorkspaceBasics()}
            onNotify={notify}
          />
        </div>
      )}

      {navView === 'settings' && (
        <div className="flex-1 overflow-y-auto bg-white">
          <SettingsView
            currentUser={currentUser}
            settings={settings}
            onUserUpdated={(updatedUser) => {
              setCurrentUser(updatedUser);
              void loadWorkspaceBasics();
            }}
            onSettingsUpdated={setSettings}
            onLibraryChanged={() => void loadPapers()}
            onNotify={notify}
          />
        </div>
      )}

      {showUploadModal && (
        <UploadModal
          onClose={() => setShowUploadModal(false)}
          onIngested={() => void loadPapers()}
        />
      )}

      {toast && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 px-4 py-2.5 bg-slate-900 text-white text-xs font-medium rounded-lg shadow-lg max-w-md"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
