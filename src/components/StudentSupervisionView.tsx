import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  BookCheck,
  BookOpen,
  Calendar,
  CheckCircle2,
  Circle,
  Clock,
  FileText,
  GraduationCap,
  Users,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { formatAuthorsSummary } from '../lib/citationFormatter.ts';
import type {
  StudentSupervisionOverview,
  SupervisorMilestone,
  SupervisorMilestoneCategory,
  UserPublic,
} from '../types/folio.ts';
import { AcademicAvatar } from './AcademicAvatar.tsx';

const CATEGORY_LABELS: Record<SupervisorMilestoneCategory, string> = {
  chapter: 'Chapter',
  meeting: 'Meeting',
  reading: 'Reading',
  submission: 'Submission',
  report: 'Report',
  other: 'Task',
};

export const StudentSupervisionView: React.FC<{
  currentUser: UserPublic;
  onOpenPaperById: (paperId: string) => void;
  onToggleReadById: (paperId: string, currentlyRead: boolean) => Promise<void>;
  onNotify: (msg: string) => void;
}> = ({ currentUser, onOpenPaperById, onToggleReadById, onNotify }) => {
  const [data, setData] = useState<StudentSupervisionOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const overview = await api.getMySupervisionOverview();
      setData(overview);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load supervision overview');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleToggleMilestone(ms: SupervisorMilestone) {
    setUpdatingId(ms.id);
    try {
      const nextStatus = ms.status === 'completed' ? 'pending' : 'completed';
      const res = await api.updateSupervisorMilestone(ms.id, { status: nextStatus });
      setData(res.data);
      onNotify(nextStatus === 'completed' ? 'Marked task completed' : 'Marked task pending');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update deadline status');
    } finally {
      setUpdatingId(null);
    }
  }

  async function handleToggleAssignedRead(paperId: string, currentlyRead: boolean) {
    setUpdatingId(paperId);
    try {
      await onToggleReadById(paperId, currentlyRead);
      await loadData();
    } finally {
      setUpdatingId(null);
    }
  }

  if (loading && !data) {
    return (
      <div className="max-w-5xl mx-auto p-8 text-xs text-slate-500">
        Loading your supervision overview...
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="max-w-5xl mx-auto p-8">
        <div className="p-4 border border-red-200 bg-red-50 rounded-lg text-xs text-red-800 flex items-center justify-between gap-4">
          <span>{error || 'Supervision details unavailable'}</span>
          <button
            type="button"
            onClick={() => void loadData()}
            className="px-3 py-1.5 font-medium text-red-900 bg-white border border-red-200 rounded cursor-pointer"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  const todayIso = new Date().toISOString().slice(0, 10);

  return (
    <div className="max-w-5xl mx-auto p-6 space-y-6">
      {/* Header & Academic Profile */}
      <div className="border-b border-slate-200 pb-5 flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <AcademicAvatar avatarId={currentUser.avatarId} size="lg" />
          <div>
            <h1 className="font-display text-xl font-bold text-slate-900 flex items-center gap-2">
              <GraduationCap className="w-5 h-5 text-blue-900" />
              My Supervision
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 tabular-nums">
              <span className="font-semibold text-slate-800">{data.profile.degree}</span>
              {data.profile.expectedStartDate && (
                <span>Start: {data.profile.expectedStartDate}</span>
              )}
              {data.profile.expectedCompletionDate && (
                <span>Expected Completion: {data.profile.expectedCompletionDate}</span>
              )}
            </div>
            {data.profile.notes && (
              <p className="mt-2 text-xs text-slate-600 max-w-2xl leading-relaxed">
                {data.profile.notes}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Reading Progress KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg">
          <div className="text-[11px] font-medium text-slate-500">Papers Read This Year</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900">
            {data.readingActivity.papersReadThisYear}
          </div>
        </div>
        <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg">
          <div className="text-[11px] font-medium text-slate-500">Papers Read All-Time</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900">
            {data.readingActivity.papersReadAllTime}
          </div>
        </div>
        <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg">
          <div className="text-[11px] font-medium text-slate-500">Assigned Readings Completed</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900">
            {data.readingActivity.assignedReadCount} / {data.readingActivity.assignedTotal}
          </div>
        </div>
      </div>

      {/* Supervision Team */}
      <section className="border border-slate-200 rounded-xl bg-white p-5 space-y-3">
        <h2 className="text-xs font-semibold text-slate-900 uppercase tracking-wide flex items-center gap-1.5">
          <Users className="w-4 h-4 text-blue-900" />
          Supervision Team
        </h2>

        {!data.primarySupervisor && data.coSupervisors.length === 0 ? (
          <p className="text-xs text-slate-500">
            No primary or co-supervisors have been assigned to your account yet.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {data.primarySupervisor && (
              <div className="p-3.5 border border-blue-200 bg-blue-50/40 rounded-lg flex items-center gap-3">
                <AcademicAvatar avatarId={data.primarySupervisor.avatarId} size="md" />
                <div className="min-w-0">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-blue-900">
                    Primary Supervisor
                  </div>
                  <div className="text-xs font-semibold text-slate-900 truncate">
                    {data.primarySupervisor.displayName}
                  </div>
                  <div className="text-[11px] text-slate-600 font-mono truncate">
                    @{data.primarySupervisor.username}
                    {data.primarySupervisor.email ? ` · ${data.primarySupervisor.email}` : ''}
                  </div>
                </div>
              </div>
            )}
            {data.coSupervisors.map((sup) => (
              <div
                key={sup.userId}
                className="p-3.5 border border-slate-200 bg-slate-50 rounded-lg flex items-center gap-3"
              >
                <AcademicAvatar avatarId={sup.avatarId} size="md" />
                <div className="min-w-0">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    Co-Supervisor
                  </div>
                  <div className="text-xs font-semibold text-slate-900 truncate">
                    {sup.displayName}
                  </div>
                  <div className="text-[11px] text-slate-600 font-mono truncate">
                    @{sup.username}
                    {sup.email ? ` · ${sup.email}` : ''}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Shared Deadlines & Meetings */}
      <section className="border border-slate-200 rounded-xl bg-white p-5 space-y-3">
        <h2 className="text-xs font-semibold text-slate-900 uppercase tracking-wide flex items-center gap-1.5">
          <Calendar className="w-4 h-4 text-blue-900" />
          Deadlines, Submissions & Meetings
        </h2>

        {data.milestones.length === 0 ? (
          <p className="text-xs text-slate-500">
            No supervisor deadlines or meetings scheduled yet.
          </p>
        ) : (
          <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg">
            {data.milestones.map((ms) => {
              const overdue = ms.status === 'pending' && ms.dueDate < todayIso;
              return (
                <div
                  key={ms.id}
                  className="px-4 py-3 flex items-start justify-between gap-3"
                >
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <button
                      type="button"
                      disabled={updatingId === ms.id}
                      onClick={() => void handleToggleMilestone(ms)}
                      title={ms.status === 'completed' ? 'Mark pending' : 'Mark completed'}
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
                          {CATEGORY_LABELS[ms.category] || 'Task'}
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
                        <span>From @{ms.supervisorUsername}</span>
                      </div>
                      {ms.notes && <p className="mt-1 text-xs text-slate-600">{ms.notes}</p>}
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

                  <button
                    type="button"
                    disabled={updatingId === ms.id}
                    onClick={() => void handleToggleMilestone(ms)}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded border whitespace-nowrap shrink-0 cursor-pointer ${
                      ms.status === 'completed'
                        ? 'text-emerald-800 bg-emerald-50 border-emerald-200'
                        : 'text-slate-700 bg-white border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {ms.status === 'completed' ? 'Completed' : 'Pending'}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Assigned Readings */}
      <section className="border border-slate-200 rounded-xl bg-white p-5 space-y-3">
        <h2 className="text-xs font-semibold text-slate-900 uppercase tracking-wide flex items-center gap-1.5">
          <BookOpen className="w-4 h-4 text-blue-900" />
          Assigned Papers
        </h2>

        {data.assignedPapers.length === 0 ? (
          <p className="text-xs text-slate-500">No papers assigned by your supervisors yet.</p>
        ) : (
          <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg">
            {data.assignedPapers.map((ap) => (
              <div
                key={ap.id}
                className="px-4 py-3 flex flex-wrap items-start justify-between gap-3"
              >
                <div className="min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => onOpenPaperById(ap.paperId)}
                    className="text-xs font-semibold text-slate-900 hover:text-blue-900 hover:underline text-left cursor-pointer"
                  >
                    {ap.title}
                  </button>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    {formatAuthorsSummary(ap.authors)} · {ap.year || 'n.d.'}
                    {ap.venue ? ` · ${ap.venue}` : ''} · Assigned by @{ap.assignedByUsername}
                  </div>
                  {ap.note && (
                    <p className="mt-1 text-xs text-slate-700 italic">“{ap.note}”</p>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={updatingId === ap.paperId}
                    onClick={() => void handleToggleAssignedRead(ap.paperId, ap.isRead)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border whitespace-nowrap cursor-pointer ${
                      ap.isRead
                        ? 'text-emerald-800 bg-emerald-50 border-emerald-200 hover:bg-emerald-100'
                        : 'text-slate-700 bg-white border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    <BookCheck className="w-3.5 h-3.5" />
                    {ap.isRead ? 'Read' : 'Mark Read'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenPaperById(ap.paperId)}
                    className="px-2.5 py-1 text-[11px] font-medium text-white bg-blue-900 hover:bg-blue-800 rounded whitespace-nowrap cursor-pointer"
                  >
                    Open PDF
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
