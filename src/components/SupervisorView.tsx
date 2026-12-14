import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookCheck,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Edit3,
  GraduationCap,
  KeyRound,
  Lock,
  Plus,
  Search,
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
  AcademicDegree,
  SupervisorMilestone,
  SupervisorMilestoneCategory,
  SupervisorOverviewResponse,
  SupervisorStudentRecord,
  UserPublic,
} from '../types/folio.ts';

interface SupervisorViewProps {
  currentUser: UserPublic;
  onOpenPaperById: (paperId: string) => void;
  onNotify: (msg: string) => void;
}

const DEGREE_OPTIONS: AcademicDegree[] = ['Honours', 'Masters', 'Doctorate', 'Postdoc'];

const MILESTONE_CATEGORIES: Array<{ value: SupervisorMilestoneCategory; label: string }> = [
  { value: 'chapter', label: 'Chapter' },
  { value: 'meeting', label: 'Meeting' },
  { value: 'reading', label: 'Reading' },
  { value: 'submission', label: 'Submission' },
  { value: 'report', label: 'Report' },
  { value: 'other', label: 'Other' },
];

function getTodayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function getCategoryLabel(category: SupervisorMilestoneCategory): string {
  return MILESTONE_CATEGORIES.find((c) => c.value === category)?.label || category;
}

