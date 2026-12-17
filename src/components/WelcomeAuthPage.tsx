import React, { useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Check,
  Copy,
  FolderSync,
  KeyRound,
  Lock,
  Quote,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { api, setAuthToken } from '../lib/api.ts';
import { copyTextToClipboard } from '../lib/clipboard.ts';
import { APP_VERSION } from '../generated/appVersion.ts';
import type { UserPublic } from '../types/folio.ts';

interface WelcomeAuthPageProps {
  needsAdminSetup: boolean;
  onAuthenticated: (user: UserPublic) => void;
}

export function WelcomeAuthPage({
  needsAdminSetup,
  onAuthenticated,
}: WelcomeAuthPageProps) {
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // Password recovery state
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [recoveryCode, setRecoveryCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [resetHelpNotice, setResetHelpNotice] = useState<string | null>(null);
  const [sendingHelp, setSendingHelp] = useState(false);

  // One-time admin recovery key acknowledgment after setup
  const [pendingAdminSetup, setPendingAdminSetup] = useState<{
    user: UserPublic;
    recoveryKey: string;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (needsAdminSetup) {
      if (password !== confirmPassword) {
        setError('Passwords do not match');
        return;
      }
      setSubmitting(true);
      try {
        const res = await api.setupAdmin({ username, displayName, email, password });
        setAuthToken(res.token);
        setPendingAdminSetup({ user: res.user, recoveryKey: res.recoveryKey });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to initialize admin account');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (recoveryMode) {
      if (newPassword !== confirmNewPassword) {
        setError('New passwords do not match');
        return;
      }
      setSubmitting(true);
      try {
        const res = await api.recoverPassword({
          username,
          recoveryCode,
          newPassword,
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Password recovery failed');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.login({ username, password });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRequestResetHelp() {
    setError(null);
    setResetHelpNotice(null);
    if (!username.trim()) {
      setError('Enter your username or email above first so an administrator knows which account needs a reset code.');
      return;
    }
    setSendingHelp(true);
    try {
      const res = await api.requestPasswordResetHelp(username.trim());
      setResetHelpNotice(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send reset help request');
    } finally {
      setSendingHelp(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-between">
      <header className="bg-white border-b border-slate-200 px-4 sm:px-8 py-3.5 sm:py-4 flex items-center justify-between gap-4 sm:gap-8">
        <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
          Folio
        </span>
        <span className="hidden sm:inline text-xs text-slate-500 whitespace-nowrap shrink-0">
          Academic PDF Library & Citation Workspace
        </span>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 sm:px-6 py-8 sm:py-12">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          <div className="lg:col-span-7 space-y-8">
            <div className="space-y-4">
              <p className="text-xs font-medium tracking-wide text-blue-900 uppercase">
                Self-Hosted Research Archive
              </p>
              <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-slate-900 text-balance leading-tight">
                Organize, read, share, and cite every academic PDF from one clean workspace.
              </h1>
              <p className="text-base text-slate-600 leading-relaxed max-w-xl">
                Drop manuscripts into your shared Docker inbox folder. Folio extracts authors,
                publication years, and titles via local PDF parsing and Crossref DOI lookup, files
                them into a structured directory, and indexes tags and collaborative notes.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 pt-4 border-t border-slate-200">
              <div className="flex items-start gap-3">
                <FolderSync className="w-5 h-5 text-blue-900 shrink-0 mt-0.5" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Shared Folder Ingestion
                  </h2>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    Watches your mounted inbox directory and renames PDFs into structured Author,
                    Year, and Title folders.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <BookOpen className="w-5 h-5 text-blue-900 shrink-0 mt-0.5" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Interactive PDF Reader
                  </h2>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    Select and highlight passages, pin comments directly to quotes, and update
                    bibliographic filenames on disk.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <Users className="w-5 h-5 text-blue-900 shrink-0 mt-0.5" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Sharing & @Mention Notes
                  </h2>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    Tag colleagues with @username in paper comments to share specific notes and
                    grant document access instantly.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <Quote className="w-5 h-5 text-blue-900 shrink-0 mt-0.5" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Templated Citations
                  </h2>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    Generate APA, MLA, Chicago, IEEE, Harvard, BibTeX, RIS, or custom citation
                    formats in one click.
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5">
            {pendingAdminSetup ? (
              <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-8 space-y-5">
                <div className="flex items-center gap-2.5">
                  <KeyRound className="w-5 h-5 text-blue-900" />
                  <h2 className="font-display text-xl font-semibold text-slate-900">
                    Save Your Recovery Key
                  </h2>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Your administrator account <span className="font-mono font-semibold">@{pendingAdminSetup.user.username}</span> is ready. Store this personal recovery key somewhere safe—you can use it to reset your password anytime if locked out.
                </p>

                <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between gap-3">
                  <code className="font-mono text-sm font-semibold text-slate-900 tracking-wide">
                    {pendingAdminSetup.recoveryKey}
                  </code>
                  <button
                    type="button"
                    onClick={() => {
                      void copyTextToClipboard(pendingAdminSetup.recoveryKey).then((ok) => {
                        if (ok) {
                          setCopiedKey(true);
                          setTimeout(() => setCopiedKey(false), 1800);
                        }
                      });
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md cursor-pointer shrink-0"
                  >
                    {copiedKey ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedKey ? 'Copied' : 'Copy'}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => onAuthenticated(pendingAdminSetup.user)}
                  className="w-full py-2.5 px-4 text-sm font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer"
                >
                  I Saved My Key · Open Library
                </button>
              </div>
            ) : (
              <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-8">
                <div className="flex items-center gap-2.5 mb-2">
                  {needsAdminSetup ? (
                    <ShieldCheck className="w-5 h-5 text-blue-900" />
                  ) : recoveryMode ? (
                    <KeyRound className="w-5 h-5 text-blue-900" />
                  ) : (
                    <Lock className="w-5 h-5 text-blue-900" />
                  )}
                  <h2 className="font-display text-xl font-semibold text-slate-900">
                    {needsAdminSetup
                      ? 'Create Administrator Account'
                      : recoveryMode
                        ? 'Recover Your Password'
                        : 'Sign In to Folio'}
                  </h2>
                </div>

                <p className="text-sm text-slate-600 mb-6">
                  {needsAdminSetup
                    ? 'First-time setup: this first account receives administrator privileges to manage users, library settings, and shared folders.'
                    : recoveryMode
                      ? 'Enter your username or email along with your personal recovery key (FOLIO-...) or an admin reset code.'
                      : 'Enter your username (or email) and password to access your research library.'}
                </p>

                {error && (
                  <div
                    role="alert"
                    className="mb-5 px-3.5 py-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700"
                  >
                    {error}
                  </div>
                )}

                {resetHelpNotice && (
                  <div className="mb-5 px-3.5 py-2.5 rounded-lg bg-blue-50 border border-blue-200 text-xs text-blue-900">
                    {resetHelpNotice}
                  </div>
                )}

                <form onSubmit={handleSubmit} className="space-y-4">
                  <div>
                    <label
                      htmlFor="auth-username"
                      className="block text-xs font-medium text-slate-700 mb-1.5"
                    >
                      {needsAdminSetup ? 'Username' : 'Username or Email'}
                    </label>
                    <input
                      id="auth-username"
                      type="text"
                      required
                      autoComplete="username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder={needsAdminSetup ? 'e.g. j.smith' : 'e.g. j.smith or name@institution.edu'}
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-900/20 focus:border-blue-900"
                    />
                  </div>

                  {needsAdminSetup && (
                    <>
                      <div>
                        <label
                          htmlFor="auth-display"
                          className="block text-xs font-medium text-slate-700 mb-1.5"
                        >
                          Full Name
                        </label>
                        <input
                          id="auth-display"
                          type="text"
                          required
                          value={displayName}
                          onChange={(e) => setDisplayName(e.target.value)}
                          placeholder="e.g. Dr. Jordan Smith"
                          className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-900/20 focus:border-blue-900"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="auth-email"
                          className="block text-xs font-medium text-slate-700 mb-1.5"
                        >
                          Email Address (for password recovery)
                        </label>
                        <input
                          id="auth-email"
                          type="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="name@institution.edu"
                          className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-900/20 focus:border-blue-900"
                        />
                      </div>
                    </>
                  )}

                  {!recoveryMode ? (
                    <>
                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <label
                            htmlFor="auth-password"
                            className="block text-xs font-medium text-slate-700"
                          >
                            Password
                          </label>
                          {!needsAdminSetup && (
                            <button
                              type="button"
                              onClick={() => {
                                setRecoveryMode(true);
                                setError(null);
                              }}
                              className="text-xs font-medium text-blue-900 hover:underline cursor-pointer"
                            >
                              Forgot password?
                            </button>
                          )}
                        </div>
                        <input
                          id="auth-password"
                          type="password"
                          required
                          minLength={6}
                          autoComplete={needsAdminSetup ? 'new-password' : 'current-password'}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Minimum 6 characters"
                          className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-900/20 focus:border-blue-900"
                        />
                      </div>

                      {needsAdminSetup && (
                        <div>
                          <label
                            htmlFor="auth-confirm"
                            className="block text-xs font-medium text-slate-700 mb-1.5"
                          >
                            Confirm Password
                          </label>
                          <input
                            id="auth-confirm"
                            type="password"
                            required
                            minLength={6}
                            autoComplete="new-password"
                            value={confirmPassword}
                            onChange={(e) => setConfirmPassword(e.target.value)}
                            placeholder="Re-enter password"
                            className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-900/20 focus:border-blue-900"
                          />
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      <div>
                        <label
                          htmlFor="auth-recovery-code"
                          className="block text-xs font-medium text-slate-700 mb-1.5"
                        >
                          Recovery Key or Admin Reset Code
                        </label>
                        <input
                          id="auth-recovery-code"
                          type="text"
                          required
                          value={recoveryCode}
                          onChange={(e) => setRecoveryCode(e.target.value)}
                          placeholder="FOLIO-XXXX-XXXX-XXXX or RST-XXXX-XXXX"
                          className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-900/20 focus:border-blue-900"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="auth-new-password"
                          className="block text-xs font-medium text-slate-700 mb-1.5"
                        >
                          New Password
                        </label>
                        <input
                          id="auth-new-password"
                          type="password"
                          required
                          minLength={6}
                          autoComplete="new-password"
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          placeholder="Minimum 6 characters"
                          className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-900/20 focus:border-blue-900"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="auth-confirm-new-password"
                          className="block text-xs font-medium text-slate-700 mb-1.5"
                        >
                          Confirm New Password
                        </label>
                        <input
                          id="auth-confirm-new-password"
                          type="password"
                          required
                          minLength={6}
                          autoComplete="new-password"
                          value={confirmNewPassword}
                          onChange={(e) => setConfirmNewPassword(e.target.value)}
                          placeholder="Re-enter new password"
                          className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-900/20 focus:border-blue-900"
                        />
                      </div>
                    </>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full py-2.5 px-4 text-sm font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                  >
                    {submitting
                      ? needsAdminSetup
                        ? 'Initializing Workspace...'
                        : recoveryMode
                          ? 'Resetting Password...'
                          : 'Signing In...'
                      : needsAdminSetup
                        ? 'Create Admin & Open Library'
                        : recoveryMode
                          ? 'Reset Password & Sign In'
                          : 'Sign In'}
                  </button>

                  {!needsAdminSetup && recoveryMode && (
                    <div className="space-y-2 pt-1">
                      <button
                        type="button"
                        disabled={sendingHelp}
                        onClick={() => void handleRequestResetHelp()}
                        className="w-full py-2 px-3 text-xs font-medium text-blue-900 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors cursor-pointer"
                      >
                        {sendingHelp
                          ? 'Sending Reset Request...'
                          : 'Lost Recovery Key? Notify an Administrator'}
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setRecoveryMode(false);
                          setError(null);
                          setResetHelpNotice(null);
                        }}
                        className="w-full inline-flex items-center justify-center gap-1.5 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" />
                        Back to Sign In
                      </button>
                    </div>
                  )}
                </form>
              </div>
            )}
          </div>
        </div>
      </main>

      <footer className="px-8 py-4 border-t border-slate-200 bg-white text-xs text-slate-500 flex items-center justify-between">
        <span>
          Folio Academic Library · <span className="font-mono text-slate-600">{APP_VERSION}</span>
        </span>
        <span>Local SQLite & Structured Filesystem Storage</span>
      </footer>
    </div>
  );
}
