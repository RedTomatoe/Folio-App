import React, { useEffect, useState } from 'react';
import { Bell, Save } from 'lucide-react';
import type { DegreeStatus, NotificationPreferences } from '../types/folio.ts';

export interface TimelineComputation {
  percent: number;
  hasDates: boolean;
  isOverdue: boolean;
  isNearEnd: boolean;
  isCompleted: boolean;
  statusLabel: string;
}

function parseIsoDayMs(iso: string): number | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const ms = Date.parse(`${iso}T00:00:00Z`);
  return Number.isFinite(ms) ? ms : null;
}

export function calculateDegreeTimeline(
  startDate: string,
  completionDate: string,
  degreeStatus: DegreeStatus,
  completedAt?: string
): TimelineComputation {
  if (degreeStatus === 'completed') {
    return {
      percent: 100,
      hasDates: Boolean(startDate || completionDate),
      isOverdue: false,
      isNearEnd: false,
      isCompleted: true,
      statusLabel: completedAt ? `Completed ${completedAt}` : 'Degree completed',
    };
  }

  const startMs = parseIsoDayMs(startDate);
  const endMs = parseIsoDayMs(completionDate);
  const nowDayIso = new Date().toISOString().slice(0, 10);
  const todayMs = Date.parse(`${nowDayIso}T00:00:00Z`);

  if (startMs === null || endMs === null || endMs <= startMs) {
    return {
      percent: 0,
      hasDates: false,
      isOverdue: false,
      isNearEnd: false,
      isCompleted: false,
      statusLabel:
        startDate || completionDate
          ? 'Set both start & completion dates'
          : 'Timeline dates not set',
    };
  }

  const totalSpan = endMs - startMs;
  const elapsed = todayMs - startMs;
  const rawPct = Math.round((elapsed / totalSpan) * 100);
  const percent = Math.max(0, Math.min(100, rawPct));
  const diffDays = Math.round((endMs - todayMs) / (24 * 60 * 60 * 1000));

  if (diffDays < 0) {
    const overdueDays = Math.abs(diffDays);
    return {
      percent: 100,
      hasDates: true,
      isOverdue: true,
      isNearEnd: false,
      isCompleted: false,
      statusLabel: `${overdueDays}d past expected completion`,
    };
  }

  if (diffDays === 0) {
    return {
      percent,
      hasDates: true,
      isOverdue: false,
      isNearEnd: true,
      isCompleted: false,
      statusLabel: 'Expected completion today',
    };
  }

  const remainingLabel =
    diffDays <= 45
      ? `${diffDays}d left`
      : `~${Math.max(1, Math.round(diffDays / 30.4375))} mo left`;

  return {
    percent,
    hasDates: true,
    isOverdue: false,
    isNearEnd: percent >= 85,
    isCompleted: false,
    statusLabel: remainingLabel,
  };
}

interface DegreeTimelineBarProps {
  startDate: string;
  completionDate: string;
  degreeStatus: DegreeStatus;
  completedAt?: string;
  compact?: boolean;
}

export const DegreeTimelineBar: React.FC<DegreeTimelineBarProps> = ({
  startDate,
  completionDate,
  degreeStatus,
  completedAt,
  compact = false,
}) => {
  const info = calculateDegreeTimeline(startDate, completionDate, degreeStatus, completedAt);
  const fillClass = info.isCompleted
    ? 'bg-emerald-600'
    : info.isOverdue
      ? 'bg-red-600'
      : info.isNearEnd
        ? 'bg-amber-600'
        : 'bg-blue-900';

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] tabular-nums">
        <span className="font-mono text-slate-600">
          {startDate || '—'} → {completionDate || '—'}
        </span>
        <span
          className={
            info.isCompleted
              ? 'font-medium text-emerald-700'
              : info.isOverdue
                ? 'font-semibold text-red-700'
                : 'text-slate-600'
          }
        >
          {info.hasDates || info.isCompleted ? (
            <>
              <span className="font-mono font-semibold">{info.percent}%</span>
              <span className="text-slate-300 mx-1.5" aria-hidden="true">
                ·
              </span>
              <span>{info.statusLabel}</span>
            </>
          ) : (
            <span>{info.statusLabel}</span>
          )}
        </span>
      </div>
      <div
        className={`w-full rounded-full bg-slate-200 overflow-hidden ${compact ? 'h-1.5' : 'h-2'}`}
        role="progressbar"
        aria-valuenow={info.percent}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`Degree timeline progress: ${info.percent}%`}
      >
        <div
          className={`h-full rounded-full transition-all duration-300 ${fillClass}`}
          style={{ width: `${info.percent}%` }}
        />
      </div>
    </div>
  );
};

interface DeadlineNotificationSettingsPanelProps {
  preferences: NotificationPreferences;
  isSupervisor: boolean;
  onSave: (patch: Partial<NotificationPreferences>) => Promise<void>;
}

const LEAD_DAY_OPTIONS = [
  { value: 0, label: 'On due date (0 days before)' },
  { value: 1, label: '1 day before due date' },
  { value: 2, label: '2 days before due date' },
  { value: 3, label: '3 days before due date' },
  { value: 5, label: '5 days before due date' },
  { value: 7, label: '7 days before due date' },
  { value: 14, label: '14 days before due date' },
  { value: 30, label: '30 days before due date' },
];

