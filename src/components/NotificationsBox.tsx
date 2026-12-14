import React, { useEffect, useRef } from 'react';
import { AtSign, Bell, BookOpen, Calendar, CheckCheck, Share2, Trash2 } from 'lucide-react';
import type { NotificationItem } from '../types/folio.ts';

interface NotificationsBoxProps {
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  notifications: NotificationItem[];
  unreadCount: number;
  onSelectNotification: (item: NotificationItem) => void;
  onMarkAllRead: () => void;
  onClearRead: () => void;
}

function formatRelativeTime(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return 'just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(iso).toLocaleDateString();
}

export function NotificationsBox({
  open,
  onToggle,
  onClose,
  notifications,
  unreadCount,
  onSelectNotification,
  onMarkAllRead,
  onClearRead,
}: NotificationsBoxProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    function handleOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        onClose();
      }
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open, onClose]);

  const hasRead = notifications.some((n) => n.isRead);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={onToggle}
        className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
          unreadCount > 0
            ? 'bg-blue-50 border-blue-200 text-blue-900 hover:bg-blue-100/70'
            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
        }`}
      >
        <Bell className="w-3.5 h-3.5 shrink-0" />
        <span>Notifications</span>
        {unreadCount > 0 && (
          <span className="font-mono tabular-nums font-semibold">({unreadCount})</span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-96 max-w-[calc(100vw-2rem)] bg-white border border-slate-200 rounded-xl shadow-lg z-40 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-slate-900">Notifications</h3>
              <p className="text-[11px] text-slate-500">
                Deadlines, shared papers, Reading Now &amp; @mention alerts
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={onMarkAllRead}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-900 hover:underline cursor-pointer"
                >
                  <CheckCheck className="w-3.5 h-3.5" />
                  Mark read
                </button>
              )}
              {hasRead && (
                <button
                  type="button"
                  onClick={onClearRead}
                  title="Clear read notifications"
                  className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="max-h-96 overflow-y-auto divide-y divide-slate-200">
            {notifications.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-slate-500">
                No notifications yet. You will be alerted here when papers or @mention comments are
                shared with you.
              </div>
            ) : (
              notifications.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectNotification(item)}
                  className={`w-full text-left px-4 py-3 hover:bg-slate-50 transition-colors flex items-start gap-3 cursor-pointer ${
                    !item.isRead ? 'bg-blue-50/30' : 'bg-white'
                  }`}
                >
                  <div className="mt-0.5 shrink-0">
                    {item.type === 'comment_mention' ? (
                      <AtSign className="w-4 h-4 text-blue-900" />
                    ) : item.type === 'group_reading_now' ? (
                      <BookOpen className="w-4 h-4 text-blue-900" />
                    ) : item.type === 'supervisor_milestone' ? (
                      <Calendar className="w-4 h-4 text-blue-900" />
                    ) : (
                      <Share2 className="w-4 h-4 text-blue-900" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p
                      className={`text-xs leading-snug ${
                        !item.isRead ? 'font-semibold text-slate-900' : 'text-slate-700'
                      }`}
                    >
                      {item.summary}
                    </p>
                    <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-500">
                      <span className="font-mono tabular-nums">
                        {formatRelativeTime(item.updatedAt)}
                      </span>
                      {!item.isRead && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-blue-900 font-medium">Unread</span>
                        </>
                      )}
                      {item.batchCount > 1 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{item.batchCount} batched</span>
                        </>
                      )}
                    </div>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
