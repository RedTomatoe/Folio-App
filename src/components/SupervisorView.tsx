import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookCheck,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  Circle,
  Clock,
  Copy,
  FileText,
  GraduationCap,
  KeyRound,
  Pencil,
  Plus,
  Search,
  Shield,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { formatAuthorsSummary } from '../lib/citationFormatter.ts';
import { copyTextToClipboard } from '../lib/clipboard.ts';
import type {
  AcademicDegree,
  SupervisorMilestone,
  SupervisorMilestoneCategory,
  SupervisorOverviewResponse,
  SupervisorStudentRecord,
  UserPublic,
} from '../types/folio.ts';
import { AcademicAvatar } from './AcademicAvatar.tsx';

const DEGREES: AcademicDegree[] = ['Honours', 'Masters', 'Doctorate', 'Postdoc'];

const MILESTONE_CATEGORIES: Array<{ value: SupervisorMilestoneCategory; label: string }> = [
  { value: 'chapter', label: 'Chapter' },
  { value: 'meeting', label: 'Meeting' },
  { value: 'reading', label: 'Reading' },
  { value: 'submission', label: 'Submission' },
  { value: 'report', label: 'Report' },
  { value: 'other', label: 'Other' },
];

function formatDateLabel(isoOrDate: string | null | undefined): string {
  if (!isoOrDate) return '—';
  if (/^\d{4}-\d{2}-\d{2}$/.test(isoOrDate)) return isoOrDate;
  const d = new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return isoOrDate;
  return d.toLocaleDateString();
}

function getCategoryLabel(cat: SupervisorMilestoneCategory): string {
  return MILESTONE_CATEGORIES.find((c) => c.value === cat)?.label || 'Task';
}

