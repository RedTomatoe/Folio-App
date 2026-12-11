import type {
  AuthStatusResponse,
  Author,
  AuthorCitationStyle,
  CitationCollection,
  CitationCollectionItem,
  CitationTemplate,
  DriveFolderItem,
  DrivePdfItem,
  HighlightColor,
  HighlightRect,
  IngestLogEntry,
  LibrarySettings,
  NotificationItem,
  PaperComment,
  PaperRatingEntry,
  PaperRatingSummary,
  PaperRecord,
  PaperVisibility,
  PasswordResetRequestItem,
  PdfHighlight,
  ScholarSearchResult,
  SharePermission,
  UserDriveSettings,
  UserPublic,
  UserRole,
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
  updateProfile: (data: { displayName: string; email: string }) =>
    apiRequest<UserPublic>('/auth/profile', {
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
    sort?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params.q) qs.set('q', params.q);
    if (params.scope) qs.set('scope', params.scope);
    if (params.year) qs.set('year', String(params.year));
    if (params.tag) qs.set('tag', params.tag);
    if (params.folder) qs.set('folder', params.folder);
    if (params.sort) qs.set('sort', params.sort);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<PaperRecord[]>(`/papers${suffix}`);
  },
  getFacets: () =>
    apiRequest<{
      counts: {
        all: number;
        favourites: number;
        mine: number;
        shared: number;
        mentions: number;
        review: number;
      };
      years: Array<{ year: number; count: number }>;
      tags: Array<{ name: string; count: number }>;
      folders: Array<{ name: string; count: number }>;
    }>('/papers/facets'),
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
  deletePaper: (id: string) =>
    apiRequest<{ ok: boolean }>(`/papers/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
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
};
