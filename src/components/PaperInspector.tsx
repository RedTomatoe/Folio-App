import React, { useEffect, useMemo, useState } from 'react';
import {
  AtSign,
  BookCheck,
  BookmarkPlus,
  Check,
  CloudUpload,
  Copy,
  Download,
  ExternalLink,
  FolderPlus,
  Lock,
  MapPin,
  Pin,
  Plus,
  RefreshCw,
  Save,
  Share2,
  Sparkles,
  Star,
  Trash2,
  UserMinus,
  Users,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { copyTextToClipboard } from '../lib/clipboard.ts';
import {
  buildCiteKey,
  downloadTextFile,
  findExportTemplate,
  formatCitationsResolved,
  formatPaperCitation,
  isCslTemplate,
} from '../lib/citationFormatter.ts';
import {
  GoogleSignInButton,
  signInWithGoogleDrive,
  useGoogleDriveAuth,
} from '../lib/googleDriveAuth.tsx';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import type { PendingTextSelection } from './PdfReaderPane.tsx';
import type {
  Author,
  CitationCollection,
  CitationTemplate,
  LibrarySettings,
  PaperComment,
  PaperRatingEntry,
  PaperRatingSummary,
  PaperRecord,
  PaperVisibility,
  PdfHighlight,
  SharePermission,
  TagItem,
  UserPublic,
} from '../types/folio.ts';

type InspectorTab = 'metadata' | 'notes' | 'ratings' | 'sharing' | 'cite';

interface PaperInspectorProps {
  paper: PaperRecord;
  comments: PaperComment[];
  ratings: PaperRatingEntry[];
  currentUser: UserPublic;
  userDirectory: UserPublic[];
  availableTags: string[];
  tagStyles?: Map<string, TagItem>;
  templates: CitationTemplate[];
  defaultTemplateId?: string;
  citationCollections: CitationCollection[];
  settings: LibrarySettings | null;
  requestedTab?: { tab: InspectorTab; nonce: number } | null;
  pendingQuote?: PendingTextSelection | null;
  onClearPendingQuote?: () => void;
  onHighlightAdded?: (highlight: PdfHighlight) => void;
  onCommentDeletedCleanup?: (commentId: string) => void;
  onJumpToPdfQuote?: (pageNumber: number, commentId?: string) => void;
  onTogglePin?: (paper: PaperRecord) => void;
  onToggleRead?: (paper: PaperRecord) => void;
  onPaperUpdated: (updated: PaperRecord) => void;
  onPaperDeleted: (paperId: string) => void;
  onRemoveSharedPaper?: (paper: PaperRecord) => void;
  onCommentsChanged: (comments: PaperComment[]) => void;
  onRatingsUpdated: (summary: PaperRatingSummary, ratings: PaperRatingEntry[]) => void;
  onCollectionsChanged: () => void;
  onOpenSettings?: () => void;
  onNotify: (msg: string) => void;
}

export function PaperInspector({
  paper,
  comments,
  ratings,
  currentUser,
  userDirectory,
  availableTags,
  tagStyles,
  templates,
  defaultTemplateId,
  citationCollections,
  settings,
  requestedTab,
  pendingQuote,
  onClearPendingQuote,
  onHighlightAdded,
  onCommentDeletedCleanup,
  onJumpToPdfQuote,
  onTogglePin,
  onToggleRead,
  onPaperUpdated,
  onPaperDeleted,
  onRemoveSharedPaper,
  onCommentsChanged,
  onRatingsUpdated,
  onCollectionsChanged,
  onOpenSettings,
  onNotify,
}: PaperInspectorProps) {
  const [tab, setTab] = useState<InspectorTab>('metadata');
  const driveAuth = useGoogleDriveAuth();

  useEffect(() => {
    if (requestedTab?.tab) {
      setTab(requestedTab.tab);
    }
  }, [requestedTab]);

  // Metadata edit state
  const [title, setTitle] = useState(paper.title);
  const [authors, setAuthors] = useState<Author[]>(paper.authors);
  const [year, setYear] = useState(paper.year ? String(paper.year) : '');
  const [venue, setVenue] = useState(paper.venue);
  const [volume, setVolume] = useState(paper.volume);
  const [issue, setIssue] = useState(paper.issue);
  const [pages, setPages] = useState(paper.pages);
  const [doi, setDoi] = useState(paper.doi);
  const [abstract, setAbstract] = useState(paper.abstract);
  const [needsReview, setNeedsReview] = useState(paper.needsReview);
  const [savingMeta, setSavingMeta] = useState(false);
  const [reextracting, setReextracting] = useState<'primary' | 'gemini' | null>(null);

  // Tags state
  const [tagInput, setTagInput] = useState('');
  const [savingTags, setSavingTags] = useState(false);

  // Comment state
  const [commentBody, setCommentBody] = useState('');
  const [commentPage, setCommentPage] = useState('');
  const [explicitMentions, setExplicitMentions] = useState<string[]>([]);
  const [postingComment, setPostingComment] = useState(false);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);

  // 3-dimension ratings state
  const [qualityDraft, setQualityDraft] = useState<number>(
    paper.ratingSummary.myRating?.quality ?? 0
  );
  const [interestDraft, setInterestDraft] = useState<number>(
    paper.ratingSummary.myRating?.interest ?? 0
  );
  const [applicabilityDraft, setApplicabilityDraft] = useState<number>(
    paper.ratingSummary.myRating?.applicability ?? 0
  );
  const [savingRating, setSavingRating] = useState(false);

  // Drive storage state
  const [storingToDrive, setStoringToDrive] = useState(false);
  const [driveOverwritePrompt, setDriveOverwritePrompt] = useState<string | null>(null);

  // Sharing state
  const [visibility, setVisibility] = useState<PaperVisibility>(paper.visibility);
  const [shares, setShares] = useState<Array<{ userId: string; permission: SharePermission }>>(
    paper.shares.map((s) => ({ userId: s.userId, permission: s.permission }))
  );
  const [selectedShareUserId, setSelectedShareUserId] = useState('');
  const [selectedSharePerm, setSelectedSharePerm] = useState<SharePermission>('read');
  const [savingShares, setSavingShares] = useState(false);
  const [removingShared, setRemovingShared] = useState(false);

  // Citation state
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(
    defaultTemplateId || templates[0]?.id || 'builtin-apa'
  );
  const [etAlOverride, setEtAlOverride] = useState<number>(3);
  const [copiedCite, setCopiedCite] = useState(false);
  const [cslCitation, setCslCitation] = useState('');
  const [cslLoading, setCslLoading] = useState(false);

  // Delete confirmation & Citation collection modal state
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deletingPaper, setDeletingPaper] = useState(false);
  const [collectionModalOpen, setCollectionModalOpen] = useState(false);
  const [targetCollectionId, setTargetCollectionId] = useState<string>(
    citationCollections[0]?.id || ''
  );
  const [newCollectionName, setNewCollectionName] = useState('');
  const [addingToCollection, setAddingToCollection] = useState(false);

  useEffect(() => {
    if (!collectionModalOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !addingToCollection) {
        e.preventDefault();
        e.stopPropagation();
        setCollectionModalOpen(false);
      }
    }
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [collectionModalOpen, addingToCollection]);

  useEffect(() => {
    if (pendingQuote) {
      setTab('notes');
      setCommentPage(String(pendingQuote.pageNumber));
    }
  }, [pendingQuote]);

  useEffect(() => {
    setTitle(paper.title);
    setAuthors(paper.authors.length > 0 ? paper.authors : [{ first: '', last: '' }]);
    setYear(paper.year ? String(paper.year) : '');
    setVenue(paper.venue);
    setVolume(paper.volume);
    setIssue(paper.issue);
    setPages(paper.pages);
    setDoi(paper.doi);
    setAbstract(paper.abstract);
    setNeedsReview(paper.needsReview);
    setVisibility(paper.visibility);
    setShares(paper.shares.map((s) => ({ userId: s.userId, permission: s.permission })));
    setQualityDraft(paper.ratingSummary.myRating?.quality ?? 0);
    setInterestDraft(paper.ratingSummary.myRating?.interest ?? 0);
    setApplicabilityDraft(paper.ratingSummary.myRating?.applicability ?? 0);
    setDriveOverwritePrompt(null);
  }, [paper]);

  useEffect(() => {
    if (defaultTemplateId && templates.some((t) => t.id === defaultTemplateId)) {
      setSelectedTemplateId(defaultTemplateId);
    }
  }, [defaultTemplateId, templates]);

  useEffect(() => {
    const activeTpl = templates.find((t) => t.id === selectedTemplateId) || templates[0];
    if (activeTpl) {
      setSelectedTemplateId(activeTpl.id);
      setEtAlOverride(activeTpl.etAlThreshold);
    }
  }, [templates, selectedTemplateId]);

  const isOwner = paper.ownerId === currentUser.id;
  const canEdit = paper.canEdit;

  const activeTemplate = useMemo(
    () => templates.find((t) => t.id === selectedTemplateId) || templates[0],
    [templates, selectedTemplateId]
  );

  const activeIsCsl = isCslTemplate(activeTemplate);

  useEffect(() => {
    if (!activeTemplate || !activeIsCsl) {
      setCslCitation('');
      setCslLoading(false);
      return;
    }
    let cancelled = false;
    setCslLoading(true);
    void formatCitationsResolved([paper], activeTemplate)
      .then(([rendered]) => {
        if (!cancelled) {
          setCslCitation(rendered || '');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCslCitation('Unable to format CSL citation');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setCslLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [paper, activeTemplate, activeIsCsl]);

  const formattedCitation = useMemo(() => {
    if (!activeTemplate) return '';
    if (activeIsCsl) return cslCitation;
    return formatPaperCitation(paper, activeTemplate, etAlOverride);
  }, [paper, activeTemplate, activeIsCsl, cslCitation, etAlOverride]);

  const mentionSuggestions = useMemo(() => {
    if (mentionQuery === null) return [];
    const q = mentionQuery.toLowerCase();
    return userDirectory
      .filter(
        (u) =>
          u.username.toLowerCase().includes(q) || u.displayName.toLowerCase().includes(q)
      )
      .slice(0, 5);
  }, [mentionQuery, userDirectory]);

  const tagSuggestions = useMemo(() => {
    const q = tagInput.trim().toLowerCase();
    if (!q) return [];
    return availableTags
      .filter((t) => t.toLowerCase().includes(q) && !paper.tags.includes(t))
      .slice(0, 5);
  }, [tagInput, availableTags, paper.tags]);

  async function handleSaveMetadata(e: React.FormEvent) {
    e.preventDefault();
    if (!canEdit) return;
    setSavingMeta(true);
    try {
      const parsedYear = year.trim() ? Number(year.trim()) : null;
      const updated = await api.updatePaper(paper.id, {
        title: title.trim() || 'Untitled Document',
        authors: authors.filter((a) => a.first.trim() || a.last.trim()),
        year: parsedYear && !Number.isNaN(parsedYear) ? parsedYear : null,
        venue: venue.trim(),
        volume: volume.trim(),
        issue: issue.trim(),
        pages: pages.trim(),
        doi: doi.trim(),
        abstract: abstract.trim(),
        needsReview,
      });
      onPaperUpdated(updated);
      onNotify(`Saved metadata and synced file path: ${updated.filePath}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save metadata');
    } finally {
      setSavingMeta(false);
    }
  }

  async function handleReextract(mode: 'primary' | 'gemini') {
    setReextracting(mode);
    try {
      const updated = await api.reextractPaper(paper.id, mode);
      onPaperUpdated(updated);
      onNotify(`Metadata re-extracted via ${updated.extractionSource}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Re-extraction failed');
    } finally {
      setReextracting(null);
    }
  }

  async function handleRemoveSharedFromLibrary() {
    if (isOwner) return;
    setRemovingShared(true);
    try {
      await api.dismissSharedPaper(paper.id);
      if (onRemoveSharedPaper) {
        onRemoveSharedPaper(paper);
      } else {
        onPaperDeleted(paper.id);
      }
      onNotify('Removed shared paper from your library');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not remove shared paper');
    } finally {
      setRemovingShared(false);
    }
  }

  async function handleDeletePaper() {
    if (!isOwner) return;
    setDeletingPaper(true);
    try {
      await api.deletePaper(paper.id);
      setConfirmDeleteOpen(false);
      onPaperDeleted(paper.id);
      onNotify('Paper moved to Bin (retained for 30 days)');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not move paper to Bin');
    } finally {
      setDeletingPaper(false);
    }
  }

  async function handleAddTag(tagToAdd?: string) {
    const clean = (tagToAdd ?? tagInput).trim();
    if (!clean || !canEdit) return;
    if (paper.tags.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      setTagInput('');
      return;
    }
    setSavingTags(true);
    const nextTags = [...paper.tags, clean];
    try {
      await api.updatePaperTags(paper.id, nextTags);
      onPaperUpdated({ ...paper, tags: nextTags });
      setTagInput('');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update tags');
    } finally {
      setSavingTags(false);
    }
  }

  async function handleRemoveTag(tagToRemove: string) {
    if (!canEdit) return;
    setSavingTags(true);
    const nextTags = paper.tags.filter((t) => t !== tagToRemove);
    try {
      await api.updatePaperTags(paper.id, nextTags);
      onPaperUpdated({ ...paper, tags: nextTags });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to remove tag');
    } finally {
      setSavingTags(false);
    }
  }

  function handleCommentInputChange(val: string) {
    setCommentBody(val);
    const match = val.match(/(?:^|\s)@([a-zA-Z0-9._-]*)$/);
    if (match) {
      setMentionQuery(match[1]);
    } else {
      setMentionQuery(null);
    }
  }

  function insertMentionHandle(username: string) {
    const next = commentBody.replace(/@([a-zA-Z0-9._-]*)$/, `@${username} `);
    setCommentBody(next);
    setMentionQuery(null);
  }

  async function handlePostComment(e: React.FormEvent) {
    e.preventDefault();
    if (!commentBody.trim()) return;
    setPostingComment(true);
    try {
      const pageNum = commentPage.trim() ? Number(commentPage.trim()) : null;
      const created = await api.addComment(paper.id, {
        body: commentBody.trim(),
        pageRef:
          pageNum && !Number.isNaN(pageNum)
            ? pageNum
            : pendingQuote
              ? pendingQuote.pageNumber
              : null,
        mentionedUsernames: explicitMentions,
        ...(pendingQuote
          ? {
              quoteText: pendingQuote.selectedText,
              quotePage: pendingQuote.pageNumber,
              quoteRects: pendingQuote.rects,
            }
          : {}),
      });
      onCommentsChanged([...comments, created]);
      if (created.highlight) {
        onHighlightAdded?.(created.highlight);
      }
      onPaperUpdated({ ...paper, commentCount: paper.commentCount + 1 });
      setCommentBody('');
      setCommentPage('');
      setExplicitMentions([]);
      setMentionQuery(null);
      onClearPendingQuote?.();
      if (created.mentions.length > 0) {
        const names = created.mentions.map((m) => `@${m.username}`).join(', ');
        onNotify(`Comment posted and shared with ${names}`);
      } else if (created.quoteText) {
        onNotify(`Comment pinned to page ${created.quotePage}`);
      } else {
        onNotify('Comment added');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to post comment');
    } finally {
      setPostingComment(false);
    }
  }

  async function handleDeleteComment(commentId: string) {
    try {
      await api.deleteComment(commentId);
      onCommentsChanged(comments.filter((c) => c.id !== commentId));
      onCommentDeletedCleanup?.(commentId);
      onPaperUpdated({ ...paper, commentCount: Math.max(0, paper.commentCount - 1) });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete comment');
    }
  }

  async function persistShares(
    nextVisibility: PaperVisibility,
    nextShares: Array<{ userId: string; permission: SharePermission }>,
    toastMessage = 'Sharing permissions updated'
  ) {
    if (!isOwner) return;
    setSavingShares(true);
    setVisibility(nextVisibility);
    setShares(nextShares);
    try {
      const updated = await api.updatePaperShares(paper.id, nextVisibility, nextShares);
      onPaperUpdated(updated);
      onNotify(toastMessage);
    } catch (err) {
      setVisibility(paper.visibility);
      setShares(paper.shares.map((s) => ({ userId: s.userId, permission: s.permission })));
      onNotify(err instanceof Error ? err.message : 'Failed to update sharing');
    } finally {
      setSavingShares(false);
    }
  }

  async function addShareRecipient() {
    if (!selectedShareUserId || !isOwner) return;
    const targetUser = userDirectory.find((u) => u.id === selectedShareUserId);
    const nextShares = [
      ...shares.filter((s) => s.userId !== selectedShareUserId),
      { userId: selectedShareUserId, permission: selectedSharePerm },
    ];
    const nextVis: PaperVisibility = visibility === 'private' ? 'restricted' : visibility;
    setSelectedShareUserId('');
    await persistShares(
      nextVis,
      nextShares,
      targetUser ? `Shared with @${targetUser.username}` : 'Shared user added'
    );
  }

  async function handleCopyCitation() {
    if (!formattedCitation) return;
    const ok = await copyTextToClipboard(formattedCitation);
    if (!ok) {
      onNotify('Could not copy citation to clipboard');
      return;
    }
    setCopiedCite(true);
    setTimeout(() => setCopiedCite(false), 1800);
  }

  function handleDownloadCitationFile(ext: 'bib' | 'ris') {
    const tpl = findExportTemplate(templates, ext);
    const content = formatPaperCitation(paper, tpl);
    downloadTextFile(`${buildCiteKey(paper)}.${ext}`, content);
    onNotify(`Downloaded .${ext} citation`);
  }

  async function handleAddPaperToCollection(e: React.FormEvent) {
    e.preventDefault();
    setAddingToCollection(true);
    try {
      let colId = targetCollectionId;
      let colName = citationCollections.find((c) => c.id === colId)?.name || '';
      if (newCollectionName.trim()) {
        const created = await api.createCitationCollection({
          name: newCollectionName.trim(),
        });
        colId = created.id;
        colName = created.name;
      }
      if (!colId) {
        onNotify('Select or create a collection first');
        return;
      }
      await api.addCitationCollectionItem(colId, {
        paperId: paper.id,
        title: paper.title,
        authors: paper.authors,
        year: paper.year,
        venue: paper.venue,
        volume: paper.volume,
        issue: paper.issue,
        pages: paper.pages,
        doi: paper.doi,
        landingUrl: paper.doi ? `https://doi.org/${paper.doi}` : '',
      });
      onCollectionsChanged();
      setCollectionModalOpen(false);
      setNewCollectionName('');
      onNotify(`Added paper citation to "${colName}"`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not add paper to collection');
    } finally {
      setAddingToCollection(false);
    }
  }

  async function handleSaveRating() {
    if (qualityDraft < 1 || interestDraft < 1 || applicabilityDraft < 1) {
      onNotify('Select 1 to 5 stars for Quality, Interest, and Applicability');
      return;
    }
    setSavingRating(true);
    try {
      const res = await api.ratePaper(paper.id, {
        quality: qualityDraft,
        interest: interestDraft,
        applicability: applicabilityDraft,
      });
      onRatingsUpdated(res.ratingSummary, res.ratings);
      onNotify('Saved your 3-dimension rating');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save rating');
    } finally {
      setSavingRating(false);
    }
  }

  async function handleClearRating() {
    setSavingRating(true);
    try {
      const res = await api.deletePaperRating(paper.id);
      setQualityDraft(0);
      setInterestDraft(0);
      setApplicabilityDraft(0);
      onRatingsUpdated(res.ratingSummary, res.ratings);
      onNotify('Removed your rating');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not remove rating');
    } finally {
      setSavingRating(false);
    }
  }

  async function handleStoreToDrive(overwriteConfirmed = false) {
    setStoringToDrive(true);
    setDriveOverwritePrompt(null);
    try {
      const res = await api.storePaperToDrive(paper.id, overwriteConfirmed);
      if (res.status === 'conflict') {
        setDriveOverwritePrompt(res.message);
        return;
      }
      onPaperUpdated({
        ...paper,
        myDriveLink: res.driveFileId
          ? {
              driveFileId: res.driveFileId,
              driveFolderId: res.driveFolderId || '',
              driveWebLink: res.driveWebLink || '',
              syncedAt: new Date().toISOString(),
            }
          : paper.myDriveLink,
      });
      onNotify(res.message);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not store PDF to Google Drive');
    } finally {
      setStoringToDrive(false);
    }
  }

  async function handleConnectGoogleDrive() {
    try {
      await signInWithGoogleDrive();
      onNotify('Connected Google Drive');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Google Drive sign-in cancelled');
    }
  }

  function renderCommentBody(body: string) {
    const parts = body.split(/(@[a-zA-Z0-9._-]{3,32})/g);
    return parts.map((part, idx) => {
      if (part.startsWith('@') && part.length > 3) {
        return (
          <span key={idx} className="font-medium text-blue-900">
            {part}
          </span>
        );
      }
      return <React.Fragment key={idx}>{part}</React.Fragment>;
    });
  }

  const tabs: Array<{ id: InspectorTab; label: string }> = [
    { id: 'metadata', label: 'Metadata' },
    { id: 'notes', label: `Notes (${comments.length})` },
    {
      id: 'ratings',
      label:
        paper.ratingSummary.avgOverall !== null
          ? `Ratings (${paper.ratingSummary.avgOverall})`
          : 'Ratings',
    },
    { id: 'sharing', label: 'Sharing' },
    { id: 'cite', label: 'Cite' },
  ];

  return (
    <div className="flex flex-col h-full bg-white">
      <div className="px-5 pt-4 pb-0 border-b border-slate-200 shrink-0">
        <div className="flex items-start justify-between gap-3">
          <h2 className="font-display text-base font-semibold text-slate-900 leading-snug">
            {paper.title}
          </h2>
          <div className="flex items-center gap-1.5 shrink-0">
            {onToggleRead && (
              <button
                type="button"
                onClick={() => onToggleRead(paper)}
                title={paper.isRead ? 'Mark as unread' : 'Mark paper as read'}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  paper.isRead
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <BookCheck className="w-3.5 h-3.5" />
                {paper.isRead ? 'Read' : 'Mark Read'}
              </button>
            )}
            {onTogglePin && (
              <button
                type="button"
                onClick={() => onTogglePin(paper)}
                title={paper.isPinned ? 'Unpin from favourites' : 'Pin to favourites'}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  paper.isPinned
                    ? 'bg-blue-50 text-blue-900 border-blue-200 hover:bg-blue-100'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Pin className={`w-3.5 h-3.5 ${paper.isPinned ? 'fill-blue-900' : ''}`} />
                {paper.isPinned ? 'Pinned' : 'Pin'}
              </button>
            )}
          </div>
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
          <span>Owner: @{paper.ownerUsername}</span>
          <span aria-hidden="true">·</span>
          <span>Source: {paper.extractionSource}</span>
          {paper.mentionSharedWithMe && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-blue-900 font-medium">Shared via @mention</span>
            </>
          )}
          {paper.needsReview && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-amber-700 font-medium">Needs metadata review</span>
            </>
          )}
        </div>

        <div className="flex items-center gap-1 mt-3 -mx-5 px-5 overflow-x-auto">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-2.5 py-2 text-xs font-medium whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
                tab === t.id
                  ? 'border-blue-900 text-blue-900'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-5">
        {tab === 'metadata' && (
          <form onSubmit={handleSaveMetadata} className="space-y-4">
            {!canEdit && (
              <div className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-600 flex items-center gap-2">
                <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                Read-only access. Ask the owner (@{paper.ownerUsername}) for edit permission to
                modify metadata.
              </div>
            )}

            {canEdit && (
              <div className="flex flex-wrap items-center gap-2 pb-3 border-b border-slate-200">
                <button
                  type="button"
                  onClick={() => handleReextract('primary')}
                  disabled={reextracting !== null}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors cursor-pointer"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${reextracting === 'primary' ? 'animate-spin' : ''}`}
                  />
                  Re-extract (Local + Crossref)
                </button>
                {currentUser.geminiConfigured ? (
                  <button
                    type="button"
                    onClick={() => handleReextract('gemini')}
                    disabled={reextracting !== null}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-900 bg-blue-50 hover:bg-blue-100 rounded-md transition-colors cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {reextracting === 'gemini' ? 'Extracting...' : 'AI Extract'}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onOpenSettings?.()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 bg-slate-50 border border-slate-200 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-slate-400" />
                    Set Gemini Key for AI Extract
                  </button>
                )}
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Title</label>
              <input
                type="text"
                disabled={!canEdit}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900 disabled:bg-slate-50 focus:outline-none focus:border-blue-900"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-medium text-slate-700">Authors</label>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => setAuthors((prev) => [...prev, { first: '', last: '' }])}
                    className="inline-flex items-center gap-1 text-xs font-medium text-blue-900 hover:underline cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Author
                  </button>
                )}
              </div>
              <div className="space-y-2">
                {authors.map((author, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                    <input
                      type="text"
                      disabled={!canEdit}
                      placeholder="First / Given"
                      value={author.first}
                      onChange={(e) =>
                        setAuthors((prev) =>
                          prev.map((a, i) => (i === idx ? { ...a, first: e.target.value } : a))
                        )
                      }
                      className="col-span-5 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-900 disabled:bg-slate-50 focus:outline-none focus:border-blue-900"
                    />
                    <input
                      type="text"
                      disabled={!canEdit}
                      placeholder="Last / Family"
                      value={author.last}
                      onChange={(e) =>
                        setAuthors((prev) =>
                          prev.map((a, i) => (i === idx ? { ...a, last: e.target.value } : a))
                        )
                      }
                      className="col-span-5 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-900 disabled:bg-slate-50 focus:outline-none focus:border-blue-900"
                    />
                    {canEdit && authors.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setAuthors((prev) => prev.filter((_, i) => i !== idx))}
                        className="col-span-2 text-xs text-slate-500 hover:text-red-700 text-right cursor-pointer"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Year</label>
                <input
                  type="number"
                  disabled={!canEdit}
                  value={year}
                  onChange={(e) => setYear(e.target.value)}
                  placeholder="2024"
                  className="w-full px-3 py-1.5 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-md text-slate-900 disabled:bg-slate-50 focus:outline-none focus:border-blue-900"
                />
              </div>
              <div className="col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Journal / Conference
                </label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={venue}
                  onChange={(e) => setVenue(e.target.value)}
                  placeholder="e.g. Nature Machine Intelligence"
                  className="w-full px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-md text-slate-900 disabled:bg-slate-50 focus:outline-none focus:border-blue-900"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Volume</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={volume}
                  onChange={(e) => setVolume(e.target.value)}
                  className="w-full px-3 py-1.5 text-sm font-mono bg-white border border-slate-300 rounded-md text-slate-900 disabled:bg-slate-50 focus:outline-none focus:border-blue-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Issue</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={issue}
                  onChange={(e) => setIssue(e.target.value)}
                  className="w-full px-3 py-1.5 text-sm font-mono bg-white border border-slate-300 rounded-md text-slate-900 disabled:bg-slate-50 focus:outline-none focus:border-blue-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Pages</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={pages}
                  onChange={(e) => setPages(e.target.value)}
                  placeholder="101-114"
                  className="w-full px-3 py-1.5 text-sm font-mono bg-white border border-slate-300 rounded-md text-slate-900 disabled:bg-slate-50 focus:outline-none focus:border-blue-900"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">DOI</label>
              <input
                type="text"
                disabled={!canEdit}
                value={doi}
                onChange={(e) => setDoi(e.target.value)}
                placeholder="10.1000/xyz123"
                className="w-full px-3 py-1.5 text-sm font-mono bg-white border border-slate-300 rounded-md text-slate-900 disabled:bg-slate-50 focus:outline-none focus:border-blue-900"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Abstract</label>
              <textarea
                rows={4}
                disabled={!canEdit}
                value={abstract}
                onChange={(e) => setAbstract(e.target.value)}
                className="w-full px-3 py-2 text-xs leading-relaxed bg-white border border-slate-300 rounded-md text-slate-900 disabled:bg-slate-50 focus:outline-none focus:border-blue-900"
              />
            </div>

            {canEdit && (
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={needsReview}
                  onChange={(e) => setNeedsReview(e.target.checked)}
                  className="rounded border-slate-300 text-blue-900"
                />
                Flag in Needs Review queue
              </label>
            )}

            <div className="pt-2 border-t border-slate-200 space-y-3 text-xs text-slate-500">
              <div>
                Stored path:{' '}
                <span className="font-mono text-slate-700 break-all">{paper.filePath}</span>
              </div>

              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-800">Google Drive Storage</span>
                  {paper.myDriveLink?.driveWebLink && (
                    <a
                      href={paper.myDriveLink.driveWebLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-blue-900 font-medium hover:underline"
                    >
                      Open in Drive
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>

                {!driveAuth.accessToken ? (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-slate-600">
                      Sign in with Google to save this renamed PDF to your Drive folder.
                    </span>
                    <GoogleSignInButton
                      onClick={() => void handleConnectGoogleDrive()}
                      label="Connect Drive"
                    />
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-slate-600">
                      {paper.myDriveLink
                        ? `Last synced ${new Date(paper.myDriveLink.syncedAt).toLocaleDateString()}`
                        : `Connected as ${driveAuth.googleEmail || 'Google user'}`}
                    </span>
                    <div className="flex items-center gap-2">
                      {onOpenSettings && (
                        <button
                          type="button"
                          onClick={onOpenSettings}
                          className="px-2.5 py-1.5 text-xs text-slate-600 hover:text-slate-900 hover:bg-slate-200/70 rounded-md cursor-pointer"
                        >
                          Folder Settings
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={storingToDrive}
                        onClick={() => void handleStoreToDrive(false)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-md cursor-pointer"
                      >
                        <CloudUpload className="w-3.5 h-3.5" />
                        {storingToDrive ? 'Uploading...' : 'Store in Drive'}
                      </button>
                    </div>
                  </div>
                )}

                {driveOverwritePrompt && (
                  <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-md space-y-2 text-amber-950">
                    <p>{driveOverwritePrompt}</p>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setDriveOverwritePrompt(null)}
                        className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={storingToDrive}
                        onClick={() => void handleStoreToDrive(true)}
                        className="px-2.5 py-1 text-xs font-medium text-white bg-amber-800 hover:bg-amber-900 rounded cursor-pointer"
                      >
                        Confirm Overwrite
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {(canEdit || isOwner) && (
              <div className="flex items-center justify-between pt-2">
                {isOwner ? (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-50 rounded-md transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Move to Bin
                  </button>
                ) : (
                  <span />
                )}
                {canEdit && (
                  <button
                    type="submit"
                    disabled={savingMeta}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-md transition-colors cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {savingMeta ? 'Saving & Moving...' : 'Save & Rename File'}
                  </button>
                )}
              </div>
            )}
          </form>
        )}

        {tab === 'notes' && (
          <div className="space-y-6">
            <div>
              <h3 className="text-xs font-semibold text-slate-900 uppercase tracking-wide mb-2">
                Searchable Tags
              </h3>
              <div className="flex flex-wrap items-center gap-1.5 mb-3 text-xs">
                {paper.tags.length === 0 ? (
                  <span className="text-slate-400">No tags assigned yet</span>
                ) : (
                  paper.tags.map((tag) => {
                    const style = tagStyles?.get(tag.toLowerCase());
                    return (
                      <span
                        key={tag}
                        className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium border border-black/10"
                        style={
                          style
                            ? { backgroundColor: style.bgColor, color: style.textColor }
                            : { backgroundColor: '#f1f5f9', color: '#334155' }
                        }
                      >
                        <span>#{tag}</span>
                        {canEdit && (
                          <button
                            type="button"
                            disabled={savingTags}
                            onClick={() => handleRemoveTag(tag)}
                            title={`Remove tag ${tag}`}
                            className="opacity-70 hover:opacity-100 cursor-pointer leading-none ml-0.5"
                          >
                            ×
                          </button>
                        )}
                      </span>
                    );
                  })
                )}
              </div>

              {canEdit && (
                <div className="relative">
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={tagInput}
                      onChange={(e) => setTagInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleAddTag();
                        }
                      }}
                      placeholder="Add searchable tag (e.g. transformers, review-2026)"
                      className="flex-1 px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-900"
                    />
                    <button
                      type="button"
                      disabled={savingTags || !tagInput.trim()}
                      onClick={() => handleAddTag()}
                      className="px-3 py-1.5 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-md cursor-pointer"
                    >
                      Add
                    </button>
                  </div>
                  {tagSuggestions.length > 0 && (
                    <div className="mt-1 border border-slate-200 rounded-md bg-white divide-y divide-slate-100 shadow-sm">
                      {tagSuggestions.map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => handleAddTag(s)}
                          className="w-full text-left px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                          #{s}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="pt-5 border-t border-slate-200 space-y-4">
              <div>
                <h3 className="text-xs font-semibold text-slate-900 uppercase tracking-wide">
                  Comments & @Username Sharing
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Tag any colleague with <span className="font-mono">@username</span> to share
                  that comment and grant them access to this PDF.
                </p>
              </div>

              <form onSubmit={handlePostComment} className="space-y-2.5 relative">
                {pendingQuote && (
                  <div className="p-2.5 bg-blue-50 border border-blue-200 rounded-md space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-900">
                        <MapPin className="w-3 h-3" />
                        Pinned to PDF text (Page {pendingQuote.pageNumber})
                      </span>
                      <button
                        type="button"
                        onClick={() => onClearPendingQuote?.()}
                        className="text-slate-500 hover:text-slate-800 cursor-pointer"
                        title="Unpin selection"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <p className="text-xs text-slate-700 italic line-clamp-3">
                      &ldquo;{pendingQuote.selectedText}&rdquo;
                    </p>
                  </div>
                )}

                <textarea
                  rows={3}
                  value={commentBody}
                  onChange={(e) => handleCommentInputChange(e.target.value)}
                  placeholder={
                    pendingQuote
                      ? 'Write a comment about the pinned passage or @mention a colleague...'
                      : 'Write a research note or mention a colleague with @username...'
                  }
                  className="w-full px-3 py-2 text-xs leading-relaxed bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-900"
                />

                {mentionSuggestions.length > 0 && (
                  <div className="border border-slate-200 rounded-md bg-white shadow-sm divide-y divide-slate-100">
                    {mentionSuggestions.map((u) => (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() => insertMentionHandle(u.username)}
                        className="w-full flex items-center justify-between px-3 py-1.5 text-xs hover:bg-slate-50 cursor-pointer"
                      >
                        <span className="font-medium text-slate-900">{u.displayName}</span>
                        <span className="font-mono text-blue-900">@{u.username}</span>
                      </button>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={1}
                      value={commentPage}
                      onChange={(e) => setCommentPage(e.target.value)}
                      placeholder="Page #"
                      className="w-20 px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-900"
                    />
                    <select
                      value=""
                      onChange={(e) => {
                        const handle = e.target.value;
                        if (!handle) return;
                        if (!explicitMentions.includes(handle)) {
                          setExplicitMentions((prev) => [...prev, handle]);
                        }
                        if (!commentBody.includes(`@${handle}`)) {
                          setCommentBody((prev) =>
                            prev ? `${prev.trimEnd()} @${handle} ` : `@${handle} `
                          );
                        }
                      }}
                      className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-700 focus:outline-none focus:border-blue-900"
                    >
                      <option value="">+ Tag user (@mention)</option>
                      {userDirectory
                        .filter((u) => u.id !== currentUser.id)
                        .map((u) => (
                          <option key={u.id} value={u.username}>
                            @{u.username} ({u.displayName})
                          </option>
                        ))}
                    </select>
                  </div>

                  <button
                    type="submit"
                    disabled={postingComment || !commentBody.trim()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-md cursor-pointer"
                  >
                    <AtSign className="w-3.5 h-3.5" />
                    {postingComment
                      ? 'Posting...'
                      : pendingQuote
                        ? 'Post Pinned Comment'
                        : 'Post Comment'}
                  </button>
                </div>
              </form>

              <div className="divide-y divide-slate-200 border-t border-slate-200">
                {comments.length === 0 ? (
                  <p className="py-6 text-xs text-slate-400 text-center">
                    No comments on this paper yet. Select text in the PDF to pin a note.
                  </p>
                ) : (
                  comments.map((c) => {
                    const canDelete =
                      currentUser.role === 'admin' ||
                      c.authorId === currentUser.id ||
                      paper.ownerId === currentUser.id;
                    return (
                      <div key={c.id} className="py-3.5 space-y-2">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-2 text-slate-600">
                            <span className="font-semibold text-slate-900">
                              {c.authorDisplayName}
                            </span>
                            <span className="font-mono text-slate-400">@{c.authorUsername}</span>
                            {c.pageRef && (
                              <>
                                <span aria-hidden="true">·</span>
                                <button
                                  type="button"
                                  onClick={() => onJumpToPdfQuote?.(c.quotePage || c.pageRef!, c.id)}
                                  className="font-mono tabular-nums text-blue-900 hover:underline cursor-pointer"
                                >
                                  p. {c.pageRef}
                                </button>
                              </>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs text-slate-400 tabular-nums">
                              {new Date(c.createdAt).toLocaleDateString()}
                            </span>
                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => handleDeleteComment(c.id)}
                                className="text-slate-400 hover:text-red-700 cursor-pointer"
                                title="Delete comment"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        {c.quoteText && (
                          <button
                            type="button"
                            onClick={() => onJumpToPdfQuote?.(c.quotePage || c.pageRef || 1, c.id)}
                            className="w-full text-left px-2.5 py-1.5 bg-blue-50/70 hover:bg-blue-50 border border-blue-200 rounded-md space-y-0.5 transition-colors cursor-pointer"
                          >
                            <div className="flex items-center gap-1 text-[11px] font-medium text-blue-900">
                              <MapPin className="w-3 h-3" />
                              <span>Pinned excerpt (p. {c.quotePage || c.pageRef || 1})</span>
                            </div>
                            <p className="text-xs text-slate-700 italic line-clamp-2">
                              &ldquo;{c.quoteText}&rdquo;
                            </p>
                          </button>
                        )}

                        <p className="text-xs text-slate-800 leading-relaxed whitespace-pre-wrap">
                          {renderCommentBody(c.body)}
                        </p>

                        {c.mentions.length > 0 && (
                          <p className="text-xs text-slate-500">
                            Shared with:{' '}
                            {c.mentions.map((m) => `@${m.username}`).join(', ')}
                          </p>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        )}

        {tab === 'ratings' && (
          <div className="space-y-6">
            {/* Community Summary */}
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-xs font-semibold text-slate-900 uppercase tracking-wide">
                    Reader Rating Summary
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                    {paper.ratingSummary.count === 0
                      ? 'No ratings yet — be the first to rate this paper'
                      : `Based on ${paper.ratingSummary.count} ${
                          paper.ratingSummary.count === 1 ? 'review' : 'reviews'
                        }`}
                  </p>
                </div>
                {paper.ratingSummary.avgOverall !== null && (
                  <div className="text-right">
                    <div className="inline-flex items-center gap-1 text-lg font-semibold text-slate-900 font-mono tabular-nums">
                      <Star className="w-4 h-4 fill-amber-500 text-amber-500" />
                      {paper.ratingSummary.avgOverall.toFixed(1)}
                    </div>
                    <div className="text-[11px] text-slate-500">out of 5</div>
                  </div>
                )}
              </div>

              {paper.ratingSummary.count > 0 && (
                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200 text-xs">
                  <div>
                    <div className="text-slate-500">Quality</div>
                    <div className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                      {paper.ratingSummary.avgQuality?.toFixed(1)} / 5
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Interest</div>
                    <div className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                      {paper.ratingSummary.avgInterest?.toFixed(1)} / 5
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Applicability</div>
                    <div className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                      {paper.ratingSummary.avgApplicability?.toFixed(1)} / 5
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* My 3-Dimension Rating Input */}
            <div className="border border-slate-200 rounded-lg p-4 space-y-4">
              <div>
                <h3 className="text-xs font-semibold text-slate-900 uppercase tracking-wide">
                  {paper.ratingSummary.myRating ? 'Your Rating' : 'Rate This Article'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Score this paper from 1 to 5 stars on quality, interest, and applicability.
                </p>
              </div>

              {(
                [
                  {
                    key: 'quality',
                    label: 'Quality',
                    hint: 'Methodological rigor, evidence, and clarity',
                    value: qualityDraft,
                    setter: setQualityDraft,
                  },
                  {
                    key: 'interest',
                    label: 'Interest',
                    hint: 'Novelty, insight, and intellectual value',
                    value: interestDraft,
                    setter: setInterestDraft,
                  },
                  {
                    key: 'applicability',
                    label: 'Applicability',
                    hint: 'Practical relevance to your research or project',
                    value: applicabilityDraft,
                    setter: setApplicabilityDraft,
                  },
                ] as const
              ).map((dim) => (
                <div key={dim.key} className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900">{dim.label}</div>
                    <div className="text-[11px] text-slate-500">{dim.hint}</div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {[1, 2, 3, 4, 5].map((star) => (
                      <button
                        key={star}
                        type="button"
                        onClick={() => dim.setter(star)}
                        title={`${dim.label}: ${star} / 5`}
                        className="p-0.5 text-slate-300 hover:scale-110 transition-transform cursor-pointer"
                      >
                        <Star
                          className={`w-4 h-4 ${
                            star <= dim.value
                              ? 'fill-amber-500 text-amber-500'
                              : 'text-slate-300'
                          }`}
                        />
                      </button>
                    ))}
                    <span className="ml-1.5 w-6 text-right font-mono text-xs tabular-nums text-slate-600">
                      {dim.value > 0 ? `${dim.value}/5` : '—'}
                    </span>
                  </div>
                </div>
              ))}

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200">
                {paper.ratingSummary.myRating ? (
                  <button
                    type="button"
                    disabled={savingRating}
                    onClick={() => void handleClearRating()}
                    className="text-xs text-slate-500 hover:text-red-700 cursor-pointer"
                  >
                    Clear my rating
                  </button>
                ) : (
                  <span />
                )}
                <button
                  type="button"
                  disabled={
                    savingRating ||
                    qualityDraft < 1 ||
                    interestDraft < 1 ||
                    applicabilityDraft < 1
                  }
                  onClick={() => void handleSaveRating()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-md cursor-pointer"
                >
                  <Star className="w-3.5 h-3.5" />
                  {savingRating
                    ? 'Saving...'
                    : paper.ratingSummary.myRating
                      ? 'Update Rating'
                      : 'Submit Rating'}
                </button>
              </div>
            </div>

            {/* Individual Reader Ratings */}
            <div className="space-y-2.5">
              <h3 className="text-xs font-semibold text-slate-900 uppercase tracking-wide">
                Reader Reviews ({ratings.length})
              </h3>
              {ratings.length === 0 ? (
                <p className="text-xs text-slate-400 py-4 text-center border border-dashed border-slate-200 rounded-lg">
                  No individual ratings recorded yet.
                </p>
              ) : (
                <div className="border border-slate-200 rounded-lg divide-y divide-slate-200 bg-white">
                  {ratings.map((r) => {
                    const avg = ((r.quality + r.interest + r.applicability) / 3).toFixed(1);
                    return (
                      <div key={r.userId} className="px-3.5 py-3 space-y-1.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-semibold text-slate-900 truncate">
                              {r.displayName}
                            </span>
                            <span className="font-mono text-slate-400 truncate">
                              @{r.username}
                            </span>
                          </div>
                          <span className="inline-flex items-center gap-1 font-mono font-semibold text-slate-800 tabular-nums shrink-0">
                            <Star className="w-3.5 h-3.5 fill-amber-500 text-amber-500" />
                            {avg}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600 font-mono tabular-nums">
                          <span>Quality: {r.quality}/5</span>
                          <span>Interest: {r.interest}/5</span>
                          <span>Applicability: {r.applicability}/5</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'sharing' && (
          <div className="space-y-5">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-900 uppercase tracking-wide">
                  Paper Visibility
                </h3>
                {savingShares && (
                  <span className="text-[11px] text-slate-500">Saving...</span>
                )}
              </div>
              <div className="space-y-2">
                {(
                  [
                    {
                      val: 'private',
                      title: 'Private',
                      desc: 'Only the owner (plus anyone @mentioned in a comment)',
                    },
                    {
                      val: 'restricted',
                      title: 'Shared with specific users',
                      desc: 'Accessible to the people listed below and @mentioned collaborators',
                    },
                    {
                      val: 'shared_all',
                      title: 'Shared with all workspace users',
                      desc: 'Visible in the shared library for every active Folio user',
                    },
                  ] as const
                ).map((opt) => (
                  <label
                    key={opt.val}
                    className={`flex items-start gap-2.5 p-3 border rounded-lg transition-colors ${
                      isOwner ? 'cursor-pointer' : 'cursor-default opacity-85'
                    } ${
                      visibility === opt.val
                        ? 'border-blue-900 bg-slate-50'
                        : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <input
                      type="radio"
                      name="visibility"
                      disabled={!isOwner || savingShares}
                      checked={visibility === opt.val}
                      onChange={() => {
                        const nextShares = opt.val === 'private' ? [] : shares;
                        void persistShares(
                          opt.val,
                          nextShares,
                          opt.val === 'shared_all'
                            ? 'Shared with all workspace users'
                            : opt.val === 'private'
                              ? 'Paper visibility set to Private'
                              : 'Paper visibility set to Shared with specific users'
                        );
                      }}
                      className="mt-0.5 text-blue-900"
                    />
                    <div>
                      <p className="text-xs font-semibold text-slate-900">{opt.title}</p>
                      <p className="text-xs text-slate-500 mt-0.5">{opt.desc}</p>
                    </div>
                  </label>
                ))}
              </div>
            </div>

            {isOwner && (
              <div className="pt-4 border-t border-slate-200 space-y-3">
                <h3 className="text-xs font-semibold text-slate-900 uppercase tracking-wide">
                  Grant User Access
                </h3>
                <div className="flex items-center gap-2">
                  <select
                    value={selectedShareUserId}
                    onChange={(e) => setSelectedShareUserId(e.target.value)}
                    className="flex-1 px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-900"
                  >
                    <option value="">Select user...</option>
                    {userDirectory
                      .filter(
                        (u) =>
                          u.id !== paper.ownerId && !shares.some((s) => s.userId === u.id)
                      )
                      .map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.displayName} (@{u.username})
                        </option>
                      ))}
                  </select>
                  <select
                    value={selectedSharePerm}
                    onChange={(e) => setSelectedSharePerm(e.target.value as SharePermission)}
                    className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-900"
                  >
                    <option value="read">Can read & comment</option>
                    <option value="edit">Can edit metadata</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => void addShareRecipient()}
                    disabled={!selectedShareUserId || savingShares}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-md cursor-pointer"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    Share
                  </button>
                </div>
              </div>
            )}

            {/* Shared Users & Access List (visible to all users who can view the paper) */}
            <div className="pt-4 border-t border-slate-200 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-900 uppercase tracking-wide">
                  Shared Users & Access
                </h3>
                <span className="text-xs text-slate-500 tabular-nums">
                  {1 +
                    shares.length +
                    (paper.mentionShares || []).filter(
                      (m) => !shares.some((s) => s.userId === m.userId)
                    ).length}{' '}
                  people
                </span>
              </div>

              <div className="border border-slate-200 rounded-md divide-y divide-slate-200 bg-white">
                {/* Owner */}
                <div className="flex items-center justify-between px-3 py-2 text-xs bg-slate-50/70">
                  <div className="flex items-center gap-2 min-w-0">
                    <Users className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="font-medium text-slate-900 truncate">
                      {paper.ownerDisplayName}
                    </span>
                    <span className="font-mono text-slate-400 truncate">
                      @{paper.ownerUsername}
                    </span>
                  </div>
                  <span className="text-xs font-medium text-slate-600 shrink-0">Owner</span>
                </div>

                {/* Workspace-wide banner row */}
                {visibility === 'shared_all' && (
                  <div className="flex items-center justify-between px-3 py-2 text-xs bg-blue-50/50">
                    <span className="font-medium text-blue-900">
                      All active workspace users
                    </span>
                    <span className="text-xs text-blue-900">Can read & comment</span>
                  </div>
                )}

                {/* Explicitly shared users */}
                {shares.map((s) => {
                  const u = userDirectory.find((usr) => usr.id === s.userId);
                  const paperShareMeta = paper.shares.find((ps) => ps.userId === s.userId);
                  const displayName = u?.displayName || paperShareMeta?.displayName || s.userId;
                  const username = u?.username || paperShareMeta?.username;

                  return (
                    <div
                      key={s.userId}
                      className="flex items-center justify-between px-3 py-2 text-xs gap-2"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Users className="w-3.5 h-3.5 text-blue-900 shrink-0" />
                        <span className="font-medium text-slate-900 truncate">{displayName}</span>
                        {username && (
                          <span className="font-mono text-slate-400 truncate">@{username}</span>
                        )}
                      </div>
                      {isOwner ? (
                        <div className="flex items-center gap-3 shrink-0">
                          <select
                            value={s.permission}
                            disabled={savingShares}
                            onChange={(e) => {
                              const nextPerm = e.target.value as SharePermission;
                              const nextShares = shares.map((item) =>
                                item.userId === s.userId
                                  ? { ...item, permission: nextPerm }
                                  : item
                              );
                              void persistShares(
                                visibility === 'private' ? 'restricted' : visibility,
                                nextShares,
                                'Updated user permission'
                              );
                            }}
                            className="px-2 py-1 text-xs border border-slate-200 rounded bg-white"
                          >
                            <option value="read">Read</option>
                            <option value="edit">Edit</option>
                          </select>
                          <button
                            type="button"
                            disabled={savingShares}
                            onClick={() => {
                              const nextShares = shares.filter(
                                (item) => item.userId !== s.userId
                              );
                              const nextVis: PaperVisibility =
                                nextShares.length === 0 && visibility === 'restricted'
                                  ? 'private'
                                  : visibility;
                              void persistShares(nextVis, nextShares, 'Removed user access');
                            }}
                            className="text-slate-400 hover:text-red-700 cursor-pointer"
                          >
                            Remove
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-600 shrink-0">
                          {s.permission === 'edit' ? 'Can edit' : 'Can read'}
                        </span>
                      )}
                    </div>
                  );
                })}

                {/* Collaborators granted access via @mention */}
                {(paper.mentionShares || [])
                  .filter((m) => !shares.some((s) => s.userId === m.userId))
                  .map((m) => (
                    <div
                      key={`mention-${m.userId}`}
                      className="flex items-center justify-between px-3 py-2 text-xs gap-2"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <AtSign className="w-3.5 h-3.5 text-blue-900 shrink-0" />
                        <span className="font-medium text-slate-900 truncate">
                          {m.displayName}
                        </span>
                        <span className="font-mono text-slate-400 truncate">@{m.username}</span>
                      </div>
                      <span className="text-xs text-slate-500 shrink-0">Via @mention</span>
                    </div>
                  ))}
              </div>

              {visibility === 'private' &&
                shares.length === 0 &&
                (paper.mentionShares?.length || 0) === 0 && (
                  <p className="text-xs text-slate-500">
                    Not shared with any other users yet. Select a user above or @mention someone
                    in a comment to share.
                  </p>
                )}
            </div>

            {!isOwner && (
              <div className="pt-4 border-t border-slate-200">
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-2.5">
                  <div className="text-xs font-semibold text-slate-900">
                    Remove Shared Paper from Your Library
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Removes this shared paper from your library view and unshares any direct link to
                    your account. The owner&rsquo;s copy is unaffected.
                  </p>
                  <button
                    type="button"
                    disabled={removingShared}
                    onClick={() => void handleRemoveSharedFromLibrary()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 disabled:opacity-50 rounded-md cursor-pointer"
                  >
                    <UserMinus className="w-3.5 h-3.5" />
                    {removingShared ? 'Removing...' : 'Remove from My Library'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {tab === 'cite' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Citation Format / Template
                </label>
                <select
                  value={selectedTemplateId}
                  onChange={(e) => setSelectedTemplateId(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-900"
                >
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} {t.isBuiltIn ? '' : '(Custom)'}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Max Authors Before &ldquo;et al.&rdquo;
                </label>
                {activeIsCsl ? (
                  <div className="px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-500">
                    Managed by CSL style specification
                  </div>
                ) : (
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={etAlOverride}
                    onChange={(e) => setEtAlOverride(Math.max(1, Number(e.target.value) || 1))}
                    className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-900"
                  />
                )}
              </div>
            </div>

            {activeTemplate?.description && (
              <p className="text-xs text-slate-500">{activeTemplate.description}</p>
            )}

            <div className="bg-slate-50 border border-slate-200 rounded-lg p-4">
              <pre className="text-xs text-slate-900 whitespace-pre-wrap break-words font-mono leading-relaxed">
                {cslLoading ? 'Formatting citation via CSL...' : formattedCitation}
              </pre>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleCopyCitation}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-md transition-colors cursor-pointer"
              >
                {copiedCite ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedCite ? 'Copied' : 'Copy Citation'}
              </button>

              <button
                type="button"
                onClick={() => handleDownloadCitationFile('bib')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Export .bib
              </button>

              <button
                type="button"
                onClick={() => handleDownloadCitationFile('ris')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Export .ris
              </button>

              <button
                type="button"
                onClick={() => {
                  setTargetCollectionId(citationCollections[0]?.id || '');
                  setNewCollectionName('');
                  setCollectionModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-blue-900 bg-blue-50 hover:bg-blue-100 rounded-md transition-colors cursor-pointer"
              >
                <BookmarkPlus className="w-3.5 h-3.5" />
                Add to Collection
              </button>
            </div>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirmDeleteOpen}
        title="Move Paper to Bin"
        description={`Move "${paper.title}" to the Bin? Deleted papers remain recoverable for 30 days before permanent removal.`}
        confirmLabel="Move to Bin"
        busy={deletingPaper}
        onCancel={() => setConfirmDeleteOpen(false)}
        onConfirm={() => void handleDeletePaper()}
      />

      {collectionModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleAddPaperToCollection}
            className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-md overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FolderPlus className="w-4 h-4 text-blue-900" />
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Add Paper to Collection
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setCollectionModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs">
                <div className="font-semibold text-slate-900 line-clamp-2">{paper.title}</div>
                <div className="text-slate-500 mt-0.5 tabular-nums">
                  {paper.year || 'n.d.'}
                  {paper.venue ? ` · ${paper.venue}` : ''}
                </div>
              </div>

              {citationCollections.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Existing Collection
                  </label>
                  <select
                    value={targetCollectionId}
                    onChange={(e) => {
                      setTargetCollectionId(e.target.value);
                      setNewCollectionName('');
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
                  value={newCollectionName}
                  onChange={(e) => setNewCollectionName(e.target.value)}
                  placeholder="e.g. Literature Review"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-900"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setCollectionModalOpen(false)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-200 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  addingToCollection || (!targetCollectionId && !newCollectionName.trim())
                }
                className="px-4 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-lg cursor-pointer"
              >
                {addingToCollection ? 'Saving...' : 'Save to Collection'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