export const SupervisorView: React.FC<SupervisorViewProps> = ({
  currentUser,
  onOpenPaperById,
  onNotify,
}) => {
  const [overview, setOverview] = useState<SupervisorOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [teamFilter, setTeamFilter] = useState<'mine' | 'all'>('mine');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(null);

  // Selected student editable supervision form
  const [degreeDraft, setDegreeDraft] = useState<AcademicDegree>('Doctorate');
  const [startDraft, setStartDraft] = useState('');
  const [completionDraft, setCompletionDraft] = useState('');
  const [primarySupDraft, setPrimarySupDraft] = useState('');
  const [coSupDrafts, setCoSupDrafts] = useState<string[]>([]);
  const [notesDraft, setNotesDraft] = useState('');
  const [savingStudent, setSavingStudent] = useState(false);

  // Assign paper state
  const [assignPaperId, setAssignPaperId] = useState('');
  const [assignNote, setAssignNote] = useState('');
  const [assigningPaper, setAssigningPaper] = useState(false);

  // Milestone create/edit state
  const [showAddMilestone, setShowAddMilestone] = useState(false);
  const [msTitle, setMsTitle] = useState('');
  const [msCategory, setMsCategory] = useState<SupervisorMilestoneCategory>('meeting');
  const [msDueDate, setMsDueDate] = useState(getTodayIso());
  const [msDueTime, setMsDueTime] = useState('');
  const [msLinkedPaperId, setMsLinkedPaperId] = useState('');
  const [msNotes, setMsNotes] = useState('');
  const [savingMilestone, setSavingMilestone] = useState(false);

  const [editingMilestoneId, setEditingMilestoneId] = useState<string | null>(null);
  const [editMsTitle, setEditMsTitle] = useState('');
  const [editMsCategory, setEditMsCategory] = useState<SupervisorMilestoneCategory>('meeting');
  const [editMsDueDate, setEditMsDueDate] = useState('');
  const [editMsDueTime, setEditMsDueTime] = useState('');
  const [editMsLinkedPaperId, setEditMsLinkedPaperId] = useState('');
  const [editMsNotes, setEditMsNotes] = useState('');

  const [confirmDeleteMilestone, setConfirmDeleteMilestone] = useState<SupervisorMilestone | null>(
    null
  );
  const [deletingMilestone, setDeletingMilestone] = useState(false);

  // Add student modal state
  const [showAddStudent, setShowAddStudent] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newDegree, setNewDegree] = useState<AcademicDegree>('Doctorate');
  const [newStartDate, setNewStartDate] = useState('');
  const [newCompletionDate, setNewCompletionDate] = useState('');
  const [newPrimarySupId, setNewPrimarySupId] = useState(currentUser.id);
  const [newCoSupIds, setNewCoSupIds] = useState<string[]>([]);
  const [creatingStudent, setCreatingStudent] = useState(false);
  const [createStudentError, setCreateStudentError] = useState('');
  const [createdRecoveryInfo, setCreatedRecoveryInfo] = useState<{
    username: string;
    displayName: string;
    recoveryKey: string;
  } | null>(null);
  const [copiedRecovery, setCopiedRecovery] = useState(false);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.getSupervisorOverview();
      setOverview(data);
      setSelectedStudentId((prev) => {
        if (prev && data.students.some((s) => s.studentId === prev)) return prev;
        const firstMine = data.students.find((s) => s.myRelationship !== null);
        return firstMine?.studentId || data.students[0]?.studentId || null;
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load supervisor overview');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const filteredStudents = useMemo(() => {
    if (!overview) return [];
    const q = searchQuery.trim().toLowerCase();
    return overview.students.filter((s) => {
      if (teamFilter === 'mine' && s.myRelationship === null) return false;
      if (!q) return true;
      return (
        s.displayName.toLowerCase().includes(q) ||
        s.username.toLowerCase().includes(q) ||
        s.degree.toLowerCase().includes(q)
      );
    });
  }, [overview, teamFilter, searchQuery]);

  const selectedStudent: SupervisorStudentRecord | null = useMemo(() => {
    if (!overview) return null;
    return (
      overview.students.find((s) => s.studentId === selectedStudentId) ||
      filteredStudents[0] ||
      null
    );
  }, [overview, selectedStudentId, filteredStudents]);

  // Sync edit fields whenever selected student changes
  useEffect(() => {
    if (!selectedStudent) return;
    setDegreeDraft(selectedStudent.degree);
    setStartDraft(selectedStudent.expectedStartDate || '');
    setCompletionDraft(selectedStudent.expectedCompletionDate || '');
    setPrimarySupDraft(selectedStudent.primarySupervisor?.userId || '');
    setCoSupDrafts(selectedStudent.coSupervisors.map((c) => c.userId));
    setNotesDraft(selectedStudent.notes || '');
    setEditingMilestoneId(null);
    setShowAddMilestone(false);
  }, [selectedStudent]);

  const canManageSelected = useMemo(() => {
    if (!selectedStudent) return false;
    if (currentUser.role === 'admin') return true;
    return selectedStudent.myRelationship !== null;
  }, [selectedStudent, currentUser.role]);

  const availableAssignPapers = useMemo(() => {
    if (!overview || !selectedStudent) return [];
    const alreadyIds = new Set(selectedStudent.assignedPapers.map((ap) => ap.paperId));
    return overview.assignablePapers.filter((p) => !alreadyIds.has(p.id));
  }, [overview, selectedStudent]);

  const todayIso = getTodayIso();

  async function handleSaveStudentDetails(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedStudent) return;
    setSavingStudent(true);
    try {
      const cleanedCoSups = coSupDrafts.filter((id) => id && id !== primarySupDraft);
      await api.updateSupervisorStudent(selectedStudent.studentId, {
        degree: degreeDraft,
        expectedStartDate: startDraft,
        expectedCompletionDate: completionDraft,
        notes: notesDraft,
        primarySupervisorId: primarySupDraft || null,
        coSupervisorIds: cleanedCoSups,
      });
      await loadOverview();
      onNotify(`Saved supervision details for ${selectedStudent.displayName}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update student');
    } finally {
      setSavingStudent(false);
    }
  }

  async function handleAssignPaper(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedStudent || !assignPaperId) return;
    setAssigningPaper(true);
    try {
      await api.assignPaperToStudent(selectedStudent.studentId, {
        paperId: assignPaperId,
        note: assignNote.trim() || undefined,
      });
      setAssignPaperId('');
      setAssignNote('');
      await loadOverview();
      onNotify(`Assigned & shared paper with ${selectedStudent.displayName}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not assign paper');
    } finally {
      setAssigningPaper(false);
    }
  }

  async function handleUnassignPaper(paperId: string) {
    if (!selectedStudent) return;
    try {
      await api.unassignPaperFromStudent(selectedStudent.studentId, paperId);
      await loadOverview();
      onNotify('Paper unassigned');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not unassign paper');
    }
  }

  async function handleCreateMilestone(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedStudent || !msTitle.trim() || !msDueDate) return;
    setSavingMilestone(true);
    try {
      await api.createSupervisorMilestone({
        studentUserId: selectedStudent.studentId,
        title: msTitle.trim(),
        category: msCategory,
        dueDate: msDueDate,
        dueTime: msDueTime.trim(),
        notes: msNotes.trim(),
        linkedPaperId: msLinkedPaperId || null,
      });
      setMsTitle('');
      setMsDueTime('');
      setMsNotes('');
      setMsLinkedPaperId('');
      setShowAddMilestone(false);
      await loadOverview();
      onNotify(`Shared deadline with ${selectedStudent.displayName}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create deadline');
    } finally {
      setSavingMilestone(false);
    }
  }

  function startEditMilestone(m: SupervisorMilestone) {
    setEditingMilestoneId(m.id);
    setEditMsTitle(m.title);
    setEditMsCategory(m.category);
    setEditMsDueDate(m.dueDate);
    setEditMsDueTime(m.dueTime || '');
    setEditMsLinkedPaperId(m.linkedPaperId || '');
    setEditMsNotes(m.notes || '');
  }

  async function handleSaveMilestoneEdit(m: SupervisorMilestone) {
    if (!editMsTitle.trim() || !editMsDueDate) return;
    setSavingMilestone(true);
    try {
      await api.updateSupervisorMilestone(m.id, {
        title: editMsTitle.trim(),
        category: editMsCategory,
        dueDate: editMsDueDate,
        dueTime: editMsDueTime.trim(),
        notes: editMsNotes.trim(),
        linkedPaperId: editMsLinkedPaperId || null,
      });
      setEditingMilestoneId(null);
      await loadOverview();
      onNotify('Updated shared deadline');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update deadline');
    } finally {
      setSavingMilestone(false);
    }
  }

  async function handleToggleMilestoneStatus(m: SupervisorMilestone) {
    const nextStatus = m.status === 'completed' ? 'pending' : 'completed';
    try {
      await api.updateSupervisorMilestone(m.id, { status: nextStatus });
      await loadOverview();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update deadline status');
    }
  }

  async function handleConfirmDeleteMilestone() {
    if (!confirmDeleteMilestone) return;
    setDeletingMilestone(true);
    try {
      await api.deleteSupervisorMilestone(confirmDeleteMilestone.id);
      setConfirmDeleteMilestone(null);
      await loadOverview();
      onNotify('Deadline removed');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not remove deadline');
    } finally {
      setDeletingMilestone(false);
    }
  }

  function openCreateStudentModal() {
    setShowAddStudent(true);
    setNewUsername('');
    setNewDisplayName('');
    setNewEmail('');
    setNewPassword('');
    setNewDegree('Doctorate');
    setNewStartDate('');
    setNewCompletionDate('');
    setNewPrimarySupId(currentUser.id);
    setNewCoSupIds([]);
    setCreateStudentError('');
    setCreatedRecoveryInfo(null);
    setCopiedRecovery(false);
  }

  async function handleCreateStudent(e: React.FormEvent) {
    e.preventDefault();
    if (!newUsername.trim() || !newDisplayName.trim() || newPassword.length < 8) {
      setCreateStudentError('Username, full name, and a password of at least 8 characters are required.');
      return;
    }
    setCreatingStudent(true);
    setCreateStudentError('');
    try {
      const res = await api.createSupervisorStudent({
        username: newUsername.trim(),
        displayName: newDisplayName.trim(),
        email: newEmail.trim() || undefined,
        password: newPassword,
        degree: newDegree,
        expectedStartDate: newStartDate || undefined,
        expectedCompletionDate: newCompletionDate || undefined,
        primarySupervisorId: newPrimarySupId || null,
        coSupervisorIds: newCoSupIds.filter((id) => id !== newPrimarySupId),
      });
      setCreatedRecoveryInfo({
        username: res.student.username,
        displayName: res.student.displayName,
        recoveryKey: res.recoveryKey,
      });
      await loadOverview();
      setSelectedStudentId(res.student.studentId);
      onNotify(`Added student @${res.student.username}`);
    } catch (err) {
      setCreateStudentError(err instanceof Error ? err.message : 'Failed to create student');
    } finally {
      setCreatingStudent(false);
    }
  }

  async function handleCopyRecoveryKey() {
    if (!createdRecoveryInfo) return;
    try {
      await navigator.clipboard.writeText(createdRecoveryInfo.recoveryKey);
      setCopiedRecovery(true);
      setTimeout(() => setCopiedRecovery(false), 2000);
    } catch {
      onNotify('Clipboard copy blocked by browser');
    }
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-slate-50 overflow-hidden">
      {/* Top Overview Strip */}
      {overview && (
        <div className="px-6 py-3 bg-white border-b border-slate-200 grid grid-cols-2 lg:grid-cols-4 gap-4 shrink-0">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              My Supervision Team
            </div>
            <div className="text-lg font-semibold text-slate-900 font-mono tabular-nums mt-0.5">
              {overview.summary.supervisedCount}
              <span className="text-xs font-sans font-normal text-slate-500 ml-1.5">
                student{overview.summary.supervisedCount === 1 ? '' : 's'}
              </span>
            </div>
          </div>

          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Total Cohort
            </div>
            <div className="text-lg font-semibold text-slate-900 font-mono tabular-nums mt-0.5">
              {overview.summary.totalStudents}
            </div>
          </div>

          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Assigned Readings Completed
            </div>
            <div className="text-lg font-semibold text-slate-900 font-mono tabular-nums mt-0.5">
              {overview.summary.completedAssignedPapers} / {overview.summary.totalAssignedPapers}
            </div>
          </div>

          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Shared Deadlines &amp; Dates
            </div>
            <div className="text-sm font-medium text-slate-800 mt-1 flex items-center gap-3 tabular-nums">
              <span>{overview.summary.upcomingMilestonesCount} upcoming</span>
              {overview.summary.overdueMilestonesCount > 0 && (
                <span className="text-red-700 font-semibold">
                  {overview.summary.overdueMilestonesCount} overdue
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Main Split Workspace */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left Directory */}
        <aside className="w-80 shrink-0 border-r border-slate-200 bg-white flex flex-col min-h-0">
          <div className="p-3.5 border-b border-slate-200 space-y-2.5 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                <GraduationCap className="w-4 h-4 text-blue-900" />
                Research Students
              </h2>
              <button
                type="button"
                onClick={openCreateStudentModal}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-md cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" />
                Add Student
              </button>
            </div>

            <div className="grid grid-cols-2 rounded-lg border border-slate-200 bg-slate-50 p-0.5">
              <button
                type="button"
                onClick={() => setTeamFilter('mine')}
                className={`py-1 text-xs font-medium rounded-md cursor-pointer ${
                  teamFilter === 'mine'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                My Team
              </button>
              <button
                type="button"
                onClick={() => setTeamFilter('all')}
                className={`py-1 text-xs font-medium rounded-md cursor-pointer ${
                  teamFilter === 'all'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All Students
              </button>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search students or degree..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-900"
              />
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100">
            {loading && !overview ? (
              <div className="p-6 text-center text-xs text-slate-500">Loading students...</div>
            ) : filteredStudents.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 space-y-1.5">
                <p className="font-medium text-slate-700">
                  {teamFilter === 'mine'
                    ? 'No students assigned to your team yet'
                    : 'No students found'}
                </p>
                <p>
                  {teamFilter === 'mine'
                    ? 'Add a new student or switch to "All Students" to join a supervision team.'
                    : 'Try clearing your search filter.'}
                </p>
              </div>
            ) : (
              filteredStudents.map((s) => {
                const isSelected = selectedStudent?.studentId === s.studentId;
                const overdueCount = s.milestones.filter(
                  (m) => m.status === 'pending' && m.dueDate < todayIso
                ).length;
                return (
                  <button
                    key={s.studentId}
                    type="button"
                    onClick={() => setSelectedStudentId(s.studentId)}
                    className={`w-full text-left px-3.5 py-3 flex items-start gap-2.5 transition-colors cursor-pointer ${
                      isSelected ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <AcademicAvatar avatarId={s.avatarId} size="sm" className="mt-0.5" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-900 truncate">
                          {s.displayName}
                        </span>
                        <span className="text-[11px] font-medium text-slate-500 shrink-0">
                          {s.degree}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 truncate">
                        @{s.username}
                        {s.myRelationship && (
                          <span className="font-sans text-blue-900 font-medium ml-1.5">
                            · {s.myRelationship === 'primary' ? 'Primary' : 'Co-Supervisor'}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500 tabular-nums">
                        <span>
                          Assigned {s.readingActivity.assignedReadCount}/
                          {s.readingActivity.assignedTotal}
                        </span>
                        {overdueCount > 0 && (
                          <span className="text-red-700 font-semibold">
                            {overdueCount} overdue
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Right Student Workspace */}
        <main className="flex-1 min-w-0 min-h-0 overflow-y-auto p-6">
          {!selectedStudent ? (
            <div className="max-w-md mx-auto py-16 text-center space-y-2">
              <Users className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-sm font-medium text-slate-800">Select or add a student</p>
              <p className="text-xs text-slate-500">
                Manage degree milestones, supervision teams, assigned papers, and shared deadlines.
              </p>
            </div>
          ) : (
            <div className="max-w-4xl mx-auto space-y-6">
              {/* Student Header Card */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3.5 min-w-0">
                  <AcademicAvatar avatarId={selectedStudent.avatarId} size="lg" />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h1 className="font-display text-lg font-semibold text-slate-900 truncate">
                        {selectedStudent.displayName}
                      </h1>
                      <span className="text-xs font-medium text-blue-900 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded">
                        {selectedStudent.degree}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 font-mono mt-0.5">
                      @{selectedStudent.username}
                      {selectedStudent.email ? ` · ${selectedStudent.email}` : ''}
                    </div>
                    <div className="text-xs text-slate-600 mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span>
                        Primary:{' '}
                        <strong className="font-medium text-slate-800">
                          {selectedStudent.primarySupervisor
                            ? `${selectedStudent.primarySupervisor.displayName} (@${selectedStudent.primarySupervisor.username})`
                            : 'Unassigned'}
                        </strong>
                      </span>
                      {selectedStudent.coSupervisors.length > 0 && (
                        <span>
                          Co-supervisors:{' '}
                          {selectedStudent.coSupervisors
                            .map((c) => c.displayName)
                            .join(', ')}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {(selectedStudent.expectedStartDate || selectedStudent.expectedCompletionDate) && (
                  <div className="text-right text-xs text-slate-600 tabular-nums shrink-0">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Degree Timeline
                    </div>
                    <div className="mt-0.5 font-mono">
                      {selectedStudent.expectedStartDate || '—'} →{' '}
                      {selectedStudent.expectedCompletionDate || '—'}
                    </div>
                  </div>
                )}
              </div>

              {!canManageSelected && (
                <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-xs text-amber-900 flex items-center gap-2">
                  <Lock className="w-4 h-4 shrink-0" />
                  <span>
                    You are not currently listed as primary or co-supervisor on {selectedStudent.displayName}&apos;s team. Ask an administrator or their primary supervisor to add you before editing, assigning papers, or setting deadlines.
                  </span>
                </div>
              )}

              {/* Privacy-Safe Reading Activity */}
              <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display text-sm font-semibold text-slate-900">
                    Reading Activity Overview
                  </h2>
                  <span className="text-[11px] text-slate-500 flex items-center gap-1">
                    <Lock className="w-3 h-3" />
                    Privacy-safe summary (unshared library contents remain private)
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="border border-slate-200 rounded-lg p-3 bg-slate-50/70">
                    <div className="text-[11px] text-slate-500">Read This Year</div>
                    <div className="text-xl font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
                      {selectedStudent.readingActivity.papersReadThisYear}
                    </div>
                  </div>
                  <div className="border border-slate-200 rounded-lg p-3 bg-slate-50/70">
                    <div className="text-[11px] text-slate-500">Read All Time</div>
                    <div className="text-xl font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
                      {selectedStudent.readingActivity.papersReadAllTime}
                    </div>
                  </div>
                  <div className="border border-slate-200 rounded-lg p-3 bg-slate-50/70">
                    <div className="text-[11px] text-slate-500">Assigned Readings</div>
                    <div className="text-xl font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
                      {selectedStudent.readingActivity.assignedReadCount} /{' '}
                      {selectedStudent.readingActivity.assignedTotal}
                    </div>
                  </div>
                  <div className="border border-slate-200 rounded-lg p-3 bg-slate-50/70">
                    <div className="text-[11px] text-slate-500">Last Activity</div>
                    <div className="text-xs font-medium text-slate-800 mt-1.5">
                      {selectedStudent.readingActivity.lastReadAt
                        ? new Date(selectedStudent.readingActivity.lastReadAt).toLocaleDateString()
                        : 'No recorded activity'}
                    </div>
                  </div>
                </div>
              </section>

              {/* Supervision & Degree Details Form */}
              <form
                onSubmit={handleSaveStudentDetails}
                className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
              >
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <h2 className="font-display text-sm font-semibold text-slate-900">
                    Degree &amp; Supervision Team
                  </h2>
                  <button
                    type="submit"
                    disabled={!canManageSelected || savingStudent}
                    className="px-3.5 py-1.5 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-md cursor-pointer"
                  >
                    {savingStudent ? 'Saving...' : 'Save Changes'}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                  <div>
                    <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                      Degree
                    </label>
                    <select
                      disabled={!canManageSelected}
                      value={degreeDraft}
                      onChange={(e) => setDegreeDraft(e.target.value as AcademicDegree)}
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md disabled:bg-slate-100"
                    >
                      {DEGREE_OPTIONS.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                      Expected Start Date
                    </label>
                    <input
                      type="date"
                      disabled={!canManageSelected}
                      value={startDraft}
                      onChange={(e) => setStartDraft(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md disabled:bg-slate-100"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                      Expected Completion Date
                    </label>
                    <input
                      type="date"
                      disabled={!canManageSelected}
                      value={completionDraft}
                      onChange={(e) => setCompletionDraft(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md disabled:bg-slate-100"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                      Primary Supervisor
                    </label>
                    <select
                      disabled={!canManageSelected}
                      value={primarySupDraft}
                      onChange={(e) => {
                        const val = e.target.value;
                        setPrimarySupDraft(val);
                        setCoSupDrafts((prev) => prev.filter((id) => id !== val));
                      }}
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md disabled:bg-slate-100"
                    >
                      <option value="">Unassigned</option>
                      {(overview?.allSupervisors || []).map((sup) => (
                        <option key={sup.id} value={sup.id}>
                          {sup.displayName} (@{sup.username})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                      Co-Supervisors
                    </label>
                    <div className="max-h-28 overflow-y-auto border border-slate-200 rounded-md p-2 space-y-1 bg-slate-50">
                      {(overview?.allSupervisors || [])
                        .filter((sup) => sup.id !== primarySupDraft)
                        .map((sup) => {
                          const checked = coSupDrafts.includes(sup.id);
                          return (
                            <label
                              key={sup.id}
                              className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer"
                            >
                              <input
                                type="checkbox"
                                disabled={!canManageSelected}
                                checked={checked}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setCoSupDrafts((prev) => [...prev, sup.id]);
                                  } else {
                                    setCoSupDrafts((prev) => prev.filter((id) => id !== sup.id));
                                  }
                                }}
                                className="rounded border-slate-300"
                              />
                              <span>
                                {sup.displayName}{' '}
                                <span className="font-mono text-slate-500">@{sup.username}</span>
                              </span>
                            </label>
                          );
                        })}
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                    Supervisor Notes (shared context)
                  </label>
                  <textarea
                    rows={2}
                    disabled={!canManageSelected}
                    value={notesDraft}
                    onChange={(e) => setNotesDraft(e.target.value)}
                    placeholder="Thesis topic, committee notes, or research focus..."
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md disabled:bg-slate-100"
                  />
                </div>
              </form>

              {/* Assigned Papers */}
              <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="border-b border-slate-100 pb-3">
                  <h2 className="font-display text-sm font-semibold text-slate-900">
                    Assigned Papers (Shared from Your Library)
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Assigning a paper automatically shares it with {selectedStudent.displayName}&apos;s library and tracks reading completion.
                  </p>
                </div>

                {canManageSelected && (
                  <form onSubmit={handleAssignPaper} className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
                    <select
                      value={assignPaperId}
                      onChange={(e) => setAssignPaperId(e.target.value)}
                      className="md:col-span-6 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                    >
                      <option value="">Select a paper from your library...</option>
                      {availableAssignPapers.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.title} ({p.year || 'n.d.'})
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={assignNote}
                      onChange={(e) => setAssignNote(e.target.value)}
                      placeholder="Reading guidance note (optional)"
                      className="md:col-span-4 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                    />
                    <button
                      type="submit"
                      disabled={!assignPaperId || assigningPaper}
                      className="md:col-span-2 px-3 py-1.5 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-md cursor-pointer"
                    >
                      {assigningPaper ? 'Assigning...' : 'Assign'}
                    </button>
                  </form>
                )}

                {selectedStudent.assignedPapers.length === 0 ? (
                  <p className="text-xs text-slate-500 py-2">No papers assigned yet.</p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {selectedStudent.assignedPapers.map((ap) => (
                      <div
                        key={ap.id}
                        className="py-3 flex flex-wrap items-start justify-between gap-3"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-2">
                            <span
                              className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded ${
                                ap.isRead
                                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                  : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              {ap.isRead ? (
                                <>
                                  <BookCheck className="w-3 h-3" />
                                  Read
                                </>
                              ) : (
                                <>
                                  <BookOpen className="w-3 h-3" />
                                  Unread
                                </>
                              )}
                            </span>
                            <span className="text-xs font-semibold text-slate-900 truncate">
                              {ap.title}
                            </span>
                          </div>
                          <div className="text-[11.5px] text-slate-500">
                            {formatAuthorsSummary(ap.authors)} · {ap.year || 'n.d.'}
                            {ap.venue ? ` · ${ap.venue}` : ''} · Assigned by @
                            {ap.assignedByUsername}
                          </div>
                          {ap.note && (
                            <div className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5">
                              {ap.note}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => onOpenPaperById(ap.paperId)}
                            className="px-2.5 py-1 text-xs font-medium text-blue-900 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md cursor-pointer"
                          >
                            Open PDF
                          </button>
                          {canManageSelected && (
                            <button
                              type="button"
                              onClick={() => void handleUnassignPaper(ap.paperId)}
                              className="p-1.5 text-slate-400 hover:text-red-700 rounded cursor-pointer"
                              title="Unassign paper"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Shared Deadlines & Task Dates */}
              <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
                  <div>
                    <h2 className="font-display text-sm font-semibold text-slate-900">
                      Shared Deadlines &amp; Task Dates
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Chapter deadlines, supervisor meetings, reading targets, and report submissions shared with {selectedStudent.displayName}.
                    </p>
                  </div>
                  {canManageSelected && (
                    <button
                      type="button"
                      onClick={() => setShowAddMilestone((prev) => !prev)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-md cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Deadline
                    </button>
                  )}
                </div>

                {showAddMilestone && canManageSelected && (
                  <form
                    onSubmit={handleCreateMilestone}
                    className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-3"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                          Title
                        </label>
                        <input
                          type="text"
                          required
                          value={msTitle}
                          onChange={(e) => setMsTitle(e.target.value)}
                          placeholder="e.g., Chapter 2 Literature Review Draft"
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                          Category
                        </label>
                        <select
                          value={msCategory}
                          onChange={(e) =>
                            setMsCategory(e.target.value as SupervisorMilestoneCategory)
                          }
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                        >
                          {MILESTONE_CATEGORIES.map((c) => (
                            <option key={c.value} value={c.value}>
                              {c.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                          Due Date
                        </label>
                        <input
                          type="date"
                          required
                          value={msDueDate}
                          onChange={(e) => setMsDueDate(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                          Time (Optional)
                        </label>
                        <input
                          type="time"
                          value={msDueTime}
                          onChange={(e) => setMsDueTime(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                          Linked Paper (Optional)
                        </label>
                        <select
                          value={msLinkedPaperId}
                          onChange={(e) => setMsLinkedPaperId(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                        >
                          <option value="">None</option>
                          {(overview?.assignablePapers || []).map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.title}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                        Notes (Optional)
                      </label>
                      <textarea
                        rows={2}
                        value={msNotes}
                        onChange={(e) => setMsNotes(e.target.value)}
                        placeholder="Preparation instructions, submission link instructions, or agenda..."
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                      />
                    </div>

                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setShowAddMilestone(false)}
                        className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={savingMilestone}
                        className="px-3.5 py-1.5 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-md cursor-pointer"
                      >
                        {savingMilestone ? 'Saving...' : 'Share Deadline'}
                      </button>
                    </div>
                  </form>
                )}

                {selectedStudent.milestones.length === 0 ? (
                  <p className="text-xs text-slate-500 py-2">
                    No shared deadlines or meeting dates scheduled yet.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {selectedStudent.milestones.map((m) => {
                      const isOverdue = m.status === 'pending' && m.dueDate < todayIso;
                      const isEditing = editingMilestoneId === m.id;
                      return (
                        <div
                          key={m.id}
                          className={`border rounded-lg p-3.5 ${
                            m.status === 'completed'
                              ? 'bg-slate-50/70 border-slate-200'
                              : isOverdue
                                ? 'bg-red-50/40 border-red-200'
                                : 'bg-white border-slate-200'
                          }`}
                        >
                          {isEditing ? (
                            <div className="space-y-2.5">
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                <input
                                  type="text"
                                  value={editMsTitle}
                                  onChange={(e) => setEditMsTitle(e.target.value)}
                                  className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                                />
                                <select
                                  value={editMsCategory}
                                  onChange={(e) =>
                                    setEditMsCategory(e.target.value as SupervisorMilestoneCategory)
                                  }
                                  className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                                >
                                  {MILESTONE_CATEGORIES.map((c) => (
                                    <option key={c.value} value={c.value}>
                                      {c.label}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                                <input
                                  type="date"
                                  value={editMsDueDate}
                                  onChange={(e) => setEditMsDueDate(e.target.value)}
                                  className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                                />
                                <input
                                  type="time"
                                  value={editMsDueTime}
                                  onChange={(e) => setEditMsDueTime(e.target.value)}
                                  className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                                />
                                <select
                                  value={editMsLinkedPaperId}
                                  onChange={(e) => setEditMsLinkedPaperId(e.target.value)}
                                  className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                                >
                                  <option value="">No linked paper</option>
                                  {(overview?.assignablePapers || []).map((p) => (
                                    <option key={p.id} value={p.id}>
                                      {p.title}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <textarea
                                rows={2}
                                value={editMsNotes}
                                onChange={(e) => setEditMsNotes(e.target.value)}
                                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                              />
                              <div className="flex justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => setEditingMilestoneId(null)}
                                  className="px-2.5 py-1 text-xs border border-slate-300 bg-white rounded cursor-pointer"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  disabled={savingMilestone}
                                  onClick={() => void handleSaveMilestoneEdit(m)}
                                  className="px-3 py-1 text-xs font-medium text-white bg-blue-900 rounded cursor-pointer"
                                >
                                  Save
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex flex-wrap items-start justify-between gap-3">
                              <div className="min-w-0 flex-1 space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-[11px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                                    {getCategoryLabel(m.category)}
                                  </span>
                                  <span
                                    className={`text-xs font-semibold ${
                                      m.status === 'completed'
                                        ? 'line-through text-slate-500'
                                        : 'text-slate-900'
                                    }`}
                                  >
                                    {m.title}
                                  </span>
                                  {isOverdue && (
                                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-700">
                                      <AlertTriangle className="w-3 h-3" />
                                      Overdue
                                    </span>
                                  )}
                                  {m.status === 'completed' && (
                                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                                      <CheckCircle2 className="w-3 h-3" />
                                      Completed
                                    </span>
                                  )}
                                </div>

                                <div className="text-[11.5px] text-slate-500 flex flex-wrap items-center gap-x-3 gap-y-0.5 tabular-nums">
                                  <span className="inline-flex items-center gap-1 font-mono text-slate-700">
                                    <Calendar className="w-3 h-3" />
                                    {m.dueDate}
                                  </span>
                                  {m.dueTime && (
                                    <span className="inline-flex items-center gap-1 font-mono text-slate-700">
                                      <Clock className="w-3 h-3" />
                                      {m.dueTime}
                                    </span>
                                  )}
                                  <span>By @{m.supervisorUsername}</span>
                                </div>

                                {m.notes && (
                                  <p className="text-xs text-slate-600 mt-1">{m.notes}</p>
                                )}

                                {m.linkedPaperId && m.linkedPaperTitle && (
                                  <button
                                    type="button"
                                    onClick={() => onOpenPaperById(m.linkedPaperId!)}
                                    className="inline-flex items-center gap-1 text-xs font-medium text-blue-900 hover:underline mt-1 cursor-pointer"
                                  >
                                    <BookOpen className="w-3 h-3" />
                                    {m.linkedPaperTitle}
                                  </button>
                                )}
                              </div>

                              {canManageSelected && (
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => void handleToggleMilestoneStatus(m)}
                                    className={`px-2.5 py-1 text-xs font-medium rounded-md border cursor-pointer ${
                                      m.status === 'completed'
                                        ? 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                                        : 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                                    }`}
                                  >
                                    {m.status === 'completed' ? 'Reopen' : 'Mark Complete'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => startEditMilestone(m)}
                                    title="Edit deadline"
                                    className="p-1.5 text-slate-400 hover:text-slate-800 rounded cursor-pointer"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteMilestone(m)}
                                    title="Delete deadline"
                                    className="p-1.5 text-slate-400 hover:text-red-700 rounded cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          )}
        </main>
      </div>

      {/* Add Student Modal */}
      {showAddStudent && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-slate-900">
                Add Research Student
              </h3>
              <button
                type="button"
                onClick={() => setShowAddStudent(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {createdRecoveryInfo ? (
              <div className="p-5 space-y-4">
                <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3.5 text-xs text-emerald-900 space-y-1">
                  <div className="font-semibold">
                    Student account @{createdRecoveryInfo.username} created
                  </div>
                  <p>
                    Share this one-time recovery key with {createdRecoveryInfo.displayName} so they can reset their password if needed. It will not be shown again.
                  </p>
                </div>

                <div className="bg-slate-50 border border-slate-300 rounded-lg p-3 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <KeyRound className="w-4 h-4 text-slate-500 shrink-0" />
                    <code className="font-mono text-xs text-slate-900 break-all">
                      {createdRecoveryInfo.recoveryKey}
                    </code>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopyRecoveryKey()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-100 rounded cursor-pointer shrink-0"
                  >
                    {copiedRecovery ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedRecovery ? 'Copied' : 'Copy'}
                  </button>
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setShowAddStudent(false)}
                    className="px-4 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-lg cursor-pointer"
                  >
                    Done
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleCreateStudent} className="p-5 space-y-3.5">
                {createStudentError && (
                  <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2">
                    {createStudentError}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                      @username
                    </label>
                    <input
                      type="text"
                      required
                      value={newUsername}
                      onChange={(e) => setNewUsername(e.target.value)}
                      placeholder="j.smith"
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                      Full Name
                    </label>
                    <input
                      type="text"
                      required
                      value={newDisplayName}
                      onChange={(e) => setNewDisplayName(e.target.value)}
                      placeholder="Jordan Smith"
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                      Email (Optional)
                    </label>
                    <input
                      type="email"
                      value={newEmail}
                      onChange={(e) => setNewEmail(e.target.value)}
                      placeholder="j.smith@university.edu"
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                      Initial Password
                    </label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="Min 8 characters"
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                      Degree
                    </label>
                    <select
                      value={newDegree}
                      onChange={(e) => setNewDegree(e.target.value as AcademicDegree)}
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                    >
                      {DEGREE_OPTIONS.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                      Start Date
                    </label>
                    <input
                      type="date"
                      value={newStartDate}
                      onChange={(e) => setNewStartDate(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                      Expected Completion
                    </label>
                    <input
                      type="date"
                      value={newCompletionDate}
                      onChange={(e) => setNewCompletionDate(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                      Primary Supervisor
                    </label>
                    <select
                      value={newPrimarySupId}
                      onChange={(e) => {
                        const val = e.target.value;
                        setNewPrimarySupId(val);
                        setNewCoSupIds((prev) => prev.filter((id) => id !== val));
                      }}
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                    >
                      {(overview?.allSupervisors || []).map((sup) => (
                        <option key={sup.id} value={sup.id}>
                          {sup.displayName} (@{sup.username})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                      Co-Supervisors
                    </label>
                    <div className="max-h-24 overflow-y-auto border border-slate-200 rounded-md p-2 space-y-1 bg-slate-50">
                      {(overview?.allSupervisors || [])
                        .filter((sup) => sup.id !== newPrimarySupId)
                        .map((sup) => (
                          <label
                            key={sup.id}
                            className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={newCoSupIds.includes(sup.id)}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setNewCoSupIds((prev) => [...prev, sup.id]);
                                } else {
                                  setNewCoSupIds((prev) => prev.filter((id) => id !== sup.id));
                                }
                              }}
                              className="rounded border-slate-300"
                            />
                            <span>{sup.displayName}</span>
                          </label>
                        ))}
                    </div>
                  </div>
                </div>

                <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => setShowAddStudent(false)}
                    className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={creatingStudent}
                    className="px-4 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-lg cursor-pointer"
                  >
                    {creatingStudent ? 'Creating...' : 'Create Student'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmDeleteMilestone !== null}
        title="Delete Shared Deadline"
        description={`Remove "${confirmDeleteMilestone?.title || ''}" from ${selectedStudent?.displayName || 'this student'}'s schedule?`}
        confirmLabel="Delete"
        busy={deletingMilestone}
        onConfirm={() => void handleConfirmDeleteMilestone()}
        onCancel={() => setConfirmDeleteMilestone(null)}
      />
    </div>
  );
};
