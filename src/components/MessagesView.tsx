import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookCheck,
  BookOpen,
  Check,
  Edit3,
  Inbox,
  Mail,
  MailOpen,
  Megaphone,
  Menu,
  Plus,
  Reply,
  Search,
  Send,
  Settings2,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { AcademicAvatar } from './AcademicAvatar.tsx';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { api } from '../lib/api.ts';
import { formatAuthorsSummary } from '../lib/citationFormatter.ts';
import type {
  GroupBoard,
  GroupMessage,
  PaperRecord,
  UserEarnedBadge,
  UserMessage,
  UserPublic,
} from '../types/folio.ts';

interface MessagesViewProps {
  currentUser: UserPublic;
  directoryUsers: UserPublic[];
  messages: UserMessage[];
  groups: GroupBoard[];
  papers: PaperRecord[];
  onRefreshMessages: () => Promise<void>;
  onRefreshGroups: () => Promise<void>;
  onOpenPaperById: (paperId: string) => void;
  onToggleReadById: (paperId: string, currentlyRead: boolean) => Promise<void>;
  onNotifyBadges: (badges: UserEarnedBadge[]) => void;
  onNotify: (msg: string) => void;
}

export const MessagesView: React.FC<MessagesViewProps> = ({
  currentUser,
  directoryUsers,
  messages,
  groups,
  papers,
  onRefreshMessages,
  onRefreshGroups,
  onOpenPaperById,
  onToggleReadById,
  onNotifyBadges,
  onNotify,
}) => {
  // Active workspace pane: either a group board or direct message inbox/sent
  const [paneMode, setPaneMode] = useState<'group' | 'inbox' | 'sent'>('group');
  const [activeGroupId, setActiveGroupId] = useState<string>(
    () => groups[0]?.id || 'group-all-members'
  );

  // Group discussion state
  const [groupMessages, setGroupMessages] = useState<GroupMessage[]>([]);
  const [loadingGroupMessages, setLoadingGroupMessages] = useState(false);
  const [groupDraft, setGroupDraft] = useState('');
  const [postAsAnnouncement, setPostAsAnnouncement] = useState(false);
  const [postingGroupMsg, setPostingGroupMsg] = useState(false);

  // Reading Now picker modal state
  const [readingNowModalOpen, setReadingNowModalOpen] = useState(false);
  const [readingNowSearch, setReadingNowSearch] = useState('');
  const [readingNowSelectedPaperId, setReadingNowSelectedPaperId] = useState<string>('');
  const [readingNowNoteDraft, setReadingNowNoteDraft] = useState('');
  const [savingReadingNow, setSavingReadingNow] = useState(false);
  const [togglingReadingNowRead, setTogglingReadingNowRead] = useState(false);

  // Create / Edit Group modal state
  const [groupModalMode, setGroupModalMode] = useState<'create' | 'edit' | null>(null);
  const [groupNameDraft, setGroupNameDraft] = useState('');
  const [groupDescDraft, setGroupDescDraft] = useState('');
  const [groupMemberSearch, setGroupMemberSearch] = useState('');
  const [groupMemberIds, setGroupMemberIds] = useState<string[]>([]);
  const [groupInitialPaperId, setGroupInitialPaperId] = useState<string>('');
  const [groupInitialNote, setGroupInitialNote] = useState('');
  const [savingGroup, setSavingGroup] = useState(false);
  const [confirmDeleteGroup, setConfirmDeleteGroup] = useState<GroupBoard | null>(null);
  const [deletingGroup, setDeletingGroup] = useState(false);

  // Direct message state
  const [selectedDmId, setSelectedDmId] = useState<string | null>(null);
  const [showComposeDm, setShowComposeDm] = useState(false);
  const [recipients, setRecipients] = useState<string[]>([]);
  const [handleInput, setHandleInput] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [sendingDm, setSendingDm] = useState(false);
  const [dmError, setDmError] = useState('');
  const [dmFeedback, setDmFeedback] = useState('');
  const [mobileShowNav, setMobileShowNav] = useState(false);
  const [mobileDmView, setMobileDmView] = useState<'list' | 'detail'>('list');

  // Keep activeGroupId valid when groups list refreshes
  useEffect(() => {
    if (groups.length === 0) return;
    if (!groups.some((g) => g.id === activeGroupId)) {
      setActiveGroupId(groups[0].id);
    }
  }, [groups, activeGroupId]);

  const activeGroup = useMemo(
    () => groups.find((g) => g.id === activeGroupId) || groups[0] || null,
    [groups, activeGroupId]
  );

  const loadGroupFeed = useCallback(
    async (groupId: string) => {
      if (!groupId) return;
      setLoadingGroupMessages(true);
      try {
        const res = await api.getGroupMessages(groupId);
        setGroupMessages(res.messages);
        await onRefreshGroups();
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Could not load group board');
      } finally {
        setLoadingGroupMessages(false);
      }
    },
    [onRefreshGroups, onNotify]
  );

  useEffect(() => {
    if (paneMode === 'group' && activeGroup?.id) {
      void loadGroupFeed(activeGroup.id);
    }
  }, [paneMode, activeGroup?.id, loadGroupFeed]);

  // DM derived state
  const inboxMessages = useMemo(
    () => messages.filter((m) => m.recipientId === currentUser.id),
    [messages, currentUser.id]
  );
  const sentMessages = useMemo(
    () => messages.filter((m) => m.senderId === currentUser.id),
    [messages, currentUser.id]
  );
  const visibleDms = paneMode === 'inbox' ? inboxMessages : sentMessages;
  const activeDm = useMemo(
    () => visibleDms.find((m) => m.id === selectedDmId) || visibleDms[0] || null,
    [visibleDms, selectedDmId]
  );
  const unreadDmCount = useMemo(
    () => inboxMessages.filter((m) => !m.isRead).length,
    [inboxMessages]
  );

  const matchingSuggestions = useMemo(() => {
    const clean = handleInput.replace(/^@/, '').trim().toLowerCase();
    return directoryUsers.filter(
      (u) =>
        !recipients.includes(u.username.toLowerCase()) &&
        (!clean ||
          u.username.toLowerCase().includes(clean) ||
          u.displayName.toLowerCase().includes(clean))
    );
  }, [directoryUsers, handleInput, recipients]);

  const filteredPickerPapers = useMemo(() => {
    const q = readingNowSearch.trim().toLowerCase();
    if (!q) return papers.slice(0, 60);
    return papers
      .filter(
        (p) =>
          p.title.toLowerCase().includes(q) ||
          p.venue.toLowerCase().includes(q) ||
          p.authors.some(
            (a) => a.first.toLowerCase().includes(q) || a.last.toLowerCase().includes(q)
          ) ||
          String(p.year || '').includes(q)
      )
      .slice(0, 60);
  }, [papers, readingNowSearch]);

  const filteredDirectoryForGroup = useMemo(() => {
    const q = groupMemberSearch.trim().toLowerCase();
    return directoryUsers.filter(
      (u) =>
        u.id !== currentUser.id &&
        (!q ||
          u.username.toLowerCase().includes(q) ||
          u.displayName.toLowerCase().includes(q))
    );
  }, [directoryUsers, currentUser.id, groupMemberSearch]);

  const isGroupAdmin = useMemo(() => {
    if (!activeGroup) return false;
    if (currentUser.role === 'admin') return true;
    return activeGroup.members.some(
      (m) => m.userId === currentUser.id && m.role === 'admin'
    );
  }, [activeGroup, currentUser]);

  const canManageReadingNow = useMemo(() => {
    if (!activeGroup) return false;
    if (activeGroup.isAllMembers) return currentUser.role === 'admin';
    return true;
  }, [activeGroup, currentUser.role]);

  const canPostAnnouncement = useMemo(() => {
    if (!activeGroup) return false;
    if (activeGroup.isAllMembers) return currentUser.role === 'admin';
    return isGroupAdmin;
  }, [activeGroup, currentUser.role, isGroupAdmin]);

  const canManageGroupSettings = useMemo(() => {
    if (!activeGroup) return false;
    if (activeGroup.isAllMembers) return currentUser.role === 'admin';
    return isGroupAdmin;
  }, [activeGroup, currentUser.role, isGroupAdmin]);

  // Group Handlers
  async function handlePostGroupMessage(e: React.FormEvent) {
    e.preventDefault();
    if (!activeGroup || !groupDraft.trim() || postingGroupMsg) return;
    setPostingGroupMsg(true);
    try {
      const res = await api.postGroupMessage(activeGroup.id, {
        body: groupDraft.trim(),
        isAnnouncement: canPostAnnouncement && postAsAnnouncement,
      });
      setGroupMessages((prev) => [...prev, res.message]);
      setGroupDraft('');
      setPostAsAnnouncement(false);
      await onRefreshGroups();
      if (res.newlyEarnedBadges.length > 0) {
        onNotifyBadges(res.newlyEarnedBadges);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not post message');
    } finally {
      setPostingGroupMsg(false);
    }
  }

  async function handleDeleteGroupMessage(msg: GroupMessage) {
    if (!activeGroup) return;
    try {
      await api.deleteGroupMessage(activeGroup.id, msg.id);
      setGroupMessages((prev) => prev.filter((m) => m.id !== msg.id));
      await onRefreshGroups();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete message');
    }
  }

  function openReadingNowPicker() {
    if (!activeGroup) return;
    setReadingNowSearch('');
    setReadingNowSelectedPaperId(activeGroup.readingNow?.id || '');
    setReadingNowNoteDraft(activeGroup.readingNow?.note || '');
    setReadingNowModalOpen(true);
  }

  async function handleSaveReadingNow(paperIdOverride?: string | null) {
    if (!activeGroup) return;
    const nextPaperId =
      paperIdOverride !== undefined ? paperIdOverride : readingNowSelectedPaperId || null;
    setSavingReadingNow(true);
    try {
      await api.setGroupReadingNow(activeGroup.id, {
        paperId: nextPaperId,
        note: nextPaperId ? readingNowNoteDraft.trim() : '',
      });
      setReadingNowModalOpen(false);
      await onRefreshGroups();
      onNotify(
        nextPaperId
          ? activeGroup.isAllMembers
            ? 'Updated Reading Now paper — shared with all members'
            : `Updated Reading Now paper for ${activeGroup.name}`
          : 'Cleared Reading Now notice'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update Reading Now paper');
    } finally {
      setSavingReadingNow(false);
    }
  }

  async function handleToggleReadingNowRead() {
    if (!activeGroup?.readingNow || togglingReadingNowRead) return;
    setTogglingReadingNowRead(true);
    try {
      await onToggleReadById(activeGroup.readingNow.id, activeGroup.readingNow.isRead);
      await onRefreshGroups();
    } finally {
      setTogglingReadingNowRead(false);
    }
  }

  function openCreateGroupModal() {
    setGroupModalMode('create');
    setGroupNameDraft('');
    setGroupDescDraft('');
    setGroupMemberSearch('');
    setGroupMemberIds([]);
    setGroupInitialPaperId('');
    setGroupInitialNote('');
  }

  function openEditGroupModal() {
    if (!activeGroup) return;
    setGroupModalMode('edit');
    setGroupNameDraft(activeGroup.name);
    setGroupDescDraft(activeGroup.description);
    setGroupMemberSearch('');
    setGroupMemberIds(
      activeGroup.members.map((m) => m.userId).filter((id) => id !== currentUser.id)
    );
    setGroupInitialPaperId('');
    setGroupInitialNote('');
  }

  async function handleSaveGroupModal(e: React.FormEvent) {
    e.preventDefault();
    if (!groupNameDraft.trim()) return;
    setSavingGroup(true);
    try {
      if (groupModalMode === 'create') {
        const created = await api.createGroup({
          name: groupNameDraft.trim(),
          description: groupDescDraft.trim(),
          memberIds: groupMemberIds,
          readingNowPaperId: groupInitialPaperId || null,
          readingNowNote: groupInitialNote.trim(),
        });
        setGroupModalMode(null);
        await onRefreshGroups();
        setPaneMode('group');
        setActiveGroupId(created.id);
        onNotify(`Created group "${created.name}"`);
      } else if (groupModalMode === 'edit' && activeGroup) {
        await api.updateGroup(activeGroup.id, {
          name: groupNameDraft.trim(),
          description: groupDescDraft.trim(),
          ...(activeGroup.isAllMembers ? {} : { memberIds: groupMemberIds }),
        });
        setGroupModalMode(null);
        await onRefreshGroups();
        onNotify(`Updated "${groupNameDraft.trim()}"`);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save group');
    } finally {
      setSavingGroup(false);
    }
  }

  async function handleConfirmDeleteGroup() {
    if (!confirmDeleteGroup) return;
    setDeletingGroup(true);
    try {
      await api.deleteGroup(confirmDeleteGroup.id);
      const removedName = confirmDeleteGroup.name;
      setConfirmDeleteGroup(null);
      await onRefreshGroups();
      setActiveGroupId('group-all-members');
      onNotify(`Deleted group "${removedName}"`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete group');
    } finally {
      setDeletingGroup(false);
    }
  }

  // DM Handlers
  const addRecipientHandle = (rawHandle: string) => {
    const clean = rawHandle.replace(/^@/, '').trim().toLowerCase();
    if (!clean) return;
    if (!recipients.includes(clean)) {
      setRecipients((prev) => [...prev, clean]);
    }
    setHandleInput('');
  };

  const handleSelectDm = async (msg: UserMessage) => {
    setSelectedDmId(msg.id);
    setShowComposeDm(false);
    setMobileDmView('detail');
    if (paneMode === 'inbox' && !msg.isRead) {
      try {
        await api.markMessageRead(msg.id, true);
        await onRefreshMessages();
      } catch {
        // Ignore
      }
    }
  };

  const handleToggleDmRead = async (msg: UserMessage) => {
    try {
      await api.markMessageRead(msg.id, !msg.isRead);
      await onRefreshMessages();
    } catch (err) {
      setDmError(err instanceof Error ? err.message : 'Could not update message status');
    }
  };

  const handleDeleteDm = async (msg: UserMessage) => {
    const box = paneMode === 'sent' ? 'sent' : 'inbox';
    try {
      await api.deleteMessage(msg.id, box);
      if (selectedDmId === msg.id) setSelectedDmId(null);
      if (activeDm?.id === msg.id) setMobileDmView('list');
      await onRefreshMessages();
      setDmFeedback('Message removed.');
      setTimeout(() => setDmFeedback(''), 2500);
    } catch (err) {
      setDmError(err instanceof Error ? err.message : 'Could not delete message');
    }
  };

  const handleReplyDm = (msg: UserMessage) => {
    const replyHandle =
      paneMode === 'inbox' ? msg.senderUsername.toLowerCase() : msg.recipientUsername.toLowerCase();
    setRecipients([replyHandle]);
    setSubject(msg.subject.startsWith('Re:') ? msg.subject : `Re: ${msg.subject || 'Message'}`);
    setBody('');
    setShowComposeDm(true);
    setMobileDmView('detail');
    setDmError('');
  };

  const handleSendDm = async (e: React.FormEvent) => {
    e.preventDefault();
    const pendingHandle = handleInput.replace(/^@/, '').trim().toLowerCase();
    const finalRecipients = pendingHandle
      ? Array.from(new Set([...recipients, pendingHandle]))
      : recipients;

    if (finalRecipients.length === 0) {
      setDmError('Add at least one @username recipient.');
      return;
    }
    if (!body.trim()) {
      setDmError('Enter a message body.');
      return;
    }

    setSendingDm(true);
    setDmError('');
    try {
      await api.sendMessage({
        recipients: finalRecipients,
        subject: subject.trim(),
        body: body.trim(),
      });
      setRecipients([]);
      setHandleInput('');
      setSubject('');
      setBody('');
      setShowComposeDm(false);
      await onRefreshMessages();
      setPaneMode('sent');
      setDmFeedback(`Sent to ${finalRecipients.map((r) => `@${r}`).join(', ')}.`);
      setTimeout(() => setDmFeedback(''), 3000);
    } catch (err) {
      setDmError(err instanceof Error ? err.message : 'Failed to send message');
    } finally {
      setSendingDm(false);
    }
  };

  const sidebarContent = (
    <>
      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={() => {
            setPaneMode('inbox');
            setShowComposeDm(true);
            setMobileDmView('detail');
            setMobileShowNav(false);
            setDmError('');
          }}
          className="h-9 px-2.5 rounded-md bg-blue-900 text-white text-xs font-medium hover:bg-blue-800 flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <Send className="w-3.5 h-3.5" />
          Direct Note
        </button>
        <button
          type="button"
          onClick={() => {
            setMobileShowNav(false);
            openCreateGroupModal();
          }}
          className="h-9 px-2.5 rounded-md border border-slate-300 bg-white text-slate-800 text-xs font-medium hover:bg-slate-50 flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          New Group
        </button>
      </div>

      {/* Group Boards Section */}
      <div>
        <div className="px-2 pb-1.5 flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Group Boards
          </span>
          <span className="text-[11px] font-mono tabular-nums text-slate-400">
            {groups.length}
          </span>
        </div>
        <nav className="space-y-0.5">
          {groups.map((grp) => {
            const active = paneMode === 'group' && activeGroup?.id === grp.id;
            return (
              <button
                key={grp.id}
                type="button"
                onClick={() => {
                  setPaneMode('group');
                  setActiveGroupId(grp.id);
                  setShowComposeDm(false);
                  setMobileShowNav(false);
                }}
                className={`w-full px-2.5 py-2 rounded-md text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                  active
                    ? 'bg-blue-50 text-blue-950 font-semibold border border-blue-200'
                    : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  {grp.isAllMembers ? (
                    <Megaphone
                      className={`w-3.5 h-3.5 shrink-0 ${
                        active ? 'text-blue-900' : 'text-slate-400'
                      }`}
                    />
                  ) : (
                    <Users
                      className={`w-3.5 h-3.5 shrink-0 ${
                        active ? 'text-blue-900' : 'text-slate-400'
                      }`}
                    />
                  )}
                  <span className="truncate">{grp.name}</span>
                </span>
                <span className="flex items-center gap-1.5 shrink-0">
                  {grp.readingNow && (
                    <span title={`Reading Now: ${grp.readingNow.title}`} className="inline-flex">
                      <BookOpen className="w-3 h-3 text-blue-800" />
                    </span>
                  )}
                  {grp.unreadCount > 0 && (
                    <span className="font-mono text-[11px] tabular-nums text-blue-900 font-semibold">
                      {grp.unreadCount}
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Direct Messages Section */}
      <div className="pt-2 border-t border-slate-200">
        <div className="px-2 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
          Direct Messages
        </div>
        <nav className="space-y-0.5">
          <button
            type="button"
            onClick={() => {
              setPaneMode('inbox');
              setSelectedDmId(null);
              setShowComposeDm(false);
              setMobileDmView('list');
              setMobileShowNav(false);
            }}
            className={`w-full px-2.5 py-2 rounded-md text-xs flex items-center justify-between transition-colors cursor-pointer ${
              paneMode === 'inbox'
                ? 'bg-slate-100 text-slate-950 font-semibold'
                : 'text-slate-700 hover:bg-slate-50'
            }`}
          >
            <span className="flex items-center gap-2">
              <Inbox className="w-3.5 h-3.5 text-slate-500" />
              Inbox
            </span>
            <span className="text-[11px] font-mono tabular-nums text-slate-500">
              {unreadDmCount > 0 ? `${unreadDmCount} unread` : inboxMessages.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setPaneMode('sent');
              setSelectedDmId(null);
              setShowComposeDm(false);
              setMobileDmView('list');
              setMobileShowNav(false);
            }}
            className={`w-full px-2.5 py-2 rounded-md text-xs flex items-center justify-between transition-colors cursor-pointer ${
              paneMode === 'sent'
                ? 'bg-slate-100 text-slate-950 font-semibold'
                : 'text-slate-700 hover:bg-slate-50'
            }`}
          >
            <span className="flex items-center gap-2">
              <Send className="w-3.5 h-3.5 text-slate-500" />
              Sent
            </span>
            <span className="text-[11px] font-mono tabular-nums text-slate-500">
              {sentMessages.length}
            </span>
          </button>
        </nav>
      </div>

      {/* Lab Directory */}
      <div className="mt-auto pt-3 border-t border-slate-200">
        <p className="px-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-2">
          Lab Directory (@username)
        </p>
        <div className="max-h-48 overflow-y-auto space-y-0.5">
          {directoryUsers.map((u) => (
            <button
              key={u.id}
              type="button"
              onClick={() => {
                addRecipientHandle(u.username);
                setPaneMode('inbox');
                setShowComposeDm(true);
                setMobileDmView('detail');
                setMobileShowNav(false);
              }}
              className="w-full px-2 py-1.5 rounded hover:bg-slate-50 flex items-center gap-2 text-left cursor-pointer"
            >
              <AcademicAvatar avatarId={u.avatarId} size="xs" />
              <div className="min-w-0 flex-1">
                <div className="text-[12px] font-medium text-slate-800 truncate">
                  {u.displayName}
                </div>
                <div className="text-[11px] text-slate-500 font-mono truncate">
                  @{u.username}
                </div>
              </div>
            </button>
          ))}
        </div>
      </div>
    </>
  );

  return (
    <div className="flex-1 min-h-0 flex bg-slate-50 overflow-hidden relative">
      {/* Desktop Left Navigation Sidebar: Group Boards + Direct Messages */}
      <aside className="hidden lg:flex w-64 shrink-0 border-r border-slate-200 bg-white p-3 flex-col gap-4 overflow-y-auto">
        {sidebarContent}
      </aside>

      {/* Mobile / Tablet Slide-over Navigation Drawer */}
      {mobileShowNav && (
        <div className="lg:hidden fixed inset-0 z-40 flex" role="dialog" aria-modal="true">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileShowNav(false)}
          />
          <aside className="relative z-10 w-72 max-w-[85vw] h-full bg-white border-r border-slate-200 p-3 flex flex-col gap-4 overflow-y-auto shadow-xl">
            <div className="flex items-center justify-between pb-2 border-b border-slate-200">
              <span className="font-display text-sm font-semibold text-slate-900">
                Boards &amp; Inbox
              </span>
              <button
                type="button"
                onClick={() => setMobileShowNav(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Area: Group Board OR Direct Messages */}
      {paneMode === 'group' && activeGroup ? (
        <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-slate-50">
          {/* Group Header */}
          <div className="px-4 sm:px-6 py-3.5 sm:py-4 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 sm:gap-4 shrink-0">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setMobileShowNav(true)}
                  className="lg:hidden inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md shrink-0 cursor-pointer"
                  aria-label="Open boards and inbox menu"
                >
                  <Menu className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Boards</span>
                </button>
                {activeGroup.isAllMembers ? (
                  <Megaphone className="w-4 h-4 text-blue-900 shrink-0" />
                ) : (
                  <Users className="w-4 h-4 text-blue-900 shrink-0" />
                )}
                <h2 className="font-display text-base font-semibold text-slate-900 truncate">
                  {activeGroup.name}
                </h2>
                <span className="text-xs text-slate-500 font-mono tabular-nums shrink-0">
                  · {activeGroup.memberCount} {activeGroup.memberCount === 1 ? 'member' : 'members'}
                </span>
              </div>
              {activeGroup.description && (
                <p className="text-xs text-slate-600 mt-1">{activeGroup.description}</p>
              )}
              {!activeGroup.isAllMembers && activeGroup.members.length > 0 && (
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                  <span>Members:</span>
                  {activeGroup.members.slice(0, 8).map((m, idx) => (
                    <span key={m.userId} className="font-mono text-slate-700">
                      @{m.username}
                      {idx < Math.min(activeGroup.members.length, 8) - 1 ? ',' : ''}
                    </span>
                  ))}
                  {activeGroup.members.length > 8 && (
                    <span>+{activeGroup.members.length - 8} more</span>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {canManageReadingNow && (
                <button
                  type="button"
                  onClick={openReadingNowPicker}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-900 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md cursor-pointer"
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  {activeGroup.readingNow ? 'Change Reading Now' : 'Set Reading Now'}
                </button>
              )}
              {canManageGroupSettings && (
                <button
                  type="button"
                  onClick={openEditGroupModal}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
                >
                  <Settings2 className="w-3.5 h-3.5" />
                  {activeGroup.isAllMembers ? 'Edit Notice Info' : 'Manage Group'}
                </button>
              )}
              {!activeGroup.isAllMembers && canManageGroupSettings && (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteGroup(activeGroup)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-md cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete
                </button>
              )}
            </div>
          </div>

          {/* Reading Now Notice Panel */}
          <div className="px-4 sm:px-6 pt-3 sm:pt-4 shrink-0">
            {activeGroup.readingNow ? (
              <div className="bg-white border border-blue-200 rounded-xl p-4 flex flex-wrap items-start justify-between gap-4 shadow-xs">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-blue-900 uppercase tracking-wide">
                      <BookOpen className="w-3.5 h-3.5" />
                      Reading Now
                    </span>
                    <span className="text-slate-300" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-slate-500">
                      {activeGroup.isAllMembers
                        ? 'Automatically shared with all workspace members'
                        : `Automatically shared with members of ${activeGroup.name}`}
                    </span>
                  </div>

                  <h3 className="font-display text-sm font-semibold text-slate-950 leading-snug">
                    {activeGroup.readingNow.title}
                  </h3>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600">
                    <span>{formatAuthorsSummary(activeGroup.readingNow.authors)}</span>
                    <span className="text-slate-300" aria-hidden="true">
                      ·
                    </span>
                    <span className="font-mono tabular-nums">
                      {activeGroup.readingNow.year || 'n.d.'}
                    </span>
                    {activeGroup.readingNow.venue && (
                      <>
                        <span className="text-slate-300" aria-hidden="true">
                          ·
                        </span>
                        <span className="truncate max-w-sm">{activeGroup.readingNow.venue}</span>
                      </>
                    )}
                    <span className="text-slate-300" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-slate-500">
                      Selected by{' '}
                      <span className="font-mono text-slate-700">
                        @{activeGroup.readingNow.setByUsername}
                      </span>
                    </span>
                  </div>

                  {activeGroup.readingNow.note && (
                    <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-md px-3 py-2 mt-2">
                      {activeGroup.readingNow.note}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenPaperById(activeGroup.readingNow!.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-md cursor-pointer"
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    Open PDF
                  </button>
                  <button
                    type="button"
                    disabled={togglingReadingNowRead}
                    onClick={() => void handleToggleReadingNowRead()}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border cursor-pointer ${
                      activeGroup.readingNow.isRead
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    <BookCheck className="w-3.5 h-3.5" />
                    {activeGroup.readingNow.isRead ? 'Read' : 'Mark Read'}
                  </button>
                  {canManageReadingNow && (
                    <button
                      type="button"
                      disabled={savingReadingNow}
                      onClick={() => void handleSaveReadingNow(null)}
                      title="Clear Reading Now notice"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-md cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                      Clear
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
                <div className="flex items-center gap-2">
                  <BookOpen className="w-4 h-4 text-slate-400 shrink-0" />
                  <span>
                    {activeGroup.isAllMembers
                      ? 'No Reading Now paper is pinned for all members right now.'
                      : 'No Reading Now paper is selected for this group yet.'}
                  </span>
                </div>
                {canManageReadingNow && (
                  <button
                    type="button"
                    onClick={openReadingNowPicker}
                    className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium text-blue-900 hover:underline cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    Select a paper to share
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Group Discussion Feed */}
          <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-4 space-y-3">
            {loadingGroupMessages ? (
              <div className="py-10 text-center text-xs text-slate-500">Loading discussion...</div>
            ) : groupMessages.length === 0 ? (
              <div className="py-12 text-center max-w-md mx-auto space-y-1.5">
                <Users className="w-8 h-8 text-slate-300 mx-auto" />
                <p className="text-sm font-medium text-slate-800">
                  Start the conversation in {activeGroup.name}
                </p>
                <p className="text-xs text-slate-500">
                  {activeGroup.isAllMembers
                    ? 'Post general lab notes, paper questions, or workspace-wide announcements.'
                    : 'Discuss shared manuscripts and coordinate reading with members of this group.'}
                </p>
              </div>
            ) : (
              groupMessages.map((msg) => {
                const canDelete =
                  msg.authorId === currentUser.id ||
                  currentUser.role === 'admin' ||
                  isGroupAdmin;
                return (
                  <div
                    key={msg.id}
                    className={`rounded-xl border p-4 ${
                      msg.isAnnouncement
                        ? 'bg-amber-50/60 border-amber-200'
                        : 'bg-white border-slate-200'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <AcademicAvatar avatarId={msg.authorAvatarId} size="sm" />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                            <span className="font-semibold text-slate-900">
                              {msg.authorDisplayName}
                            </span>
                            <span className="font-mono text-slate-500">
                              @{msg.authorUsername}
                            </span>
                            {msg.authorRole === 'admin' && (
                              <span className="text-[11px] font-medium text-blue-900">
                                · Admin
                              </span>
                            )}
                            {msg.isAnnouncement && (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800">
                                <Megaphone className="w-3 h-3" />
                                Announcement
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {new Date(msg.createdAt).toLocaleString()}
                          </div>
                        </div>
                      </div>

                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteGroupMessage(msg)}
                          title="Delete post"
                          className="p-1 text-slate-400 hover:text-red-700 rounded cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    <p className="mt-2.5 text-[13px] text-slate-800 leading-relaxed whitespace-pre-wrap sm:pl-9">
                      {msg.body}
                    </p>
                  </div>
                );
              })
            )}
          </div>

          {/* Group Message Composer */}
          <form
            onSubmit={handlePostGroupMessage}
            className="px-4 sm:px-6 py-3 sm:py-3.5 bg-white border-t border-slate-200 shrink-0 space-y-2"
          >
            <div className="flex items-end gap-2.5">
              <textarea
                rows={2}
                maxLength={4000}
                value={groupDraft}
                onChange={(e) => setGroupDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handlePostGroupMessage(e);
                  }
                }}
                placeholder={
                  activeGroup.isAllMembers
                    ? 'Write a message or announcement to all members...'
                    : `Message ${activeGroup.name}...`
                }
                className="flex-1 px-3 py-2 text-xs leading-relaxed bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:bg-white focus:outline-none focus:border-blue-900 resize-none"
              />
              <button
                type="submit"
                disabled={postingGroupMsg || !groupDraft.trim()}
                className="h-9 px-4 rounded-lg bg-blue-900 hover:bg-blue-800 disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                {postingGroupMsg ? 'Posting...' : 'Post'}
              </button>
            </div>
            {canPostAnnouncement && (
              <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={postAsAnnouncement}
                  onChange={(e) => setPostAsAnnouncement(e.target.checked)}
                  className="rounded border-slate-300 text-amber-700"
                />
                <span>Highlight as Announcement</span>
              </label>
            )}
          </form>
        </div>
      ) : (
        /* Direct Messages Inbox / Sent / Compose */
        <>
          <section
            className={`${
              showComposeDm || (mobileDmView === 'detail' && activeDm)
                ? 'hidden md:flex'
                : 'flex w-full'
            } md:w-80 lg:w-96 shrink-0 border-r border-slate-200 bg-white flex-col min-h-0`}
          >
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={() => setMobileShowNav(true)}
                  className="lg:hidden inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md shrink-0 cursor-pointer"
                  aria-label="Open boards and inbox menu"
                >
                  <Menu className="w-3.5 h-3.5" />
                </button>
                <div>
                  <h2 className="text-[15px] font-semibold text-slate-900">
                    {paneMode === 'inbox' ? 'Inbox' : 'Sent Messages'}
                  </h2>
                  <p className="text-[12px] text-slate-500">
                    {visibleDms.length} message{visibleDms.length === 1 ? '' : 's'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {dmFeedback && (
                  <span className="text-[11px] text-emerald-700 font-medium flex items-center gap-1">
                    <Check className="w-3.5 h-3.5" />
                    {dmFeedback}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setShowComposeDm(true);
                    setMobileDmView('detail');
                    setDmError('');
                  }}
                  className="md:hidden px-2.5 py-1 text-xs font-medium text-white bg-blue-900 rounded-md cursor-pointer"
                >
                  Compose
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {visibleDms.length === 0 ? (
                <div className="p-8 text-center text-[13px] text-slate-500">
                  {paneMode === 'inbox'
                    ? 'Your inbox is empty. Direct messages from colleagues will appear here.'
                    : 'No sent messages yet.'}
                </div>
              ) : (
                visibleDms.map((msg) => {
                  const isSelected = activeDm?.id === msg.id;
                  const isUnreadInbox = paneMode === 'inbox' && !msg.isRead;
                  const peerName =
                    paneMode === 'inbox' ? msg.senderDisplayName : msg.recipientDisplayName;
                  const peerHandle =
                    paneMode === 'inbox' ? msg.senderUsername : msg.recipientUsername;
                  const peerAvatar =
                    paneMode === 'inbox' ? msg.senderAvatarId : msg.recipientAvatarId;

                  return (
                    <button
                      key={msg.id}
                      type="button"
                      onClick={() => void handleSelectDm(msg)}
                      className={`w-full text-left px-3.5 py-3 transition-colors flex items-start gap-2.5 cursor-pointer ${
                        isSelected
                          ? 'bg-slate-100'
                          : isUnreadInbox
                            ? 'bg-sky-50/50 hover:bg-sky-50'
                            : 'hover:bg-slate-50'
                      }`}
                    >
                      <AcademicAvatar avatarId={peerAvatar} size="sm" className="mt-0.5" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`text-[12.5px] truncate ${
                              isUnreadInbox
                                ? 'font-bold text-slate-950'
                                : 'font-medium text-slate-800'
                            }`}
                          >
                            {paneMode === 'sent' ? 'To: ' : ''}
                            {peerName}
                          </span>
                          <span className="text-[11px] text-slate-400 shrink-0 tabular-nums">
                            {new Date(msg.createdAt).toLocaleDateString()}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 truncate">
                          @{peerHandle}
                        </div>
                        <div
                          className={`text-[12.5px] truncate mt-0.5 ${
                            isUnreadInbox ? 'font-semibold text-slate-900' : 'text-slate-700'
                          }`}
                        >
                          {msg.subject || '(No subject)'}
                        </div>
                        <p className="text-[11.5px] text-slate-500 truncate mt-0.5">{msg.body}</p>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </section>

          <main
            className={`${
              showComposeDm || (mobileDmView === 'detail' && activeDm)
                ? 'flex'
                : 'hidden md:flex'
            } flex-1 min-w-0 min-h-0 flex-col bg-slate-50 overflow-y-auto p-4 sm:p-6`}
          >
            {showComposeDm ? (
              <form
                onSubmit={handleSendDm}
                className="max-w-2xl w-full mx-auto bg-white border border-slate-200 rounded-md p-4 sm:p-5 space-y-4 shadow-sm"
              >
                <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setShowComposeDm(false);
                        setMobileDmView('list');
                      }}
                      className="md:hidden inline-flex items-center gap-1 text-xs font-medium text-blue-900 hover:underline cursor-pointer"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      Back
                    </button>
                    <h3 className="text-[15px] font-semibold text-slate-900">
                      Compose Direct Message
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setShowComposeDm(false);
                      setMobileDmView('list');
                    }}
                    className="text-slate-400 hover:text-slate-700 p-1 rounded cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {dmError && (
                  <div className="text-[12px] text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2">
                    {dmError}
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                    Recipients (@username)
                  </label>
                  <div className="flex flex-wrap items-center gap-1.5 p-2 border border-slate-300 rounded bg-white">
                    {recipients.map((handle) => (
                      <span
                        key={handle}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 border border-slate-300 text-[12px] font-mono text-slate-800"
                      >
                        @{handle}
                        <button
                          type="button"
                          onClick={() =>
                            setRecipients((prev) => prev.filter((item) => item !== handle))
                          }
                          className="text-slate-400 hover:text-slate-700 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                    <input
                      type="text"
                      value={handleInput}
                      onChange={(e) => setHandleInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ',' || e.key === ' ') {
                          if (handleInput.trim()) {
                            e.preventDefault();
                            addRecipientHandle(handleInput);
                          }
                        }
                      }}
                      placeholder="Type @username and press Enter..."
                      className="flex-1 min-w-[180px] text-[13px] focus:outline-none"
                    />
                  </div>

                  {matchingSuggestions.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {matchingSuggestions.slice(0, 8).map((u) => (
                        <button
                          key={u.id}
                          type="button"
                          onClick={() => addRecipientHandle(u.username)}
                          className="inline-flex items-center gap-1.5 px-2 py-1 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11.5px] text-slate-700 cursor-pointer"
                        >
                          <UserPlus className="w-3 h-3 text-slate-400" />
                          <span>{u.displayName}</span>
                          <span className="font-mono text-slate-500">@{u.username}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                    Subject
                  </label>
                  <input
                    type="text"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    maxLength={160}
                    placeholder="Optional subject..."
                    className="w-full h-9 px-3 text-[13px] border border-slate-300 rounded focus:outline-none focus:border-blue-900"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                    Message
                  </label>
                  <textarea
                    value={body}
                    onChange={(e) => setBody(e.target.value)}
                    rows={7}
                    maxLength={4000}
                    placeholder="Write a note to your lab colleagues..."
                    className="w-full p-3 text-[13px] border border-slate-300 rounded focus:outline-none focus:border-blue-900"
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => setShowComposeDm(false)}
                    className="h-9 px-3.5 rounded border border-slate-300 text-[13px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={sendingDm}
                    className="h-9 px-4 rounded bg-blue-900 text-white text-[13px] font-medium hover:bg-blue-800 flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {sendingDm ? 'Sending...' : 'Send Message'}
                  </button>
                </div>
              </form>
            ) : activeDm ? (
              <div className="max-w-2xl w-full mx-auto bg-white border border-slate-200 rounded-md p-4 sm:p-6 shadow-sm space-y-4">
                <div className="md:hidden pb-2 border-b border-slate-100">
                  <button
                    type="button"
                    onClick={() => setMobileDmView('list')}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-900 hover:underline cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Back to {paneMode === 'inbox' ? 'Inbox' : 'Sent Messages'}
                  </button>
                </div>
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
                  <div className="flex items-start gap-3">
                    <AcademicAvatar
                      avatarId={
                        paneMode === 'inbox'
                          ? activeDm.senderAvatarId
                          : activeDm.recipientAvatarId
                      }
                      size="md"
                    />
                    <div>
                      <h3 className="text-[16px] font-semibold text-slate-950">
                        {activeDm.subject || '(No subject)'}
                      </h3>
                      <div className="text-[12.5px] text-slate-600 mt-0.5">
                        From{' '}
                        <span className="font-medium text-slate-900">
                          {activeDm.senderDisplayName}
                        </span>{' '}
                        <span className="font-mono text-slate-500">
                          @{activeDm.senderUsername}
                        </span>{' '}
                        to{' '}
                        <span className="font-medium text-slate-900">
                          {activeDm.recipientDisplayName}
                        </span>{' '}
                        <span className="font-mono text-slate-500">
                          @{activeDm.recipientUsername}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400 mt-1">
                        {new Date(activeDm.createdAt).toLocaleString()}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleReplyDm(activeDm)}
                      className="h-8 px-2.5 rounded border border-slate-300 text-[12px] font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
                    >
                      <Reply className="w-3.5 h-3.5" />
                      Reply
                    </button>
                    {paneMode === 'inbox' && (
                      <button
                        type="button"
                        onClick={() => void handleToggleDmRead(activeDm)}
                        className="h-8 px-2.5 rounded border border-slate-300 text-[12px] font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
                      >
                        {activeDm.isRead ? (
                          <>
                            <Mail className="w-3.5 h-3.5" />
                            Mark Unread
                          </>
                        ) : (
                          <>
                            <MailOpen className="w-3.5 h-3.5" />
                            Mark Read
                          </>
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleDeleteDm(activeDm)}
                      className="h-8 px-2.5 rounded border border-red-200 text-[12px] font-medium text-red-700 hover:bg-red-50 flex items-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete
                    </button>
                  </div>
                </div>

                <div className="text-[13.5px] text-slate-800 leading-relaxed whitespace-pre-wrap">
                  {activeDm.body}
                </div>
              </div>
            ) : (
              <div className="max-w-md mx-auto my-auto text-center text-slate-500 space-y-2">
                <Mail className="w-8 h-8 mx-auto text-slate-300" />
                <p className="text-[14px] font-medium text-slate-700">Select a message to read</p>
                <p className="text-[12.5px]">
                  Send direct notes to one or more lab members using their @username.
                </p>
              </div>
            )}
          </main>
        </>
      )}

      {/* Reading Now Paper Picker Modal */}
      {readingNowModalOpen && activeGroup && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-xl max-h-[92dvh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900">
                  Set &ldquo;Reading Now&rdquo; Paper · {activeGroup.name}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {activeGroup.isAllMembers
                    ? 'The selected paper is automatically shared with all workspace members.'
                    : `The selected paper is shared only with members of ${activeGroup.name}.`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReadingNowModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 flex-1 min-h-0 flex flex-col">
              <div className="relative shrink-0">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={readingNowSearch}
                  onChange={(e) => setReadingNowSearch(e.target.value)}
                  placeholder="Filter accessible papers by title, author, year, or journal..."
                  className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:border-blue-900"
                />
              </div>

              <div className="flex-1 min-h-[180px] overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
                {filteredPickerPapers.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    No matching papers in your accessible library.
                  </div>
                ) : (
                  filteredPickerPapers.map((p) => {
                    const selected = readingNowSelectedPaperId === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setReadingNowSelectedPaperId(p.id)}
                        className={`w-full text-left px-3.5 py-2.5 flex items-start justify-between gap-3 transition-colors cursor-pointer ${
                          selected ? 'bg-blue-50' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 truncate">
                            {p.title}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                            {formatAuthorsSummary(p.authors)} ·{' '}
                            <span className="font-mono">{p.year || 'n.d.'}</span> · Owner @
                            {p.ownerUsername}
                          </div>
                        </div>
                        {selected && <Check className="w-4 h-4 text-blue-900 shrink-0 mt-0.5" />}
                      </button>
                    );
                  })
                )}
              </div>

              <div className="shrink-0">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Reading Prompt / Curator Note (optional)
                </label>
                <input
                  type="text"
                  maxLength={240}
                  value={readingNowNoteDraft}
                  onChange={(e) => setReadingNowNoteDraft(e.target.value)}
                  placeholder="e.g. Focus on Section 3 evaluation methodology for Friday journal club"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-900"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
              {activeGroup.readingNow ? (
                <button
                  type="button"
                  disabled={savingReadingNow}
                  onClick={() => void handleSaveReadingNow(null)}
                  className="px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 rounded-md cursor-pointer"
                >
                  Clear Current Paper
                </button>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={savingReadingNow}
                  onClick={() => setReadingNowModalOpen(false)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-200 rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={savingReadingNow || !readingNowSelectedPaperId}
                  onClick={() => void handleSaveReadingNow()}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-lg cursor-pointer"
                >
                  {savingReadingNow ? 'Saving...' : 'Share as Reading Now'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Create / Edit Group Modal */}
      {groupModalMode && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleSaveGroupModal}
            className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-lg max-h-[92dvh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-slate-900">
                {groupModalMode === 'create'
                  ? 'Create Reading Group Chat'
                  : `Manage ${activeGroup?.name || 'Group'}`}
              </h3>
              <button
                type="button"
                disabled={savingGroup}
                onClick={() => setGroupModalMode(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto flex-1">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Group Name
                </label>
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={groupNameDraft}
                  onChange={(e) => setGroupNameDraft(e.target.value)}
                  placeholder="e.g. Bioinformatics Reading Club"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-900"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Description (optional)
                </label>
                <input
                  type="text"
                  maxLength={240}
                  value={groupDescDraft}
                  onChange={(e) => setGroupDescDraft(e.target.value)}
                  placeholder="Weekly discussions on computational methods"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-900"
                />
              </div>

              {!(groupModalMode === 'edit' && activeGroup?.isAllMembers) && (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-medium text-slate-700">
                      Group Members ({groupMemberIds.length + 1} including you)
                    </label>
                    <input
                      type="search"
                      value={groupMemberSearch}
                      onChange={(e) => setGroupMemberSearch(e.target.value)}
                      placeholder="Filter @username..."
                      className="px-2.5 py-1 text-[11px] bg-slate-50 border border-slate-200 rounded focus:bg-white focus:outline-none focus:border-blue-900"
                    />
                  </div>
                  <div className="max-h-44 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
                    {filteredDirectoryForGroup.length === 0 ? (
                      <div className="p-3 text-xs text-slate-500 text-center">
                        No other active users match your filter.
                      </div>
                    ) : (
                      filteredDirectoryForGroup.map((u) => {
                        const checked = groupMemberIds.includes(u.id);
                        return (
                          <label
                            key={u.id}
                            className="flex items-center justify-between px-3 py-2 hover:bg-slate-50 cursor-pointer"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <AcademicAvatar avatarId={u.avatarId} size="xs" />
                              <span className="text-xs font-medium text-slate-800 truncate">
                                {u.displayName}
                              </span>
                              <span className="text-[11px] font-mono text-slate-500">
                                @{u.username}
                              </span>
                            </div>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setGroupMemberIds((prev) =>
                                  prev.includes(u.id)
                                    ? prev.filter((id) => id !== u.id)
                                    : [...prev, u.id]
                                )
                              }
                              className="rounded border-slate-300 text-blue-900"
                            />
                          </label>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              {groupModalMode === 'create' && papers.length > 0 && (
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2.5">
                  <div className="text-xs font-semibold text-slate-800">
                    Optional: Share a &ldquo;Reading Now&rdquo; Paper with This Group
                  </div>
                  <select
                    value={groupInitialPaperId}
                    onChange={(e) => setGroupInitialPaperId(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900"
                  >
                    <option value="">None (set later)</option>
                    {papers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title} ({p.year || 'n.d.'})
                      </option>
                    ))}
                  </select>
                  {groupInitialPaperId && (
                    <input
                      type="text"
                      maxLength={240}
                      value={groupInitialNote}
                      onChange={(e) => setGroupInitialNote(e.target.value)}
                      placeholder="Optional note about this paper..."
                      className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                    />
                  )}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={savingGroup}
                onClick={() => setGroupModalMode(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-200 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingGroup || !groupNameDraft.trim()}
                className="px-4 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-lg cursor-pointer"
              >
                {savingGroup
                  ? 'Saving...'
                  : groupModalMode === 'create'
                    ? 'Create Group'
                    : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmDeleteGroup)}
        title="Delete Group Board"
        description={`Delete "${confirmDeleteGroup?.name || ''}" and all of its messages? Papers themselves remain in their owners' libraries, though group-only Reading Now sharing will end.`}
        confirmLabel="Delete Group"
        busy={deletingGroup}
        onCancel={() => setConfirmDeleteGroup(null)}
        onConfirm={() => void handleConfirmDeleteGroup()}
      />
    </div>
  );
};
