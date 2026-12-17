import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Bell,
  BookCheck,
  BookOpen,
  Calendar,
  CheckCircle2,
  Clock,
  GraduationCap,
  Users,
} from 'lucide-react';
import { AcademicAvatar } from './AcademicAvatar.tsx';
import {
  DeadlineNotificationSettingsPanel,
  DegreeTimelineBar,
} from './SupervisionShared.tsx';
import { api } from '../lib/api.ts';
import { formatAuthorsSummary } from '../lib/citationFormatter.ts';
import type {
  NotificationPreferences,
  StudentSupervisionOverview,
  SupervisorMilestone,
  SupervisorMilestoneCategory,
} from '../types/folio.ts';

interface StudentSupervisionViewProps {
  onOpenPaperById: (paperId: string) => void;
  onToggleReadById: (paperId: string, currentlyRead: boolean) => Promise<void>;
  onNotificationsChanged?: () => void;
  onNotify: (msg: string) => void;
}

const CATEGORY_LABELS: Record<SupervisorMilestoneCategory, string> = {
  chapter: 'Chapter',
  meeting: 'Meeting',
  reading: 'Reading',
  submission: 'Submission',
  report: 'Report',
  other: 'Other',
};

export const StudentSupervisionView: React.FC<StudentSupervisionViewProps> = ({
  onOpenPaperById,
  onToggleReadById,
  onNotificationsChanged,
  onNotify,
}) => {
  const [data, setData] = useState<StudentSupervisionOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [togglingPaperId, setTogglingPaperId] = useState<string | null>(null);
  const [togglingMilestoneId, setTogglingMilestoneId] = useState<string | null>(null);
  const [showNotifSettings, setShowNotifSettings] = useState(false);

  const onNotificationsChangedRef = useRef(onNotificationsChanged);
  onNotificationsChangedRef.current = onNotificationsChanged;
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getMySupervision();
      setData(res);
      onNotificationsChangedRef.current?.();
    } catch (err) {
      onNotifyRef.current(
        err instanceof Error ? err.message : 'Failed to load supervision overview'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleToggleAssignedRead(paperId: string, currentlyRead: boolean) {
    setTogglingPaperId(paperId);
    try {
      await onToggleReadById(paperId, currentlyRead);
      await loadData();
    } finally {
      setTogglingPaperId(null);
    }
  }

  async function handleToggleMilestone(m: SupervisorMilestone) {
    setTogglingMilestoneId(m.id);
    const nextStatus = m.status === 'completed' ? 'pending' : 'completed';
    try {
      const res = await api.updateSupervisorMilestone(m.id, { status: nextStatus });
      setData((prev) =>
        prev
          ? {
              ...prev,
              milestones: prev.milestones.map((item) =>
                item.id === m.id ? res.milestone : item
              ),
            }
          : prev
      );
      onNotificationsChanged?.();
      onNotify(nextStatus === 'completed' ? `Completed "${m.title}"` : `Reopened "${m.title}"`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update deadline status');
    } finally {
      setTogglingMilestoneId(null);
    }
  }

  async function handleSaveNotificationPreferences(patch: Partial<NotificationPreferences>) {
    try {
      const updated = await api.updateNotificationPreferences(patch);
      setData((prev) => (prev ? { ...prev, notificationPreferences: updated } : prev));
      onNotificationsChanged?.();
      onNotify('Saved deadline notification preferences');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save notification preferences');
    }
  }

  const todayIso = new Date().toISOString().slice(0, 10);

  if (loading && !data) {
    return (
      <div className="flex-1 flex items-center justify-center bg-slate-50 text-xs text-slate-500">
        Loading your supervision overview...
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex-1 flex items-center justify-center bg-slate-50 text-xs text-slate-500">
        Unable to load supervision data.
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-slate-50 p-4 sm:p-6">
      <div className="max-w-4xl mx-auto space-y-5 sm:space-y-6">
        {/* Degree & Timeline Header */}
        <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-900 shrink-0">
                <GraduationCap className="w-5 h-5" />
              </div>
              <div>
                <h1 className="font-display text-lg font-semibold text-slate-900">
                  My Supervision &amp; Milestones
                </h1>
                <div className="text-xs text-slate-600 mt-0.5 flex flex-wrap items-center gap-2">
                  <span className="font-medium text-blue-900">{data.profile.degree}</span>
                  <span className="text-slate-300" aria-hidden="true">
                    ·
                  </span>
                  <span
                    className={
                      data.profile.degreeStatus === 'completed'
                        ? 'font-medium text-emerald-700'
                        : 'text-slate-600'
                    }
                  >
                    {data.profile.degreeStatus === 'completed' ? 'Completed' : 'In Progress'}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 sm:gap-5 text-xs tabular-nums">
              <div className="text-right">
                <div className="text-[11px] text-slate-500">Read This Year</div>
                <div className="text-base font-semibold font-mono text-slate-900">
                  {data.readingActivity.papersReadThisYear}
                </div>
              </div>
              <div className="text-right">
                <div className="text-[11px] text-slate-500">Assigned Read</div>
                <div className="text-base font-semibold font-mono text-slate-900">
                  {data.readingActivity.assignedReadCount} / {data.readingActivity.assignedTotal}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowNotifSettings((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border whitespace-nowrap shrink-0 cursor-pointer ${
                  showNotifSettings
                    ? 'bg-blue-900 text-white border-blue-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                <Bell className="w-3.5 h-3.5" />
                Notification Settings
              </button>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
              Degree Timeline Progress
            </div>
            <DegreeTimelineBar
              startDate={data.profile.expectedStartDate}
              completionDate={data.profile.expectedCompletionDate}
              degreeStatus={data.profile.degreeStatus}
              completedAt={data.profile.completedAt}
            />
          </div>
        </section>

        {showNotifSettings && (
          <DeadlineNotificationSettingsPanel
            preferences={data.notificationPreferences}
            isSupervisor={false}
            onSave={handleSaveNotificationPreferences}
          />
        )}

        {/* Supervision Team */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h2 className="font-display text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Users className="w-4 h-4 text-blue-900" />
            Supervision Team
          </h2>

          {!data.primarySupervisor && data.coSupervisors.length === 0 ? (
            <p className="text-xs text-slate-500">
              No supervisors are assigned to your profile yet.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {data.primarySupervisor && (
                <div className="border border-blue-200 bg-blue-50/40 rounded-lg p-3 flex items-center gap-3">
                  <AcademicAvatar avatarId={data.primarySupervisor.avatarId} size="md" />
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-blue-900">
                      Primary Supervisor
                    </div>
                    <div className="text-xs font-semibold text-slate-900 truncate">
                      {data.primarySupervisor.displayName}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 truncate">
                      @{data.primarySupervisor.username}
                    </div>
                  </div>
                </div>
              )}

              {data.coSupervisors.map((co) => (
                <div
                  key={co.userId}
                  className="border border-slate-200 bg-slate-50/70 rounded-lg p-3 flex items-center gap-3"
                >
                  <AcademicAvatar avatarId={co.avatarId} size="md" />
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Co-Supervisor
                    </div>
                    <div className="text-xs font-semibold text-slate-900 truncate">
                      {co.displayName}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 truncate">
                      @{co.username}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {data.profile.notes && (
            <div className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5">
              {data.profile.notes}
            </div>
          )}
        </section>

        {/* Shared Deadlines & Task Dates */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div>
            <h2 className="font-display text-sm font-semibold text-slate-900">
              Shared Deadlines &amp; Task Dates
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Upcoming chapter deadlines, supervisor meetings, reading targets, and report dates.
            </p>
          </div>

          {data.milestones.length === 0 ? (
            <p className="text-xs text-slate-500 py-2">
              No deadlines or meeting dates have been scheduled yet.
            </p>
          ) : (
            <div className="space-y-2.5">
              {data.milestones.map((m) => {
                const isOverdue = m.status === 'pending' && m.dueDate < todayIso;
                return (
                  <div
                    key={m.id}
                    className={`border rounded-lg p-3.5 flex flex-wrap items-start justify-between gap-3 ${
                      m.status === 'completed'
                        ? 'bg-slate-50/70 border-slate-200'
                        : isOverdue
                          ? 'bg-red-50/40 border-red-200'
                          : 'bg-white border-slate-200'
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                          {CATEGORY_LABELS[m.category] || m.category}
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
                        <span>Set by {m.supervisorDisplayName}</span>
                      </div>

                      {m.notes && <p className="text-xs text-slate-600 mt-1">{m.notes}</p>}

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

                    <button
                      type="button"
                      disabled={togglingMilestoneId === m.id}
                      onClick={() => void handleToggleMilestone(m)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border cursor-pointer shrink-0 ${
                        m.status === 'completed'
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {m.status === 'completed' ? 'Completed' : 'Mark Completed'}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Assigned Readings */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div>
            <h2 className="font-display text-sm font-semibold text-slate-900">
              Assigned Readings
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Papers assigned and shared directly by your supervisors.
            </p>
          </div>

          {data.assignedPapers.length === 0 ? (
            <p className="text-xs text-slate-500 py-2">No papers have been assigned yet.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {data.assignedPapers.map((ap) => (
                <div
                  key={ap.id}
                  className="py-3 flex flex-wrap items-start justify-between gap-3"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="text-xs font-semibold text-slate-900">{ap.title}</div>
                    <div className="text-[11.5px] text-slate-500">
                      {formatAuthorsSummary(ap.authors)} · {ap.year || 'n.d.'}
                      {ap.venue ? ` · ${ap.venue}` : ''} · Assigned by {ap.assignedByDisplayName}
                    </div>
                    {ap.note && (
                      <div className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5">
                        {ap.note}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onOpenPaperById(ap.paperId)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-md cursor-pointer"
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      Open PDF
                    </button>
                    <button
                      type="button"
                      disabled={togglingPaperId === ap.paperId}
                      onClick={() => void handleToggleAssignedRead(ap.paperId, ap.isRead)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border cursor-pointer ${
                        ap.isRead
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      <BookCheck className="w-3.5 h-3.5" />
                      {ap.isRead ? 'Read' : 'Mark Read'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Completed Degrees History */}
        {data.completedDegrees.length > 0 && (
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h2 className="font-display text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Award className="w-4 h-4 text-emerald-700" />
              Completed Degrees History
            </h2>
            <div className="divide-y divide-slate-100">
              {data.completedDegrees.map((rec) => (
                <div key={rec.id} className="py-3 space-y-1 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-semibold text-slate-900">
                      {rec.degree}
                      {rec.thesisTitle ? ` — ${rec.thesisTitle}` : ''}
                    </div>
                    <span className="font-mono tabular-nums text-emerald-700 font-medium">
                      {rec.outcome || 'Completed'} · {rec.completedDate}
                    </span>
                  </div>
                  <div className="text-[11.5px] text-slate-500">
                    {rec.expectedStartDate ? `Started ${rec.expectedStartDate} · ` : ''}
                    Supervisors:{' '}
                    {rec.supervisors
                      .map(
                        (s) =>
                          `${s.supervisorDisplayName} (${s.relationshipType === 'primary' ? 'Primary' : 'Co'})`
                      )
                      .join(', ')}
                  </div>
                  {rec.notes && <p className="text-slate-600">{rec.notes}</p>}
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
};