export const DeadlineNotificationSettingsPanel: React.FC<
  DeadlineNotificationSettingsPanelProps
> = ({ preferences, isSupervisor, onSave }) => {
  const [draft, setDraft] = useState<NotificationPreferences>(preferences);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft(preferences);
  }, [preferences]);

  const isDirty =
    draft.notifyOnDeadlineCreated !== preferences.notifyOnDeadlineCreated ||
    draft.notifyOnDeadlineCompleted !== preferences.notifyOnDeadlineCompleted ||
    draft.notifyUpcomingDeadlines !== preferences.notifyUpcomingDeadlines ||
    draft.reminderDaysBefore !== preferences.reminderDaysBefore ||
    draft.notifyOverdueDeadlines !== preferences.notifyOverdueDeadlines ||
    draft.includeSelfCreated !== preferences.includeSelfCreated;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave(draft);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
        <div className="flex items-center gap-2">
          <Bell className="w-4 h-4 text-blue-900 shrink-0" />
          <div>
            <h2 className="font-display text-sm font-semibold text-slate-900">
              Individual Deadline Notification Settings
            </h2>
            <p className="text-xs text-slate-500">
              Choose which supervision deadline updates, reminders, and overdue alerts appear in your notification inbox.
            </p>
          </div>
        </div>
        <button
          type="submit"
          disabled={saving || !isDirty}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Save className="w-3.5 h-3.5" />
          {saving ? 'Saving...' : 'Save Preferences'}
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
        <label className="flex items-start gap-2.5 p-3 border border-slate-200 rounded-lg bg-slate-50/50 cursor-pointer">
          <input
            type="checkbox"
            checked={draft.notifyOnDeadlineCreated}
            onChange={(e) =>
              setDraft((prev) => ({ ...prev, notifyOnDeadlineCreated: e.target.checked }))
            }
            className="mt-0.5 rounded border-slate-300 text-blue-900"
          />
          <div>
            <span className="font-medium text-slate-900 block">
              New Deadlines &amp; Scheduled Dates
            </span>
            <span className="text-slate-500">
              Alert me when a supervisor schedules or shares a chapter, meeting, reading, or submission date.
            </span>
          </div>
        </label>

        <label className="flex items-start gap-2.5 p-3 border border-slate-200 rounded-lg bg-slate-50/50 cursor-pointer">
          <input
            type="checkbox"
            checked={draft.notifyOnDeadlineCompleted}
            onChange={(e) =>
              setDraft((prev) => ({ ...prev, notifyOnDeadlineCompleted: e.target.checked }))
            }
            className="mt-0.5 rounded border-slate-300 text-blue-900"
          />
          <div>
            <span className="font-medium text-slate-900 block">
              Completion &amp; Status Updates
            </span>
            <span className="text-slate-500">
              Alert me when a shared deadline is marked completed or reopened by another team member.
            </span>
          </div>
        </label>

        <div className="p-3 border border-slate-200 rounded-lg bg-slate-50/50 space-y-2.5">
          <label className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={draft.notifyUpcomingDeadlines}
              onChange={(e) =>
                setDraft((prev) => ({ ...prev, notifyUpcomingDeadlines: e.target.checked }))
              }
              className="mt-0.5 rounded border-slate-300 text-blue-900"
            />
            <div>
              <span className="font-medium text-slate-900 block">Upcoming Due Reminders</span>
              <span className="text-slate-500">
                Notify before a pending deadline or meeting date arrives.
              </span>
            </div>
          </label>
          <div className="pl-6">
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              Reminder Lead Time
            </label>
            <select
              disabled={!draft.notifyUpcomingDeadlines}
              value={draft.reminderDaysBefore}
              onChange={(e) =>
                setDraft((prev) => ({ ...prev, reminderDaysBefore: Number(e.target.value) }))
              }
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-900 disabled:bg-slate-100 disabled:text-slate-400"
            >
              {LEAD_DAY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="space-y-3">
          <label className="flex items-start gap-2.5 p-3 border border-slate-200 rounded-lg bg-slate-50/50 cursor-pointer">
            <input
              type="checkbox"
              checked={draft.notifyOverdueDeadlines}
              onChange={(e) =>
                setDraft((prev) => ({ ...prev, notifyOverdueDeadlines: e.target.checked }))
              }
              className="mt-0.5 rounded border-slate-300 text-blue-900"
            />
            <div>
              <span className="font-medium text-slate-900 block">Overdue Alerts</span>
              <span className="text-slate-500">
                Notify when a shared deadline passes its due date without being completed.
              </span>
            </div>
          </label>

          {isSupervisor && (
            <label className="flex items-start gap-2.5 p-3 border border-slate-200 rounded-lg bg-slate-50/50 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.includeSelfCreated}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, includeSelfCreated: e.target.checked }))
                }
                className="mt-0.5 rounded border-slate-300 text-blue-900"
              />
              <div>
                <span className="font-medium text-slate-900 block">
                  Also Notify for Deadlines I Set Myself
                </span>
                <span className="text-slate-500">
                  Receive creation confirmation and reminders in your bell even when you created the deadline.
                </span>
              </div>
            </label>
          )}
        </div>
      </div>
    </form>
  );
};
