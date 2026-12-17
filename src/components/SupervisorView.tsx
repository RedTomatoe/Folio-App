import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Award,
  Bell,
  BookCheck,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Edit3,
  GraduationCap,
  KeyRound,
  LayoutDashboard,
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
import {
  DeadlineNotificationSettingsPanel,
  DegreeTimelineBar,
} from './SupervisionShared.tsx';
import { api } from '../lib/api.ts';
import { formatAuthorsSummary } from '../lib/citationFormatter.ts';
import type {
  AcademicDegree,
  NotificationPreferences,
  SupervisionRecord,
  SupervisionRelationship,
  SupervisorMilestone,
  SupervisorMilestoneCategory,
  SupervisorOverviewResponse,
  SupervisorStudentRecord,
  UserPublic,
} from '../types/folio.ts';

interface SupervisorViewProps {
  currentUser: UserPublic;
  onOpenPaperById: (paperId: string) => void;
  onNotificationsChanged?: () => void;
  onNotify: (msg: string) => void;
}

type SupervisorSubTab = 'overview' | 'students' | 'records' | 'notifications';

const DEGREE_OPTIONS: AcademicDegree[] = ['Honours', 'Masters', 'Doctorate', 'Postdoc'];

const MILESTONE_CATEGORIES: Array<{ value: SupervisorMilestoneCategory; label: string }> = [
  { value: 'chapter', label: 'Chapter' },
  { value: 'meeting', label: 'Meeting' },
  { value: 'reading', label: 'Reading' },
  { value: 'submission', label: 'Submission' },
  { value: 'report', label: 'Report' },
  { value: 'other', label: 'Other' },
];

const OUTCOME_PRESETS = [
  'Completed',
  'Completed with Distinction',
  'Cum Laude',
  'Summa Cum Laude',
  'Pass',
];

function getTodayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function getCategoryLabel(category: SupervisorMilestoneCategory): string {
  return MILESTONE_CATEGORIES.find((c) => c.value === category)?.label || category;
}

function getSuggestedNextDegree(current: AcademicDegree): AcademicDegree {
  if (current === 'Honours') return 'Masters';
  if (current === 'Masters') return 'Doctorate';
  return 'Postdoc';
}

