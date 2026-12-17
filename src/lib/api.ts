import type {
  AcademicAvatarId,
  AcademicDegree,
  AppVersionInfo,
  AuthStatusResponse,
  Author,
  AuthorCitationStyle,
  BackupFileInfo,
  BackupListResponse,
  BackupRestoreResult,
  BadgeCategory,
  BadgeDefinition,
  BadgeIconKey,
  BadgeMetric,
  BadgeTier,
  BinPaperRecord,
  CitationCollection,
  CitationCollectionItem,
  CitationSource,
  CitationTemplate,
  DriveFolderItem,
  DrivePdfItem,
  FolderStructure,
  GroupBoard,
  GroupMessage,
  HighlightColor,
  HighlightRect,
  IngestLogEntry,
  LibrarySettings,
  NamingPattern,
  NotificationItem,
  NotificationPreferences,
  PaperComment,
  PaperRatingEntry,
  PaperRatingSummary,
  PaperRecord,
  PaperVisibility,
  PasswordResetRequestItem,
  PdfHighlight,
  RssEntry,
  RssFeed,
  ScholarSearchResult,
  SharePermission,
  StudentAssignedPaper,
  StudentReadingActivitySummary,
  StudentSupervisionOverview,
  SupervisionRecord,
  SupervisionRelationship,
  SupervisorMilestone,
  SupervisorMilestoneCategory,
  SupervisorMilestoneStatus,
  SupervisorOverviewResponse,
  SupervisorStudentRecord,
  TagItem,
  UserBadgesSummary,
  UserDriveSettings,
  UserEarnedBadge,
  UserMessage,
  UserPublic,
  UserRole,
  ZoteroStyleCatalogEntry,
} from '../types/folio.ts';
import {
  clearGoogleDriveAccessToken,
  getGoogleDriveAccessToken,
} from './googleDriveAuth.tsx';

let memoryAuthToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryAuthToken = token;
}

export function getAuthToken(): string | null {
  return memoryAuthToken;
}

async function apiRequest<T>(
  path: string,
  init: RequestInit = {},
  options: { includeGoogleDrive?: boolean } = {}
): Promise<T> {
  const headers = new Headers(init.headers);
  if (memoryAuthToken) {
    headers.set('Authorization', `Bearer ${memoryAuthToken}`);
  }
  if (options.includeGoogleDrive) {
    const googleToken = getGoogleDriveAccessToken();
    if (!googleToken) {
      throw new Error('Sign in with Google Drive first');
    }
    headers.set('X-Google-Authorization', `Bearer ${googleToken}`);
  }
  if (!(init.body instanceof FormData) && !headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`/api${path}`, {
    ...init,
    headers,
  });

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const payload = (await res.json()) as { error?: string };
      if (payload.error) message = payload.error;
    } catch {
      // Ignore parse error
    }
    if (options.includeGoogleDrive && (res.status === 401 || /invalid credentials|expired/i.test(message))) {
      clearGoogleDriveAccessToken();
    }
    throw new Error(message);
  }

  return (await res.json()) as T;
}

export async function fetchPaperPdfData(
  paperId: string
): Promise<{ bytes: Uint8Array; blobUrl: string }> {
  const headers = new Headers();
  if (memoryAuthToken) {
    headers.set('Authorization', `Bearer ${memoryAuthToken}`);
  }
  const res = await fetch(`/api/papers/${encodeURIComponent(paperId)}/pdf`, { headers });
  if (!res.ok) {
    throw new Error('Could not load PDF file');
  }
  const buffer = await res.arrayBuffer();
  const blob = new Blob([buffer], { type: 'application/pdf' });
  return {
    bytes: new Uint8Array(buffer),
    blobUrl: URL.createObjectURL(blob),
  };
}

