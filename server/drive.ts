import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { INBOX_DIR, LIBRARY_DIR, resolveInside } from './config.ts';
import { db } from './db.ts';
import { ingestPdfFile, type IngestResult } from './ingest.ts';
import type { DriveFolderItem, DrivePdfItem, UserDriveSettings } from '../src/types/folio.ts';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const DRIVE_ID_RE = /^[a-zA-Z0-9_-]{3,128}$/;

export function parseDriveFolderId(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const folderMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]{3,128})/);
  if (folderMatch) return folderMatch[1];
  const idParamMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]{3,128})/);
  if (idParamMatch) return idParamMatch[1];
  if (DRIVE_ID_RE.test(trimmed)) return trimmed;
  throw new Error('Invalid Google Drive folder ID or link');
}

function assertDriveId(id: string): string {
  const clean = id.trim();
  if (!DRIVE_ID_RE.test(clean)) {
    throw new Error('Invalid Google Drive identifier');
  }
  return clean;
}

function escapeDriveQueryValue(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function driveJson<T>(url: string, token: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.headers || {}),
    },
  });
  if (!res.ok) {
    let msg = `Google Drive request failed (${res.status})`;
    try {
      const errBody = (await res.json()) as { error?: { message?: string } };
      if (errBody.error?.message) msg = errBody.error.message;
    } catch {
      // Ignore parse error
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export function getUserDriveSettings(userId: string): UserDriveSettings {
  const row = db
    .prepare(
      `SELECT inbox_folder_id, inbox_folder_name, storage_folder_id, storage_folder_name,
              default_visibility, sync_subfolders, archive_ingested_to_storage, last_synced_at
       FROM user_drive_settings WHERE user_id = ?`
    )
    .get(userId) as
    | {
        inbox_folder_id: string;
        inbox_folder_name: string;
        storage_folder_id: string;
        storage_folder_name: string;
        default_visibility: 'private' | 'restricted' | 'shared_all';
        sync_subfolders: number;
        archive_ingested_to_storage: number;
        last_synced_at: string | null;
      }
    | undefined;

  if (!row) {
    return {
      inboxFolderId: '',
      inboxFolderName: '',
      storageFolderId: '',
      storageFolderName: '',
      defaultVisibility: 'private',
      syncSubfolders: true,
      archiveIngestedToStorage: true,
      lastSyncedAt: null,
    };
  }

  return {
    inboxFolderId: row.inbox_folder_id,
    inboxFolderName: row.inbox_folder_name,
    storageFolderId: row.storage_folder_id,
    storageFolderName: row.storage_folder_name,
    defaultVisibility: row.default_visibility,
    syncSubfolders: Boolean(row.sync_subfolders),
    archiveIngestedToStorage: Boolean(row.archive_ingested_to_storage),
    lastSyncedAt: row.last_synced_at,
  };
}

export function saveUserDriveSettings(
  userId: string,
  partial: Partial<UserDriveSettings>
): UserDriveSettings {
  const current = getUserDriveSettings(userId);
  const next: UserDriveSettings = {
    inboxFolderId:
      partial.inboxFolderId !== undefined
        ? parseDriveFolderId(partial.inboxFolderId)
        : current.inboxFolderId,
    inboxFolderName:
      partial.inboxFolderName !== undefined
        ? partial.inboxFolderName.trim().slice(0, 140)
        : current.inboxFolderName,
    storageFolderId:
      partial.storageFolderId !== undefined
        ? parseDriveFolderId(partial.storageFolderId)
        : current.storageFolderId,
    storageFolderName:
      partial.storageFolderName !== undefined
        ? partial.storageFolderName.trim().slice(0, 140)
        : current.storageFolderName,
    defaultVisibility:
      partial.defaultVisibility === 'shared_all' ||
      partial.defaultVisibility === 'restricted' ||
      partial.defaultVisibility === 'private'
        ? partial.defaultVisibility
        : current.defaultVisibility,
    syncSubfolders:
      typeof partial.syncSubfolders === 'boolean'
        ? partial.syncSubfolders
        : current.syncSubfolders,
    archiveIngestedToStorage:
      typeof partial.archiveIngestedToStorage === 'boolean'
        ? partial.archiveIngestedToStorage
        : current.archiveIngestedToStorage,
    lastSyncedAt:
      partial.lastSyncedAt !== undefined ? partial.lastSyncedAt : current.lastSyncedAt,
  };

  db.prepare(
    `INSERT INTO user_drive_settings (
      user_id, inbox_folder_id, inbox_folder_name, storage_folder_id, storage_folder_name,
      default_visibility, sync_subfolders, archive_ingested_to_storage, last_synced_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      inbox_folder_id = excluded.inbox_folder_id,
      inbox_folder_name = excluded.inbox_folder_name,
      storage_folder_id = excluded.storage_folder_id,
      storage_folder_name = excluded.storage_folder_name,
      default_visibility = excluded.default_visibility,
      sync_subfolders = excluded.sync_subfolders,
      archive_ingested_to_storage = excluded.archive_ingested_to_storage,
      last_synced_at = excluded.last_synced_at,
      updated_at = excluded.updated_at`
  ).run(
    userId,
    next.inboxFolderId,
    next.inboxFolderName,
    next.storageFolderId,
    next.storageFolderName,
    next.defaultVisibility,
    next.syncSubfolders ? 1 : 0,
    next.archiveIngestedToStorage ? 1 : 0,
    next.lastSyncedAt,
    new Date().toISOString()
  );

  return next;
}

export async function verifyDriveFolder(
  token: string,
  rawIdOrUrl: string
): Promise<DriveFolderItem> {
  const folderId = parseDriveFolderId(rawIdOrUrl);
  if (!folderId) {
    throw new Error('Folder ID or URL is required');
  }
  const meta = await driveJson<{ id: string; name: string; mimeType?: string; driveId?: string }>(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(folderId)}?fields=id,name,mimeType,driveId&supportsAllDrives=true`,
    token
  );
  if (meta.mimeType && meta.mimeType !== 'application/vnd.google-apps.folder') {
    throw new Error('Selected Google Drive item is not a folder');
  }
  return {
    id: meta.id,
    name: meta.name,
    driveId: meta.driveId,
    isSharedDrive: Boolean(meta.driveId),
  };
}

export async function listDriveFolders(
  token: string,
  parentId?: string
): Promise<{ sharedDrives: DriveFolderItem[]; folders: DriveFolderItem[] }> {
  let sharedDrives: DriveFolderItem[] = [];
  if (!parentId) {
    try {
      const drivesRes = await driveJson<{ drives?: Array<{ id: string; name: string }> }>(
        `${DRIVE_API_BASE}/drives?pageSize=50&fields=drives(id,name)`,
        token
      );
      sharedDrives = (drivesRes.drives || []).map((d) => ({
        id: d.id,
        name: d.name,
        driveId: d.id,
        isSharedDrive: true,
      }));
    } catch {
      sharedDrives = [];
    }
  }

  const queryParts = ["mimeType = 'application/vnd.google-apps.folder'", 'trashed = false'];
  if (parentId) {
    const cleanParent = assertDriveId(parentId);
    queryParts.push(`'${escapeDriveQueryValue(cleanParent)}' in parents`);
  }

  const q = encodeURIComponent(queryParts.join(' and '));
  const filesRes = await driveJson<{
    files?: Array<{ id: string; name: string; driveId?: string }>;
  }>(
    `${DRIVE_API_BASE}/files?q=${q}&orderBy=name&pageSize=100&fields=files(id,name,driveId)&supportsAllDrives=true&includeItemsFromAllDrives=true`,
    token
  );

  return {
    sharedDrives,
    folders: (filesRes.files || []).map((f) => ({
      id: f.id,
      name: f.name,
      driveId: f.driveId,
      isSharedDrive: Boolean(f.driveId),
    })),
  };
}

export async function listPdfsInDriveFolder(
  token: string,
  folderId: string
): Promise<DrivePdfItem[]> {
  const cleanFolder = assertDriveId(folderId);
  const q = encodeURIComponent(
    `mimeType = 'application/pdf' and trashed = false and '${escapeDriveQueryValue(cleanFolder)}' in parents`
  );
  const data = await driveJson<{ files?: DrivePdfItem[] }>(
    `${DRIVE_API_BASE}/files?q=${q}&orderBy=modifiedTime desc&pageSize=100&fields=files(id,name,size,modifiedTime,webViewLink)&supportsAllDrives=true&includeItemsFromAllDrives=true`,
    token
  );
  return data.files || [];
}

async function ensureDriveSubfolder(
  token: string,
  parentId: string,
  folderName: string
): Promise<string> {
  const cleanParent = assertDriveId(parentId);
  const q = encodeURIComponent(
    `mimeType = 'application/vnd.google-apps.folder' and trashed = false and name = '${escapeDriveQueryValue(folderName)}' and '${escapeDriveQueryValue(cleanParent)}' in parents`
  );
  const existing = await driveJson<{ files?: Array<{ id: string }> }>(
    `${DRIVE_API_BASE}/files?q=${q}&pageSize=1&fields=files(id)&supportsAllDrives=true&includeItemsFromAllDrives=true`,
    token
  );
  if (existing.files && existing.files.length > 0) {
    return existing.files[0].id;
  }

  const created = await driveJson<{ id: string }>(
    `${DRIVE_API_BASE}/files?supportsAllDrives=true&fields=id`,
    token,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: folderName,
        mimeType: 'application/vnd.google-apps.folder',
        parents: [cleanParent],
      }),
    }
  );
  return created.id;
}

async function uploadMultipartPdfToDrive(
  token: string,
  targetFolderId: string,
  fileName: string,
  pdfBuffer: Buffer,
  existingDriveFileId?: string
): Promise<{ id: string; webViewLink: string }> {
  const boundary = `folio_${crypto.randomBytes(12).toString('hex')}`;
  const metadata = existingDriveFileId
    ? { name: fileName }
    : { name: fileName, parents: [targetFolderId] };

  const headerPart = Buffer.from(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: application/pdf\r\n\r\n`,
    'utf8'
  );
  const footerPart = Buffer.from(`\r\n--${boundary}--`, 'utf8');
  const body = Buffer.concat([headerPart, pdfBuffer, footerPart]);

  const url = existingDriveFileId
    ? `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(assertDriveId(existingDriveFileId))}?uploadType=multipart&supportsAllDrives=true&fields=id,webViewLink`
    : `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&supportsAllDrives=true&fields=id,webViewLink`;

  const uploaded = await driveJson<{ id: string; webViewLink?: string }>(url, token, {
    method: existingDriveFileId ? 'PATCH' : 'POST',
    headers: {
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body,
  });

  return {
    id: uploaded.id,
    webViewLink: uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`,
  };
}

export async function storePaperInDriveStorage(
  token: string,
  userId: string,
  paperId: string,
  overwriteConfirmed = false
): Promise<{
  status: 'stored' | 'conflict';
  driveFileId?: string;
  driveWebLink?: string;
  driveFolderId?: string;
  existingName?: string;
  message: string;
}> {
  const driveSettings = getUserDriveSettings(userId);
  if (!driveSettings.storageFolderId) {
    throw new Error('Configure a Google Drive Storage Folder in Settings first');
  }

  const paper = db
    .prepare('SELECT id, file_path, title FROM papers WHERE id = ?')
    .get(paperId) as { id: string; file_path: string; title: string } | undefined;
  if (!paper) {
    throw new Error('Paper not found');
  }

  const absPath = resolveInside(LIBRARY_DIR, paper.file_path);
  if (!fs.existsSync(absPath)) {
    throw new Error('Local PDF file missing on disk');
  }

  let targetFolderId = assertDriveId(driveSettings.storageFolderId);
  const parts = paper.file_path.split('/').filter(Boolean);
  const fileName = parts.pop() || `${paper.title}.pdf`;

  if (driveSettings.syncSubfolders && parts.length > 0) {
    for (const folderSegment of parts) {
      targetFolderId = await ensureDriveSubfolder(token, targetFolderId, folderSegment);
    }
  }

  // Check if file already exists in Drive folder (or linked for this user)
  const existingLink = db
    .prepare('SELECT drive_file_id FROM paper_drive_links WHERE paper_id = ? AND user_id = ?')
    .get(paperId, userId) as { drive_file_id: string } | undefined;

  const q = encodeURIComponent(
    `name = '${escapeDriveQueryValue(fileName)}' and '${escapeDriveQueryValue(targetFolderId)}' in parents and trashed = false`
  );
  const existingMatches = await driveJson<{ files?: Array<{ id: string; name: string }> }>(
    `${DRIVE_API_BASE}/files?q=${q}&pageSize=1&fields=files(id,name)&supportsAllDrives=true&includeItemsFromAllDrives=true`,
    token
  );
  const existingDriveMatch = existingMatches.files?.[0];
  const matchedFileId = existingDriveMatch?.id || existingLink?.drive_file_id;

  if (matchedFileId && !overwriteConfirmed) {
    return {
      status: 'conflict',
      driveFileId: matchedFileId,
      existingName: existingDriveMatch?.name || fileName,
      driveFolderId: targetFolderId,
      message: `"${fileName}" already exists in your Google Drive storage folder. Confirm to update it.`,
    };
  }

  const pdfBuffer = fs.readFileSync(absPath);
  const uploaded = await uploadMultipartPdfToDrive(
    token,
    targetFolderId,
    fileName,
    pdfBuffer,
    overwriteConfirmed ? matchedFileId : undefined
  );

  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO paper_drive_links (paper_id, user_id, drive_file_id, drive_folder_id, drive_web_link, synced_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(paper_id, user_id) DO UPDATE SET
       drive_file_id = excluded.drive_file_id,
       drive_folder_id = excluded.drive_folder_id,
       drive_web_link = excluded.drive_web_link,
       synced_at = excluded.synced_at`
  ).run(paperId, userId, uploaded.id, targetFolderId, uploaded.webViewLink, now);

  saveUserDriveSettings(userId, { lastSyncedAt: now });

  return {
    status: 'stored',
    driveFileId: uploaded.id,
    driveWebLink: uploaded.webViewLink,
    driveFolderId: targetFolderId,
    message: `Stored "${fileName}" in Google Drive`,
  };
}

export async function ingestFromDriveInbox(
  token: string,
  userId: string,
  selectedFileIds?: string[]
): Promise<Array<{ filename: string } & IngestResult & { storedInDrive?: boolean }>> {
  const driveSettings = getUserDriveSettings(userId);
  if (!driveSettings.inboxFolderId) {
    throw new Error('Configure a Google Drive Ingestion Folder in Settings first');
  }

  const driveFiles = await listPdfsInDriveFolder(token, driveSettings.inboxFolderId);
  const targets =
    Array.isArray(selectedFileIds) && selectedFileIds.length > 0
      ? driveFiles.filter((f) => selectedFileIds.includes(f.id))
      : driveFiles;

  fs.mkdirSync(INBOX_DIR, { recursive: true });
  const results: Array<{ filename: string } & IngestResult & { storedInDrive?: boolean }> = [];

  for (const file of targets) {
    const cleanId = assertDriveId(file.id);
    const safeName = path
      .basename(file.name)
      .replace(/[^a-zA-Z0-9._-\s]/g, '_')
      .slice(0, 120);
    const tempPath = resolveInside(
      INBOX_DIR,
      `.gdrive_${Date.now()}_${crypto.randomBytes(4).toString('hex')}_${safeName}`
    );

    try {
      const dlRes = await fetch(
        `${DRIVE_API_BASE}/files/${encodeURIComponent(cleanId)}?alt=media&supportsAllDrives=true`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!dlRes.ok) {
        results.push({
          filename: file.name,
          status: 'error',
          message: `Failed to download from Google Drive (${dlRes.status})`,
        });
        continue;
      }

      const buf = Buffer.from(await dlRes.arrayBuffer());
      fs.writeFileSync(tempPath, buf);

      const ingestRes = await ingestPdfFile(
        tempPath,
        file.name,
        userId,
        driveSettings.defaultVisibility,
        true
      );

      let storedInDrive = false;
      if (
        ingestRes.status === 'ingested' &&
        ingestRes.paperId &&
        driveSettings.storageFolderId &&
        driveSettings.archiveIngestedToStorage
      ) {
        try {
          const storeRes = await storePaperInDriveStorage(token, userId, ingestRes.paperId, false);
          storedInDrive = storeRes.status === 'stored';
        } catch {
          // Keep ingestion successful even if Drive archive upload fails
        }
      }

      results.push({ filename: file.name, ...ingestRes, storedInDrive });
    } catch (err) {
      if (fs.existsSync(tempPath)) {
        try {
          fs.unlinkSync(tempPath);
        } catch {
          // Ignore cleanup error
        }
      }
      results.push({
        filename: file.name,
        status: 'error',
        message: err instanceof Error ? err.message : 'Google Drive ingest error',
      });
    }
  }

  saveUserDriveSettings(userId, { lastSyncedAt: new Date().toISOString() });
  return results;
}