export const SupervisorView: React.FC<{
  currentUser: UserPublic;
  onOpenPaperById: (paperId: string) => void;
  onNotify: (msg: string) => void;
}> = ({ currentUser, onOpenPaperById, onNotify }) => {
  const [overview, setOverview] = useState<SupervisorOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [rosterScope, setRosterScope] = useState<'team' | 'all'>('team');
  const [rosterSearch, setRosterSearch] = useState('');
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(null);

  // Student Team / Profile Edit form state
  const [editDegree, setEditDegree] = useState<AcademicDegree>('Doctorate');
  const [editStartDate, setEditStartDate] = useState('');
  const [editCompletionDate, setEditCompletionDate] = useState('');
  const [editPrimaryId, setEditPrimaryId] = useState('');
  const [editCoIds, setEditCoIds] = useState<string[]>([]);
  const [editNotes, setEditNotes] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  // Assign Paper form state
  const [assignPaperId, setAssignPaperId] = useState('');
  const [assignNote, setAssignNote] = useState('');
  const [assigningPaper, setAssigningPaper] = useState(false);

  // Create / Edit Milestone form state
  const [msTitle, setMsTitle] = useState('');
  const [msCategory, setMsCategory] = useState<SupervisorMilestoneCategory>('chapter');
  const [msDueDate, setMsDueDate] = useState('');
  const [msDueTime, setMsDueTime] = useState('');
  const [msLinkedPaperId, setMsLinkedPaperId] = useState('');
  const [msNotes, setMsNotes] = useState('');
  const [savingMilestone, setSavingMilestone] = useState(false);
  const [editingMilestoneId, setEditingMilestoneId] = useState<string | null>(null);

  // Add Student Modal state
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newDegree, setNewDegree] = useState<AcademicDegree>('Doctorate');
  const [newStartDate, setNewStartDate] = useState('');
  const [newCompletionDate, setNewCompletionDate] = useState('');
  const [newPrimaryId, setNewPrimaryId] = useState(currentUser.id);
  const [newCoIds, setNewCoIds] = useState<string[]>([]);
  const [creatingStudent, setCreatingStudent] = useState(false);
  const [createdCredentials, setCreatedCredentials] = useState<{
    username: string;
    displayName: string;
    recoveryKey: string;
  } | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.getSupervisorOverview();
      setOverview(data);
      setSelectedStudentId((prev) => {
        if (prev && data.students.some((s) => s.studentId === prev)) {
          return prev;
        }
        const firstTeam = data.students.find((s) => s.myRelationship !== null);
        return firstTeam?.studentId || data.students[0]?.studentId || null;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load supervisor overview');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const filteredStudents = useMemo(() => {
    if (!overview) return [];
    const q = rosterSearch.trim().toLowerCase();
    return overview.students.filter((s) => {
      if (rosterScope === 'team' && s.myRelationship === null) {
        return false;
      }
      if (!q) return true;
      return (
        s.displayName.toLowerCase().includes(q) ||
        s.username.toLowerCase().includes(q) ||
        s.degree.toLowerCase().includes(q)
      );
    });
  }, [overview, rosterScope, rosterSearch]);

  const selectedStudent: SupervisorStudentRecord | null = useMemo(() => {
    if (!overview || !selectedStudentId) return null;
    return overview.students.find((s) => s.studentId === selectedStudentId) || null;
  }, [overview, selectedStudentId]);

  useEffect(() => {
    if (!selectedStudent) return;
    setEditDegree(selectedStudent.degree);
    setEditStartDate(selectedStudent.expectedStartDate || '');
    setEditCompletionDate(selectedStudent.expectedCompletionDate || '');
    setEditPrimaryId(selectedStudent.primarySupervisor?.userId || '');
    setEditCoIds(selectedStudent.coSupervisors.map((c) => c.userId));
    setEditNotes(selectedStudent.notes || '');
    setEditingMilestoneId(null);
    setMsTitle('');
    setMsCategory('chapter');
    setMsDueDate('');
    setMsDueTime('');
    setMsLinkedPaperId('');
    setMsNotes('');
  }, [selectedStudent]);

  useEffect(() => {
    if (overview && !assignPaperId && overview.assignablePapers.length > 0) {
      setAssignPaperId(overview.assignablePapers[0].id);
    }
  }, [overview, assignPaperId]);

  const canManageSelectedStudent = Boolean(
    selectedStudent &&
      (currentUser.role === 'admin' ||
        selectedStudent.myRelationship !== null ||
        !selectedStudent.primarySupervisor)
  );

  const canAssignOrSetDeadlines = Boolean(
    selectedStudent &&
      (currentUser.role === 'admin' || selectedStudent.myRelationship !== null)
  );

  async function handleSaveStudentProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedStudent) return;
    setSavingProfile(true);
    try {
      await api.updateSupervisorStudent(selectedStudent.studentId, {
        degree: editDegree,
        expectedStartDate: editStartDate,
        expectedCompletionDate: editCompletionDate,
        primarySupervisorId: editPrimaryId || null,
        coSupervisorIds: editCoIds.filter((id) => id !== editPrimaryId),
        notes: editNotes,
      });
      await loadOverview();
      onNotify(`Saved supervision profile for ${selectedStudent.displayName}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update student profile');
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleJoinAsPrimary() {
    if (!selectedStudent) return;
    setSavingProfile(true);
    try {
      await api.updateSupervisorStudent(selectedStudent.studentId, {
        primarySupervisorId: currentUser.id,
      });
      await loadOverview();
      onNotify(`Assigned yourself as primary supervisor for ${selectedStudent.displayName}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not join supervision team');
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleAssignPaper(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedStudent || !assignPaperId) return;
    setAssigningPaper(true);
    try {
      await api.assignPaperToStudent(selectedStudent.studentId, assignPaperId, assignNote);
      setAssignNote('');
      await loadOverview();
      onNotify(`Assigned and shared paper with ${selectedStudent.displayName}`);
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
      onNotify('Removed paper assignment');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not unassign paper');
    }
  }

  function startEditMilestone(ms: SupervisorMilestone) {
    setEditingMilestoneId(ms.id);
    setMsTitle(ms.title);
    setMsCategory(ms.category);
    setMsDueDate(ms.dueDate);
    setMsDueTime(ms.dueTime || '');
    setMsLinkedPaperId(ms.linkedPaperId || '');
    setMsNotes(ms.notes || '');
  }

  function resetMilestoneForm() {
    setEditingMilestoneId(null);
    setMsTitle('');
    setMsCategory('chapter');
    setMsDueDate('');
    setMsDueTime('');
    setMsLinkedPaperId('');
    setMsNotes('');
  }

  async function handleSubmitMilestone(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedStudent || !msTitle.trim() || !msDueDate) return;
    setSavingMilestone(true);
    try {
      if (editingMilestoneId) {
        await api.updateSupervisorMilestone(editingMilestoneId, {
          title: msTitle.trim(),
          category: msCategory,
          dueDate: msDueDate,
          dueTime: msDueTime.trim(),
          linkedPaperId: msLinkedPaperId || null,
          notes: msNotes.trim(),
        });
        onNotify('Updated deadline');
      } else {
        await api.createSupervisorMilestone({
          studentUserId: selectedStudent.studentId,
          title: msTitle.trim(),
          category: msCategory,
          dueDate: msDueDate,
          dueTime: msDueTime.trim(),
          linkedPaperId: msLinkedPaperId || null,
          notes: msNotes.trim(),
        });
        onNotify(`Added shared deadline for ${selectedStudent.displayName}`);
      }
      resetMilestoneForm();
      await loadOverview();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save deadline');
    } finally {
      setSavingMilestone(false);
    }
  }

  async function handleToggleMilestoneStatus(ms: SupervisorMilestone) {
    try {
      const nextStatus = ms.status === 'completed' ? 'pending' : 'completed';
      await api.updateSupervisorMilestone(ms.id, { status: nextStatus });
      await loadOverview();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update deadline status');
    }
  }

  async function handleDeleteMilestone(id: string) {
    try {
      await api.deleteSupervisorMilestone(id);
      if (editingMilestoneId === id) resetMilestoneForm();
      await loadOverview();
      onNotify('Deleted deadline');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete deadline');
    }
  }

  async function handleCreateStudent(e: React.FormEvent) {
    e.preventDefault();
    setCreatingStudent(true);
    try {
      const res = await api.createSupervisorStudent({
        username: newUsername,
        displayName: newDisplayName,
        email: newEmail,
        password: newPassword,
        degree: newDegree,
        expectedStartDate: newStartDate,
        expectedCompletionDate: newCompletionDate,
        primarySupervisorId: newPrimaryId || currentUser.id,
        coSupervisorIds: newCoIds.filter((id) => id !== (newPrimaryId || currentUser.id)),
      });
      setCreatedCredentials({
        username: res.username,
        displayName: res.displayName,
        recoveryKey: res.recoveryKey,
      });
      setNewUsername('');
      setNewDisplayName('');
      setNewEmail('');
      setNewPassword('');
      setNewStartDate('');
      setNewCompletionDate('');
      setNewCoIds([]);
      setAddModalOpen(false);
      setRosterScope('all');
      setSelectedStudentId(res.studentId);
      await loadOverview();
      onNotify(`Created student account @${res.username}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not create student');
    } finally {
      setCreatingStudent(false);
    }
  }

  const todayIso = new Date().toISOString().slice(0, 10);

  if (loading && !overview) {
    return (
      <div className="max-w-6xl mx-auto p-8 text-xs text-slate-500">
        Loading supervisor workspace...
      </div>
    );
  }

  if (error) {
    return (
      <div className="max-w-6xl mx-auto p-8">
        <div className="p-4 border border-red-200 bg-red-50 rounded-lg text-xs text-red-800 flex items-center justify-between gap-4">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="px-3 py-1.5 font-medium text-red-900 bg-white border border-red-200 rounded cursor-pointer"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  const summary = overview?.summary;

  return (
    <div className="max-w-7xl mx-auto p-6 space-y-6">
      {/* Header & Actions */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="font-display text-xl font-bold text-slate-900 flex items-center gap-2">
            <GraduationCap className="w-5 h-5 text-blue-900" />
            Supervisor Workspace
          </h1>
          <p className="text-xs text-slate-600 mt-1">
            Manage supervised students, degree timelines, assigned readings, and shared deadlines.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setNewPrimaryId(currentUser.id);
            setAddModalOpen(true);
          }}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
        >
          <UserPlus className="w-3.5 h-3.5" />
          Add Student
        </button>
      </div>

      {/* One-time Recovery Key Banner */}
      {createdCredentials && (
        <div className="p-4 border border-amber-200 bg-amber-50 rounded-lg flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-amber-950 space-y-0.5">
            <div className="font-semibold flex items-center gap-1.5">
              <KeyRound className="w-3.5 h-3.5 text-amber-800" />
              Student @{createdCredentials.username} ({createdCredentials.displayName}) created
            </div>
            <p className="text-amber-900">
              One-time recovery key:{' '}
              <code className="px-1.5 py-0.5 bg-white border border-amber-200 rounded font-mono font-semibold">
                {createdCredentials.recoveryKey}
              </code>
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                await copyTextToClipboard(createdCredentials.recoveryKey);
                onNotify('Recovery key copied to clipboard');
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-amber-900 bg-white border border-amber-300 hover:bg-amber-100 rounded cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              Copy Key
            </button>
            <button
              type="button"
              onClick={() => setCreatedCredentials(null)}
              className="p-1 text-amber-800 hover:text-amber-950 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Summary KPI Strip */}
      {summary && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
            <div className="text-[11px] font-medium text-slate-500">My Supervised Team</div>
            <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900">
              {summary.supervisedCount}
            </div>
          </div>
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
            <div className="text-[11px] font-medium text-slate-500">All Students</div>
            <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900">
              {summary.totalStudents}
            </div>
          </div>
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
            <div className="text-[11px] font-medium text-slate-500">Assigned Readings Read</div>
            <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900">
              {summary.completedAssignedPapers} / {summary.totalAssignedPapers}
            </div>
          </div>
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
            <div className="text-[11px] font-medium text-slate-500">Upcoming Deadlines</div>
            <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900">
              {summary.upcomingMilestonesCount}
            </div>
          </div>
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
            <div className="text-[11px] font-medium text-slate-500">Overdue Deadlines</div>
            <div
              className={`mt-1 text-lg font-bold font-mono tabular-nums ${
                summary.overdueMilestonesCount > 0 ? 'text-red-700' : 'text-slate-900'
              }`}
            >
              {summary.overdueMilestonesCount}
            </div>
          </div>
        </div>
      )}

      {/* Split Workspace: Roster Left + Student Detail Right */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Student Roster */}
        <div className="lg:col-span-4 border border-slate-200 rounded-xl bg-white overflow-hidden">
          <div className="p-3.5 border-b border-slate-200 bg-slate-50 space-y-2.5">
            <div className="grid grid-cols-2 gap-1 p-0.5 bg-slate-200/70 rounded-lg text-xs">
              <button
                type="button"
                onClick={() => setRosterScope('team')}
                className={`py-1.5 font-medium rounded-md transition-colors cursor-pointer ${
                  rosterScope === 'team'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                My Team ({overview?.summary.supervisedCount ?? 0})
              </button>
              <button
                type="button"
                onClick={() => setRosterScope('all')}
                className={`py-1.5 font-medium rounded-md transition-colors cursor-pointer ${
                  rosterScope === 'all'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All Students ({overview?.summary.totalStudents ?? 0})
              </button>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={rosterSearch}
                onChange={(e) => setRosterSearch(e.target.value)}
                placeholder="Filter by name, @username, degree..."
                className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:border-blue-900"
              />
            </div>
          </div>

          {filteredStudents.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500 space-y-2">
              <Users className="w-7 h-7 text-slate-300 mx-auto" />
              <p>
                {rosterScope === 'team'
                  ? 'No students assigned to your supervision team yet.'
                  : 'No student accounts found.'}
              </p>
              {rosterScope === 'team' && (overview?.students.length ?? 0) > 0 && (
                <button
                  type="button"
                  onClick={() => setRosterScope('all')}
                  className="text-blue-900 font-medium hover:underline cursor-pointer"
                >
                  Browse all students to assign or manage
                </button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-slate-200 max-h-[680px] overflow-y-auto">
              {filteredStudents.map((st) => {
                const active = selectedStudent?.studentId === st.studentId;
                const overdueCount = st.milestones.filter(
                  (m) => m.status === 'pending' && m.dueDate < todayIso
                ).length;
                return (
                  <button
                    key={st.studentId}
                    type="button"
                    onClick={() => setSelectedStudentId(st.studentId)}
                    className={`w-full px-4 py-3 text-left transition-colors cursor-pointer ${
                      active ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <AcademicAvatar avatarId={st.avatarId} size="sm" />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 truncate">
                            {st.displayName}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono truncate">
                            @{st.username} · {st.degree}
                          </div>
                        </div>
                      </div>
                      {st.myRelationship && (
                        <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-blue-100 text-blue-900 whitespace-nowrap shrink-0">
                          {st.myRelationship === 'primary' ? 'Primary' : 'Co-Sup'}
                        </span>
                      )}
                    </div>

                    <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500 tabular-nums">
                      <span>
                        Assigned: {st.readingActivity.assignedReadCount}/
                        {st.readingActivity.assignedTotal} read
                      </span>
                      {overdueCount > 0 ? (
                        <span className="text-red-700 font-medium">
                          {overdueCount} overdue
                        </span>
                      ) : (
                        <span>
                          {st.milestones.filter((m) => m.status === 'pending').length} open tasks
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Selected Student Detail */}
        <div className="lg:col-span-8 space-y-5">
          {!selectedStudent ? (
            <div className="border border-slate-200 rounded-xl bg-white p-10 text-center text-xs text-slate-500">
              Select a student from the roster or add a new student account to begin.
            </div>
          ) : (
            <>
              {/* Student Header Card */}
              <div className="border border-slate-200 rounded-xl bg-white p-5 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3.5 min-w-0">
                  <AcademicAvatar avatarId={selectedStudent.avatarId} size="lg" />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-display text-base font-bold text-slate-900">
                        {selectedStudent.displayName}
                      </h2>
                      <span className="font-mono text-xs text-slate-500">
                        @{selectedStudent.username}
                      </span>
                      {!selectedStudent.isActive && (
                        <span className="px-1.5 py-0.5 text-[10px] font-medium bg-slate-200 text-slate-700 rounded">
                          Inactive
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 tabular-nums">
                      <span className="font-medium text-slate-800">{selectedStudent.degree}</span>
                      {selectedStudent.expectedStartDate && (
                        <span>Start: {selectedStudent.expectedStartDate}</span>
                      )}
                      {selectedStudent.expectedCompletionDate && (
                        <span>Expected Finish: {selectedStudent.expectedCompletionDate}</span>
                      )}
                      {selectedStudent.email && <span>{selectedStudent.email}</span>}
                    </div>
                  </div>
                </div>

                {!selectedStudent.primarySupervisor && selectedStudent.myRelationship === null && (
                  <button
                    type="button"
                    disabled={savingProfile}
                    onClick={() => void handleJoinAsPrimary()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-lg cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Become Primary Supervisor
                  </button>
                )}
              </div>

              {/* Privacy-Safe Reading Activity */}
              <div className="border border-slate-200 rounded-xl bg-white p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-slate-900 uppercase tracking-wide flex items-center gap-1.5">
                    <BookCheck className="w-4 h-4 text-blue-900" />
                    Reading Activity Overview
                  </h3>
                  <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                    <Shield className="w-3.5 h-3.5 text-slate-400" />
                    Aggregate metrics & assigned readings only; personal library stays private
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                    <div className="text-[11px] text-slate-500">Read This Year</div>
                    <div className="mt-0.5 text-base font-bold font-mono tabular-nums text-slate-900">
                      {selectedStudent.readingActivity.papersReadThisYear}
                    </div>
                  </div>
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                    <div className="text-[11px] text-slate-500">Read All-Time</div>
                    <div className="mt-0.5 text-base font-bold font-mono tabular-nums text-slate-900">
                      {selectedStudent.readingActivity.papersReadAllTime}
                    </div>
                  </div>
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                    <div className="text-[11px] text-slate-500">Assigned Readings</div>
                    <div className="mt-0.5 text-base font-bold font-mono tabular-nums text-slate-900">
                      {selectedStudent.readingActivity.assignedReadCount} /{' '}
                      {selectedStudent.readingActivity.assignedTotal}
                    </div>
                  </div>
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                    <div className="text-[11px] text-slate-500">Last Read Activity</div>
                    <div className="mt-0.5 text-xs font-semibold font-mono tabular-nums text-slate-900">
                      {formatDateLabel(selectedStudent.readingActivity.lastReadAt)}
                    </div>
                  </div>
                </div>
              </div>

              {/* Team, Degree & Dates Editor */}
              <form
                onSubmit={handleSaveStudentProfile}
                className="border border-slate-200 rounded-xl bg-white p-5 space-y-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-slate-900 uppercase tracking-wide">
                    Degree, Timeline & Supervision Team
                  </h3>
                  {!canManageSelectedStudent && (
                    <span className="text-[11px] text-amber-700">
                      Read-only (managed by this student’s supervision team or admin)
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Degree
                    </label>
                    <select
                      disabled={!canManageSelectedStudent}
                      value={editDegree}
                      onChange={(e) => setEditDegree(e.target.value as AcademicDegree)}
                      className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900 disabled:bg-slate-50"
                    >
                      {DEGREES.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Expected Start Date
                    </label>
                    <input
                      type="date"
                      disabled={!canManageSelectedStudent}
                      value={editStartDate}
                      onChange={(e) => setEditStartDate(e.target.value)}
                      className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900 disabled:bg-slate-50"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Expected Completion Date
                    </label>
                    <input
                      type="date"
                      disabled={!canManageSelectedStudent}
                      value={editCompletionDate}
                      onChange={(e) => setEditCompletionDate(e.target.value)}
                      className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900 disabled:bg-slate-50"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Primary Supervisor
                    </label>
                    <select
                      disabled={!canManageSelectedStudent}
                      value={editPrimaryId}
                      onChange={(e) => {
                        const val = e.target.value;
                        setEditPrimaryId(val);
                        setEditCoIds((prev) => prev.filter((id) => id !== val));
                      }}
                      className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900 disabled:bg-slate-50"
                    >
                      <option value="">Unassigned</option>
                      {overview?.allSupervisors.map((sup) => (
                        <option key={sup.id} value={sup.id}>
                          {sup.displayName} (@{sup.username})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Co-Supervisors
                    </label>
                    <div className="max-h-28 overflow-y-auto border border-slate-200 rounded-md p-2 space-y-1 bg-slate-50">
                      {overview?.allSupervisors
                        .filter((sup) => sup.id !== editPrimaryId)
                        .map((sup) => {
                          const checked = editCoIds.includes(sup.id);
                          return (
                            <label
                              key={sup.id}
                              className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer"
                            >
                              <input
                                type="checkbox"
                                disabled={!canManageSelectedStudent}
                                checked={checked}
                                onChange={() =>
                                  setEditCoIds((prev) =>
                                    prev.includes(sup.id)
                                      ? prev.filter((id) => id !== sup.id)
                                      : [...prev, sup.id]
                                  )
                                }
                                className="rounded border-slate-300 text-blue-900 focus:ring-blue-900"
                              />
                              <span className="truncate">
                                {sup.displayName} (@{sup.username})
                              </span>
                            </label>
                          );
                        })}
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Supervision Notes (visible to student)
                  </label>
                  <textarea
                    rows={2}
                    disabled={!canManageSelectedStudent}
                    value={editNotes}
                    onChange={(e) => setEditNotes(e.target.value)}
                    placeholder="Research topic, thesis milestones summary, or supervision notes..."
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900 disabled:bg-slate-50 focus:outline-none focus:border-blue-900"
                  />
                </div>

                {canManageSelectedStudent && (
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={savingProfile}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-lg cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      {savingProfile ? 'Saving...' : 'Save Student Details'}
                    </button>
                  </div>
                )}
              </form>

              {/* Assigned Papers */}
              <div className="border border-slate-200 rounded-xl bg-white p-5 space-y-4">
                <div>
                  <h3 className="text-xs font-semibold text-slate-900 uppercase tracking-wide flex items-center gap-1.5">
                    <BookOpen className="w-4 h-4 text-blue-900" />
                    Assigned Papers
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Assigning a paper automatically shares it with {selectedStudent.displayName}.
                  </p>
                </div>

                {canAssignOrSetDeadlines && (
                  <form onSubmit={handleAssignPaper} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                    <select
                      value={assignPaperId}
                      onChange={(e) => setAssignPaperId(e.target.value)}
                      className="sm:col-span-6 px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900"
                    >
                      {overview?.assignablePapers.length === 0 ? (
                        <option value="">No papers in your library yet</option>
                      ) : (
                        overview?.assignablePapers.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.title} ({p.year || 'n.d.'})
                          </option>
                        ))
                      )}
                    </select>
                    <input
                      type="text"
                      value={assignNote}
                      onChange={(e) => setAssignNote(e.target.value)}
                      placeholder="Optional reading note..."
                      className="sm:col-span-4 px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900"
                    />
                    <button
                      type="submit"
                      disabled={assigningPaper || !assignPaperId}
                      className="sm:col-span-2 inline-flex items-center justify-center gap-1 px-3 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-md whitespace-nowrap cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {assigningPaper ? '...' : 'Assign'}
                    </button>
                  </form>
                )}

                {selectedStudent.assignedPapers.length === 0 ? (
                  <p className="text-xs text-slate-500">No papers assigned to this student yet.</p>
                ) : (
                  <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg">
                    {selectedStudent.assignedPapers.map((ap) => (
                      <div
                        key={ap.id}
                        className="px-3.5 py-2.5 flex items-start justify-between gap-3"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => onOpenPaperById(ap.paperId)}
                              className="text-xs font-semibold text-slate-900 hover:text-blue-900 hover:underline text-left truncate cursor-pointer"
                            >
                              {ap.title}
                            </button>
                            <span
                              className={`text-[10px] font-medium px-1.5 py-0.5 rounded whitespace-nowrap shrink-0 ${
                                ap.isRead
                                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                  : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              {ap.isRead ? 'Read' : 'Unread'}
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            {formatAuthorsSummary(ap.authors)} · {ap.year || 'n.d.'} · Assigned by{' '}
                            @{ap.assignedByUsername}
                          </div>
                          {ap.note && (
                            <div className="mt-1 text-[11px] text-slate-700 italic">
                              “{ap.note}”
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => onOpenPaperById(ap.paperId)}
                            className="px-2 py-1 text-[11px] font-medium text-blue-900 hover:bg-blue-50 rounded cursor-pointer"
                          >
                            Open
                          </button>
                          {canAssignOrSetDeadlines && (
                            <button
                              type="button"
                              onClick={() => void handleUnassignPaper(ap.paperId)}
                              title="Remove assignment"
                              className="p-1 text-slate-400 hover:text-red-700 rounded cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Shared Deadlines & Milestones */}
              <div className="border border-slate-200 rounded-xl bg-white p-5 space-y-4">
                <div>
                  <h3 className="text-xs font-semibold text-slate-900 uppercase tracking-wide flex items-center gap-1.5">
                    <Calendar className="w-4 h-4 text-blue-900" />
                    Shared Deadlines & Milestones
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Set chapter deadlines, meetings, reading deadlines, submissions, and reports shared with {selectedStudent.displayName}.
                  </p>
                </div>

                {canAssignOrSetDeadlines && (
                  <form
                    onSubmit={handleSubmitMilestone}
                    className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-3"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                      <input
                        type="text"
                        required
                        value={msTitle}
                        onChange={(e) => setMsTitle(e.target.value)}
                        placeholder="e.g. Literature Review Chapter Draft"
                        className="sm:col-span-5 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-900"
                      />
                      <select
                        value={msCategory}
                        onChange={(e) =>
                          setMsCategory(e.target.value as SupervisorMilestoneCategory)
                        }
                        className="sm:col-span-3 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-900"
                      >
                        {MILESTONE_CATEGORIES.map((c) => (
                          <option key={c.value} value={c.value}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                      <input
                        type="date"
                        required
                        value={msDueDate}
                        onChange={(e) => setMsDueDate(e.target.value)}
                        className="sm:col-span-2 px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-900"
                      />
                      <input
                        type="time"
                        value={msDueTime}
                        onChange={(e) => setMsDueTime(e.target.value)}
                        className="sm:col-span-2 px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-900"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                      <select
                        value={msLinkedPaperId}
                        onChange={(e) => setMsLinkedPaperId(e.target.value)}
                        className="sm:col-span-5 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-900"
                      >
                        <option value="">No linked paper (optional)</option>
                        {overview?.assignablePapers.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.title}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={msNotes}
                        onChange={(e) => setMsNotes(e.target.value)}
                        placeholder="Instructions, location, or submission notes..."
                        className="sm:col-span-5 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-900"
                      />
                      <div className="sm:col-span-2 flex items-center justify-end gap-1.5">
                        {editingMilestoneId && (
                          <button
                            type="button"
                            onClick={resetMilestoneForm}
                            className="px-2 py-1.5 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                          >
                            Cancel
                          </button>
                        )}
                        <button
                          type="submit"
                          disabled={savingMilestone || !msTitle.trim() || !msDueDate}
                          className="w-full inline-flex items-center justify-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-md whitespace-nowrap cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          {savingMilestone
                            ? '...'
                            : editingMilestoneId
                              ? 'Update'
                              : 'Add Deadline'}
                        </button>
                      </div>
                    </div>
                  </form>
                )}

                {selectedStudent.milestones.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    No shared deadlines or milestones scheduled yet.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg">
                    {selectedStudent.milestones.map((ms) => {
                      const overdue = ms.status === 'pending' && ms.dueDate < todayIso;
                      return (
                        <div
                          key={ms.id}
                          className="px-3.5 py-3 flex items-start justify-between gap-3"
                        >
                          <div className="flex items-start gap-2.5 min-w-0 flex-1">
                            <button
                              type="button"
                              disabled={!canAssignOrSetDeadlines}
                              onClick={() => void handleToggleMilestoneStatus(ms)}
                              title={
                                ms.status === 'completed' ? 'Mark pending' : 'Mark completed'
                              }
                              className={`mt-0.5 shrink-0 cursor-pointer disabled:opacity-50 ${
                                ms.status === 'completed'
                                  ? 'text-emerald-700'
                                  : 'text-slate-400 hover:text-blue-900'
                              }`}
                            >
                              {ms.status === 'completed' ? (
                                <CheckCircle2 className="w-4 h-4" />
                              ) : (
                                <Circle className="w-4 h-4" />
                              )}
                            </button>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className={`text-xs font-semibold ${
                                    ms.status === 'completed'
                                      ? 'line-through text-slate-400'
                                      : 'text-slate-900'
                                  }`}
                                >
                                  {ms.title}
                                </span>
                                <span className="px-1.5 py-0.5 text-[10px] font-medium bg-slate-100 text-slate-700 rounded">
                                  {getCategoryLabel(ms.category)}
                                </span>
                                {overdue && (
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium bg-red-50 text-red-700 border border-red-200 rounded">
                                    <AlertCircle className="w-3 h-3" />
                                    Overdue
                                  </span>
                                )}
                              </div>
                              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500 font-mono tabular-nums">
                                <span className="inline-flex items-center gap-1">
                                  <Clock className="w-3 h-3" />
                                  {ms.dueDate}
                                  {ms.dueTime ? ` at ${ms.dueTime}` : ''}
                                </span>
                                <span>Set by @{ms.supervisorUsername}</span>
                              </div>
                              {ms.notes && (
                                <p className="mt-1 text-xs text-slate-600">{ms.notes}</p>
                              )}
                              {ms.linkedPaperId && ms.linkedPaperTitle && (
                                <button
                                  type="button"
                                  onClick={() => onOpenPaperById(ms.linkedPaperId!)}
                                  className="mt-1 inline-flex items-center gap-1 text-[11px] text-blue-900 hover:underline cursor-pointer"
                                >
                                  <FileText className="w-3 h-3" />
                                  {ms.linkedPaperTitle}
                                </button>
                              )}
                            </div>
                          </div>

                          {canAssignOrSetDeadlines && (
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => startEditMilestone(ms)}
                                title="Edit deadline"
                                className="p-1 text-slate-400 hover:text-blue-900 rounded cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteMilestone(ms.id)}
                                title="Delete deadline"
                                className="p-1 text-slate-400 hover:text-red-700 rounded cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Add Student Modal */}
      {addModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleCreateStudent}
            className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-lg overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-blue-900" />
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Add Student (Member) Account
                </h2>
              </div>
              <button
                type="button"
                disabled={creatingStudent}
                onClick={() => setAddModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 max-h-[75vh] overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Full Name
                  </label>
                  <input
                    type="text"
                    required
                    value={newDisplayName}
                    onChange={(e) => setNewDisplayName(e.target.value)}
                    placeholder="Alex Rivera"
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    @username
                  </label>
                  <input
                    type="text"
                    required
                    value={newUsername}
                    onChange={(e) => setNewUsername(e.target.value)}
                    placeholder="arivera"
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900 font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Email (optional)
                  </label>
                  <input
                    type="email"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    placeholder="alex@university.edu"
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Initial Password (min 6 chars)
                  </label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Degree</label>
                  <select
                    value={newDegree}
                    onChange={(e) => setNewDegree(e.target.value as AcademicDegree)}
                    className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900"
                  >
                    {DEGREES.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Expected Start
                  </label>
                  <input
                    type="date"
                    value={newStartDate}
                    onChange={(e) => setNewStartDate(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Expected Completion
                  </label>
                  <input
                    type="date"
                    value={newCompletionDate}
                    onChange={(e) => setNewCompletionDate(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Primary Supervisor
                </label>
                <select
                  value={newPrimaryId}
                  onChange={(e) => {
                    const val = e.target.value;
                    setNewPrimaryId(val);
                    setNewCoIds((prev) => prev.filter((id) => id !== val));
                  }}
                  className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900"
                >
                  {overview?.allSupervisors.map((sup) => (
                    <option key={sup.id} value={sup.id}>
                      {sup.displayName} (@{sup.username})
                    </option>
                  ))}
                </select>
              </div>

              {overview && overview.allSupervisors.length > 1 && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Co-Supervisors (optional)
                  </label>
                  <div className="max-h-24 overflow-y-auto border border-slate-200 rounded-md p-2 space-y-1 bg-slate-50">
                    {overview.allSupervisors
                      .filter((sup) => sup.id !== newPrimaryId)
                      .map((sup) => (
                        <label
                          key={sup.id}
                          className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={newCoIds.includes(sup.id)}
                            onChange={() =>
                              setNewCoIds((prev) =>
                                prev.includes(sup.id)
                                  ? prev.filter((id) => id !== sup.id)
                                  : [...prev, sup.id]
                              )
                            }
                            className="rounded border-slate-300 text-blue-900 focus:ring-blue-900"
                          />
                          <span>
                            {sup.displayName} (@{sup.username})
                          </span>
                        </label>
                      ))}
                  </div>
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={creatingStudent}
                onClick={() => setAddModalOpen(false)}
                className="px-3.5 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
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
        </div>
      )}
    </div>
  );
};
