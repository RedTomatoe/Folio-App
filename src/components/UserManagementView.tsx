import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  Mail,
  Pencil,
  Shield,
  Ticket,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { copyTextToClipboard } from '../lib/clipboard.ts';
import type { PasswordResetRequestItem, UserPublic, UserRole } from '../types/folio.ts';
import { AcademicAvatar } from './AcademicAvatar.tsx';
import { ConfirmDialog } from './ConfirmDialog.tsx';

interface UserManagementViewProps {
  currentUser: UserPublic;
  onUsersChanged: () => void;
  onNotify: (msg: string) => void;
}

export function UserManagementView({
  currentUser,
  onUsersChanged,
  onNotify,
}: UserManagementViewProps) {
  const [users, setUsers] = useState<UserPublic[]>([]);
  const [resetRequests, setResetRequests] = useState<PasswordResetRequestItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>('member');
  const [creating, setCreating] = useState(false);

  const [editingUser, setEditingUser] = useState<UserPublic | null>(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const [resetUserId, setResetUserId] = useState<string | null>(null);
  const [resetPassword, setResetPassword] = useState('');
  const [issuedCodeBanner, setIssuedCodeBanner] = useState<{
    username: string;
    email: string;
    label: string;
    code: string;
    detail: string;
  } | null>(null);
  const [copiedIssuedCode, setCopiedIssuedCode] = useState(false);
  const [pendingDeleteUser, setPendingDeleteUser] = useState<UserPublic | null>(null);
  const [deletingUser, setDeletingUser] = useState(false);

  async function loadUsers() {
    setLoading(true);
    try {
      const [list, requests] = await Promise.all([
        api.getUsers(),
        api.getPasswordResetRequests(),
      ]);
      setUsers(list);
      setResetRequests(requests);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load users');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadUsers();
  }, []);

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    try {
      const created = await api.createUser({ username, displayName, email, password, role });
      setUsers((prev) => [...prev, created.user]);
      setIssuedCodeBanner({
        username: created.user.username,
        email: created.user.email || '',
        label: 'Personal Recovery Key',
        code: created.recoveryKey,
        detail: `Share this key with @${created.user.username} so they can self-reset their password on the login screen.`,
      });
      setUsername('');
      setDisplayName('');
      setEmail('');
      setPassword('');
      setRole('member');
      onUsersChanged();
      onNotify(`Created account for @${created.user.username}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not create user');
    } finally {
      setCreating(false);
    }
  }

  async function handleIssueResetToken(user: { id: string; username: string; email?: string }) {
    try {
      const res = await api.generateUserResetToken(user.id);
      setResetRequests((prev) => prev.filter((r) => r.userId !== user.id));
      setIssuedCodeBanner({
        username: user.username,
        email: res.email || user.email || '',
        label: '1-Hour Password Reset Code',
        code: res.resetCode,
        detail: `Single-use code valid until ${new Date(res.expiresAt).toLocaleTimeString()}. Enter it via "Forgot password?" on the sign-in screen.`,
      });
      onNotify(`Generated reset code for @${user.username}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not generate reset code');
    }
  }

  async function handleDismissResetRequest(reqId: string) {
    try {
      await api.dismissPasswordResetRequest(reqId);
      setResetRequests((prev) => prev.filter((r) => r.id !== reqId));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not dismiss request');
    }
  }

  async function handleSaveUserInfo(e: React.FormEvent) {
    e.preventDefault();
    if (!editingUser) return;
    setSavingEdit(true);
    try {
      const updated = await api.updateUser(editingUser.id, {
        displayName: editName,
        email: editEmail,
      });
      setUsers((prev) => prev.map((u) => (u.id === editingUser.id ? { ...u, ...updated } : u)));
      setEditingUser(null);
      onUsersChanged();
      onNotify(`Updated info for @${editingUser.username}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update user info');
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleRoleChange(user: UserPublic, nextRole: UserRole) {
    try {
      const updated = await api.updateUser(user.id, { role: nextRole });
      setUsers((prev) => prev.map((u) => (u.id === user.id ? { ...u, ...updated } : u)));
      onUsersChanged();
      onNotify(`Updated @${user.username} role to ${nextRole}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update role');
    }
  }

  async function handleToggleActive(user: UserPublic) {
    try {
      const updated = await api.updateUser(user.id, { isActive: !user.isActive });
      setUsers((prev) => prev.map((u) => (u.id === user.id ? { ...u, ...updated } : u)));
      onUsersChanged();
      onNotify(
        updated.isActive ? `Reactivated @${user.username}` : `Deactivated @${user.username}`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update status');
    }
  }

  async function handleResetPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!resetUserId || resetPassword.length < 6) return;
    try {
      await api.updateUser(resetUserId, { password: resetPassword });
      onNotify('Password updated');
      setResetUserId(null);
      setResetPassword('');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not reset password');
    }
  }

  async function handleConfirmDeleteUser() {
    if (!pendingDeleteUser) return;
    setDeletingUser(true);
    try {
      await api.deleteUser(pendingDeleteUser.id);
      setUsers((prev) => prev.filter((u) => u.id !== pendingDeleteUser.id));
      onUsersChanged();
      onNotify(`Removed user @${pendingDeleteUser.username}`);
      setPendingDeleteUser(null);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not remove user');
    } finally {
      setDeletingUser(false);
    }
  }

  const adminCount = users.filter((u) => u.role === 'admin' && u.isActive).length;
  const supervisorCount = users.filter((u) => u.role === 'supervisor' && u.isActive).length;
  const activeCount = users.filter((u) => u.isActive).length;

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-8 py-5 sm:py-8 space-y-6 sm:space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-900">User Management</h1>
          <p className="text-sm text-slate-600 mt-1">
            Create accounts for researchers, supervisors, and students, manage recovery emails and
            roles, and issue password reset codes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-6 text-xs text-slate-600">
          <div>
            <span className="text-slate-400">Total Users: </span>
            <span className="font-mono font-semibold text-slate-900 tabular-nums">
              {users.length}
            </span>
          </div>
          <div>
            <span className="text-slate-400">Active: </span>
            <span className="font-mono font-semibold text-slate-900 tabular-nums">
              {activeCount}
            </span>
          </div>
          <div>
            <span className="text-slate-400">Supervisors: </span>
            <span className="font-mono font-semibold text-slate-900 tabular-nums">
              {supervisorCount}
            </span>
          </div>
          <div>
            <span className="text-slate-400">Administrators: </span>
            <span className="font-mono font-semibold text-slate-900 tabular-nums">
              {adminCount}
            </span>
          </div>
        </div>
      </div>

      {resetRequests.length > 0 && (
        <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold text-amber-950 uppercase tracking-wide">
              Pending Password Reset Requests ({resetRequests.length})
            </h2>
          </div>
          <div className="divide-y divide-amber-200 bg-white border border-amber-200 rounded-lg">
            {resetRequests.map((req) => (
              <div
                key={req.id}
                className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div>
                  <span className="font-semibold text-slate-900">{req.displayName}</span>{' '}
                  <span className="font-mono text-slate-500">@{req.username}</span>
                  {req.email && (
                    <span className="text-slate-600 ml-2">· {req.email}</span>
                  )}
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Requested {new Date(req.createdAt).toLocaleString()}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void handleIssueResetToken({
                        id: req.userId,
                        username: req.username,
                        email: req.email,
                      })
                    }
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-md cursor-pointer"
                  >
                    <Ticket className="w-3.5 h-3.5" />
                    Issue Reset Code
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDismissResetRequest(req.id)}
                    className="px-2.5 py-1.5 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        <div className="lg:col-span-4">
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 sm:p-6 space-y-4">
            <div className="flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-blue-900" />
              <h2 className="font-display text-base font-semibold text-slate-900">
                Create New User
              </h2>
            </div>

            <form onSubmit={handleCreateUser} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Username Handle
                </label>
                <input
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="e.g. a.chen"
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-900"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="e.g. Dr. Alex Chen"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-900"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Email Address (for recovery)
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@institution.edu"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-900"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Role</label>
                <select
                  value={role}
                  onChange={(e) => setRole(e.target.value as UserRole)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900"
                >
                  <option value="member">Member / Student (Read, Upload, Comment, Share own)</option>
                  <option value="supervisor">Supervisor (Manage student teams, deadlines &amp; readings)</option>
                  <option value="admin">Administrator (Full system, supervisor &amp; user control)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Initial Password
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 6 characters"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-900"
                />
              </div>

              <button
                type="submit"
                disabled={creating}
                className="w-full py-2.5 px-4 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
              >
                {creating ? 'Creating User...' : 'Create User Account'}
              </button>
            </form>
          </div>
        </div>

        <div className="lg:col-span-8 space-y-4">
          <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                  <th className="py-3 px-4">User & Email</th>
                  <th className="py-3 px-4">Role</th>
                  <th className="py-3 px-4 text-right">Papers</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs">
                {loading ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-500">
                      Loading user directory...
                    </td>
                  </tr>
                ) : (
                  users.map((u) => {
                    const isSelf = u.id === currentUser.id;
                    return (
                      <tr key={u.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2.5">
                            <AcademicAvatar avatarId={u.avatarId} size="sm" />
                            <div className="min-w-0">
                              <div className="font-medium text-slate-900 flex items-center gap-1.5">
                                {u.displayName}
                                {isSelf && <span className="text-slate-400 font-normal">(you)</span>}
                              </div>
                              <div className="text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2">
                                <span className="font-mono">@{u.username}</span>
                                {u.email && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span>{u.email}</span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="inline-flex items-center gap-1.5">
                            {u.role === 'admin' && <Shield className="w-3.5 h-3.5 text-blue-900" />}
                            <select
                              value={u.role}
                              disabled={isSelf}
                              onChange={(e) =>
                                handleRoleChange(u, e.target.value as UserRole)
                              }
                              className="px-2 py-1 text-xs bg-white border border-slate-200 rounded disabled:bg-slate-50 disabled:text-slate-600"
                            >
                              <option value="member">Member</option>
                              <option value="supervisor">Supervisor</option>
                              <option value="admin">Admin</option>
                            </select>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                          {u.paperCount ?? 0}
                        </td>
                        <td className="py-3 px-4">
                          <button
                            type="button"
                            disabled={isSelf}
                            onClick={() => handleToggleActive(u)}
                            className={`text-xs font-medium cursor-pointer disabled:cursor-default ${
                              u.isActive ? 'text-emerald-700' : 'text-red-700'
                            }`}
                          >
                            {u.isActive ? 'Active' : 'Deactivated'}
                          </button>
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingUser(u);
                                setEditName(u.displayName);
                                setEditEmail(u.email || '');
                              }}
                              title="Edit user name and email"
                              className="p-1.5 text-slate-500 hover:text-blue-900 rounded cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleIssueResetToken(u)}
                              title="Generate 1-hour password reset code"
                              className="p-1.5 text-slate-500 hover:text-blue-900 rounded cursor-pointer"
                            >
                              <Ticket className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setResetUserId(u.id);
                                setResetPassword('');
                              }}
                              title="Set new password directly"
                              className="p-1.5 text-slate-500 hover:text-blue-900 rounded cursor-pointer"
                            >
                              <KeyRound className="w-3.5 h-3.5" />
                            </button>
                            {!isSelf && (
                              <button
                                type="button"
                                onClick={() => setPendingDeleteUser(u)}
                                title="Delete user"
                                className="p-1.5 text-slate-500 hover:text-red-700 rounded cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
              </table>
            </div>
          </div>

          {editingUser && (
            <form
              onSubmit={handleSaveUserInfo}
              className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-900">
                  Edit Profile Info for @{editingUser.username}
                </span>
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  placeholder="Full Name"
                  className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                />
                <input
                  type="email"
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                  placeholder="Email Address"
                  className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="px-3 py-1.5 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="px-3 py-1.5 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-md cursor-pointer"
                >
                  {savingEdit ? 'Saving...' : 'Save Info'}
                </button>
              </div>
            </form>
          )}

          {issuedCodeBanner && (
            <div className="p-4 bg-blue-50 border border-blue-200 rounded-lg flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <div className="text-xs font-semibold text-blue-900">
                  {issuedCodeBanner.label} for @{issuedCodeBanner.username}
                </div>
                <p className="text-xs text-slate-600">{issuedCodeBanner.detail}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <code className="px-2.5 py-1.5 bg-white border border-blue-200 rounded font-mono text-xs font-semibold text-slate-900">
                  {issuedCodeBanner.code}
                </code>
                <button
                  type="button"
                  onClick={() => {
                    void copyTextToClipboard(issuedCodeBanner.code).then((ok) => {
                      if (ok) {
                        setCopiedIssuedCode(true);
                        setTimeout(() => setCopiedIssuedCode(false), 1800);
                      }
                    });
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded cursor-pointer"
                >
                  {copiedIssuedCode ? (
                    <Check className="w-3.5 h-3.5 text-emerald-700" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  {copiedIssuedCode ? 'Copied' : 'Copy'}
                </button>
                {issuedCodeBanner.email && (
                  <a
                    href={`mailto:${encodeURIComponent(
                      issuedCodeBanner.email
                    )}?subject=${encodeURIComponent(
                      `Folio ${issuedCodeBanner.label}`
                    )}&body=${encodeURIComponent(
                      `Hello,\n\nHere is your ${issuedCodeBanner.label} for Folio (@${issuedCodeBanner.username}):\n\n${issuedCodeBanner.code}\n\n${issuedCodeBanner.detail}`
                    )}`}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-900 bg-white border border-blue-200 hover:bg-blue-100 rounded"
                  >
                    <Mail className="w-3.5 h-3.5" />
                    Email User
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => setIssuedCodeBanner(null)}
                  className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {resetUserId && (
            <form
              onSubmit={handleResetPassword}
              className="p-4 bg-slate-50 border border-slate-200 rounded-lg flex flex-wrap items-center justify-between gap-3"
            >
              <div className="text-xs font-medium text-slate-900">
                Set new password for @
                {users.find((u) => u.id === resetUserId)?.username || 'user'}
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="password"
                  required
                  minLength={6}
                  value={resetPassword}
                  onChange={(e) => setResetPassword(e.target.value)}
                  placeholder="New password (min 6 chars)"
                  className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                />
                <button
                  type="submit"
                  className="px-3 py-1.5 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-md cursor-pointer"
                >
                  Update
                </button>
                <button
                  type="button"
                  onClick={() => setResetUserId(null)}
                  className="px-2.5 py-1.5 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(pendingDeleteUser)}
        title="Delete User Account"
        description={
          pendingDeleteUser
            ? `Remove @${pendingDeleteUser.username} (${pendingDeleteUser.displayName}) from this workspace?`
            : ''
        }
        confirmLabel="Delete User"
        busy={deletingUser}
        onCancel={() => setPendingDeleteUser(null)}
        onConfirm={() => void handleConfirmDeleteUser()}
      />
    </div>
  );
}