function csvCell(raw: string): string {
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export const SupervisorView: React.FC<SupervisorViewProps> = ({
  currentUser,
  onOpenPaperById,
  onNotificationsChanged,
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState<SupervisorSubTab>('overview');
  const [overview, setOverview] = useState<SupervisorOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [teamFilter, setTeamFilter] = useState<'mine' | 'all'>(
    currentUser.role === 'admin' ? 'all' : 'mine'
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(null);

  // Overview global deadlines filters & quick-add
  const [deadlineStatusFilter, setDeadlineStatusFilter] = useState<
    'pending' | 'overdue' | 'completed' | 'all'
  >('pending');
  const [deadlineCategoryFilter, setDeadlineCategoryFilter] = useState<
    SupervisorMilestoneCategory | 'all'
  >('all');
  const [deadlineSearch, setDeadlineSearch] = useState('');
  const [showOverviewAddDeadline, setShowOverviewAddDeadline] = useState(false);
  const [ovStudentId, setOvStudentId] = useState('');
  const [ovTitle, setOvTitle] = useState('');
  const [ovCategory, setOvCategory] = useState<SupervisorMilestoneCategory>('meeting');
  const [ovDueDate, setOvDueDate] = useState(getTodayIso());
  const [ovDueTime, setOvDueTime] = useState('');
  const [ovLinkedPaperId, setOvLinkedPaperId] = useState('');
  const [ovNotes, setOvNotes] = useState('');
  const [savingOverviewMilestone, setSavingOverviewMilestone] = useState(false);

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

  // Student-tab Milestone create/edit state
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

  // Complete Degree modal state
  const [completeTarget, setCompleteTarget] = useState<SupervisorStudentRecord | null>(null);
  const [compDate, setCompDate] = useState(getTodayIso());
  const [compThesisTitle, setCompThesisTitle] = useState('');
  const [compOutcome, setCompOutcome] = useState('Completed');
  const [compNotes, setCompNotes] = useState('');
  const [compEnrollNext, setCompEnrollNext] = useState(false);
  const [compNextDegree, setCompNextDegree] = useState<AcademicDegree>('Doctorate');
  const [compNextStart, setCompNextStart] = useState(getTodayIso());
  const [compNextEnd, setCompNextEnd] = useState('');
  const [compNextNotes, setCompNextNotes] = useState('');
  const [completingDegree, setCompletingDegree] = useState(false);

  // Enroll in New Degree modal state
  const [enrollTarget, setEnrollTarget] = useState<SupervisorStudentRecord | null>(null);
  const [enrollDegree, setEnrollDegree] = useState<AcademicDegree>('Doctorate');
  const [enrollStart, setEnrollStart] = useState(getTodayIso());
  const [enrollEnd, setEnrollEnd] = useState('');
  const [enrollNotes, setEnrollNotes] = useState('');
  const [enrollingDegree, setEnrollingDegree] = useState(false);

  // Supervision Record tab filters & Add Past Record modal
  const [recordRoleFilter, setRecordRoleFilter] = useState<'all' | 'primary' | 'co_supervisor'>(
    'all'
  );
  const [recordDegreeFilter, setRecordDegreeFilter] = useState<AcademicDegree | 'all'>('all');
  const [recordSearch, setRecordSearch] = useState('');
  const [showAddPastRecord, setShowAddPastRecord] = useState(false);
  const [pastStudentName, setPastStudentName] = useState('');
  const [pastStudentUsername, setPastStudentUsername] = useState('');
  const [pastDegree, setPastDegree] = useState<AcademicDegree>('Masters');
  const [pastStartDate, setPastStartDate] = useState('');
  const [pastExpectedDate, setPastExpectedDate] = useState('');
  const [pastCompletedDate, setPastCompletedDate] = useState(getTodayIso());
  const [pastThesisTitle, setPastThesisTitle] = useState('');
  const [pastOutcome, setPastOutcome] = useState('Completed');
  const [pastRelationship, setPastRelationship] = useState<SupervisionRelationship>('primary');
  const [pastNotes, setPastNotes] = useState('');
  const [savingPastRecord, setSavingPastRecord] = useState(false);
  const [confirmDeleteRecord, setConfirmDeleteRecord] = useState<SupervisionRecord | null>(null);
  const [deletingRecord, setDeletingRecord] = useState(false);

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
  const [mobileStudentDetailOpen, setMobileStudentDetailOpen] = useState(false);

  const onNotificationsChangedRef = useRef(onNotificationsChanged);
  onNotificationsChangedRef.current = onNotificationsChanged;
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;
  const initializedFilterRef = useRef(false);
  const syncedStudentIdRef = useRef<string | null>(null);

  const syncDraftsFromStudent = useCallback((student: SupervisorStudentRecord) => {
    setDegreeDraft(student.degree);
    setStartDraft(student.expectedStartDate || '');
    setCompletionDraft(student.expectedCompletionDate || '');
    setPrimarySupDraft(student.primarySupervisor?.userId || '');
    setCoSupDrafts(student.coSupervisors.map((c) => c.userId));
    setNotesDraft(student.notes || '');
    setEditingMilestoneId(null);
    setShowAddMilestone(false);
    syncedStudentIdRef.current = student.studentId;
  }, []);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.getSupervisorOverview();
      setOverview(data);
      onNotificationsChangedRef.current?.();
      if (!initializedFilterRef.current) {
        initializedFilterRef.current = true;
        if (
          data.students.length > 0 &&
          !data.students.some((s) => s.myRelationship !== null)
        ) {
          setTeamFilter('all');
        }
      }
      setSelectedStudentId((prev) => {
        if (prev && data.students.some((s) => s.studentId === prev)) return prev;
        const firstMine = data.students.find((s) => s.myRelationship !== null);
        return firstMine?.studentId || data.students[0]?.studentId || null;
      });
    } catch (err) {
      onNotifyRef.current(
        err instanceof Error ? err.message : 'Failed to load supervisor overview'
      );
    } finally {
      setLoading(false);
    }
  }, []);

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

  const manageableStudents = useMemo(() => {
    if (!overview) return [];
    if (currentUser.role === 'admin' || currentUser.role === 'supervisor') {
      return overview.students;
    }
    return [];
  }, [overview, currentUser.role]);

  useEffect(() => {
    if (!ovStudentId && manageableStudents.length > 0) {
      setOvStudentId(manageableStudents[0].studentId);
    }
  }, [manageableStudents, ovStudentId]);

  const selectedStudent: SupervisorStudentRecord | null = useMemo(() => {
    if (!overview) return null;
    return (
      overview.students.find((s) => s.studentId === selectedStudentId) ||
      filteredStudents[0] ||
      overview.students[0] ||
      null
    );
  }, [overview, selectedStudentId, filteredStudents]);

  // Sync edit fields only when the selected student ID changes (not on background refreshes)
  useEffect(() => {
    if (!selectedStudent) {
      syncedStudentIdRef.current = null;
      return;
    }
    if (syncedStudentIdRef.current !== selectedStudent.studentId) {
      syncDraftsFromStudent(selectedStudent);
    }
  }, [selectedStudent, syncDraftsFromStudent]);

  const canManageSelected = useMemo(() => {
    if (!selectedStudent) return false;
    return currentUser.role === 'admin' || currentUser.role === 'supervisor';
  }, [selectedStudent, currentUser.role]);

  const availableAssignPapers = useMemo(() => {
    if (!overview || !selectedStudent) return [];
    const alreadyIds = new Set(selectedStudent.assignedPapers.map((ap) => ap.paperId));
    return overview.assignablePapers.filter((p) => !alreadyIds.has(p.id));
  }, [overview, selectedStudent]);

  const todayIso = getTodayIso();

  // Combined deadlines list for Overview & Deadlines page
  const allDeadlines = useMemo(() => {
    if (!overview) return [];
    const items: Array<{ student: SupervisorStudentRecord; milestone: SupervisorMilestone }> = [];
    for (const s of overview.students) {
      if (teamFilter === 'mine' && s.myRelationship === null) continue;
      for (const m of s.milestones) {
        items.push({ student: s, milestone: m });
      }
    }
    const q = deadlineSearch.trim().toLowerCase();
    return items
      .filter(({ student, milestone }) => {
        const isOverdue = milestone.status === 'pending' && milestone.dueDate < todayIso;
        if (deadlineStatusFilter === 'pending' && milestone.status !== 'pending') return false;
        if (deadlineStatusFilter === 'overdue' && !isOverdue) return false;
        if (deadlineStatusFilter === 'completed' && milestone.status !== 'completed') return false;
        if (deadlineCategoryFilter !== 'all' && milestone.category !== deadlineCategoryFilter) {
          return false;
        }
        if (q) {
          const hay =
            `${milestone.title} ${student.displayName} ${student.username} ${milestone.notes} ${milestone.linkedPaperTitle || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (a.milestone.status !== b.milestone.status) {
          return a.milestone.status === 'pending' ? -1 : 1;
        }
        return a.milestone.dueDate.localeCompare(b.milestone.dueDate);
      });
  }, [
    overview,
    teamFilter,
    deadlineStatusFilter,
    deadlineCategoryFilter,
    deadlineSearch,
    todayIso,
  ]);

  // Filtered supervision records
  const filteredRecords = useMemo(() => {
    if (!overview) return [];
    const q = recordSearch.trim().toLowerCase();
    return overview.records.filter((r) => {
      if (recordRoleFilter !== 'all' && r.myRelationship !== recordRoleFilter) return false;
      if (recordDegreeFilter !== 'all' && r.degree !== recordDegreeFilter) return false;
      if (!q) return true;
      const hay =
        `${r.studentDisplayName} ${r.studentUsername} ${r.thesisTitle} ${r.outcome} ${r.degree} ${r.supervisors.map((s) => s.supervisorDisplayName).join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
  }, [overview, recordRoleFilter, recordDegreeFilter, recordSearch]);

  const recordDegreeCounts = useMemo(() => {
    const counts: Record<AcademicDegree, number> = {
      Honours: 0,
      Masters: 0,
      Doctorate: 0,
      Postdoc: 0,
    };
    for (const r of overview?.records || []) {
      if (r.degree in counts) counts[r.degree]++;
    }
    return counts;
  }, [overview]);

  function openStudentDetail(studentId: string) {
    setSelectedStudentId(studentId);
    setMobileStudentDetailOpen(true);
    setActiveTab('students');
  }

  function openCompleteModal(student: SupervisorStudentRecord) {
    setCompleteTarget(student);
    setCompDate(getTodayIso());
    setCompThesisTitle(student.notes ? student.notes.slice(0, 120) : '');
    setCompOutcome('Completed');
    setCompNotes('');
    setCompEnrollNext(false);
    setCompNextDegree(getSuggestedNextDegree(student.degree));
    setCompNextStart(getTodayIso());
    setCompNextEnd('');
    setCompNextNotes('');
  }

  function openEnrollModal(student: SupervisorStudentRecord) {
    setEnrollTarget(student);
    setEnrollDegree(getSuggestedNextDegree(student.degree));
    setEnrollStart(getTodayIso());
    setEnrollEnd('');
    setEnrollNotes('');
  }

  async function handleSaveStudentDetails(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedStudent) return;
    setSavingStudent(true);
    try {
      const cleanedCoSups = coSupDrafts.filter((id) => id && id !== primarySupDraft);
      const updated = await api.updateSupervisorStudent(selectedStudent.studentId, {
        degree: degreeDraft,
        expectedStartDate: startDraft,
        expectedCompletionDate: completionDraft,
        notes: notesDraft,
        primarySupervisorId: primarySupDraft || null,
        coSupervisorIds: cleanedCoSups,
      });
      syncDraftsFromStudent(updated);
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

  async function handleCreateOverviewMilestone(e: React.FormEvent) {
    e.preventDefault();
    if (!ovStudentId || !ovTitle.trim() || !ovDueDate) return;
    setSavingOverviewMilestone(true);
    try {
      await api.createSupervisorMilestone({
        studentUserId: ovStudentId,
        title: ovTitle.trim(),
        category: ovCategory,
        dueDate: ovDueDate,
        dueTime: ovDueTime.trim(),
        notes: ovNotes.trim(),
        linkedPaperId: ovLinkedPaperId || null,
      });
      setOvTitle('');
      setOvDueTime('');
      setOvNotes('');
      setOvLinkedPaperId('');
      setShowOverviewAddDeadline(false);
      await loadOverview();
      onNotify('Shared deadline added and notifications sent');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create deadline');
    } finally {
      setSavingOverviewMilestone(false);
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
      onNotify(nextStatus === 'completed' ? `Completed "${m.title}"` : `Reopened "${m.title}"`);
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

  async function handleCompleteDegreeSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!completeTarget) return;
    setCompletingDegree(true);
    try {
      const res = await api.completeStudentDegree(completeTarget.studentId, {
        completedDate: compDate,
        thesisTitle: compThesisTitle.trim() || undefined,
        outcome: compOutcome.trim() || 'Completed',
        notes: compNotes.trim() || undefined,
        enrollNextDegree: compEnrollNext,
        nextDegree: compEnrollNext ? compNextDegree : undefined,
        nextStartDate: compEnrollNext ? compNextStart || compDate : undefined,
        nextCompletionDate: compEnrollNext ? compNextEnd || undefined : undefined,
        nextNotes: compEnrollNext ? compNextNotes.trim() || undefined : undefined,
      });
      const targetName = completeTarget.displayName;
      const targetDegree = completeTarget.degree;
      if (selectedStudent?.studentId === res.student.studentId) {
        syncDraftsFromStudent(res.student);
      }
      setCompleteTarget(null);
      await loadOverview();
      onNotify(
        compEnrollNext
          ? `Recorded ${targetDegree} completion for ${targetName} and enrolled into ${compNextDegree}`
          : `Recorded ${targetDegree} completion for ${targetName} in Supervision Record`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to complete degree');
    } finally {
      setCompletingDegree(false);
    }
  }

  async function handleEnrollDegreeSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!enrollTarget) return;
    setEnrollingDegree(true);
    try {
      const updated = await api.enrollStudentDegree(enrollTarget.studentId, {
        degree: enrollDegree,
        expectedStartDate: enrollStart || undefined,
        expectedCompletionDate: enrollEnd || undefined,
        notes: enrollNotes.trim() || undefined,
      });
      const targetName = enrollTarget.displayName;
      if (selectedStudent?.studentId === updated.studentId) {
        syncDraftsFromStudent(updated);
      }
      setEnrollTarget(null);
      await loadOverview();
      onNotify(`Enrolled ${targetName} in ${enrollDegree}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to enroll student in new degree');
    } finally {
      setEnrollingDegree(false);
    }
  }

  async function handleAddPastRecordSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!pastStudentName.trim() || !pastCompletedDate) return;
    setSavingPastRecord(true);
    try {
      await api.createSupervisionRecord({
        studentDisplayName: pastStudentName.trim(),
        studentUsername: pastStudentUsername.trim() || undefined,
        degree: pastDegree,
        expectedStartDate: pastStartDate || undefined,
        expectedCompletionDate: pastExpectedDate || undefined,
        completedDate: pastCompletedDate,
        thesisTitle: pastThesisTitle.trim() || undefined,
        outcome: pastOutcome.trim() || 'Completed',
        notes: pastNotes.trim() || undefined,
        relationshipType: pastRelationship,
      });
      setShowAddPastRecord(false);
      setPastStudentName('');
      setPastStudentUsername('');
      setPastThesisTitle('');
      setPastNotes('');
      await loadOverview();
      onNotify('Added completed supervision record');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not add supervision record');
    } finally {
      setSavingPastRecord(false);
    }
  }

  async function handleConfirmDeleteRecord() {
    if (!confirmDeleteRecord) return;
    setDeletingRecord(true);
    try {
      await api.deleteSupervisionRecord(confirmDeleteRecord.id);
      setConfirmDeleteRecord(null);
      await loadOverview();
      onNotify('Supervision record removed');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not remove supervision record');
    } finally {
      setDeletingRecord(false);
    }
  }

  function handleExportRecordsCsv() {
    const header = [
      'Student Name',
      'Username',
      'Degree',
      'Thesis / Project Title',
      'Start Date',
      'Expected Completion',
      'Completed Date',
      'Outcome',
      'Supervisors',
      'My Role',
      'Next Degree',
      'Notes',
    ];
    const rows = filteredRecords.map((r) => [
      r.studentDisplayName,
      r.studentUsername,
      r.degree,
      r.thesisTitle,
      r.expectedStartDate,
      r.expectedCompletionDate,
      r.completedDate,
      r.outcome,
      r.supervisors
        .map(
          (s) =>
            `${s.supervisorDisplayName} (${s.relationshipType === 'primary' ? 'Primary' : 'Co-Supervisor'})`
        )
        .join('; '),
      r.myRelationship === 'primary'
        ? 'Primary Supervisor'
        : r.myRelationship === 'co_supervisor'
          ? 'Co-Supervisor'
          : 'Admin/Cohort',
      r.nextDegree,
      r.notes,
    ]);
    const csvContent = [header, ...rows]
      .map((line) => line.map((c) => csvCell(c || '')).join(','))
      .join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `supervision-record-${getTodayIso()}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
    onNotify(`Exported ${filteredRecords.length} supervision record(s)`);
  }

  async function handleSaveNotificationPreferences(patch: Partial<NotificationPreferences>) {
    try {
      const updated = await api.updateNotificationPreferences(patch);
      setOverview((prev) => (prev ? { ...prev, notificationPreferences: updated } : prev));
      onNotificationsChanged?.();
      onNotify('Saved deadline notification preferences');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save notification preferences');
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
      setCreateStudentError(
        'Username, full name, and a password of at least 8 characters are required.'
      );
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
      {/* Top Sub-Navigation & Summary Header */}
      <div className="bg-white border-b border-slate-200 shrink-0">
        <div className="px-4 sm:px-6 pt-3 flex flex-wrap items-center justify-between gap-3 sm:gap-4 border-b border-slate-100">
          <div className="flex items-center gap-6 overflow-x-auto text-xs font-medium text-slate-600">
            <button
              type="button"
              onClick={() => setActiveTab('overview')}
              className={`pb-2.5 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
                activeTab === 'overview'
                  ? 'border-blue-900 text-slate-900 font-semibold'
                  : 'border-transparent hover:text-slate-900'
              }`}
            >
              <LayoutDashboard className="w-3.5 h-3.5" />
              Overview &amp; Deadlines
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('students')}
              className={`pb-2.5 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
                activeTab === 'students'
                  ? 'border-blue-900 text-slate-900 font-semibold'
                  : 'border-transparent hover:text-slate-900'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              Students
              {overview && (
                <span className="font-mono tabular-nums text-slate-400">
                  ({overview.students.length})
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('records')}
              className={`pb-2.5 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
                activeTab === 'records'
                  ? 'border-blue-900 text-slate-900 font-semibold'
                  : 'border-transparent hover:text-slate-900'
              }`}
            >
              <Award className="w-3.5 h-3.5" />
              Supervision Record
              {overview && (
                <span className="font-mono tabular-nums text-slate-400">
                  ({overview.summary.completedDegreesCount})
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('notifications')}
              className={`pb-2.5 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
                activeTab === 'notifications'
                  ? 'border-blue-900 text-slate-900 font-semibold'
                  : 'border-transparent hover:text-slate-900'
              }`}
            >
              <Bell className="w-3.5 h-3.5" />
              Notification Settings
            </button>
          </div>

          <button
            type="button"
            onClick={openCreateStudentModal}
            className="mb-2 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
          >
            <UserPlus className="w-3.5 h-3.5" />
            Add Student
          </button>
        </div>

        {overview && (
          <div className="px-4 sm:px-6 py-3 grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                My Supervision Team
              </div>
              <div className="text-lg font-semibold text-slate-900 font-mono tabular-nums mt-0.5">
                {overview.summary.supervisedCount}
                <span className="text-xs font-sans font-normal text-slate-500 ml-1.5">
                  / {overview.summary.totalStudents} cohort
                </span>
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

            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Completed Degrees
              </div>
              <div className="text-lg font-semibold text-slate-900 font-mono tabular-nums mt-0.5">
                {overview.summary.completedDegreesCount}
              </div>
            </div>

            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Assigned Readings Read
              </div>
              <div className="text-lg font-semibold text-slate-900 font-mono tabular-nums mt-0.5">
                {overview.summary.completedAssignedPapers} / {overview.summary.totalAssignedPapers}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* TAB 1: OVERVIEW & DEADLINES (MAIN PAGE) */}
      {activeTab === 'overview' && (
        <main className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6">
          <div className="max-w-6xl mx-auto space-y-5 sm:space-y-6">
            {/* Student Cohort & Degree Timeline Bars */}
            <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    Supervised Students &amp; Degree Timelines
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Track each student&apos;s timeline progress, mark completed degrees, or enroll them in a next degree.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                    <button
                      type="button"
                      onClick={() => setTeamFilter('mine')}
                      className={`px-3 py-1 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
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
                      className={`px-3 py-1 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
                        teamFilter === 'all'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      All Students
                    </button>
                  </div>

                  <div className="relative w-full sm:w-auto">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Filter students..."
                      className="pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md w-full sm:w-48 focus:outline-none focus:border-blue-900"
                    />
                  </div>
                </div>
              </div>

              {loading && !overview ? (
                <div className="py-8 text-center text-xs text-slate-500">
                  Loading supervision overview...
                </div>
              ) : filteredStudents.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500 space-y-1.5">
                  <p className="font-medium text-slate-700">
                    {teamFilter === 'mine'
                      ? 'No students assigned to your supervision team yet.'
                      : 'No matching students found.'}
                  </p>
                  <p>
                    {teamFilter === 'mine'
                      ? 'Add a student or switch to "All Students" to view the cohort.'
                      : 'Try clearing your search filter.'}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {filteredStudents.map((s) => {
                    const canManage =
                      currentUser.role === 'admin' || currentUser.role === 'supervisor';
                    const pendingCount = s.milestones.filter(
                      (m) => m.status === 'pending'
                    ).length;
                    const overdueCount = s.milestones.filter(
                      (m) => m.status === 'pending' && m.dueDate < todayIso
                    ).length;

                    return (
                      <div
                        key={s.studentId}
                        className="border border-slate-200 rounded-xl p-4 bg-white space-y-3 flex flex-col justify-between"
                      >
                        <div className="space-y-3">
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                              <AcademicAvatar avatarId={s.avatarId} size="md" />
                              <div className="min-w-0">
                                <button
                                  type="button"
                                  onClick={() => openStudentDetail(s.studentId)}
                                  className="text-sm font-semibold text-slate-900 hover:text-blue-900 truncate block text-left cursor-pointer"
                                >
                                  {s.displayName}
                                </button>
                                <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-1.5">
                                  <span className="font-mono">@{s.username}</span>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-medium text-blue-900">{s.degree}</span>
                                  {s.myRelationship && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span>
                                        {s.myRelationship === 'primary'
                                          ? 'Primary'
                                          : 'Co-Supervisor'}
                                      </span>
                                    </>
                                  )}
                                  {s.completedDegrees.length > 0 && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span className="text-emerald-700 font-medium">
                                        {s.completedDegrees.length} prior degree
                                        {s.completedDegrees.length === 1 ? '' : 's'}
                                      </span>
                                    </>
                                  )}
                                </div>
                              </div>
                            </div>

                            <span
                              className={`text-[11px] font-medium shrink-0 ${
                                s.degreeStatus === 'completed'
                                  ? 'text-emerald-700'
                                  : 'text-slate-600'
                              }`}
                            >
                              {s.degreeStatus === 'completed' ? 'Completed' : 'Active'}
                            </span>
                          </div>

                          <DegreeTimelineBar
                            startDate={s.expectedStartDate}
                            completionDate={s.expectedCompletionDate}
                            degreeStatus={s.degreeStatus}
                            completedAt={s.completedAt}
                          />

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 tabular-nums">
                            <span>
                              Assigned {s.readingActivity.assignedReadCount}/
                              {s.readingActivity.assignedTotal} read
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{pendingCount} pending deadline{pendingCount === 1 ? '' : 's'}</span>
                            {overdueCount > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-red-700 font-semibold">
                                  {overdueCount} overdue
                                </span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => openStudentDetail(s.studentId)}
                            className="text-xs font-medium text-blue-900 hover:underline cursor-pointer"
                          >
                            Open Student Workspace →
                          </button>

                          {canManage &&
                            (s.degreeStatus === 'completed' ? (
                              <button
                                type="button"
                                onClick={() => openEnrollModal(s)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-md whitespace-nowrap cursor-pointer"
                              >
                                <GraduationCap className="w-3.5 h-3.5" />
                                Enroll Next Degree
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => openCompleteModal(s)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-md whitespace-nowrap cursor-pointer"
                              >
                                <Award className="w-3.5 h-3.5" />
                                Mark Degree Complete
                              </button>
                            ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* All Shared Deadlines & Task Dates Board */}
            <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    All Set Deadlines &amp; Task Dates
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Every upcoming meeting, chapter draft, reading target, and submission deadline across your students.
                  </p>
                </div>

                {manageableStudents.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowOverviewAddDeadline((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Deadline
                  </button>
                )}
              </div>

              {showOverviewAddDeadline && manageableStudents.length > 0 && (
                <form
                  onSubmit={handleCreateOverviewMilestone}
                  className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-3"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                        Student
                      </label>
                      <select
                        required
                        value={ovStudentId}
                        onChange={(e) => setOvStudentId(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                      >
                        {manageableStudents.map((s) => (
                          <option key={s.studentId} value={s.studentId}>
                            {s.displayName} ({s.degree})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                        Title
                      </label>
                      <input
                        type="text"
                        required
                        value={ovTitle}
                        onChange={(e) => setOvTitle(e.target.value)}
                        placeholder="e.g., Chapter 2 Draft Review"
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                        Category
                      </label>
                      <select
                        value={ovCategory}
                        onChange={(e) =>
                          setOvCategory(e.target.value as SupervisorMilestoneCategory)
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
                        value={ovDueDate}
                        onChange={(e) => setOvDueDate(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                        Time (Optional)
                      </label>
                      <input
                        type="time"
                        value={ovDueTime}
                        onChange={(e) => setOvDueTime(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                        Linked Paper (Optional — not required)
                      </label>
                      <select
                        value={ovLinkedPaperId}
                        onChange={(e) => setOvLinkedPaperId(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                      >
                        <option value="">No paper linked</option>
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
                      value={ovNotes}
                      onChange={(e) => setOvNotes(e.target.value)}
                      placeholder="Agenda, submission instructions, or feedback focus..."
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                    />
                  </div>

                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowOverviewAddDeadline(false)}
                      className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={savingOverviewMilestone}
                      className="px-3.5 py-1.5 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-md cursor-pointer"
                    >
                      {savingOverviewMilestone ? 'Saving...' : 'Share Deadline'}
                    </button>
                  </div>
                </form>
              )}

              {/* Filters Row */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
                  {(
                    [
                      { id: 'pending', label: 'Pending' },
                      { id: 'overdue', label: 'Overdue' },
                      { id: 'completed', label: 'Completed' },
                      { id: 'all', label: 'All' },
                    ] as const
                  ).map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setDeadlineStatusFilter(st.id)}
                      className={`px-3 py-1 font-medium rounded-md whitespace-nowrap cursor-pointer ${
                        deadlineStatusFilter === st.id
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={deadlineCategoryFilter}
                    onChange={(e) =>
                      setDeadlineCategoryFilter(
                        e.target.value as SupervisorMilestoneCategory | 'all'
                      )
                    }
                    className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-700"
                  >
                    <option value="all">All Categories</option>
                    {MILESTONE_CATEGORIES.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>

                  <div className="relative w-full sm:w-auto">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={deadlineSearch}
                      onChange={(e) => setDeadlineSearch(e.target.value)}
                      placeholder="Search deadlines..."
                      className="pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md w-full sm:w-48 focus:outline-none focus:border-blue-900"
                    />
                  </div>
                </div>
              </div>

              {allDeadlines.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500">
                  No deadlines match the selected filters.
                </p>
              ) : (
                <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg overflow-hidden">
                  {allDeadlines.map(({ student, milestone: m }) => {
                    const isOverdue = m.status === 'pending' && m.dueDate < todayIso;
                    const canManage =
                      currentUser.role === 'admin' || currentUser.role === 'supervisor';

                    return (
                      <div
                        key={m.id}
                        className={`p-3.5 flex flex-wrap items-start justify-between gap-3 ${
                          m.status === 'completed'
                            ? 'bg-slate-50/70'
                            : isOverdue
                              ? 'bg-red-50/30'
                              : 'bg-white'
                        }`}
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                            <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                              {getCategoryLabel(m.category)}
                            </span>
                            <span className="text-slate-300" aria-hidden="true">
                              ·
                            </span>
                            <span
                              className={`font-semibold ${
                                m.status === 'completed'
                                  ? 'line-through text-slate-500'
                                  : 'text-slate-900'
                              }`}
                            >
                              {m.title}
                            </span>
                            <span className="text-slate-300" aria-hidden="true">
                              ·
                            </span>
                            <button
                              type="button"
                              onClick={() => openStudentDetail(student.studentId)}
                              className="font-medium text-blue-900 hover:underline cursor-pointer"
                            >
                              {student.displayName} ({student.degree})
                            </button>
                            {isOverdue && (
                              <>
                                <span className="text-slate-300" aria-hidden="true">
                                  ·
                                </span>
                                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-700">
                                  <AlertTriangle className="w-3 h-3" />
                                  Overdue
                                </span>
                              </>
                            )}
                            {m.status === 'completed' && (
                              <>
                                <span className="text-slate-300" aria-hidden="true">
                                  ·
                                </span>
                                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                                  <CheckCircle2 className="w-3 h-3" />
                                  Completed
                                </span>
                              </>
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
                            <span>Set by @{m.supervisorUsername}</span>
                            {m.linkedPaperId && m.linkedPaperTitle && (
                              <button
                                type="button"
                                onClick={() => onOpenPaperById(m.linkedPaperId!)}
                                className="inline-flex items-center gap-1 text-blue-900 font-medium hover:underline cursor-pointer"
                              >
                                <BookOpen className="w-3 h-3" />
                                {m.linkedPaperTitle}
                              </button>
                            )}
                          </div>

                          {m.notes && <p className="text-xs text-slate-600">{m.notes}</p>}
                        </div>

                        {canManage && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => void handleToggleMilestoneStatus(m)}
                              className={`px-2.5 py-1 text-xs font-medium rounded-md border whitespace-nowrap cursor-pointer ${
                                m.status === 'completed'
                                  ? 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                                  : 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                              }`}
                            >
                              {m.status === 'completed' ? 'Reopen' : 'Mark Complete'}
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
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </main>
      )}

      {/* TAB 2: STUDENTS SPLIT WORKSPACE */}
      {activeTab === 'students' && (
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* Left Directory */}
          <aside
            className={`${
              mobileStudentDetailOpen ? 'hidden lg:flex' : 'flex w-full'
            } lg:w-80 shrink-0 border-r border-slate-200 bg-white flex-col min-h-0`}
          >
            <div className="p-3.5 border-b border-slate-200 space-y-2.5 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                  <GraduationCap className="w-4 h-4 text-blue-900" />
                  Research Students
                </h2>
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
                      onClick={() => {
                        setSelectedStudentId(s.studentId);
                        setMobileStudentDetailOpen(true);
                      }}
                      className={`w-full text-left px-3.5 py-3 flex items-start gap-2.5 transition-colors cursor-pointer ${
                        isSelected ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      <AcademicAvatar avatarId={s.avatarId} size="sm" className="mt-0.5" />
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div>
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
                        </div>

                        <DegreeTimelineBar
                          startDate={s.expectedStartDate}
                          completionDate={s.expectedCompletionDate}
                          degreeStatus={s.degreeStatus}
                          completedAt={s.completedAt}
                          compact
                        />

                        <div className="flex items-center justify-between text-[11px] text-slate-500 tabular-nums">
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
          <main
            className={`${
              mobileStudentDetailOpen ? 'flex flex-col' : 'hidden lg:block'
            } flex-1 min-w-0 min-h-0 overflow-y-auto p-4 sm:p-6`}
          >
            <div className="lg:hidden mb-3 shrink-0">
              <button
                type="button"
                onClick={() => setMobileStudentDetailOpen(false)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-900 hover:underline cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Student Directory
              </button>
            </div>
            {!selectedStudent ? (
              <div className="max-w-md mx-auto py-16 text-center space-y-2">
                <Users className="w-8 h-8 text-slate-300 mx-auto" />
                <p className="text-sm font-medium text-slate-800">Select or add a student</p>
                <p className="text-xs text-slate-500">
                  Manage degree milestones, supervision teams, assigned papers, and shared deadlines.
                </p>
              </div>
            ) : (
              <div className="max-w-4xl mx-auto space-y-5 sm:space-y-6 w-full">
                {/* Student Header Card with Timeline Bar & Degree Completion */}
                <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <AcademicAvatar avatarId={selectedStudent.avatarId} size="lg" />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h1 className="font-display text-lg font-semibold text-slate-900 truncate">
                            {selectedStudent.displayName}
                          </h1>
                          <span className="text-xs font-medium text-blue-900">
                            {selectedStudent.degree}
                          </span>
                          <span className="text-slate-300" aria-hidden="true">
                            ·
                          </span>
                          <span
                            className={`text-xs font-medium ${
                              selectedStudent.degreeStatus === 'completed'
                                ? 'text-emerald-700'
                                : 'text-slate-600'
                            }`}
                          >
                            {selectedStudent.degreeStatus === 'completed'
                              ? 'Degree Completed'
                              : 'In Progress'}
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

                    {canManageSelected && (
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {selectedStudent.degreeStatus === 'completed' ? (
                          <button
                            type="button"
                            onClick={() => openEnrollModal(selectedStudent)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-md whitespace-nowrap cursor-pointer"
                          >
                            <GraduationCap className="w-3.5 h-3.5" />
                            Enroll in New Degree
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => openCompleteModal(selectedStudent)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-md whitespace-nowrap cursor-pointer"
                          >
                            <Award className="w-3.5 h-3.5" />
                            Mark Degree Complete
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="pt-3 border-t border-slate-100">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                      Degree Timeline Progress
                    </div>
                    <DegreeTimelineBar
                      startDate={selectedStudent.expectedStartDate}
                      completionDate={selectedStudent.expectedCompletionDate}
                      degreeStatus={selectedStudent.degreeStatus}
                      completedAt={selectedStudent.completedAt}
                    />
                  </div>
                </div>

                {selectedStudent.degreeStatus === 'completed' && canManageSelected && (
                  <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 text-xs text-emerald-950 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <Award className="w-4 h-4 text-emerald-700 shrink-0" />
                      <span>
                        {selectedStudent.displayName}&apos;s {selectedStudent.degree} was completed
                        {selectedStudent.completedAt ? ` on ${selectedStudent.completedAt}` : ''} and
                        saved to the Supervision Record. You can enroll them in another degree when ready.
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => openEnrollModal(selectedStudent)}
                      className="px-3 py-1.5 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-md whitespace-nowrap cursor-pointer"
                    >
                      Enroll Next Degree
                    </button>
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

                {/* Completed Degrees for this Student */}
                {selectedStudent.completedDegrees.length > 0 && (
                  <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                    <h2 className="font-display text-sm font-semibold text-slate-900 flex items-center gap-2">
                      <Award className="w-4 h-4 text-emerald-700" />
                      Completed Degrees ({selectedStudent.completedDegrees.length})
                    </h2>
                    <div className="divide-y divide-slate-100">
                      {selectedStudent.completedDegrees.map((rec) => (
                        <div key={rec.id} className="py-2.5 text-xs space-y-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-slate-900">
                              {rec.degree}
                              {rec.thesisTitle ? ` — ${rec.thesisTitle}` : ''}
                            </span>
                            <span className="font-mono tabular-nums text-emerald-700 font-medium">
                              {rec.outcome || 'Completed'} · {rec.completedDate}
                            </span>
                          </div>
                          {rec.notes && <p className="text-slate-600">{rec.notes}</p>}
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                {/* Assigned Papers */}
                <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                  <div className="border-b border-slate-100 pb-3">
                    <h2 className="font-display text-sm font-semibold text-slate-900">
                      Assigned Papers (Shared from Your Library)
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Assigning a paper automatically shares it with {selectedStudent.displayName}&apos;s
                      library and tracks reading completion.
                    </p>
                  </div>

                  {canManageSelected && (
                    <form
                      onSubmit={handleAssignPaper}
                      className="grid grid-cols-1 md:grid-cols-12 gap-2.5"
                    >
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
                                className={`inline-flex items-center gap-1 text-[11px] font-medium ${
                                  ap.isRead ? 'text-emerald-700' : 'text-slate-600'
                                }`}
                              >
                                {ap.isRead ? (
                                  <>
                                    <BookCheck className="w-3.5 h-3.5" />
                                    Read
                                  </>
                                ) : (
                                  <>
                                    <BookOpen className="w-3.5 h-3.5" />
                                    Unread
                                  </>
                                )}
                              </span>
                              <span className="text-slate-300" aria-hidden="true">
                                ·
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
                        Chapter deadlines, supervisor meetings, reading targets, and report submissions shared with {selectedStudent.displayName}. Linking a paper is optional.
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
                            Linked Paper (Optional — not required)
                          </label>
                          <select
                            value={msLinkedPaperId}
                            onChange={(e) => setMsLinkedPaperId(e.target.value)}
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                          >
                            <option value="">No paper linked</option>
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
                                      setEditMsCategory(
                                        e.target.value as SupervisorMilestoneCategory
                                      )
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
                                    <option value="">No linked paper (optional)</option>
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
                                    <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                                      {getCategoryLabel(m.category)}
                                    </span>
                                    <span className="text-slate-300" aria-hidden="true">
                                      ·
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
                                      <>
                                        <span className="text-slate-300" aria-hidden="true">
                                          ·
                                        </span>
                                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-700">
                                          <AlertTriangle className="w-3 h-3" />
                                          Overdue
                                        </span>
                                      </>
                                    )}
                                    {m.status === 'completed' && (
                                      <>
                                        <span className="text-slate-300" aria-hidden="true">
                                          ·
                                        </span>
                                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                                          <CheckCircle2 className="w-3 h-3" />
                                          Completed
                                        </span>
                                      </>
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
      )}

      {/* TAB 3: STUDENT SUPERVISION RECORD PAGE */}
      {activeTab === 'records' && (
        <main className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6">
          <div className="max-w-6xl mx-auto space-y-5 sm:space-y-6">
            <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-100">
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    Student Supervision Record
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Completed degrees supervised as primary or co-supervisor, suitable for CV, promotion, and accreditation reporting.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleExportRecordsCsv}
                    disabled={filteredRecords.length === 0}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-md whitespace-nowrap cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPastCompletedDate(getTodayIso());
                      setShowAddPastRecord(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-md whitespace-nowrap cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Past Record
                  </button>
                </div>
              </div>

              {/* Degree Tally Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {DEGREE_OPTIONS.map((deg) => (
                  <div
                    key={deg}
                    className="border border-slate-200 rounded-lg p-3 bg-slate-50/60 flex items-center justify-between"
                  >
                    <span className="text-xs font-medium text-slate-600">{deg}</span>
                    <span className="text-base font-semibold font-mono tabular-nums text-slate-900">
                      {recordDegreeCounts[deg]}
                    </span>
                  </div>
                ))}
              </div>

              {/* Filters */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
                  {(
                    [
                      { id: 'all', label: 'All Supervisions' },
                      { id: 'primary', label: 'Primary Supervisor' },
                      { id: 'co_supervisor', label: 'Co-Supervisor' },
                    ] as const
                  ).map((rf) => (
                    <button
                      key={rf.id}
                      type="button"
                      onClick={() => setRecordRoleFilter(rf.id)}
                      className={`px-3 py-1 font-medium rounded-md whitespace-nowrap cursor-pointer ${
                        recordRoleFilter === rf.id
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {rf.label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={recordDegreeFilter}
                    onChange={(e) =>
                      setRecordDegreeFilter(e.target.value as AcademicDegree | 'all')
                    }
                    className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-700"
                  >
                    <option value="all">All Degrees</option>
                    {DEGREE_OPTIONS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>

                  <div className="relative w-full sm:w-auto">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={recordSearch}
                      onChange={(e) => setRecordSearch(e.target.value)}
                      placeholder="Search student, thesis, outcome..."
                      className="pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md w-full sm:w-56 focus:outline-none focus:border-blue-900"
                    />
                  </div>
                </div>
              </div>

              {filteredRecords.length === 0 ? (
                <div className="py-12 text-center border border-slate-200 rounded-lg bg-slate-50/40 space-y-1.5">
                  <Award className="w-8 h-8 text-slate-300 mx-auto" />
                  <p className="text-xs font-medium text-slate-700">
                    No completed degree records yet
                  </p>
                  <p className="text-xs text-slate-500">
                    Mark a student&apos;s degree as complete in Overview or Students, or log a historical completion using Add Past Record.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg overflow-hidden">
                  {filteredRecords.map((rec) => {
                    const canDelete =
                      currentUser.role === 'admin' ||
                      rec.recordedByUserId === currentUser.id ||
                      rec.myRelationship !== null;

                    return (
                      <div
                        key={rec.id}
                        className="p-4 bg-white flex flex-wrap items-start justify-between gap-4"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                            <span className="font-semibold text-slate-900">
                              {rec.studentDisplayName}
                            </span>
                            {rec.studentUsername && (
                              <span className="font-mono text-slate-500">
                                @{rec.studentUsername}
                              </span>
                            )}
                            <span className="text-slate-300" aria-hidden="true">
                              ·
                            </span>
                            <span className="font-medium text-blue-900">{rec.degree}</span>
                            <span className="text-slate-300" aria-hidden="true">
                              ·
                            </span>
                            <span className="font-medium text-emerald-700">
                              {rec.outcome || 'Completed'}
                            </span>
                            {rec.nextDegree && (
                              <>
                                <span className="text-slate-300" aria-hidden="true">
                                  ·
                                </span>
                                <span className="text-slate-600">
                                  Progressed to {rec.nextDegree}
                                </span>
                              </>
                            )}
                          </div>

                          {rec.thesisTitle && (
                            <div className="text-xs font-medium text-slate-800">
                              {rec.thesisTitle}
                            </div>
                          )}

                          <div className="text-[11.5px] text-slate-500 flex flex-wrap items-center gap-x-3 gap-y-0.5 tabular-nums">
                            <span className="font-mono">
                              Completed {rec.completedDate}
                              {rec.expectedStartDate ? ` (Started ${rec.expectedStartDate})` : ''}
                            </span>
                            <span>
                              Team:{' '}
                              {rec.supervisors
                                .map(
                                  (sup) =>
                                    `${sup.supervisorDisplayName} (${sup.relationshipType === 'primary' ? 'Primary' : 'Co'})`
                                )
                                .join(', ')}
                            </span>
                          </div>

                          {rec.notes && <p className="text-xs text-slate-600">{rec.notes}</p>}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {rec.studentUserId &&
                            overview?.students.some((s) => s.studentId === rec.studentUserId) && (
                              <button
                                type="button"
                                onClick={() => openStudentDetail(rec.studentUserId!)}
                                className="px-2.5 py-1 text-xs font-medium text-blue-900 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md cursor-pointer"
                              >
                                View Student
                              </button>
                            )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteRecord(rec)}
                              title="Delete supervision record"
                              className="p-1.5 text-slate-400 hover:text-red-700 rounded cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </main>
      )}

      {/* TAB 4: NOTIFICATION SETTINGS */}
      {activeTab === 'notifications' && overview && (
        <main className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6">
          <div className="max-w-4xl mx-auto">
            <DeadlineNotificationSettingsPanel
              preferences={overview.notificationPreferences}
              isSupervisor={true}
              onSave={handleSaveNotificationPreferences}
            />
          </div>
        </main>
      )}

      {/* Complete Degree Modal */}
      {completeTarget && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleCompleteDegreeSubmit}
            className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-lg overflow-hidden max-h-[90vh] flex flex-col"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900">
                  Mark Degree Complete
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {completeTarget.displayName} · {completeTarget.degree}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCompleteTarget(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 overflow-y-auto text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                    Completion Date
                  </label>
                  <input
                    type="date"
                    required
                    value={compDate}
                    onChange={(e) => setCompDate(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                    Outcome
                  </label>
                  <select
                    value={compOutcome}
                    onChange={(e) => setCompOutcome(e.target.value)}
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-md"
                  >
                    {OUTCOME_PRESETS.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                  Thesis / Project Title (Optional)
                </label>
                <input
                  type="text"
                  value={compThesisTitle}
                  onChange={(e) => setCompThesisTitle(e.target.value)}
                  placeholder="Final thesis, dissertation, or project title..."
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                  Record Notes (Optional)
                </label>
                <textarea
                  rows={2}
                  value={compNotes}
                  onChange={(e) => setCompNotes(e.target.value)}
                  placeholder="Examiners, institutional fellowship, publications..."
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
                />
              </div>

              <div className="pt-2 border-t border-slate-200 space-y-3">
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={compEnrollNext}
                    onChange={(e) => setCompEnrollNext(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-blue-900"
                  />
                  <span>
                    <span className="font-semibold text-slate-900 block">
                      Immediately enroll student into a next degree
                    </span>
                    <span className="text-slate-500">
                      Leave unchecked to mark the current degree completed (you can enroll them in another degree later).
                    </span>
                  </span>
                </label>

                {compEnrollNext && (
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                          Next Degree
                        </label>
                        <select
                          value={compNextDegree}
                          onChange={(e) => setCompNextDegree(e.target.value as AcademicDegree)}
                          className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-md"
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
                          value={compNextStart}
                          onChange={(e) => setCompNextStart(e.target.value)}
                          className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-md"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                          Expected Completion
                        </label>
                        <input
                          type="date"
                          value={compNextEnd}
                          onChange={(e) => setCompNextEnd(e.target.value)}
                          className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-md"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                        New Degree Notes (Optional)
                      </label>
                      <input
                        type="text"
                        value={compNextNotes}
                        onChange={(e) => setCompNextNotes(e.target.value)}
                        placeholder="Research topic or proposal focus..."
                        className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-md"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setCompleteTarget(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={completingDegree}
                className="px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg cursor-pointer"
              >
                {completingDegree ? 'Saving...' : 'Save to Supervision Record'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Enroll New Degree Modal */}
      {enrollTarget && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleEnrollDegreeSubmit}
            className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-md max-h-[92dvh] overflow-y-auto"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900">
                  Enroll in New Degree
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {enrollTarget.displayName} (previously {enrollTarget.degree})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEnrollTarget(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 text-xs">
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                  Degree
                </label>
                <select
                  value={enrollDegree}
                  onChange={(e) => setEnrollDegree(e.target.value as AcademicDegree)}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-md"
                >
                  {DEGREE_OPTIONS.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                    Start Date
                  </label>
                  <input
                    type="date"
                    value={enrollStart}
                    onChange={(e) => setEnrollStart(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                    Expected Completion
                  </label>
                  <input
                    type="date"
                    value={enrollEnd}
                    onChange={(e) => setEnrollEnd(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                  Research Topic / Notes (Optional)
                </label>
                <textarea
                  rows={2}
                  value={enrollNotes}
                  onChange={(e) => setEnrollNotes(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEnrollTarget(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={enrollingDegree}
                className="px-4 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-lg cursor-pointer"
              >
                {enrollingDegree ? 'Enrolling...' : 'Enroll Student'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Add Past Supervision Record Modal */}
      {showAddPastRecord && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleAddPastRecordSubmit}
            className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-lg overflow-hidden max-h-[90vh] flex flex-col"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
              <h3 className="font-display text-base font-semibold text-slate-900">
                Add Historical Supervision Record
              </h3>
              <button
                type="button"
                onClick={() => setShowAddPastRecord(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 overflow-y-auto text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                    Student Full Name
                  </label>
                  <input
                    type="text"
                    required
                    value={pastStudentName}
                    onChange={(e) => setPastStudentName(e.target.value)}
                    placeholder="e.g., Thabo Mokoena"
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                    @username (Optional)
                  </label>
                  <input
                    type="text"
                    value={pastStudentUsername}
                    onChange={(e) => setPastStudentUsername(e.target.value)}
                    placeholder="Link if student has an account"
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                    Degree
                  </label>
                  <select
                    value={pastDegree}
                    onChange={(e) => setPastDegree(e.target.value as AcademicDegree)}
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-md"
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
                    My Role
                  </label>
                  <select
                    value={pastRelationship}
                    onChange={(e) =>
                      setPastRelationship(e.target.value as SupervisionRelationship)
                    }
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-md"
                  >
                    <option value="primary">Primary Supervisor</option>
                    <option value="co_supervisor">Co-Supervisor</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                    Outcome
                  </label>
                  <select
                    value={pastOutcome}
                    onChange={(e) => setPastOutcome(e.target.value)}
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-md"
                  >
                    {OUTCOME_PRESETS.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                    Start Date (Opt.)
                  </label>
                  <input
                    type="date"
                    value={pastStartDate}
                    onChange={(e) => setPastStartDate(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                    Expected End (Opt.)
                  </label>
                  <input
                    type="date"
                    value={pastExpectedDate}
                    onChange={(e) => setPastExpectedDate(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                    Completed Date
                  </label>
                  <input
                    type="date"
                    required
                    value={pastCompletedDate}
                    onChange={(e) => setPastCompletedDate(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                  Thesis / Project Title (Optional)
                </label>
                <input
                  type="text"
                  value={pastThesisTitle}
                  onChange={(e) => setPastThesisTitle(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                  Notes (Optional)
                </label>
                <textarea
                  rows={2}
                  value={pastNotes}
                  onChange={(e) => setPastNotes(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowAddPastRecord(false)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingPastRecord}
                className="px-4 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-lg cursor-pointer"
              >
                {savingPastRecord ? 'Saving...' : 'Add Record'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Add Student Modal */}
      {showAddStudent && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-lg max-h-[92dvh] overflow-y-auto">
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
                    Share this one-time recovery key with {createdRecoveryInfo.displayName} so they
                    can reset their password if needed. It will not be shown again.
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
                    {copiedRecovery ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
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
        description={`Remove "${confirmDeleteMilestone?.title || ''}" from the schedule?`}
        confirmLabel="Delete"
        busy={deletingMilestone}
        onConfirm={() => void handleConfirmDeleteMilestone()}
        onCancel={() => setConfirmDeleteMilestone(null)}
      />

      <ConfirmDialog
        open={confirmDeleteRecord !== null}
        title="Delete Supervision Record"
        description={`Remove the ${confirmDeleteRecord?.degree || ''} record for ${confirmDeleteRecord?.studentDisplayName || 'this student'}?`}
        confirmLabel="Delete"
        busy={deletingRecord}
        onConfirm={() => void handleConfirmDeleteRecord()}
        onCancel={() => setConfirmDeleteRecord(null)}
      />
    </div>
  );
};
