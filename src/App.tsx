/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AtSign,
  Bookmark,
  BookmarkPlus,
  BookOpen,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FilePlus2,
  FolderPlus,
  FolderSync,
  KeyRound,
  LogOut,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  Plus,
  Search,
  Share2,
  Star,
  Tag,
  Upload,
  User as UserIcon,
  X,
} from 'lucide-react';
import { CitationStudioView } from './components/CitationStudioView.tsx';
import { GoogleScholarView } from './components/GoogleScholarView.tsx';
import { InlineCitationCollectionView } from './components/InlineCitationCollectionView.tsx';
import { NotificationsBox } from './components/NotificationsBox.tsx';
import { PaperInspector } from './components/PaperInspector.tsx';
import { PdfReaderPane, type PendingTextSelection } from './components/PdfReaderPane.tsx';
import { SettingsView } from './components/SettingsView.tsx';
import { UploadModal } from './components/UploadModal.tsx';
import { UserManagementView } from './components/UserManagementView.tsx';
import { WelcomeAuthPage } from './components/WelcomeAuthPage.tsx';
import { api, setAuthToken } from './lib/api.ts';
import {
  downloadTextFile,
  findExportTemplate,
  formatAuthorsSummary,
  formatCitationListPlainText,
} from './lib/citationFormatter.ts';
import { signOutGoogleDrive } from './lib/googleDriveAuth.tsx';
import type {
  CitationCollection,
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
type SidebarSectionKey = 'collections' | 'citations' | 'years' | 'tags';

const SIDEBAR_SECTIONS_KEY = 'folio_sidebar_sections_v1';

function loadSidebarSections(): Record<SidebarSectionKey, boolean> {
  const fallback: Record<SidebarSectionKey, boolean> = {
    collections: true,
    citations: true,
    years: true,
    tags: true,
  };
  try {
    const raw = localStorage.getItem(SIDEBAR_SECTIONS_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<Record<SidebarSectionKey, boolean>>;
    return {
      collections: parsed.collections ?? true,
      citations: parsed.citations ?? true,
      years: parsed.years ?? true,
      tags: parsed.tags ?? true,
    };
  } catch {
    return fallback;
  }
}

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
  const [citationCollections, setCitationCollections] = useState<CitationCollection[]>([]);
  const [settings, setSettings] = useState<LibrarySettings | null>(null);

  const [showUploadModal, setShowUploadModal] = useState(false);
  const [seedingSample, setSeedingSample] = useState(false);
  const [scanningInbox, setScanningInbox] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Sidebar collapsible sections & inline citation collection state
  const [sidebarSections, setSidebarSections] = useState<Record<SidebarSectionKey, boolean>>(() =>
    loadSidebarSections()
  );
  const [selectedCitationCollectionId, setSelectedCitationCollectionId] = useState<string | null>(
    null
  );
  const [quickNewCollectionOpen, setQuickNewCollectionOpen] = useState(false);
  const [quickNewCollectionName, setQuickNewCollectionName] = useState('');
  const [creatingQuickCollection, setCreatingQuickCollection] = useState(false);

  // Multi-select batch actions state
  const [selectedPaperIds, setSelectedPaperIds] = useState<Set<string>>(new Set());
  const [batchTagOpen, setBatchTagOpen] = useState(false);
  const [batchTagInput, setBatchTagInput] = useState('');
  const [batchCollectionModalOpen, setBatchCollectionModalOpen] = useState(false);
  const [batchCollectionTargetId, setBatchCollectionTargetId] = useState('');
  const [batchNewCollectionName, setBatchNewCollectionName] = useState('');
  const [batchWorking, setBatchWorking] = useState(false);
  const [citeStyleId, setCiteStyleId] = useState('');
  const [copiedCiteKey, setCopiedCiteKey] = useState<'batch' | 'collection' | null>(null);

  // Search input refs for keyboard shortcut `/`
  const librarySearchRef = useRef<HTMLInputElement | null>(null);
  const inlineCollectionSearchRef = useRef<HTMLInputElement | null>(null);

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
      const [dir, tpls, cols, cfg, facetData, notifData] = await Promise.all([
        api.getUserDirectory(),
        api.getCitationTemplates(),
        api.getCitationCollections(),
        api.getSettings(),
        api.getFacets(),
        api.getNotifications(),
      ]);
      setUserDirectory(dir);
      setTemplates(tpls);
      setCitationCollections(cols);
      setSettings(cfg);
      setFacets(facetData);
      setNotifications(notifData.notifications);
      setUnreadCount(notifData.unreadCount);
    } catch {
      // Ignore transient errors
    }
  }, [currentUser]);

  const reloadCitationCollections = useCallback(async () => {
    if (!currentUser) return;
    try {
      const cols = await api.getCitationCollections();
      setCitationCollections(cols);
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
  }, [currentUser, debouncedQuery, scope, selectedYear, selectedTag, sortBy, notify]);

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

  useEffect(() => {
    setSelectedPaperIds(new Set());
    setBatchTagOpen(false);
    setBatchTagInput('');
  }, [scope, selectedYear, selectedTag, debouncedQuery, selectedCitationCollectionId]);

  function toggleSidebarSection(key: SidebarSectionKey) {
    setSidebarSections((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        localStorage.setItem(SIDEBAR_SECTIONS_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }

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

  async function openPaperById(paperId: string) {
    setNavView('library');
    setSelectedCitationCollectionId(null);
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
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not open paper');
    }
  }

  async function handleTogglePin(paper: PaperRecord) {
    try {
      const res = paper.isPinned
        ? await api.unpinPaper(paper.id)
        : await api.pinPaper(paper.id);
      const updatedPaper: PaperRecord = {
        ...paper,
        isPinned: res.isPinned,
        pinnedAt: res.pinnedAt,
      };
      setSelectedPaper((prev) => (prev?.id === paper.id ? updatedPaper : prev));
      notify(res.isPinned ? 'Pinned to favourites' : 'Removed from favourites');
      await loadPapers();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update favourite status');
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
    setSelectedCitationCollectionId(null);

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
    setCitationCollections([]);
    setScope('all');
    setSearchQuery('');
    setDebouncedQuery('');
    setSelectedYear(null);
    setSelectedTag('');
    setSelectedCitationCollectionId(null);
    setSelectedPaperIds(new Set());
    setNotifications([]);
    setUnreadCount(0);
    setNotificationsOpen(false);
    setProfileMenuOpen(false);
    setNavView('library');
  }

  async function handleQuickCreateCollection(e: React.FormEvent) {
    e.preventDefault();
    const clean = quickNewCollectionName.trim();
    if (!clean) return;
    setCreatingQuickCollection(true);
    try {
      const created = await api.createCitationCollection({ name: clean });
      setQuickNewCollectionName('');
      setQuickNewCollectionOpen(false);
      await reloadCitationCollections();
      setSelectedCitationCollectionId(created.id);
      setSelectedPaper(null);
      notify(`Created citation collection "${created.name}"`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not create collection');
    } finally {
      setCreatingQuickCollection(false);
    }
  }

  function togglePaperSelection(paperId: string) {
    setSelectedPaperIds((prev) => {
      const next = new Set(prev);
      if (next.has(paperId)) {
        next.delete(paperId);
      } else {
        next.add(paperId);
      }
      return next;
    });
  }

  function toggleSelectAllPapers() {
    if (papers.length === 0) return;
    const allSelected = papers.every((p) => selectedPaperIds.has(p.id));
    if (allSelected) {
      setSelectedPaperIds(new Set());
    } else {
      setSelectedPaperIds(new Set(papers.map((p) => p.id)));
    }
  }

  async function handleBatchPin(pinned: boolean) {
    const ids = papers.filter((p) => selectedPaperIds.has(p.id)).map((p) => p.id);
    if (ids.length === 0) return;
    setBatchWorking(true);
    try {
      const res = await api.batchPinPapers(ids, pinned);
      await loadPapers();
      setSelectedPaperIds(new Set());
      notify(
        pinned
          ? `Pinned ${res.updatedCount} paper${res.updatedCount === 1 ? '' : 's'} to favourites`
          : `Removed ${res.updatedCount} paper${res.updatedCount === 1 ? '' : 's'} from favourites`
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Batch pin update failed');
    } finally {
      setBatchWorking(false);
    }
  }

  async function handleBatchAddTag(e: React.FormEvent) {
    e.preventDefault();
    const clean = batchTagInput.trim();
    const ids = papers.filter((p) => selectedPaperIds.has(p.id)).map((p) => p.id);
    if (!clean || ids.length === 0) return;
    setBatchWorking(true);
    try {
      const res = await api.batchAddTagToPapers(ids, clean);
      await loadPapers();
      setBatchTagOpen(false);
      setBatchTagInput('');
      setSelectedPaperIds(new Set());
      const skippedMsg =
        res.skippedReadOnly > 0 ? ` (${res.skippedReadOnly} read-only skipped)` : '';
      notify(
        `Added #${res.tag} to ${res.updatedCount} paper${res.updatedCount === 1 ? '' : 's'}${skippedMsg}`
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not apply tag');
    } finally {
      setBatchWorking(false);
    }
  }

  async function handleBatchAddToCollection(e: React.FormEvent) {
    e.preventDefault();
    const ids = papers.filter((p) => selectedPaperIds.has(p.id)).map((p) => p.id);
    if (ids.length === 0) return;
    setBatchWorking(true);
    try {
      let colId = batchCollectionTargetId;
      let colName = citationCollections.find((c) => c.id === colId)?.name || '';
      if (batchNewCollectionName.trim()) {
        const created = await api.createCitationCollection({
          name: batchNewCollectionName.trim(),
        });
        colId = created.id;
        colName = created.name;
      }
      if (!colId) {
        notify('Select or create a citation collection first');
        return;
      }
      const res = await api.batchAddPapersToCitationCollection(colId, ids);
      await reloadCitationCollections();
      setBatchCollectionModalOpen(false);
      setBatchNewCollectionName('');
      setSelectedPaperIds(new Set());
      const skippedMsg =
        res.skippedCount > 0 ? ` (${res.skippedCount} already in collection)` : '';
      notify(
        `Added ${res.addedCount} citation${res.addedCount === 1 ? '' : 's'} to "${colName}"${skippedMsg}`
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not add papers to collection');
    } finally {
      setBatchWorking(false);
    }
  }

  const plainTextTemplates = templates.filter(
    (t) => t.authorStyle !== 'bibtex' && t.authorStyle !== 'ris'
  );
  const activeCiteTemplate =
    plainTextTemplates.find((t) => t.id === citeStyleId) ||
    plainTextTemplates[0] ||
    templates[0];

  async function handleCopyCitationsPlainText(
    targetPapers: PaperRecord[],
    sourceKey: 'batch' | 'collection'
  ) {
    if (!activeCiteTemplate || targetPapers.length === 0) return;
    const text = formatCitationListPlainText(targetPapers, activeCiteTemplate);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCiteKey(sourceKey);
      setTimeout(() => {
        setCopiedCiteKey((prev) => (prev === sourceKey ? null : prev));
      }, 1800);
      notify(
        `Copied ${targetPapers.length} ${targetPapers.length === 1 ? 'citation' : 'citations'} (${activeCiteTemplate.name})`
      );
    } catch {
      notify('Could not write citations to clipboard');
    }
  }

  function handleBatchExport(ext: 'bib' | 'ris') {
    const selected = papers.filter((p) => selectedPaperIds.has(p.id));
    if (selected.length === 0) return;
    const tpl = findExportTemplate(templates, ext);
    const content = formatCitationListPlainText(selected, tpl);
    downloadTextFile(`folio-selected-${selected.length}-refs.${ext}`, content);
    notify(`Exported ${selected.length} paper${selected.length === 1 ? '' : 's'} to .${ext}`);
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

  const activeCitationCollection =
    citationCollections.find((c) => c.id === selectedCitationCollectionId) || null;

  useEffect(() => {
    if (!currentUser) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        if (batchCollectionModalOpen && !batchWorking) {
          e.preventDefault();
          setBatchCollectionModalOpen(false);
          return;
        }
        if (quickNewCollectionOpen && !creatingQuickCollection) {
          e.preventDefault();
          setQuickNewCollectionOpen(false);
          return;
        }
        if (notificationsOpen) {
          e.preventDefault();
          setNotificationsOpen(false);
          return;
        }
        if (profileMenuOpen) {
          e.preventDefault();
          setProfileMenuOpen(false);
          return;
        }
        if (navView === 'library' && selectedPaper) {
          e.preventDefault();
          setSelectedPaper(null);
          setSelectedHighlights([]);
          setSelectedRatings([]);
          setPendingQuote(null);
          setReaderExpanded(false);
          return;
        }
      }

      if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const target = e.target as HTMLElement | null;
        if (
          target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable)
        ) {
          return;
        }
        if (showUploadModal || batchCollectionModalOpen) return;
        if (navView === 'library' && !selectedPaper) {
          e.preventDefault();
          if (selectedCitationCollectionId) {
            inlineCollectionSearchRef.current?.focus();
          } else {
            librarySearchRef.current?.focus();
          }
        }
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    currentUser,
    navView,
    selectedPaper,
    selectedCitationCollectionId,
    showUploadModal,
    batchCollectionModalOpen,
    batchWorking,
    quickNewCollectionOpen,
    creatingQuickCollection,
    notificationsOpen,
    profileMenuOpen,
  ]);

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
            setSelectedCitationCollectionId(null);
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
            Scholar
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
              <div className="p-4 space-y-5">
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

                <div className="flex items-center justify-between px-2">
                  <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                    Workspace
                  </span>
                  <button
                    type="button"
                    onClick={() => setSidebarCollapsed(true)}
                    title="Collapse sidebar"
                    className="p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 rounded transition-colors cursor-pointer"
                  >
                    <PanelLeftClose className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Section 1: Library Collections */}
                <div>
                  <button
                    type="button"
                    onClick={() => toggleSidebarSection('collections')}
                    className="w-full flex items-center justify-between px-2 py-1 text-xs font-semibold text-slate-500 hover:text-slate-800 uppercase tracking-wide cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      {sidebarSections.collections ? (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                      )}
                      Library Collections
                    </span>
                  </button>
                  {sidebarSections.collections && (
                    <div className="mt-1 space-y-0.5 text-xs">
                      {(
                        [
                          {
                            id: 'all',
                            label: 'All Accessible',
                            count: facets.counts.all,
                            icon: BookOpen,
                          },
                          {
                            id: 'favourites',
                            label: 'Favourites',
                            count: facets.counts.favourites,
                            icon: Pin,
                          },
                          {
                            id: 'mine',
                            label: 'My Library',
                            count: facets.counts.mine,
                            icon: UserIcon,
                          },
                          {
                            id: 'shared',
                            label: 'Shared With Me',
                            count: facets.counts.shared,
                            icon: Share2,
                          },
                          {
                            id: 'mentions',
                            label: '@Mentions',
                            count: facets.counts.mentions,
                            icon: AtSign,
                          },
                          {
                            id: 'review',
                            label: 'Needs Review',
                            count: facets.counts.review,
                            icon: AlertCircle,
                          },
                        ] as const
                      ).map((item) => {
                        const Icon = item.icon;
                        const active = !activeCitationCollection && scope === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              setSelectedCitationCollectionId(null);
                              setScope(item.id);
                              setSelectedPaper(null);
                            }}
                            className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                              active
                                ? 'bg-white text-blue-900 font-semibold border border-slate-200'
                                : 'text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            <span className="inline-flex items-center gap-2 truncate">
                              <Icon
                                className={`w-3.5 h-3.5 shrink-0 ${
                                  active ? 'text-blue-900' : 'text-slate-400'
                                }`}
                              />
                              <span className="truncate">{item.label}</span>
                            </span>
                            <span className="font-mono tabular-nums text-slate-400 shrink-0 ml-2">
                              {item.count}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Section 2: Citation-Only Collections */}
                <div className="pt-2 border-t border-slate-200/80">
                  <div className="flex items-center justify-between px-2 py-1">
                    <button
                      type="button"
                      onClick={() => toggleSidebarSection('citations')}
                      className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-800 uppercase tracking-wide cursor-pointer"
                    >
                      {sidebarSections.citations ? (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                      )}
                      Citation Collections
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (!sidebarSections.citations) toggleSidebarSection('citations');
                        setQuickNewCollectionOpen((v) => !v);
                      }}
                      className="inline-flex items-center gap-0.5 text-[11px] font-medium text-blue-900 hover:underline cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      New
                    </button>
                  </div>

                  {sidebarSections.citations && (
                    <div className="mt-1 space-y-1 text-xs">
                      {quickNewCollectionOpen && (
                        <form
                          onSubmit={handleQuickCreateCollection}
                          className="px-1.5 py-1.5 bg-white border border-slate-200 rounded-md space-y-1.5"
                        >
                          <input
                            type="text"
                            autoFocus
                            required
                            value={quickNewCollectionName}
                            onChange={(e) => setQuickNewCollectionName(e.target.value)}
                            placeholder="Collection name..."
                            className="w-full px-2 py-1 text-xs bg-slate-50 border border-slate-200 rounded text-slate-900 focus:bg-white focus:outline-none focus:border-blue-900"
                          />
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setQuickNewCollectionOpen(false);
                                setQuickNewCollectionName('');
                              }}
                              className="px-2 py-0.5 text-[11px] text-slate-500 hover:text-slate-800 cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="submit"
                              disabled={creatingQuickCollection || !quickNewCollectionName.trim()}
                              className="px-2 py-0.5 text-[11px] font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded cursor-pointer"
                            >
                              {creatingQuickCollection ? '...' : 'Create'}
                            </button>
                          </div>
                        </form>
                      )}

                      {citationCollections.length === 0 && !quickNewCollectionOpen ? (
                        <p className="px-2.5 py-1 text-[11px] text-slate-400">
                          No citation collections yet
                        </p>
                      ) : (
                        <div className="space-y-0.5">
                          {citationCollections.map((col) => {
                            const active = activeCitationCollection?.id === col.id;
                            return (
                              <button
                                key={col.id}
                                type="button"
                                onClick={() => {
                                  setSelectedCitationCollectionId(col.id);
                                  setSelectedPaper(null);
                                }}
                                className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                                  active
                                    ? 'bg-white text-blue-900 font-semibold border border-slate-200'
                                    : 'text-slate-700 hover:bg-slate-100'
                                }`}
                              >
                                <span className="inline-flex items-center gap-2 truncate">
                                  <Bookmark
                                    className={`w-3.5 h-3.5 shrink-0 ${
                                      active ? 'text-blue-900' : 'text-slate-400'
                                    }`}
                                  />
                                  <span className="truncate">{col.name}</span>
                                </span>
                                <span className="font-mono tabular-nums text-slate-400 shrink-0 ml-2">
                                  {col.items.length}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Section 3: Years */}
                {facets.years.length > 0 && (
                  <div className="pt-2 border-t border-slate-200/80">
                    <div className="flex items-center justify-between px-2 py-1">
                      <button
                        type="button"
                        onClick={() => toggleSidebarSection('years')}
                        className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-800 uppercase tracking-wide cursor-pointer"
                      >
                        {sidebarSections.years ? (
                          <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                        )}
                        Years
                      </button>
                      {selectedYear && (
                        <button
                          type="button"
                          onClick={() => setSelectedYear(null)}
                          className="text-[11px] text-blue-900 hover:underline cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                    {sidebarSections.years && (
                      <div className="mt-1 space-y-0.5 text-xs">
                        {facets.years.slice(0, 8).map((y) => {
                          const active = !activeCitationCollection && selectedYear === y.year;
                          return (
                            <button
                              key={y.year}
                              type="button"
                              onClick={() => {
                                setSelectedCitationCollectionId(null);
                                setSelectedPaper(null);
                                setSelectedYear((prev) => (prev === y.year ? null : y.year));
                              }}
                              className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                                active
                                  ? 'bg-white text-blue-900 font-semibold border border-slate-200'
                                  : 'text-slate-700 hover:bg-slate-100'
                              }`}
                            >
                              <span className="inline-flex items-center gap-2 font-mono tabular-nums">
                                <Calendar
                                  className={`w-3.5 h-3.5 shrink-0 ${
                                    active ? 'text-blue-900' : 'text-slate-400'
                                  }`}
                                />
                                {y.year}
                              </span>
                              <span className="font-mono tabular-nums text-slate-400 shrink-0 ml-2">
                                {y.count}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* Section 5: Tags */}
                {facets.tags.length > 0 && (
                  <div className="pt-2 border-t border-slate-200/80">
                    <div className="flex items-center justify-between px-2 py-1">
                      <button
                        type="button"
                        onClick={() => toggleSidebarSection('tags')}
                        className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-800 uppercase tracking-wide cursor-pointer"
                      >
                        {sidebarSections.tags ? (
                          <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                        )}
                        Tags
                      </button>
                      {selectedTag && (
                        <button
                          type="button"
                          onClick={() => setSelectedTag('')}
                          className="text-[11px] text-blue-900 hover:underline cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                    {sidebarSections.tags && (
                      <div className="mt-1 space-y-0.5 text-xs">
                        {facets.tags.map((t) => {
                          const active = !activeCitationCollection && selectedTag === t.name;
                          return (
                            <button
                              key={t.name}
                              type="button"
                              onClick={() => {
                                setSelectedCitationCollectionId(null);
                                setSelectedPaper(null);
                                setSelectedTag((prev) => (prev === t.name ? '' : t.name));
                              }}
                              className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                                active
                                  ? 'bg-white text-blue-900 font-semibold border border-slate-200'
                                  : 'text-slate-700 hover:bg-slate-100'
                              }`}
                            >
                              <span className="inline-flex items-center gap-2 truncate">
                                <Tag
                                  className={`w-3.5 h-3.5 shrink-0 ${
                                    active ? 'text-blue-900' : 'text-slate-400'
                                  }`}
                                />
                                <span className="truncate">#{t.name}</span>
                              </span>
                              <span className="font-mono tabular-nums text-slate-400 shrink-0 ml-2">
                                {t.count}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </aside>
          )}

          {/* Center / Split-Pane Workspace */}
          <main className="flex-1 flex flex-col min-w-0 min-h-0">
            {!selectedPaper && activeCitationCollection ? (
              <InlineCitationCollectionView
                collection={activeCitationCollection}
                templates={templates}
                searchInputRef={inlineCollectionSearchRef}
                onCollectionsChanged={() => void reloadCitationCollections()}
                onCollectionDeleted={() => {
                  setSelectedCitationCollectionId(null);
                  void reloadCitationCollections();
                }}
                onOpenLinkedPaper={(id) => void openPaperById(id)}
                onOpenScholar={() => setNavView('scholar')}
                onNotify={notify}
              />
            ) : !selectedPaper ? (
              <>
                {/* Search & Sort Toolbar */}
                <div className="px-6 py-3.5 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-4 shrink-0">
                  <div className="relative flex-1 min-w-[240px] max-w-xl">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      ref={librarySearchRef}
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search titles, authors, tags, comments, DOI, or full text... (Press /)"
                      className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-blue-900"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 shrink-0">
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

                    {papers.length > 0 && activeCiteTemplate && (
                      <div className="inline-flex items-center gap-1.5">
                        {plainTextTemplates.length > 1 && (
                          <select
                            aria-label="Citation style"
                            value={activeCiteTemplate.id}
                            onChange={(e) => setCiteStyleId(e.target.value)}
                            className="px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-700 max-w-[140px]"
                          >
                            {plainTextTemplates.map((t) => (
                              <option key={t.id} value={t.id}>
                                {t.name}
                              </option>
                            ))}
                          </select>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleCopyCitationsPlainText(papers, 'collection')}
                          title="Copy plain-text citations for all papers in the current view"
                          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          {copiedCiteKey === 'collection' ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-700" />
                              Copied ({papers.length})
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5 text-slate-500" />
                              Cite All ({papers.length})
                            </>
                          )}
                        </button>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={handleQuickScan}
                      disabled={scanningInbox}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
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

                {/* Sticky Batch Action Bar when papers are selected */}
                {(() => {
                  const visibleSelectedCount = papers.filter((p) =>
                    selectedPaperIds.has(p.id)
                  ).length;
                  const allVisibleSelected =
                    papers.length > 0 && visibleSelectedCount === papers.length;

                  if (visibleSelectedCount === 0) return null;

                  return (
                    <div className="px-6 py-2.5 border-b border-blue-200 bg-blue-50/70 flex flex-wrap items-center justify-between gap-3 shrink-0 text-xs">
                      <div className="flex items-center gap-3">
                        <label className="inline-flex items-center gap-2 font-semibold text-blue-950 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={allVisibleSelected}
                            onChange={toggleSelectAllPapers}
                            className="rounded border-slate-300 text-blue-900 focus:ring-blue-900"
                          />
                          <span className="tabular-nums">{visibleSelectedCount} selected</span>
                        </label>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={batchWorking}
                          onClick={() => void handleBatchPin(true)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-50 rounded-md whitespace-nowrap cursor-pointer"
                        >
                          <Pin className="w-3.5 h-3.5 text-blue-900" />
                          Pin
                        </button>
                        <button
                          type="button"
                          disabled={batchWorking}
                          onClick={() => void handleBatchPin(false)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-50 rounded-md whitespace-nowrap cursor-pointer"
                        >
                          Unpin
                        </button>

                        {batchTagOpen ? (
                          <form
                            onSubmit={handleBatchAddTag}
                            className="inline-flex items-center gap-1 bg-white border border-slate-300 rounded-md px-1.5 py-0.5"
                          >
                            <input
                              type="text"
                              autoFocus
                              value={batchTagInput}
                              onChange={(e) => setBatchTagInput(e.target.value)}
                              placeholder="tag name"
                              className="w-28 px-1.5 py-1 text-xs text-slate-900 focus:outline-none"
                            />
                            <button
                              type="submit"
                              disabled={batchWorking || !batchTagInput.trim()}
                              className="px-2 py-1 text-[11px] font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded cursor-pointer"
                            >
                              Apply
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setBatchTagOpen(false);
                                setBatchTagInput('');
                              }}
                              className="p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </form>
                        ) : (
                          <button
                            type="button"
                            disabled={batchWorking}
                            onClick={() => setBatchTagOpen(true)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-50 rounded-md whitespace-nowrap cursor-pointer"
                          >
                            <Tag className="w-3.5 h-3.5 text-slate-500" />
                            Add Tag
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={batchWorking}
                          onClick={() => {
                            setBatchCollectionTargetId(citationCollections[0]?.id || '');
                            setBatchNewCollectionName('');
                            setBatchCollectionModalOpen(true);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 font-medium text-blue-900 bg-white border border-blue-200 hover:bg-blue-50 disabled:opacity-50 rounded-md whitespace-nowrap cursor-pointer"
                        >
                          <BookmarkPlus className="w-3.5 h-3.5" />
                          Add to Collection
                        </button>

                        <button
                          type="button"
                          disabled={batchWorking || !activeCiteTemplate}
                          onClick={() =>
                            void handleCopyCitationsPlainText(
                              papers.filter((p) => selectedPaperIds.has(p.id)),
                              'batch'
                            )
                          }
                          title="Copy selected papers as a plain-text citation list"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 font-medium text-blue-900 bg-white border border-blue-200 hover:bg-blue-50 disabled:opacity-50 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          {copiedCiteKey === 'batch' ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-700" />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              Cite All
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          disabled={batchWorking}
                          onClick={() => handleBatchExport('bib')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-50 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          .bib
                        </button>
                        <button
                          type="button"
                          disabled={batchWorking}
                          onClick={() => handleBatchExport('ris')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-50 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          .ris
                        </button>

                        <button
                          type="button"
                          onClick={() => setSelectedPaperIds(new Set())}
                          className="px-2 py-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
                        >
                          Clear
                        </button>
                      </div>
                    </div>
                  );
                })()}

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
                        {debouncedQuery || selectedYear || selectedTag
                          ? 'No matching papers found'
                          : scope === 'favourites'
                            ? 'No pinned favourites yet'
                            : 'Your research library is ready'}
                      </h3>
                      <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                        {debouncedQuery || selectedYear || selectedTag
                          ? 'Try clearing your active search query or sidebar filters.'
                          : scope === 'favourites'
                            ? 'Use the Pin button on any paper in your library to keep it pinned at the top and listed here.'
                            : `Drop PDFs into the shared inbox folder (${settings?.inboxDir || './data/inbox'}), upload files directly, or load a sample academic paper to explore renaming, reading, tagging, and citations.`}
                      </p>
                      {!debouncedQuery &&
                        !selectedYear &&
                        !selectedTag &&
                        scope !== 'favourites' && (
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
                      {papers.map((paper) => {
                        const isChecked = selectedPaperIds.has(paper.id);
                        return (
                          <div
                            key={paper.id}
                            onClick={() => void openPaper(paper)}
                            className={`px-6 py-3.5 cursor-pointer transition-colors flex items-start justify-between gap-4 ${
                              isChecked ? 'bg-blue-50/40 hover:bg-blue-50/70' : 'hover:bg-slate-50'
                            }`}
                          >
                            <div className="flex items-start gap-3 min-w-0 flex-1">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                aria-label={`Select ${paper.title}`}
                                onClick={(e) => e.stopPropagation()}
                                onChange={() => togglePaperSelection(paper.id)}
                                className="mt-1 rounded border-slate-300 text-blue-900 focus:ring-blue-900 cursor-pointer shrink-0"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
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
                            </div>

                            <div className="flex items-center gap-4 text-xs text-slate-500 shrink-0 pt-0.5">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleTogglePin(paper);
                                }}
                                title={paper.isPinned ? 'Unpin from favourites' : 'Pin to favourites'}
                                className={`p-1 rounded hover:bg-slate-200/70 transition-colors cursor-pointer ${
                                  paper.isPinned
                                    ? 'text-blue-900'
                                    : 'text-slate-400 hover:text-slate-700'
                                }`}
                              >
                                <Pin
                                  className={`w-3.5 h-3.5 ${paper.isPinned ? 'fill-blue-900' : ''}`}
                                />
                              </button>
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
                            </div>
                          </div>
                        );
                      })}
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
                      citationCollections={citationCollections}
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
                      onCollectionsChanged={() => void reloadCitationCollections()}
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
            templates={templates}
            citationCollections={citationCollections}
            onCollectionsChanged={() => void reloadCitationCollections()}
            onOpenManualUpload={() => setShowUploadModal(true)}
            onNotify={notify}
          />
        </div>
      )}

      {navView === 'citations' && (
        <div className="flex-1 overflow-y-auto bg-white">
          <CitationStudioView
            papers={papers}
            templates={templates}
            citationCollections={citationCollections}
            onCollectionsChanged={() => void reloadCitationCollections()}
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

      {batchCollectionModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleBatchAddToCollection}
            className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-md overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FolderPlus className="w-4 h-4 text-blue-900" />
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Add Selected Papers to Collection
                </h2>
              </div>
              <button
                type="button"
                disabled={batchWorking}
                onClick={() => setBatchCollectionModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <p className="text-xs text-slate-600 tabular-nums">
                Adding citations for{' '}
                <span className="font-semibold text-slate-900">
                  {papers.filter((p) => selectedPaperIds.has(p.id)).length}
                </span>{' '}
                selected library paper
                {papers.filter((p) => selectedPaperIds.has(p.id)).length === 1 ? '' : 's'}.
                Duplicates already in the target collection are automatically skipped.
              </p>

              {citationCollections.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Existing Citation Collection
                  </label>
                  <select
                    value={batchCollectionTargetId}
                    onChange={(e) => {
                      setBatchCollectionTargetId(e.target.value);
                      setBatchNewCollectionName('');
                    }}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900"
                  >
                    {citationCollections.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.items.length})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {citationCollections.length > 0
                    ? 'Or Create a New Collection'
                    : 'New Collection Name'}
                </label>
                <input
                  type="text"
                  value={batchNewCollectionName}
                  onChange={(e) => setBatchNewCollectionName(e.target.value)}
                  placeholder="e.g. Methodology References"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-900"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={batchWorking}
                onClick={() => setBatchCollectionModalOpen(false)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-200 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  batchWorking || (!batchCollectionTargetId && !batchNewCollectionName.trim())
                }
                className="px-4 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-lg cursor-pointer"
              >
                {batchWorking ? 'Saving...' : 'Add Citations'}
              </button>
            </div>
          </form>
        </div>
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
