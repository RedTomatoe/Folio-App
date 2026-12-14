import React, { useEffect, useState } from 'react';
import {
  Check,
  ChevronRight,
  Cloud,
  CloudDownload,
  CloudUpload,
  Copy,
  Folder,
  FolderSync,
  GitBranch,
  HardDrive,
  KeyRound,
  RefreshCw,
  Save,
  ShieldAlert,
  Sparkles,
  Trash2,
  User as UserIcon,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import {
  GoogleSignInButton,
  signInWithGoogleDrive,
  signOutGoogleDrive,
  useGoogleDriveAuth,
} from '../lib/googleDriveAuth.tsx';
import { copyTextToClipboard } from '../lib/clipboard.ts';
import {
  APP_BASE_VERSION,
  APP_CHANNEL,
  APP_ITERATION,
  APP_VERSION,
} from '../generated/appVersion.ts';
import { ACADEMIC_AVATAR_OPTIONS, AcademicAvatar } from './AcademicAvatar.tsx';
import { DeadlineNotificationSettingsPanel } from './SupervisionShared.tsx';
import type {
  AcademicAvatarId,
  AppVersionInfo,
  CitationCollection,
  CitationTemplate,
  DriveFolderItem,
  FolderStructure,
  IngestLogEntry,
  LibrarySettings,
  NamingPattern,
  NotificationPreferences,
  PaperVisibility,
  UserDriveSettings,
  UserPublic,
} from '../types/folio.ts';

interface SettingsViewProps {
  currentUser: UserPublic;
  settings: LibrarySettings | null;
  templates: CitationTemplate[];
  citationCollections: CitationCollection[];
  onUserUpdated: (user: UserPublic) => void;
  onSettingsUpdated: (s: LibrarySettings) => void;
  onLibraryChanged: () => void;
  onNotificationsChanged?: () => void;
  onNotify: (msg: string) => void;
}

export function SettingsView({
  currentUser,
  settings,
  templates,
  citationCollections,
  onUserUpdated,
  onSettingsUpdated,
  onLibraryChanged,
  onNotificationsChanged,
  onNotify,
}: SettingsViewProps) {
  // My Profile & Preferences state
  const [profileName, setProfileName] = useState(currentUser.displayName);
  const [profileUsername, setProfileUsername] = useState(currentUser.username);
  const [profileEmail, setProfileEmail] = useState(currentUser.email || '');
  const [profileAvatarId, setProfileAvatarId] = useState<AcademicAvatarId>(
    currentUser.avatarId || 'atom'
  );
  const [defaultCitationTemplateId, setDefaultCitationTemplateId] = useState(
    currentUser.defaultCitationTemplateId || 'builtin-apa'
  );
  const [defaultCollection, setDefaultCollection] = useState(
    currentUser.defaultCollection || 'all'
  );
  const [myFolderStructure, setMyFolderStructure] = useState<FolderStructure>(
    currentUser.folderStructure || 'flat_author_year_title'
  );
  const [myNamingPattern, setMyNamingPattern] = useState<NamingPattern>(
    currentUser.namingPattern || 'author_year_title'
  );
  const [reorganizeMyExisting, setReorganizeMyExisting] = useState(true);
  const [libraryProxyUrl, setLibraryProxyUrl] = useState(currentUser.libraryProxyUrl || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [notifPrefs, setNotifPrefs] = useState<NotificationPreferences | null>(null);

  // Per-User Google Drive state
  const driveAuth = useGoogleDriveAuth();
  const [driveSettings, setDriveSettings] = useState<UserDriveSettings>({
    inboxFolderId: '',
    inboxFolderName: '',
    storageFolderId: '',
    storageFolderName: '',
    defaultVisibility: 'private',
    syncSubfolders: true,
    archiveIngestedToStorage: true,
    lastSyncedAt: null,
  });
  const [inboxInput, setInboxInput] = useState('');
  const [storageInput, setStorageInput] = useState('');
  const [savingDriveSettings, setSavingDriveSettings] = useState(false);
  const [ingestingDrive, setIngestingDrive] = useState(false);
  const [syncingDriveAll, setSyncingDriveAll] = useState(false);
  const [driveConflicts, setDriveConflicts] = useState<Array<{ title: string; existingName: string }> | null>(null);

  // Drive Folder Picker Modal state
  const [pickerTarget, setPickerTarget] = useState<'inbox' | 'storage' | null>(null);
  const [pickerPath, setPickerPath] = useState<Array<{ id: string; name: string }>>([]);
  const [pickerSharedDrives, setPickerSharedDrives] = useState<DriveFolderItem[]>([]);
  const [pickerFolders, setPickerFolders] = useState<DriveFolderItem[]>([]);
  const [pickerLoading, setPickerLoading] = useState(false);

  // Global Admin Library Settings state
  const [folderStructure, setFolderStructure] = useState<FolderStructure>(
    settings?.folderStructure || 'flat_author_year_title'
  );
  const [namingPattern, setNamingPattern] = useState<NamingPattern>(
    settings?.namingPattern || 'author_year_title'
  );
  const [enableCrossref, setEnableCrossref] = useState(settings?.enableCrossref ?? true);
  const [enableGeminiFallback, setEnableGeminiFallback] = useState(
    settings?.enableGeminiFallback ?? true
  );
  const [autoWatchInbox, setAutoWatchInbox] = useState(settings?.autoWatchInbox ?? true);
  const [reorganizeExisting, setReorganizeExisting] = useState(true);
  const [saving, setSaving] = useState(false);
  const [scanning, setScanning] = useState(false);

  const [logs, setLogs] = useState<IngestLogEntry[]>([]);

  // Password change form
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [savingPwd, setSavingPwd] = useState(false);

  // Personal recovery key state
  const [generatedRecoveryKey, setGeneratedRecoveryKey] = useState<string | null>(null);
  const [generatingKey, setGeneratingKey] = useState(false);
  const [copiedRecoveryKey, setCopiedRecoveryKey] = useState(false);
  const [versionInfo, setVersionInfo] = useState<AppVersionInfo | null>(null);

  // Personal Gemini API key state
  const [geminiApiKeyInput, setGeminiApiKeyInput] = useState('');
  const [savingGeminiKey, setSavingGeminiKey] = useState(false);

  useEffect(() => {
    setProfileName(currentUser.displayName);
    setProfileUsername(currentUser.username);
    setProfileEmail(currentUser.email || '');
    setProfileAvatarId(currentUser.avatarId || 'atom');
    setDefaultCitationTemplateId(currentUser.defaultCitationTemplateId || 'builtin-apa');
    setDefaultCollection(currentUser.defaultCollection || 'all');
    setMyFolderStructure(currentUser.folderStructure || 'flat_author_year_title');
    setMyNamingPattern(currentUser.namingPattern || 'author_year_title');
    setLibraryProxyUrl(currentUser.libraryProxyUrl || '');
  }, [currentUser]);

  useEffect(() => {
    if (settings) {
      setFolderStructure(settings.folderStructure);
      setNamingPattern(settings.namingPattern);
      setEnableCrossref(settings.enableCrossref);
      setEnableGeminiFallback(settings.enableGeminiFallback);
      setAutoWatchInbox(settings.autoWatchInbox);
    }
  }, [settings]);

  async function loadLogs() {
    try {
      const data = await api.getIngestLogs();
      setLogs(data);
    } catch {
      // Ignore
    }
  }

  async function loadDriveSettings() {
    try {
      const cfg = await api.getDriveSettings();
      setDriveSettings(cfg);
      setInboxInput(cfg.inboxFolderId || '');
      setStorageInput(cfg.storageFolderId || '');
    } catch {
      // Ignore
    }
  }

  useEffect(() => {
    void loadLogs();
    void loadDriveSettings();
    void api.getVersion().then(setVersionInfo).catch(() => {});
    void api.getNotificationPreferences().then(setNotifPrefs).catch(() => {});
  }, []);

  async function handleSaveNotificationPreferences(patch: Partial<NotificationPreferences>) {
    try {
      const updated = await api.updateNotificationPreferences(patch);
      setNotifPrefs(updated);
      onNotificationsChanged?.();
      onNotify('Saved deadline notification preferences');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save notification preferences');
    }
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const updated = await api.updateProfile({
        username: profileUsername,
        displayName: profileName,
        email: profileEmail,
        avatarId: profileAvatarId,
        defaultCitationTemplateId,
        defaultCollection,
        folderStructure: myFolderStructure,
        namingPattern: myNamingPattern,
        reorganizeExisting: reorganizeMyExisting,
        libraryProxyUrl: libraryProxyUrl.trim(),
      });
      onUserUpdated(updated);
      if (updated.movedCount && updated.movedCount > 0) {
        onLibraryChanged();
        onNotify(`Profile updated and moved ${updated.movedCount} PDF(s) into @${updated.username}`);
      } else {
        onNotify('Profile and preferences saved');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update profile');
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleConnectGoogleDrive() {
    try {
      const state = await signInWithGoogleDrive();
      onNotify(
        state.googleEmail
          ? `Connected Google Drive (${state.googleEmail})`
          : 'Connected Google Drive'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Google Drive sign-in was cancelled');
    }
  }

  async function handleDisconnectGoogleDrive() {
    await signOutGoogleDrive();
    onNotify('Disconnected Google Drive session');
  }

  async function openFolderPicker(target: 'inbox' | 'storage') {
    setPickerTarget(target);
    setPickerPath([]);
    await fetchPickerFolder(undefined);
  }

  async function fetchPickerFolder(parentId?: string) {
    setPickerLoading(true);
    try {
      const res = await api.listDriveFolders(parentId);
      setPickerSharedDrives(res.sharedDrives || []);
      setPickerFolders(res.folders || []);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not browse Google Drive folders');
    } finally {
      setPickerLoading(false);
    }
  }

  async function handleSelectPickedFolder(folder: { id: string; name: string }) {
    if (!pickerTarget) return;
    setPickerTarget(null);
    await persistDrivePatch(
      pickerTarget === 'inbox'
        ? { inboxFolderId: folder.id, inboxFolderName: folder.name }
        : { storageFolderId: folder.id, storageFolderName: folder.name },
      pickerTarget === 'inbox'
        ? `Set Drive ingestion folder to "${folder.name}"`
        : `Set Drive storage folder to "${folder.name}"`
    );
  }

  async function handleVerifyFolderInput(target: 'inbox' | 'storage') {
    const raw = (target === 'inbox' ? inboxInput : storageInput).trim();
    if (!raw) {
      await persistDrivePatch(
        target === 'inbox'
          ? { inboxFolderId: '', inboxFolderName: '' }
          : { storageFolderId: '', storageFolderName: '' },
        target === 'inbox' ? 'Cleared Drive ingestion folder' : 'Cleared Drive storage folder'
      );
      return;
    }

    setSavingDriveSettings(true);
    try {
      const verified = await api.verifyDriveFolder(raw);
      await persistDrivePatch(
        target === 'inbox'
          ? { inboxFolderId: verified.id, inboxFolderName: verified.name }
          : { storageFolderId: verified.id, storageFolderName: verified.name },
        `Verified and saved "${verified.name}"`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not verify Google Drive folder');
      setSavingDriveSettings(false);
    }
  }

  async function persistDrivePatch(patch: Partial<UserDriveSettings>, toastMsg: string) {
    setSavingDriveSettings(true);
    try {
      const updated = await api.updateDriveSettings(patch);
      setDriveSettings(updated);
      setInboxInput(updated.inboxFolderId);
      setStorageInput(updated.storageFolderId);
      onNotify(toastMsg);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save Google Drive settings');
    } finally {
      setSavingDriveSettings(false);
    }
  }

  async function handleIngestFromDrive() {
    setIngestingDrive(true);
    try {
      const res = await api.ingestFromDrive();
      await Promise.all([loadLogs(), loadDriveSettings()]);
      onLibraryChanged();
      const ingestedCount = res.results.filter((r) => r.status === 'ingested').length;
      const dupCount = res.results.filter((r) => r.status === 'duplicate').length;
      if (res.results.length === 0) {
        onNotify('No PDF files found in your Google Drive ingestion folder');
      } else {
        onNotify(
          `Drive ingest finished: ${ingestedCount} added${
            dupCount > 0 ? `, ${dupCount} already in library` : ''
          }`
        );
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Google Drive ingestion failed');
    } finally {
      setIngestingDrive(false);
    }
  }

  async function handleStoreAllToDrive(overwriteConfirmed = false) {
    setSyncingDriveAll(true);
    setDriveConflicts(null);
    try {
      const res = await api.storeAllToDrive(overwriteConfirmed);
      await loadDriveSettings();
      const conflicts = res.results.filter((r) => r.status === 'conflict');
      const storedCount = res.results.filter((r) => r.status === 'stored').length;
      if (conflicts.length > 0 && !overwriteConfirmed) {
        setDriveConflicts(
          conflicts.map((c) => ({
            title: c.title,
            existingName: c.existingName || c.title,
          }))
        );
        onNotify(
          `Synced ${storedCount} new file(s); ${conflicts.length} already exist in Drive and require confirmation`
        );
      } else {
        onNotify(`Stored ${storedCount} PDF(s) into your Google Drive storage folder`);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not sync library to Google Drive');
    } finally {
      setSyncingDriveAll(false);
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (currentUser.role !== 'admin') return;
    setSaving(true);
    try {
      const res = await api.updateSettings({
        folderStructure,
        namingPattern,
        enableCrossref,
        enableGeminiFallback,
        autoWatchInbox,
        reorganizeExisting,
      });
      onSettingsUpdated(res.settings);
      if (res.movedCount > 0) {
        onLibraryChanged();
        onNotify(`Settings saved and reorganized ${res.movedCount} PDFs on disk`);
      } else {
        onNotify('Library settings saved');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save settings');
    } finally {
      setSaving(false);
    }
  }

  async function handleScanNow() {
    setScanning(true);
    try {
      const res = await api.scanInbox();
      await loadLogs();
      onLibraryChanged();
      onNotify(
        res.results.length > 0
          ? `Processed ${res.results.length} file(s) from shared inbox`
          : 'No new PDFs found in shared inbox'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Scan failed');
    } finally {
      setScanning(false);
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setSavingPwd(true);
    try {
      await api.changePassword({ currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      onNotify('Your password has been updated');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to change password');
    } finally {
      setSavingPwd(false);
    }
  }

  async function handleRegenerateRecoveryKey() {
    setGeneratingKey(true);
    try {
      const res = await api.regenerateRecoveryKey();
      setGeneratedRecoveryKey(res.recoveryKey);
      onNotify('Generated a new personal recovery key');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not regenerate recovery key');
    } finally {
      setGeneratingKey(false);
    }
  }

  async function handleSaveGeminiKey(e: React.FormEvent) {
    e.preventDefault();
    const clean = geminiApiKeyInput.trim();
    if (!clean) return;
    setSavingGeminiKey(true);
    try {
      const res = await api.saveGeminiKey(clean);
      onUserUpdated({
        ...currentUser,
        geminiConfigured: res.geminiConfigured,
        geminiKeyHint: res.geminiKeyHint,
      });
      setGeminiApiKeyInput('');
      onNotify('Saved your personal Gemini API key');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save Gemini API key');
    } finally {
      setSavingGeminiKey(false);
    }
  }

  async function handleRemoveGeminiKey() {
    setSavingGeminiKey(true);
    try {
      const res = await api.deleteGeminiKey();
      onUserUpdated({
        ...currentUser,
        geminiConfigured: res.geminiConfigured,
        geminiKeyHint: res.geminiKeyHint,
      });
      onNotify('Removed your personal Gemini API key');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not remove Gemini API key');
    } finally {
      setSavingGeminiKey(false);
    }
  }

  return (
    <div className="max-w-5xl mx-auto px-8 py-8 space-y-8">
      <div className="pb-5 border-b border-slate-200">
        <h1 className="font-display text-2xl font-semibold text-slate-900">
          Profile, Drive & Library Settings
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          Update your profile and email, configure personal Google Drive or Shared Drive folders,
          and manage account security.
        </p>
      </div>

      {/* Personal Profile, Avatar & Preferences */}
      <form
        onSubmit={handleSaveProfile}
        className="bg-white border border-slate-200 rounded-xl p-6 space-y-6"
      >
        <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-200">
          <div className="flex items-center gap-3">
            <AcademicAvatar avatarId={profileAvatarId} size="md" />
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                My Profile, Preferences & Personal Folder
              </h2>
              <p className="text-xs text-slate-500">
                Customize your researcher profile, default citation style, landing view, and
                personal PDF subfolder layout.
              </p>
            </div>
          </div>
          <span className="font-mono text-xs text-slate-500">@{profileUsername || currentUser.username}</span>
        </div>

        {/* Academic / Science Profile Picture Picker */}
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-2">
            Profile Picture (Curated Academic & Science Themes)
          </label>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {ACADEMIC_AVATAR_OPTIONS.map((opt) => {
              const selected = profileAvatarId === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setProfileAvatarId(opt.id)}
                  className={`flex items-center gap-2.5 p-2.5 rounded-lg border text-left transition-all cursor-pointer ${
                    selected
                      ? 'border-blue-900 bg-blue-50/50 ring-1 ring-blue-900'
                      : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <AcademicAvatar avatarId={opt.id} size="sm" />
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-900 truncate">{opt.label}</div>
                    <div className="text-[11px] text-slate-500 truncate">{opt.discipline}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
            <input
              type="text"
              required
              maxLength={64}
              value={profileName}
              onChange={(e) => setProfileName(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-900"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              @username Handle
            </label>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-mono text-slate-400">
                @
              </span>
              <input
                type="text"
                required
                minLength={3}
                maxLength={32}
                value={profileUsername}
                onChange={(e) => setProfileUsername(e.target.value.replace(/^@+/, '').toLowerCase())}
                className="w-full pl-7 pr-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-900"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Email Address (sign-in & recovery)
            </label>
            <input
              type="email"
              value={profileEmail}
              onChange={(e) => setProfileEmail(e.target.value)}
              placeholder="name@institution.edu"
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-900"
            />
          </div>
        </div>

        {/* Default Citation Format & Default Startup Collection */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Default Citation Format
            </label>
            <select
              value={defaultCitationTemplateId}
              onChange={(e) => setDefaultCitationTemplateId(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-900"
            >
              {templates
                .filter((t) => t.authorStyle !== 'bibtex' && t.authorStyle !== 'ris')
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} {t.isBuiltIn ? '' : '(Custom)'}
                  </option>
                ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Default Collection on Open
            </label>
            <select
              value={defaultCollection}
              onChange={(e) => setDefaultCollection(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-900"
            >
              <option value="all">All Accessible Papers</option>
              <option value="mine">My Library</option>
              <option value="favourites">Favourites</option>
              <option value="read">Read Papers</option>
              <option value="shared">Shared With Me</option>
              <option value="mentions">@Mentions</option>
              <option value="review">Needs Review</option>
              <option value="bin">Bin (Deleted Papers)</option>
              {citationCollections.length > 0 && (
                <optgroup label="My Collections">
                  {citationCollections.map((col) => (
                    <option key={col.id} value={`collection:${col.id}`}>
                      My Collection: {col.name}
                    </option>
                  ))}
                </optgroup>
              )}
              <optgroup label="Workspace Views">
                <option value="scholar">Scholar Search</option>
                <option value="feeds">Journal RSS Feeds</option>
                <option value="citations">Citations &amp; My Collections</option>
                <option value="messages">Group Boards &amp; Messages</option>
                <option value="badges">Reading Progress &amp; Badges</option>
                {(currentUser.role === 'supervisor' || currentUser.role === 'admin') && (
                  <option value="supervisor">Supervisor Workspace</option>
                )}
                {currentUser.role === 'member' && (
                  <option value="supervision">My Supervision</option>
                )}
              </optgroup>
            </select>
          </div>
        </div>

        {/* Personal Subfolder Structure inside <library>/<username>/ */}
        <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
          <div>
            <div className="text-xs font-semibold text-slate-900">
              Personal Storage Subfolder Layout
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Your PDFs are isolated under{' '}
              <code className="font-mono text-slate-700">
                {profileUsername || currentUser.username}/
              </code>
              . Choose how folders and filenames are structured inside your personal directory.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Directory Hierarchy inside @{profileUsername || currentUser.username}/
              </label>
              <select
                value={myFolderStructure}
                onChange={(e) => setMyFolderStructure(e.target.value as FolderStructure)}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900"
              >
                <option value="flat_author_year_title">Single User Folder (no nested subfolders)</option>
                <option value="year_author_title">By Year Subfolder (2024 / Author - Year - Title.pdf)</option>
                <option value="author_year_title">By First Author Subfolder (Vaswani / Author - Year - Title.pdf)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Filename Template
              </label>
              <select
                value={myNamingPattern}
                onChange={(e) => setMyNamingPattern(e.target.value as NamingPattern)}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900"
              >
                <option value="author_year_title">Author - Year - Title.pdf</option>
                <option value="year_author_title">Year - Author - Title.pdf</option>
                <option value="author_paren_year_title">Author (Year) Title.pdf</option>
              </select>
            </div>
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={reorganizeMyExisting}
              onChange={(e) => setReorganizeMyExisting(e.target.checked)}
              className="rounded border-slate-300 text-blue-900"
            />
            <span>Move and rename my existing PDFs on disk when saving changes</span>
          </label>
        </div>

        {/* Institutional Library Proxy URL (Optional for Scholar Access) */}
        <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="library-proxy-url"
              className="text-xs font-semibold text-slate-900"
            >
              Institutional Library Proxy URL (Optional — for Scholar Access)
            </label>
            {libraryProxyUrl.trim() && (
              <button
                type="button"
                onClick={() => setLibraryProxyUrl('')}
                className="text-[11px] font-medium text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>
          <input
            id="library-proxy-url"
            type="url"
            value={libraryProxyUrl}
            onChange={(e) => setLibraryProxyUrl(e.target.value)}
            placeholder="https://login.ru.ac.za/login?url="
            className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-900"
          />
          <p className="text-[11px] text-slate-500 leading-relaxed">
            If your university uses EZproxy (e.g. Rhodes University{' '}
            <code className="font-mono text-slate-700">https://login.ru.ac.za/login?url=</code>),
            paste the prefix here to add a one-click &ldquo;Library Access&rdquo; link on Scholar search results.
            Leave blank if you use campus Wi-Fi, university VPN, or publisher &ldquo;Sign in via institution&rdquo; SSO directly.
          </p>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={savingProfile}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-md cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            {savingProfile ? 'Saving...' : 'Save Profile & Preferences'}
          </button>
        </div>
      </form>

      {notifPrefs && (
        <DeadlineNotificationSettingsPanel
          preferences={notifPrefs}
          isSupervisor={currentUser.role === 'supervisor' || currentUser.role === 'admin'}
          onSave={handleSaveNotificationPreferences}
        />
      )}

      {/* Personal Gemini API Key (Per-User Encrypted) */}
      <form
        onSubmit={handleSaveGeminiKey}
        className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-blue-900" />
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Personal Gemini API Key
              </h2>
              <p className="text-xs text-slate-500">
                Each user must enter their own Gemini API key to enable AI PDF metadata extraction.
                Keys are encrypted at rest and never shared with other users.
              </p>
            </div>
          </div>
          <span
            className={`text-xs font-medium tabular-nums ${
              currentUser.geminiConfigured ? 'text-emerald-700' : 'text-slate-500'
            }`}
          >
            {currentUser.geminiConfigured
              ? `Configured (${currentUser.geminiKeyHint})`
              : 'Not configured'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <input
            type="password"
            value={geminiApiKeyInput}
            onChange={(e) => setGeminiApiKeyInput(e.target.value)}
            placeholder={
              currentUser.geminiConfigured
                ? 'Paste new Gemini API key to replace existing key...'
                : 'Paste your personal Gemini API key (e.g. AIza...)'
            }
            autoComplete="off"
            className="flex-1 min-w-[240px] px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-900"
          />
          <button
            type="submit"
            disabled={savingGeminiKey || !geminiApiKeyInput.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-md cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            {savingGeminiKey
              ? 'Saving...'
              : currentUser.geminiConfigured
                ? 'Replace Key'
                : 'Save Key'}
          </button>
          {currentUser.geminiConfigured && (
            <button
              type="button"
              disabled={savingGeminiKey}
              onClick={() => void handleRemoveGeminiKey()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 disabled:opacity-50 rounded-md cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Remove Key
            </button>
          )}
        </div>
      </form>

      {/* Personal Google Drive Ingestion & Storage */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Cloud className="w-4 h-4 text-blue-900" />
              <h2 className="font-display text-base font-semibold text-slate-900">
                Personal Google Drive & Shared Drive Folders
              </h2>
            </div>
            <p className="text-xs text-slate-600">
              Each user can connect their own Google account and choose a My Drive or Shared Drive
              folder for PDF ingestion and organized storage.
            </p>
          </div>

          {driveAuth.accessToken ? (
            <div className="flex items-center gap-3">
              <span className="text-xs text-emerald-700 font-medium">
                Connected{driveAuth.googleEmail ? ` as ${driveAuth.googleEmail}` : ''}
              </span>
              <button
                type="button"
                onClick={() => void handleDisconnectGoogleDrive()}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
              >
                Disconnect
              </button>
            </div>
          ) : (
            <GoogleSignInButton onClick={() => void handleConnectGoogleDrive()} />
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {/* Ingestion Folder */}
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900">
                Google Drive Ingestion Folder
              </span>
              {driveAuth.accessToken && (
                <button
                  type="button"
                  onClick={() => void openFolderPicker('inbox')}
                  className="text-xs font-medium text-blue-900 hover:underline cursor-pointer"
                >
                  Browse Drive
                </button>
              )}
            </div>
            <p className="text-[11px] text-slate-500">
              PDFs in this folder can be imported into Folio, renamed by Author, Year, and Title,
              and indexed.
            </p>
            {driveSettings.inboxFolderName && (
              <div className="text-xs text-slate-700 flex items-center gap-1.5">
                <Folder className="w-3.5 h-3.5 text-blue-900 shrink-0" />
                <span className="font-medium truncate">{driveSettings.inboxFolderName}</span>
              </div>
            )}
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={inboxInput}
                onChange={(e) => setInboxInput(e.target.value)}
                placeholder="Paste Drive folder link or ID"
                className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md text-slate-900"
              />
              <button
                type="button"
                disabled={savingDriveSettings || (!driveAuth.accessToken && Boolean(inboxInput.trim()))}
                onClick={() => void handleVerifyFolderInput('inbox')}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-50 rounded-md cursor-pointer"
              >
                {inboxInput.trim() ? 'Verify & Save' : 'Clear'}
              </button>
            </div>
          </div>

          {/* Storage Folder */}
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900">
                Google Drive Storage Folder
              </span>
              {driveAuth.accessToken && (
                <button
                  type="button"
                  onClick={() => void openFolderPicker('storage')}
                  className="text-xs font-medium text-blue-900 hover:underline cursor-pointer"
                >
                  Browse Drive
                </button>
              )}
            </div>
            <p className="text-[11px] text-slate-500">
              Stores renamed and structured PDFs back into your My Drive or Shared Drive folder.
            </p>
            {driveSettings.storageFolderName && (
              <div className="text-xs text-slate-700 flex items-center gap-1.5">
                <Folder className="w-3.5 h-3.5 text-blue-900 shrink-0" />
                <span className="font-medium truncate">{driveSettings.storageFolderName}</span>
              </div>
            )}
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={storageInput}
                onChange={(e) => setStorageInput(e.target.value)}
                placeholder="Paste Drive folder link or ID"
                className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md text-slate-900"
              />
              <button
                type="button"
                disabled={savingDriveSettings || (!driveAuth.accessToken && Boolean(storageInput.trim()))}
                onClick={() => void handleVerifyFolderInput('storage')}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-50 rounded-md cursor-pointer"
              >
                {storageInput.trim() ? 'Verify & Save' : 'Clear'}
              </button>
            </div>
          </div>
        </div>

        {/* Per-User Drive Sync Preferences */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1">
              Default Visibility for Drive Imports
            </label>
            <select
              value={driveSettings.defaultVisibility}
              disabled={savingDriveSettings}
              onChange={(e) =>
                void persistDrivePatch(
                  { defaultVisibility: e.target.value as PaperVisibility },
                  'Updated default visibility for Drive imports'
                )
              }
              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-md text-slate-900"
            >
              <option value="private">Private (Owner & Admin only)</option>
              <option value="shared_all">Shared with all workspace users</option>
            </select>
          </div>

          <label className="flex items-start gap-2 pt-1 cursor-pointer">
            <input
              type="checkbox"
              checked={driveSettings.syncSubfolders}
              disabled={savingDriveSettings}
              onChange={(e) =>
                void persistDrivePatch(
                  { syncSubfolders: e.target.checked },
                  'Updated subfolder mirroring preference'
                )
              }
              className="mt-0.5 rounded border-slate-300 text-blue-900"
            />
            <span>
              <span className="font-medium text-slate-900 block">Mirror Subfolders in Drive</span>
              <span className="text-slate-500">
                Organize uploaded Drive PDFs by year/author subfolders.
              </span>
            </span>
          </label>

          <label className="flex items-start gap-2 pt-1 cursor-pointer">
            <input
              type="checkbox"
              checked={driveSettings.archiveIngestedToStorage}
              disabled={savingDriveSettings}
              onChange={(e) =>
                void persistDrivePatch(
                  { archiveIngestedToStorage: e.target.checked },
                  'Updated auto-archive preference'
                )
              }
              className="mt-0.5 rounded border-slate-300 text-blue-900"
            />
            <span>
              <span className="font-medium text-slate-900 block">
                Archive Renamed PDFs on Ingest
              </span>
              <span className="text-slate-500">
                Save a renamed copy to your Drive Storage folder after ingestion.
              </span>
            </span>
          </label>
        </div>

        {/* Drive Sync Action Buttons */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-200">
          <div className="text-xs text-slate-500">
            {driveSettings.lastSyncedAt
              ? `Last Drive activity: ${new Date(driveSettings.lastSyncedAt).toLocaleString()}`
              : 'No Drive sync run yet'}
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={!driveAuth.accessToken || !driveSettings.inboxFolderId || ingestingDrive}
              onClick={() => void handleIngestFromDrive()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-lg cursor-pointer"
            >
              <CloudDownload className="w-3.5 h-3.5" />
              {ingestingDrive ? 'Ingesting from Drive...' : 'Ingest PDFs from Drive'}
            </button>
            <button
              type="button"
              disabled={!driveAuth.accessToken || !driveSettings.storageFolderId || syncingDriveAll}
              onClick={() => void handleStoreAllToDrive(false)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg cursor-pointer"
            >
              <CloudUpload className="w-3.5 h-3.5" />
              {syncingDriveAll ? 'Syncing Library...' : 'Sync Library to Drive Storage'}
            </button>
          </div>
        </div>

        {driveConflicts && driveConflicts.length > 0 && (
          <div className="p-4 bg-amber-50 border border-amber-200 rounded-lg space-y-2.5 text-xs text-amber-950">
            <p className="font-semibold">
              {driveConflicts.length} file(s) already exist in your Google Drive Storage folder:
            </p>
            <ul className="list-disc pl-5 space-y-0.5 text-[11px]">
              {driveConflicts.slice(0, 8).map((c, idx) => (
                <li key={idx}>
                  <span className="font-mono">{c.existingName}</span> ({c.title})
                </li>
              ))}
              {driveConflicts.length > 8 && (
                <li>...and {driveConflicts.length - 8} more file(s)</li>
              )}
            </ul>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDriveConflicts(null)}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded cursor-pointer"
              >
                Skip Existing
              </button>
              <button
                type="button"
                disabled={syncingDriveAll}
                onClick={() => void handleStoreAllToDrive(true)}
                className="px-3 py-1.5 text-xs font-medium text-white bg-amber-800 hover:bg-amber-900 rounded cursor-pointer"
              >
                Confirm Overwrite Existing
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Docker Paths & Inbox Status */}
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <FolderSync className="w-4 h-4 text-blue-900" />
            <h2 className="font-display text-base font-semibold text-slate-900">
              Docker Shared Volume Directories
            </h2>
          </div>
          <button
            type="button"
            onClick={handleScanNow}
            disabled={scanning}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-lg cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
            {scanning ? 'Scanning...' : 'Scan Shared Inbox Now'}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div className="p-3.5 bg-white border border-slate-200 rounded-lg">
            <div className="text-slate-500 mb-1">Shared Inbox Folder (Watched)</div>
            <div className="font-mono text-slate-900 break-all">{settings?.inboxDir}</div>
          </div>
          <div className="p-3.5 bg-white border border-slate-200 rounded-lg">
            <div className="text-slate-500 mb-1">Structured Library Output</div>
            <div className="font-mono text-slate-900 break-all">{settings?.libraryDir}</div>
          </div>
        </div>
      </div>

      {currentUser.role === 'admin' && (
        <form
          onSubmit={handleSaveSettings}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-6"
        >
          <h2 className="font-display text-base font-semibold text-slate-900">
            Directory Organization & Metadata Pipeline
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Directory Hierarchy
              </label>
              <select
                value={folderStructure}
                onChange={(e) => setFolderStructure(e.target.value as FolderStructure)}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900"
              >
                <option value="flat_author_year_title">Single Library Folder (no subfolders)</option>
                <option value="year_author_title">By Year Folder (2024 / Author - Year - Title.pdf)</option>
                <option value="author_year_title">By First Author Folder (Vaswani / Author - Year - Title.pdf)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Filename Template
              </label>
              <select
                value={namingPattern}
                onChange={(e) => setNamingPattern(e.target.value as NamingPattern)}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900"
              >
                <option value="author_year_title">Author - Year - Title.pdf</option>
                <option value="year_author_title">Year - Author - Title.pdf</option>
                <option value="author_paren_year_title">Author (Year) Title.pdf</option>
              </select>
            </div>
          </div>

          <div className="space-y-3 pt-2 border-t border-slate-200 text-xs">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={enableCrossref}
                onChange={(e) => setEnableCrossref(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-blue-900"
              />
              <div>
                <span className="font-medium text-slate-900">
                  Primary: Local PDF + Crossref DOI Lookup
                </span>
                <p className="text-slate-500 mt-0.5">
                  Reads embedded PDF metadata and text first, then enriches bibliographic details via
                  Crossref when a DOI or title match is found.
                </p>
              </div>
            </label>

            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={enableGeminiFallback}
                onChange={(e) => setEnableGeminiFallback(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-blue-900"
              />
              <div>
                <span className="font-medium text-slate-900">
                  Optional: Personal AI Extraction Fallback{' '}
                  <span className="text-slate-500 font-normal">
                    (
                    {currentUser.geminiConfigured
                      ? `Your personal key active (${currentUser.geminiKeyHint})`
                      : 'Requires each user to add their own Gemini API key'}
                    )
                  </span>
                </span>
                <p className="text-slate-500 mt-0.5">
                  Uses the uploading or requesting user&rsquo;s personal Gemini API key when local
                  PDF parsing and Crossref leave title, authors, or year incomplete. No global
                  server key is used.
                </p>
              </div>
            </label>

            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={autoWatchInbox}
                onChange={(e) => setAutoWatchInbox(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-blue-900"
              />
              <div>
                <span className="font-medium text-slate-900">
                  Automatically Watch Shared Inbox Folder
                </span>
                <p className="text-slate-500 mt-0.5">
                  Ingests new PDFs as soon as they finish copying into the shared inbox directory.
                </p>
              </div>
            </label>

            <label className="flex items-start gap-2.5 cursor-pointer pt-2 border-t border-slate-200">
              <input
                type="checkbox"
                checked={reorganizeExisting}
                onChange={(e) => setReorganizeExisting(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-blue-900"
              />
              <div>
                <span className="font-medium text-slate-900">
                  Move and rename existing library files on disk to match new structure
                </span>
              </div>
            </label>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-lg cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Applying...' : 'Save Settings'}
            </button>
          </div>
        </form>
      )}

      {/* Account Password Update & Personal Recovery Key */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form
          onSubmit={handleChangePassword}
          className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-4"
        >
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-blue-900" />
            <h2 className="font-display text-base font-semibold text-slate-900">
              Change Your Password
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Current Password
              </label>
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                New Password (min 6 chars)
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingPwd}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-md cursor-pointer"
            >
              {savingPwd ? 'Updating...' : 'Update Password'}
            </button>
          </div>
        </form>

        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-4 flex flex-col justify-between">
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-blue-900" />
              <h2 className="font-display text-base font-semibold text-slate-900">
                Personal Recovery Key
              </h2>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Use a personal recovery key on the sign-in screen&rsquo;s &ldquo;Forgot password?&rdquo; form if you ever lose access. Generating a new key invalidates any previous key.
            </p>
          </div>

          {generatedRecoveryKey && (
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between gap-2">
              <code className="font-mono text-xs font-semibold text-slate-900">
                {generatedRecoveryKey}
              </code>
              <button
                type="button"
                onClick={() => {
                  void copyTextToClipboard(generatedRecoveryKey).then((ok) => {
                    if (ok) {
                      setCopiedRecoveryKey(true);
                      setTimeout(() => setCopiedRecoveryKey(false), 1800);
                    }
                  });
                }}
                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded cursor-pointer shrink-0"
              >
                {copiedRecoveryKey ? (
                  <Check className="w-3.5 h-3.5 text-emerald-700" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copiedRecoveryKey ? 'Copied' : 'Copy'}
              </button>
            </div>
          )}

          <div>
            <button
              type="button"
              onClick={handleRegenerateRecoveryKey}
              disabled={generatingKey}
              className="w-full py-2 px-3.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-md cursor-pointer"
            >
              {generatingKey
                ? 'Generating Key...'
                : generatedRecoveryKey
                  ? 'Regenerate Recovery Key'
                  : 'Generate New Recovery Key'}
            </button>
          </div>
        </div>
      </div>

      {/* Recent Ingest Log */}
      <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">Recent Shared-Folder Activity</h2>
          <span className="text-xs text-slate-500 tabular-nums">{logs.length} entries</span>
        </div>
        {logs.length === 0 ? (
          <p className="p-6 text-xs text-slate-500 text-center">No ingestion events recorded yet.</p>
        ) : (
          <div className="divide-y divide-slate-200 max-h-72 overflow-y-auto text-xs">
            {logs.map((entry) => (
              <div key={entry.id} className="px-5 py-3 flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span
                      className={`font-medium ${
                        entry.status === 'error'
                          ? 'text-red-700'
                          : entry.status === 'duplicate'
                            ? 'text-amber-700'
                            : 'text-emerald-700'
                      }`}
                    >
                      {entry.status}
                    </span>
                    <span className="text-slate-300" aria-hidden="true">
                      ·
                    </span>
                    <span className="font-medium text-slate-900 truncate">{entry.filename}</span>
                  </div>
                  <p className="text-slate-600 mt-0.5">{entry.message}</p>
                </div>
                <span className="text-slate-400 font-mono tabular-nums shrink-0">
                  {new Date(entry.createdAt).toLocaleTimeString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Application Version & Release Automation */}
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <GitBranch className="w-4 h-4 text-blue-900 mt-0.5 shrink-0" />
          <div className="space-y-0.5">
            <h2 className="text-sm font-semibold text-slate-900">
              Application Version &amp; Releases
            </h2>
            <p className="text-xs text-slate-600">
              Automatically tracks iterations since v{versionInfo?.baseVersion || APP_BASE_VERSION}-
              {versionInfo?.channel || APP_CHANNEL} and publishes matching tags to GitHub Releases.
            </p>
          </div>
        </div>
        <div className="text-right font-mono text-xs text-slate-700 space-y-0.5">
          <div className="font-semibold text-slate-900">
            {versionInfo?.version || APP_VERSION}
          </div>
          <div className="text-[11px] text-slate-500">
            Iteration #{versionInfo?.iteration ?? APP_ITERATION}
            {versionInfo?.commit ? ` · ${versionInfo.commit}` : ''}
          </div>
        </div>
      </div>

      {/* Interactive Google Drive / Shared Drive Folder Picker Modal */}
      {pickerTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden flex flex-col max-h-[80vh]">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  Select Google Drive {pickerTarget === 'inbox' ? 'Ingestion' : 'Storage'} Folder
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Choose a Shared Drive or folder from your Google Drive.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPickerTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Breadcrumbs */}
            <div className="px-5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => {
                  setPickerPath([]);
                  void fetchPickerFolder(undefined);
                }}
                className="font-medium text-blue-900 hover:underline cursor-pointer"
              >
                All Drives & Folders
              </button>
              {pickerPath.map((crumb, idx) => (
                <React.Fragment key={crumb.id}>
                  <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                  <button
                    type="button"
                    onClick={() => {
                      const nextPath = pickerPath.slice(0, idx + 1);
                      setPickerPath(nextPath);
                      void fetchPickerFolder(crumb.id);
                    }}
                    className="font-medium text-slate-700 hover:text-blue-900 cursor-pointer truncate max-w-[160px]"
                  >
                    {crumb.name}
                  </button>
                </React.Fragment>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-200 text-xs">
              {pickerLoading ? (
                <div className="p-8 text-center text-slate-500">Loading Google Drive folders...</div>
              ) : (
                <>
                  {pickerSharedDrives.length > 0 && pickerPath.length === 0 && (
                    <div className="px-5 py-2 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Shared Drives
                    </div>
                  )}
                  {pickerSharedDrives.map((sd) => (
                    <div
                      key={sd.id}
                      className="px-5 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-50"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setPickerPath([{ id: sd.id, name: sd.name }]);
                          void fetchPickerFolder(sd.id);
                        }}
                        className="flex items-center gap-2 text-left text-slate-900 font-medium hover:text-blue-900 flex-1 min-w-0 cursor-pointer"
                      >
                        <HardDrive className="w-4 h-4 text-blue-900 shrink-0" />
                        <span className="truncate">{sd.name}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSelectPickedFolder(sd)}
                        className="px-2.5 py-1 text-[11px] font-medium text-blue-900 bg-blue-50 hover:bg-blue-100 rounded cursor-pointer shrink-0"
                      >
                        Select
                      </button>
                    </div>
                  ))}

                  {pickerFolders.length > 0 && pickerPath.length === 0 && (
                    <div className="px-5 py-2 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Folders
                    </div>
                  )}
                  {pickerFolders.length === 0 && pickerSharedDrives.length === 0 ? (
                    <div className="p-8 text-center text-slate-500">
                      No subfolders found here.
                    </div>
                  ) : (
                    pickerFolders.map((f) => (
                      <div
                        key={f.id}
                        className="px-5 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-50"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setPickerPath((prev) => [...prev, { id: f.id, name: f.name }]);
                            void fetchPickerFolder(f.id);
                          }}
                          className="flex items-center gap-2 text-left text-slate-800 hover:text-blue-900 flex-1 min-w-0 cursor-pointer"
                        >
                          <Folder className="w-4 h-4 text-slate-400 shrink-0" />
                          <span className="truncate">{f.name}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSelectPickedFolder(f)}
                          className="px-2.5 py-1 text-[11px] font-medium text-blue-900 bg-blue-50 hover:bg-blue-100 rounded cursor-pointer shrink-0"
                        >
                          Select
                        </button>
                      </div>
                    ))
                  )}
                </>
              )}
            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
              {pickerPath.length > 0 ? (
                <button
                  type="button"
                  onClick={() => void handleSelectPickedFolder(pickerPath[pickerPath.length - 1])}
                  className="px-3.5 py-1.5 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-md cursor-pointer"
                >
                  Use Current Folder ({pickerPath[pickerPath.length - 1].name})
                </button>
              ) : (
                <span className="text-[11px] text-slate-500">Open or select a folder above</span>
              )}
              <button
                type="button"
                onClick={() => setPickerTarget(null)}
                className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
