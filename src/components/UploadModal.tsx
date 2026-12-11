import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  CloudDownload,
  FileUp,
  FolderInput,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import {
  GoogleSignInButton,
  signInWithGoogleDrive,
  useGoogleDriveAuth,
} from '../lib/googleDriveAuth.tsx';
import type { PaperVisibility, UserDriveSettings } from '../types/folio.ts';

interface UploadModalProps {
  onClose: () => void;
  onIngested: () => void;
}

export function UploadModal({ onClose, onIngested }: UploadModalProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const driveAuth = useGoogleDriveAuth();
  const [driveSettings, setDriveSettings] = useState<UserDriveSettings | null>(null);

  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [visibility, setVisibility] = useState<PaperVisibility>('private');
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [results, setResults] = useState<
    Array<{ filename: string; status: 'ingested' | 'duplicate' | 'error'; message: string }> | null
  >(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void api
      .getDriveSettings()
      .then(setDriveSettings)
      .catch(() => {});
  }, []);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !uploading) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    }
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [uploading, onClose]);

  function addFiles(fileList: FileList | null) {
    if (!fileList) return;
    const pdfs = Array.from(fileList).filter(
      (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
    );
    if (pdfs.length === 0) {
      setError('Please select PDF files only.');
      return;
    }
    setError(null);
    setSelectedFiles((prev) => [...prev, ...pdfs]);
  }

  async function handleUpload() {
    if (selectedFiles.length === 0) return;
    setUploading(true);
    setError(null);
    try {
      const res = await api.uploadPdfs(selectedFiles, visibility);
      setResults(res.results);
      setSelectedFiles([]);
      onIngested();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  }

  async function handleScanInbox() {
    setUploading(true);
    setError(null);
    try {
      const res = await api.scanInbox();
      if (res.results.length === 0) {
        setResults([
          {
            filename: 'Shared Inbox Folder',
            status: 'ingested',
            message: 'No pending PDF files found in the shared inbox folder.',
          },
        ]);
      } else {
        setResults(
          res.results.map((r, i) => ({
            filename: r.title || `Inbox File ${i + 1}`,
            status: r.status,
            message: r.message,
          }))
        );
        onIngested();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Inbox scan failed');
    } finally {
      setUploading(false);
    }
  }

  async function handleIngestDriveFolder() {
    setUploading(true);
    setError(null);
    try {
      const res = await api.ingestFromDrive();
      if (res.results.length === 0) {
        setResults([
          {
            filename: driveSettings?.inboxFolderName || 'Google Drive Inbox',
            status: 'ingested',
            message: 'No PDF files found in your configured Google Drive folder.',
          },
        ]);
      } else {
        setResults(
          res.results.map((r) => ({
            filename: r.filename,
            status: r.status,
            message: r.message,
          }))
        );
        onIngested();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google Drive ingestion failed');
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="w-full max-w-xl bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Ingest Academic PDFs
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-500 hover:text-slate-900 rounded-md cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              addFiles(e.dataTransfer.files);
            }}
            onClick={() => inputRef.current?.click()}
            className={`border border-dashed rounded-lg p-8 text-center cursor-pointer transition-colors ${
              dragging
                ? 'border-blue-900 bg-blue-50/40'
                : 'border-slate-300 bg-slate-50 hover:border-slate-400'
            }`}
          >
            <FileUp className="w-7 h-7 text-blue-900 mx-auto mb-2" />
            <p className="text-sm font-medium text-slate-900">
              Drop PDF manuscripts here, or click to browse
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Metadata is extracted locally and enriched via Crossref DOI before renaming and moving
              into your structured library.
            </p>
            <input
              ref={inputRef}
              type="file"
              accept=".pdf,application/pdf"
              multiple
              className="hidden"
              onChange={(e) => addFiles(e.target.files)}
            />
          </div>

          <div className="flex items-center justify-between gap-4">
            <label className="text-xs font-medium text-slate-700">
              Initial visibility for uploaded papers
            </label>
            <select
              value={visibility}
              onChange={(e) => setVisibility(e.target.value as PaperVisibility)}
              className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-900"
            >
              <option value="private">Private (Owner & Admin only)</option>
              <option value="shared_all">Shared with workspace users</option>
            </select>
          </div>

          {/* Personal Google Drive Quick Ingestion */}
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="min-w-0">
              <div className="font-semibold text-slate-900">Google Drive Folder Ingestion</div>
              <div className="text-slate-500 mt-0.5 truncate">
                {driveSettings?.inboxFolderId
                  ? `Folder: ${driveSettings.inboxFolderName || driveSettings.inboxFolderId}`
                  : 'Configure your personal Google Drive folder in Settings'}
              </div>
            </div>
            {!driveAuth.accessToken ? (
              <GoogleSignInButton
                onClick={() => {
                  void signInWithGoogleDrive().catch((err) =>
                    setError(err instanceof Error ? err.message : 'Google Drive sign-in cancelled')
                  );
                }}
                label="Connect Drive"
              />
            ) : (
              <button
                type="button"
                disabled={uploading || !driveSettings?.inboxFolderId}
                onClick={() => void handleIngestDriveFolder()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-900 bg-blue-50 hover:bg-blue-100 disabled:opacity-50 rounded-md cursor-pointer shrink-0"
              >
                <CloudDownload className="w-3.5 h-3.5" />
                Ingest from Drive
              </button>
            )}
          </div>

          {selectedFiles.length > 0 && (
            <div className="border border-slate-200 rounded-lg divide-y divide-slate-200 max-h-40 overflow-y-auto">
              {selectedFiles.map((file, idx) => (
                <div
                  key={`${file.name}-${idx}`}
                  className="flex items-center justify-between px-3 py-2 text-xs"
                >
                  <span className="text-slate-800 truncate">{file.name}</span>
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedFiles((prev) => prev.filter((_, i) => i !== idx))
                    }
                    className="text-slate-400 hover:text-red-600 ml-2 cursor-pointer"
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          )}

          {error && (
            <div className="px-3 py-2 rounded-md bg-red-50 border border-red-200 text-xs text-red-700">
              {error}
            </div>
          )}

          {results && (
            <div className="border border-slate-200 rounded-lg divide-y divide-slate-200 max-h-44 overflow-y-auto">
              {results.map((r, i) => (
                <div key={i} className="px-3 py-2.5 text-xs flex items-start gap-2">
                  {r.status === 'error' ? (
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  ) : (
                    <CheckCircle2
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        r.status === 'duplicate' ? 'text-amber-600' : 'text-emerald-600'
                      }`}
                    />
                  )}
                  <div className="min-w-0">
                    <p className="font-medium text-slate-900 truncate">{r.filename}</p>
                    <p className="text-slate-600 mt-0.5">{r.message}</p>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={handleScanInbox}
              disabled={uploading}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <FolderInput className="w-3.5 h-3.5" />
              Scan Shared Inbox
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={handleUpload}
                disabled={uploading || selectedFiles.length === 0}
                className="px-4 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
              >
                {uploading ? 'Processing...' : `Ingest ${selectedFiles.length || ''} PDFs`.trim()}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