export const api = {
  authStatus: () => apiRequest<AuthStatusResponse>('/auth/status'),
  setupAdmin: (data: {
    username: string;
    displayName: string;
    email?: string;
    password: string;
  }) =>
    apiRequest<{ token: string; user: UserPublic; recoveryKey: string }>('/auth/setup-admin', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  login: (data: { username: string; password: string }) =>
    apiRequest<{ token: string; user: UserPublic }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  logout: () => apiRequest<{ ok: boolean }>('/auth/logout', { method: 'POST' }),
  updateProfile: (data: {
    username?: string;
    displayName?: string;
    email?: string;
    avatarId?: AcademicAvatarId;
    defaultCitationTemplateId?: string;
    defaultCollection?: string;
    folderStructure?: FolderStructure;
    namingPattern?: NamingPattern;
    reorganizeExisting?: boolean;
    libraryProxyUrl?: string;
    revertLibraryProxy?: boolean;
  }) =>
    apiRequest<UserPublic & { movedCount?: number }>('/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  changePassword: (data: { currentPassword: string; newPassword: string }) =>
    apiRequest<{ ok: boolean }>('/auth/change-password', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  regenerateRecoveryKey: () =>
    apiRequest<{ recoveryKey: string }>('/auth/regenerate-recovery-key', {
      method: 'POST',
    }),
  recoverPassword: (data: { username: string; recoveryCode: string; newPassword: string }) =>
    apiRequest<{ token: string; user: UserPublic }>('/auth/recover-password', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  requestPasswordResetHelp: (identifier: string) =>
    apiRequest<{ ok: boolean; message: string }>('/auth/request-reset-help', {
      method: 'POST',
      body: JSON.stringify({ identifier }),
    }),
  getGeminiKeyStatus: () =>
    apiRequest<{ geminiConfigured: boolean; geminiKeyHint: string }>('/auth/gemini-key'),
  saveGeminiKey: (apiKey: string) =>
    apiRequest<{ geminiConfigured: boolean; geminiKeyHint: string }>('/auth/gemini-key', {
      method: 'PUT',
      body: JSON.stringify({ apiKey }),
    }),
  deleteGeminiKey: () =>
    apiRequest<{ geminiConfigured: boolean; geminiKeyHint: string }>('/auth/gemini-key', {
      method: 'DELETE',
    }),

  getUserDirectory: () => apiRequest<UserPublic[]>('/users/directory'),
  getUsers: () => apiRequest<UserPublic[]>('/users'),
  getPasswordResetRequests: () => apiRequest<PasswordResetRequestItem[]>('/users/reset-requests'),
  dismissPasswordResetRequest: (id: string) =>
    apiRequest<{ ok: boolean }>(`/users/reset-requests/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  createUser: (data: {
    username: string;
    displayName: string;
    email?: string;
    password: string;
    role: UserRole;
  }) =>
    apiRequest<{ user: UserPublic; recoveryKey: string }>('/users', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  generateUserResetToken: (id: string) =>
    apiRequest<{ resetCode: string; expiresAt: string; username: string; email: string }>(
      `/users/${encodeURIComponent(id)}/reset-token`,
      { method: 'POST' }
    ),
  updateUser: (
    id: string,
    data: {
      displayName?: string;
      email?: string;
      role?: UserRole;
      isActive?: boolean;
      password?: string;
    }
  ) =>
    apiRequest<UserPublic>(`/users/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  deleteUser: (id: string) =>
    apiRequest<{ ok: boolean }>(`/users/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  listPapers: (params: {
    q?: string;
    scope?: string;
    year?: number | null;
    tag?: string;
    folder?: string;
    readStatus?: 'all' | 'read' | 'unread';
    needsReview?: 'all' | 'true' | 'false';
    minRating?: '' | '5' | '4' | '3' | 'unrated';
    sort?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params.q) qs.set('q', params.q);
    if (params.scope) qs.set('scope', params.scope);
    if (params.year) qs.set('year', String(params.year));
    if (params.tag) qs.set('tag', params.tag);
    if (params.folder) qs.set('folder', params.folder);
    if (params.readStatus && params.readStatus !== 'all') qs.set('readStatus', params.readStatus);
    if (params.needsReview && params.needsReview !== 'all') qs.set('needsReview', params.needsReview);
    if (params.minRating) qs.set('minRating', params.minRating);
    if (params.sort) qs.set('sort', params.sort);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<PaperRecord[]>(`/papers${suffix}`);
  },
  getFacets: () =>
    apiRequest<{
      counts: {
        all: number;
        favourites: number;
        read: number;
        mine: number;
        shared: number;
        mentions: number;
        review: number;
        bin: number;
      };
      years: Array<{ year: number; count: number }>;
      tags: TagItem[];
      folders: Array<{ name: string; count: number }>;
    }>('/papers/facets'),
  getBinPapers: () => apiRequest<BinPaperRecord[]>('/papers/bin'),
  restorePaper: (id: string) =>
    apiRequest<{ paper: PaperRecord }>(`/papers/${encodeURIComponent(id)}/restore`, {
      method: 'POST',
    }),
  batchRestorePapers: (paperIds: string[]) =>
    apiRequest<{ restoredCount: number; skippedConflict: number }>('/papers/batch/restore', {
      method: 'POST',
      body: JSON.stringify({ paperIds }),
    }),
  batchDeletePapers: (paperIds: string[]) =>
    apiRequest<{ deletedCount: number; skippedCount: number }>('/papers/batch/delete', {
      method: 'POST',
      body: JSON.stringify({ paperIds }),
    }),
  emptyBin: () =>
    apiRequest<{ ok: boolean; deletedCount: number }>('/papers/bin', {
      method: 'DELETE',
    }),
  pinPaper: (id: string) =>
    apiRequest<{ isPinned: boolean; pinnedAt: string | null }>(
      `/papers/${encodeURIComponent(id)}/favourite`,
      { method: 'PUT' }
    ),
  unpinPaper: (id: string) =>
    apiRequest<{ isPinned: boolean; pinnedAt: string | null }>(
      `/papers/${encodeURIComponent(id)}/favourite`,
      { method: 'DELETE' }
    ),
  getPaper: (id: string) =>
    apiRequest<{
      paper: PaperRecord;
      comments: PaperComment[];
      highlights: PdfHighlight[];
      ratings: PaperRatingEntry[];
    }>(`/papers/${encodeURIComponent(id)}`),
  ratePaper: (
    id: string,
    data: { quality: number; interest: number; applicability: number }
  ) =>
    apiRequest<{ ratingSummary: PaperRatingSummary; ratings: PaperRatingEntry[] }>(
      `/papers/${encodeURIComponent(id)}/rating`,
      {
        method: 'PUT',
        body: JSON.stringify(data),
      }
    ),
  deletePaperRating: (id: string) =>
    apiRequest<{ ratingSummary: PaperRatingSummary; ratings: PaperRatingEntry[] }>(
      `/papers/${encodeURIComponent(id)}/rating`,
      {
        method: 'DELETE',
      }
    ),
  updatePaper: (
    id: string,
    data: {
      title?: string;
      authors?: Author[];
      year?: number | null;
      venue?: string;
      volume?: string;
      issue?: string;
      pages?: string;
      doi?: string;
      abstract?: string;
      needsReview?: boolean;
      visibility?: PaperVisibility;
      tags?: string[];
    }
  ) =>
    apiRequest<PaperRecord>(`/papers/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  reextractPaper: (id: string, mode: 'primary' | 'gemini') =>
    apiRequest<PaperRecord>(`/papers/${encodeURIComponent(id)}/reextract`, {
      method: 'POST',
      body: JSON.stringify({ mode }),
    }),
  deletePaper: (id: string, permanent = false) =>
    apiRequest<{ ok: boolean; binned?: boolean; permanent?: boolean }>(
      `/papers/${encodeURIComponent(id)}${permanent ? '?permanent=true' : ''}`,
      {
        method: 'DELETE',
      }
    ),
  updatePaperTags: (id: string, tags: string[]) =>
    apiRequest<{ ok: boolean }>(`/papers/${encodeURIComponent(id)}/tags`, {
      method: 'PUT',
      body: JSON.stringify({ tags }),
    }),
  updatePaperShares: (
    id: string,
    visibility: PaperVisibility,
    shares: Array<{ userId: string; permission: SharePermission }>
  ) =>
    apiRequest<PaperRecord>(`/papers/${encodeURIComponent(id)}/shares`, {
      method: 'PUT',
      body: JSON.stringify({ visibility, shares }),
    }),
  dismissSharedPaper: (id: string) =>
    apiRequest<{ ok: boolean }>(`/papers/${encodeURIComponent(id)}/shares/self`, {
      method: 'DELETE',
    }),
  batchDismissSharedPapers: (paperIds: string[]) =>
    apiRequest<{ dismissedCount: number; skippedOwnedCount: number }>('/papers/batch/dismiss', {
      method: 'POST',
      body: JSON.stringify({ paperIds }),
    }),

  getHighlights: (paperId: string) =>
    apiRequest<PdfHighlight[]>(`/papers/${encodeURIComponent(paperId)}/highlights`),
  addHighlight: (
    paperId: string,
    data: {
      pageNumber: number;
      selectedText: string;
      rects: HighlightRect[];
      color?: HighlightColor;
    }
  ) =>
    apiRequest<PdfHighlight>(`/papers/${encodeURIComponent(paperId)}/highlights`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  deleteHighlight: (highlightId: string) =>
    apiRequest<{ ok: boolean }>(`/highlights/${encodeURIComponent(highlightId)}`, {
      method: 'DELETE',
    }),

  addComment: (
    paperId: string,
    data: {
      body: string;
      pageRef?: number | null;
      mentionedUsernames?: string[];
      quoteText?: string;
      quotePage?: number | null;
      quoteRects?: HighlightRect[];
    }
  ) =>
    apiRequest<PaperComment & { highlight?: PdfHighlight }>(
      `/papers/${encodeURIComponent(paperId)}/comments`,
      {
        method: 'POST',
        body: JSON.stringify(data),
      }
    ),
  deleteComment: (commentId: string) =>
    apiRequest<{ ok: boolean }>(`/comments/${encodeURIComponent(commentId)}`, {
      method: 'DELETE',
    }),

  uploadPdfs: (files: File[], visibility: PaperVisibility) => {
    const fd = new FormData();
    fd.append('visibility', visibility);
    for (const f of files) {
      fd.append('files', f);
    }
    return apiRequest<{
      results: Array<{
        filename: string;
        status: 'ingested' | 'duplicate' | 'error';
        paperId?: string;
        title?: string;
        filePath?: string;
        message: string;
      }>;
    }>('/ingest/upload', {
      method: 'POST',
      body: fd,
    });
  },
  scanInbox: () =>
    apiRequest<{
      results: Array<{
        status: 'ingested' | 'duplicate' | 'error';
        paperId?: string;
        title?: string;
        filePath?: string;
        message: string;
      }>;
    }>('/ingest/scan', { method: 'POST' }),
  ingestSample: () =>
    apiRequest<{
      result: {
        status: 'ingested' | 'duplicate' | 'error';
        paperId?: string;
        title?: string;
        filePath?: string;
        message: string;
      };
    }>('/ingest/sample', { method: 'POST' }),
  getIngestLogs: () => apiRequest<IngestLogEntry[]>('/ingest/logs'),

  getCitationTemplates: () => apiRequest<CitationTemplate[]>('/citations/templates'),
  createCitationTemplate: (data: {
    name: string;
    description: string;
    formatString: string;
    etAlThreshold: number;
    authorStyle: AuthorCitationStyle;
  }) =>
    apiRequest<CitationTemplate>('/citations/templates', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateCitationTemplate: (
    id: string,
    data: {
      name: string;
      description: string;
      formatString: string;
      etAlThreshold: number;
      authorStyle: AuthorCitationStyle;
    }
  ) =>
    apiRequest<CitationTemplate>(`/citations/templates/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  deleteCitationTemplate: (id: string) =>
    apiRequest<{ ok: boolean }>(`/citations/templates/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  searchZoteroStyles: (q: string) => {
    const qs = new URLSearchParams();
    if (q.trim()) qs.set('q', q.trim());
    return apiRequest<{ styles: ZoteroStyleCatalogEntry[] }>(
      `/citations/zotero/search${qs.toString() ? `?${qs.toString()}` : ''}`
    );
  },
  importZoteroCslStyle: (styleId: string) =>
    apiRequest<{ duplicate: boolean; template: CitationTemplate }>('/citations/csl/import-zotero', {
      method: 'POST',
      body: JSON.stringify({ styleId }),
    }),
  uploadCslStyle: (data: { name?: string; description?: string; cslXml: string }) =>
    apiRequest<CitationTemplate>('/citations/csl/upload', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  formatCitations: (templateId: string, items: CitationSource[]) =>
    apiRequest<{ formatted: string[] }>('/citations/format', {
      method: 'POST',
      body: JSON.stringify({ templateId, items }),
    }),

  getSettings: () => apiRequest<LibrarySettings>('/settings'),
  updateSettings: (
    data: Partial<LibrarySettings> & { reorganizeExisting?: boolean }
  ) =>
    apiRequest<{ settings: LibrarySettings; movedCount: number }>('/settings', {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  getNotifications: () =>
    apiRequest<{ unreadCount: number; notifications: NotificationItem[] }>('/notifications'),
  getNotificationPreferences: () =>
    apiRequest<NotificationPreferences>('/notifications/preferences'),
  updateNotificationPreferences: (data: Partial<NotificationPreferences>) =>
    apiRequest<NotificationPreferences>('/notifications/preferences', {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  markNotificationsRead: (payload: { ids?: string[]; all?: boolean }) =>
    apiRequest<{ unreadCount: number; notifications: NotificationItem[] }>('/notifications/read', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  clearReadNotifications: () =>
    apiRequest<{ unreadCount: number; notifications: NotificationItem[] }>('/notifications', {
      method: 'DELETE',
    }),

  getDriveSettings: () => apiRequest<UserDriveSettings>('/drive/settings'),
  updateDriveSettings: (data: Partial<UserDriveSettings>) =>
    apiRequest<UserDriveSettings>('/drive/settings', {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  listDriveFolders: (parentId?: string) =>
    apiRequest<{ sharedDrives: DriveFolderItem[]; folders: DriveFolderItem[] }>(
      `/drive/folders${parentId ? `?parentId=${encodeURIComponent(parentId)}` : ''}`,
      {},
      { includeGoogleDrive: true }
    ),
  verifyDriveFolder: (folderIdOrUrl: string) =>
    apiRequest<DriveFolderItem>(
      '/drive/verify-folder',
      {
        method: 'POST',
        body: JSON.stringify({ folderIdOrUrl }),
      },
      { includeGoogleDrive: true }
    ),
  listDriveFolderFiles: (folderId?: string) =>
    apiRequest<DrivePdfItem[]>(
      `/drive/files${folderId ? `?folderId=${encodeURIComponent(folderId)}` : ''}`,
      {},
      { includeGoogleDrive: true }
    ),
  ingestFromDrive: (fileIds?: string[]) =>
    apiRequest<{
      results: Array<{
        filename: string;
        status: 'ingested' | 'duplicate' | 'error';
        paperId?: string;
        title?: string;
        filePath?: string;
        message: string;
        storedInDrive?: boolean;
      }>;
    }>(
      '/drive/ingest',
      {
        method: 'POST',
        body: JSON.stringify({ fileIds }),
      },
      { includeGoogleDrive: true }
    ),
  storePaperToDrive: (paperId: string, overwriteConfirmed = false) =>
    apiRequest<{
      status: 'stored' | 'conflict';
      driveFileId?: string;
      driveWebLink?: string;
      driveFolderId?: string;
      existingName?: string;
      message: string;
    }>(
      `/drive/store-paper/${encodeURIComponent(paperId)}`,
      {
        method: 'POST',
        body: JSON.stringify({ overwriteConfirmed }),
      },
      { includeGoogleDrive: true }
    ),
  storeAllToDrive: (overwriteConfirmed = false) =>
    apiRequest<{
      results: Array<{
        paperId: string;
        title: string;
        status: 'stored' | 'conflict' | 'error';
        existingName?: string;
        driveWebLink?: string;
        message: string;
      }>;
    }>(
      '/drive/store-all',
      {
        method: 'POST',
        body: JSON.stringify({ overwriteConfirmed }),
      },
      { includeGoogleDrive: true }
    ),

  getCitationCollections: () => apiRequest<CitationCollection[]>('/citation-collections'),
  createCitationCollection: (data: { name: string; description?: string }) =>
    apiRequest<CitationCollection>('/citation-collections', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  deleteCitationCollection: (id: string) =>
    apiRequest<{ ok: boolean }>(`/citation-collections/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  addCitationCollectionItem: (
    collectionId: string,
    data: {
      paperId?: string | null;
      title: string;
      authors: Author[];
      year: number | null;
      venue: string;
      volume: string;
      issue: string;
      pages: string;
      doi: string;
      landingUrl: string;
    }
  ) =>
    apiRequest<{ duplicate: boolean; item: CitationCollectionItem }>(
      `/citation-collections/${encodeURIComponent(collectionId)}/items`,
      {
        method: 'POST',
        body: JSON.stringify(data),
      }
    ),
  deleteCitationCollectionItem: (collectionId: string, itemId: string) =>
    apiRequest<{ ok: boolean }>(
      `/citation-collections/${encodeURIComponent(collectionId)}/items/${encodeURIComponent(itemId)}`,
      { method: 'DELETE' }
    ),

  batchPinPapers: (paperIds: string[], pinned: boolean) =>
    apiRequest<{ updatedCount: number; pinned: boolean }>('/papers/batch/favourite', {
      method: 'POST',
      body: JSON.stringify({ paperIds, pinned }),
    }),
  batchAddTagToPapers: (paperIds: string[], tag: string) =>
    apiRequest<{ updatedCount: number; skippedReadOnly: number; tag: string }>(
      '/papers/batch/tags',
      {
        method: 'POST',
        body: JSON.stringify({ paperIds, tag }),
      }
    ),
  batchAddPapersToCitationCollection: (collectionId: string, paperIds: string[]) =>
    apiRequest<{ addedCount: number; skippedCount: number }>(
      `/citation-collections/${encodeURIComponent(collectionId)}/items/batch`,
      {
        method: 'POST',
        body: JSON.stringify({ paperIds }),
      }
    ),

  searchScholar: (params: { q: string; yearFrom?: number | null; oaOnly?: boolean }) => {
    const qs = new URLSearchParams({ q: params.q });
    if (params.yearFrom) qs.set('yearFrom', String(params.yearFrom));
    if (params.oaOnly) qs.set('oaOnly', 'true');
    return apiRequest<{ results: ScholarSearchResult[] }>(`/scholar/search?${qs.toString()}`);
  },
  importScholarPdf: (payload: {
    pdfUrl: string;
    alternatePdfUrls?: string[];
    metadata?: Partial<CitationSource> & { abstract?: string };
    visibility?: PaperVisibility;
  }) =>
    apiRequest<{
      result: {
        status: 'ingested' | 'duplicate' | 'error';
        paperId?: string;
        title?: string;
        filePath?: string;
        message: string;
      };
    }>('/scholar/import-pdf', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  uploadScholarPdf: (
    file: File,
    metadata?: Partial<CitationSource> & { abstract?: string },
    visibility: PaperVisibility = 'private'
  ) => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('visibility', visibility);
    if (metadata) {
      fd.append('metadata', JSON.stringify(metadata));
    }
    return apiRequest<{
      result: {
        status: 'ingested' | 'duplicate' | 'error';
        paperId?: string;
        title?: string;
        filePath?: string;
        message: string;
      };
    }>('/scholar/upload-pdf', {
      method: 'POST',
      body: fd,
    });
  },

  getTags: () => apiRequest<TagItem[]>('/tags'),
  updateTag: (
    id: string,
    data: { name?: string; bgColor?: string; textColor?: string }
  ) =>
    apiRequest<TagItem>(`/tags/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  getMessages: () =>
    apiRequest<{ messages: UserMessage[]; unreadCount: number }>('/messages'),
  sendMessage: (data: { recipients: string[]; subject?: string; body: string }) =>
    apiRequest<{ sent: UserMessage[] }>('/messages', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  markMessageRead: (id: string, isRead: boolean) =>
    apiRequest<{ ok: boolean; id: string; isRead: boolean; readAt: string | null }>(
      `/messages/${encodeURIComponent(id)}/read`,
      {
        method: 'PATCH',
        body: JSON.stringify({ isRead }),
      }
    ),
  deleteMessage: (id: string, box?: 'inbox' | 'sent') =>
    apiRequest<{ ok: boolean }>(
      `/messages/${encodeURIComponent(id)}${box ? `?box=${box}` : ''}`,
      {
        method: 'DELETE',
      }
    ),

  getVersion: () => apiRequest<AppVersionInfo>('/version'),

  markPaperRead: (id: string, year?: number) =>
    apiRequest<{
      isRead: boolean;
      readAt: string;
      readYear: number;
      newlyEarnedBadges: UserEarnedBadge[];
    }>(`/papers/${encodeURIComponent(id)}/read`, {
      method: 'PUT',
      body: JSON.stringify(year ? { year } : {}),
    }),
  unmarkPaperRead: (id: string) =>
    apiRequest<{ isRead: boolean; readAt: null }>(`/papers/${encodeURIComponent(id)}/read`, {
      method: 'DELETE',
    }),
  batchMarkPapersRead: (paperIds: string[], read: boolean) =>
    apiRequest<{
      updatedCount: number;
      isRead: boolean;
      newlyEarnedBadges: UserEarnedBadge[];
    }>('/papers/batch/read', {
      method: 'POST',
      body: JSON.stringify({ paperIds, read }),
    }),

  getGroups: () => apiRequest<GroupBoard[]>('/groups'),
  createGroup: (data: {
    name: string;
    description?: string;
    memberIds?: string[];
    memberUsernames?: string[];
    readingNowPaperId?: string | null;
    readingNowNote?: string;
  }) =>
    apiRequest<GroupBoard>('/groups', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateGroup: (
    id: string,
    data: { name?: string; description?: string; memberIds?: string[] }
  ) =>
    apiRequest<GroupBoard>(`/groups/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  deleteGroup: (id: string) =>
    apiRequest<{ ok: boolean }>(`/groups/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  setGroupReadingNow: (id: string, data: { paperId: string | null; note?: string }) =>
    apiRequest<GroupBoard>(`/groups/${encodeURIComponent(id)}/reading-now`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  getGroupMessages: (id: string) =>
    apiRequest<{ group: GroupBoard; messages: GroupMessage[] }>(
      `/groups/${encodeURIComponent(id)}/messages`
    ),
  postGroupMessage: (id: string, data: { body: string; isAnnouncement?: boolean }) =>
    apiRequest<{ message: GroupMessage; newlyEarnedBadges: UserEarnedBadge[] }>(
      `/groups/${encodeURIComponent(id)}/messages`,
      {
        method: 'POST',
        body: JSON.stringify(data),
      }
    ),
  deleteGroupMessage: (groupId: string, messageId: string) =>
    apiRequest<{ ok: boolean }>(
      `/groups/${encodeURIComponent(groupId)}/messages/${encodeURIComponent(messageId)}`,
      { method: 'DELETE' }
    ),

  getMyBadges: (year?: number) =>
    apiRequest<UserBadgesSummary>(`/badges/me${year ? `?year=${year}` : ''}`),
  getAdminBadges: () => apiRequest<BadgeDefinition[]>('/admin/badges'),
  createAdminBadge: (data: {
    name: string;
    description?: string;
    category: BadgeCategory;
    metric: BadgeMetric;
    threshold: number;
    tier: BadgeTier;
    iconKey: BadgeIconKey;
    colorHex: string;
    isYearly?: boolean;
    isEnabled?: boolean;
    sortOrder?: number;
  }) =>
    apiRequest<BadgeDefinition>('/admin/badges', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateAdminBadge: (
    id: string,
    data: Partial<
      Pick<
        BadgeDefinition,
        | 'name'
        | 'description'
        | 'category'
        | 'metric'
        | 'threshold'
        | 'tier'
        | 'iconKey'
        | 'colorHex'
        | 'isYearly'
        | 'isEnabled'
        | 'sortOrder'
      >
    >
  ) =>
    apiRequest<BadgeDefinition>(`/admin/badges/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  deleteAdminBadge: (id: string) =>
    apiRequest<{ ok: boolean }>(`/admin/badges/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  recalculateBadges: () =>
    apiRequest<{ ok: boolean; usersUpdated: number }>('/admin/badges/recalculate', {
      method: 'POST',
    }),

  getRssFeeds: () => apiRequest<RssFeed[]>('/rss/feeds'),
  addRssFeed: (data: { feedUrl: string; title?: string }) =>
    apiRequest<{ feed: RssFeed; addedEntries: number }>('/rss/feeds', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateRssFeed: (id: string, data: { title?: string; isEnabled?: boolean }) =>
    apiRequest<RssFeed>(`/rss/feeds/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  deleteRssFeed: (id: string) =>
    apiRequest<{ ok: boolean }>(`/rss/feeds/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  refreshRssFeeds: (feedId?: string) =>
    apiRequest<{ refreshedCount: number; newEntriesCount: number; feeds: RssFeed[] }>(
      '/rss/refresh',
      {
        method: 'POST',
        body: JSON.stringify(feedId ? { feedId } : {}),
      }
    ),
  getRssEntries: (params?: { feedId?: string; filter?: 'all' | 'unread' | 'bookmarked'; q?: string }) => {
    const qs = new URLSearchParams();
    if (params?.feedId) qs.set('feedId', params.feedId);
    if (params?.filter && params.filter !== 'all') qs.set('filter', params.filter);
    if (params?.q) qs.set('q', params.q);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<RssEntry[]>(`/rss/entries${suffix}`);
  },
  updateRssEntry: (id: string, data: { isBookmarked?: boolean; isRead?: boolean }) =>
    apiRequest<RssEntry>(`/rss/entries/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  getSupervisorOverview: () => apiRequest<SupervisorOverviewResponse>('/supervisor/overview'),
  createSupervisorStudent: (data: {
    username: string;
    displayName: string;
    email?: string;
    password: string;
    degree?: AcademicDegree;
    expectedStartDate?: string;
    expectedCompletionDate?: string;
    notes?: string;
    primarySupervisorId?: string | null;
    coSupervisorIds?: string[];
  }) =>
    apiRequest<{ student: SupervisorStudentRecord; recoveryKey: string }>('/supervisor/students', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateSupervisorStudent: (
    studentId: string,
    data: {
      degree?: AcademicDegree;
      expectedStartDate?: string;
      expectedCompletionDate?: string;
      notes?: string;
      primarySupervisorId?: string | null;
      coSupervisorIds?: string[];
    }
  ) =>
    apiRequest<SupervisorStudentRecord>(`/supervisor/students/${encodeURIComponent(studentId)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  assignPaperToStudent: (studentId: string, data: { paperId: string; note?: string }) =>
    apiRequest<{
      assignedPapers: StudentAssignedPaper[];
      readingActivity: StudentReadingActivitySummary;
    }>(`/supervisor/students/${encodeURIComponent(studentId)}/assignments`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  unassignPaperFromStudent: (studentId: string, paperId: string) =>
    apiRequest<{
      ok: boolean;
      assignedPapers: StudentAssignedPaper[];
      readingActivity: StudentReadingActivitySummary;
    }>(
      `/supervisor/students/${encodeURIComponent(studentId)}/assignments/${encodeURIComponent(paperId)}`,
      {
        method: 'DELETE',
      }
    ),
  createSupervisorMilestone: (data: {
    studentUserId: string;
    title: string;
    category: SupervisorMilestoneCategory;
    dueDate: string;
    dueTime?: string;
    notes?: string;
    linkedPaperId?: string | null;
  }) =>
    apiRequest<{ milestone: SupervisorMilestone }>('/supervisor/milestones', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateSupervisorMilestone: (
    id: string,
    data: {
      title?: string;
      category?: SupervisorMilestoneCategory;
      dueDate?: string;
      dueTime?: string;
      notes?: string;
      linkedPaperId?: string | null;
      status?: SupervisorMilestoneStatus;
    }
  ) =>
    apiRequest<{ milestone: SupervisorMilestone }>(
      `/supervisor/milestones/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(data),
      }
    ),
  deleteSupervisorMilestone: (id: string) =>
    apiRequest<{ ok: boolean }>(`/supervisor/milestones/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  completeStudentDegree: (
    studentId: string,
    data: {
      completedDate?: string;
      thesisTitle?: string;
      outcome?: string;
      notes?: string;
      enrollNextDegree?: boolean;
      nextDegree?: AcademicDegree;
      nextStartDate?: string;
      nextCompletionDate?: string;
      nextNotes?: string;
    }
  ) =>
    apiRequest<{ student: SupervisorStudentRecord; record: SupervisionRecord }>(
      `/supervisor/students/${encodeURIComponent(studentId)}/complete-degree`,
      {
        method: 'POST',
        body: JSON.stringify(data),
      }
    ),
  enrollStudentDegree: (
    studentId: string,
    data: {
      degree: AcademicDegree;
      expectedStartDate?: string;
      expectedCompletionDate?: string;
      notes?: string;
      primarySupervisorId?: string | null;
      coSupervisorIds?: string[];
    }
  ) =>
    apiRequest<SupervisorStudentRecord>(
      `/supervisor/students/${encodeURIComponent(studentId)}/enroll-degree`,
      {
        method: 'POST',
        body: JSON.stringify(data),
      }
    ),
  createSupervisionRecord: (data: {
    studentDisplayName: string;
    studentUsername?: string;
    degree: AcademicDegree;
    expectedStartDate?: string;
    expectedCompletionDate?: string;
    completedDate: string;
    thesisTitle?: string;
    outcome?: string;
    notes?: string;
    relationshipType?: SupervisionRelationship;
  }) =>
    apiRequest<{ record: SupervisionRecord }>('/supervisor/records', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  deleteSupervisionRecord: (recordId: string) =>
    apiRequest<{ ok: boolean }>(`/supervisor/records/${encodeURIComponent(recordId)}`, {
      method: 'DELETE',
    }),
  getMySupervision: () => apiRequest<StudentSupervisionOverview>('/supervision/me'),

  getAdminBackups: () => apiRequest<BackupListResponse>('/admin/backups'),
  createAdminBackupSnapshot: () =>
    apiRequest<{ snapshot: BackupFileInfo } & BackupListResponse>('/admin/backups', {
      method: 'POST',
    }),
  downloadAdminBackupExport: async (): Promise<{ blob: Blob; filename: string }> => {
    const headers = new Headers();
    if (memoryAuthToken) {
      headers.set('Authorization', `Bearer ${memoryAuthToken}`);
    }
    const res = await fetch('/api/admin/backups/export', { headers });
    if (!res.ok) {
      let msg = `Download failed (${res.status})`;
      try {
        const errBody = (await res.json()) as { error?: string };
        if (errBody.error) msg = errBody.error;
      } catch {
        // Ignore parse error
      }
      throw new Error(msg);
    }
    const cd = res.headers.get('Content-Disposition') || '';
    const match = /filename="?([^";]+)"?/i.exec(cd);
    const filename =
      match?.[1] || `folio-backup-${new Date().toISOString().slice(0, 10)}.json`;
    return { blob: await res.blob(), filename };
  },
  downloadAdminBackupFile: async (filename: string): Promise<Blob> => {
    const headers = new Headers();
    if (memoryAuthToken) {
      headers.set('Authorization', `Bearer ${memoryAuthToken}`);
    }
    const res = await fetch(`/api/admin/backups/${encodeURIComponent(filename)}/download`, {
      headers,
    });
    if (!res.ok) {
      let msg = `Download failed (${res.status})`;
      try {
        const errBody = (await res.json()) as { error?: string };
        if (errBody.error) msg = errBody.error;
      } catch {
        // Ignore parse error
      }
      throw new Error(msg);
    }
    return await res.blob();
  },
  restoreAdminBackupFile: (filename: string) =>
    apiRequest<BackupRestoreResult>(
      `/admin/backups/${encodeURIComponent(filename)}/restore`,
      { method: 'POST' }
    ),
  uploadAndRestoreAdminBackup: (file: File) => {
    const formData = new FormData();
    formData.append('backup', file);
    return apiRequest<BackupRestoreResult>('/admin/backups/restore', {
      method: 'POST',
      body: formData,
    });
  },
  deleteAdminBackupFile: (filename: string) =>
    apiRequest<{ ok: boolean } & BackupListResponse>(
      `/admin/backups/${encodeURIComponent(filename)}`,
      { method: 'DELETE' }
    ),
};
