import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  FileUp,
  GraduationCap,
  Link2,
  Search,
} from 'lucide-react';
import { ApiRequestError, api } from '../lib/api.ts';
import type {
  PaperVisibility,
  ScholarSearchResult,
  UserScholarSettings,
} from '../types/folio.ts';

interface GoogleScholarViewProps {
  onPaperImported: () => void;
  onOpenPaperById: (paperId: string) => void;
  onNotify: (msg: string) => void;
}

function isSafeHttpUrl(raw: string | null | undefined): boolean {
  if (!raw) return false;
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function buildProxiedUrl(targetUrl: string, proxyPrefix: string): string | null {
  const cleanPrefix = proxyPrefix.trim();
  if (!cleanPrefix || !isSafeHttpUrl(cleanPrefix) || !isSafeHttpUrl(targetUrl)) {
    return null;
  }
  if (cleanPrefix.includes('{url}')) {
    return cleanPrefix.replace('{url}', encodeURIComponent(targetUrl));
  }
  if (cleanPrefix.endsWith('=') || cleanPrefix.endsWith('?') || cleanPrefix.endsWith('/')) {
    return `${cleanPrefix}${encodeURIComponent(targetUrl)}`;
  }
  const sep = cleanPrefix.includes('?') ? '&' : '?';
  return `${cleanPrefix}${sep}url=${encodeURIComponent(targetUrl)}`;
}

function buildOpenUrlResolverLink(
  result: ScholarSearchResult,
  resolverBase: string
): string | null {
  const cleanBase = resolverBase.trim();
  if (!cleanBase || !isSafeHttpUrl(cleanBase)) return null;
  try {
    const u = new URL(cleanBase);
    u.searchParams.set('ctx_ver', 'Z39.88-2004');
    u.searchParams.set('rft_val_fmt', 'info:ofi/fmt:kev:mtx:journal');
    if (result.doi) {
      u.searchParams.set('rft_id', `info:doi/${result.doi}`);
    }
    if (result.title) {
      u.searchParams.set('rft.atitle', result.title);
    }
    if (result.venue) {
      u.searchParams.set('rft.jtitle', result.venue);
    }
    if (result.year) {
      u.searchParams.set('rft.date', String(result.year));
    }
    return u.toString();
  } catch {
    return null;
  }
}

export function GoogleScholarView({
  onPaperImported,
  onOpenPaperById,
  onNotify,
}: GoogleScholarViewProps) {
  const [scholarSettings, setScholarSettings] = useState<UserScholarSettings>({
    institutionName: '',
    proxyPrefix: '',
    openurlResolver: '',
    updatedAt: null,
  });
  const [institutionName, setInstitutionName] = useState('');
  const [proxyPrefix, setProxyPrefix] = useState('');
  const [openurlResolver, setOpenurlResolver] = useState('');
  const [settingsExpanded, setSettingsExpanded] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  const [query, setQuery] = useState('');
  const [yearFrom, setYearFrom] = useState('');
  const [oaOnly, setOaOnly] = useState(false);
  const [searching, setSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [results, setResults] = useState<ScholarSearchResult[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [directUrl, setDirectUrl] = useState('');
  const [importVisibility, setImportVisibility] = useState<PaperVisibility>('private');
  const [importingDirect, setImportingDirect] = useState(false);
  const [uploadingLocal, setUploadingLocal] = useState(false);
  const [importingIds, setImportingIds] = useState<Record<string, boolean>>({});
  const [importedPaperMap, setImportedPaperMap] = useState<Record<string, string>>({});
  const [resultErrors, setResultErrors] = useState<
    Record<string, { message: string; openInBrowserUrl?: string }>
  >({});
  const [directImportError, setDirectImportError] = useState<{
    message: string;
    openInBrowserUrl?: string;
  } | null>(null);
  const [lastImported, setLastImported] = useState<{
    paperId?: string;
    title: string;
    message: string;
  } | null>(null);

  const localUploadRef = useRef<HTMLInputElement | null>(null);
  const uploadForResultIdRef = useRef<string | null>(null);

  useEffect(() => {
    api
      .getScholarSettings()
      .then((cfg) => {
        setScholarSettings(cfg);
        setInstitutionName(cfg.institutionName);
        setProxyPrefix(cfg.proxyPrefix);
        setOpenurlResolver(cfg.openurlResolver);
        if (!cfg.institutionName && !cfg.proxyPrefix && !cfg.openurlResolver) {
          setSettingsExpanded(true);
        }
      })
      .catch(() => {
        // Ignore load failure
      });
  }, []);

  const googleScholarDirectQueryUrl = useMemo(() => {
    const trimmed = query.trim();
    const base = trimmed
      ? `https://scholar.google.com/scholar?q=${encodeURIComponent(trimmed)}`
      : 'https://scholar.google.com/';
    if (trimmed && yearFrom.trim() && !Number.isNaN(Number(yearFrom.trim()))) {
      return `${base}&as_ylo=${encodeURIComponent(yearFrom.trim())}`;
    }
    return base;
  }, [query, yearFrom]);

  const googleScholarInstitutionUrl = useMemo(
    () => buildProxiedUrl(googleScholarDirectQueryUrl, scholarSettings.proxyPrefix),
    [googleScholarDirectQueryUrl, scholarSettings.proxyPrefix]
  );

  async function handleSaveInstitutionSettings(e: React.FormEvent) {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const updated = await api.updateScholarSettings({
        institutionName,
        proxyPrefix,
        openurlResolver,
      });
      setScholarSettings(updated);
      setInstitutionName(updated.institutionName);
      setProxyPrefix(updated.proxyPrefix);
      setOpenurlResolver(updated.openurlResolver);
      setSettingsExpanded(false);
      onNotify(
        updated.institutionName
          ? `Saved institutional access for ${updated.institutionName}`
          : 'Saved institutional access settings'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save institutional settings');
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    const clean = query.trim();
    if (!clean) return;
    setSearching(true);
    setSearchError(null);
    setHasSearched(true);
    try {
      const parsedYear = yearFrom.trim() ? Number(yearFrom.trim()) : null;
      const res = await api.searchScholar({
        q: clean,
        yearFrom: parsedYear && !Number.isNaN(parsedYear) ? parsedYear : null,
        oaOnly,
      });
      setResults(res.results);
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Scholarly search failed');
      setResults([]);
    } finally {
      setSearching(false);
    }
  }

  async function handleImportResult(item: ScholarSearchResult, urlToFetch: string) {
    setImportingIds((prev) => ({ ...prev, [item.id]: true }));
    setResultErrors((prev) => {
      if (!prev[item.id]) return prev;
      const next = { ...prev };
      delete next[item.id];
      return next;
    });
    try {
      const res = await api.importScholarPdfUrl({
        url: urlToFetch,
        visibility: importVisibility,
        titleHint: item.title,
        doi: item.doi || undefined,
        alternateUrls: item.alternatePdfUrls,
      });
      if (res.paperId) {
        setImportedPaperMap((prev) => ({ ...prev, [item.id]: res.paperId! }));
      }
      setLastImported({
        paperId: res.paperId,
        title: res.title || item.title,
        message: res.message,
      });
      onPaperImported();
      onNotify(
        res.status === 'duplicate'
          ? `Already in library: ${res.title || item.title}`
          : `Imported "${res.title || item.title}" into Folio`
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not import PDF';
      const fallbackUrl =
        err instanceof ApiRequestError && err.openInBrowserUrl
          ? err.openInBrowserUrl
          : isSafeHttpUrl(urlToFetch)
            ? urlToFetch
            : isSafeHttpUrl(item.landingUrl)
              ? item.landingUrl
              : undefined;
      setResultErrors((prev) => ({
        ...prev,
        [item.id]: { message, openInBrowserUrl: fallbackUrl },
      }));
      onNotify(message);
    } finally {
      setImportingIds((prev) => ({ ...prev, [item.id]: false }));
    }
  }

  async function handleDirectUrlImport(e: React.FormEvent) {
    e.preventDefault();
    const clean = directUrl.trim();
    if (!clean) return;
    setImportingDirect(true);
    setDirectImportError(null);
    try {
      const res = await api.importScholarPdfUrl({
        url: clean,
        visibility: importVisibility,
      });
      setDirectUrl('');
      setLastImported({
        paperId: res.paperId,
        title: res.title || 'Imported PDF',
        message: res.message,
      });
      onPaperImported();
      onNotify(
        res.status === 'duplicate'
          ? `Already in library: ${res.title || 'Paper'}`
          : `Imported "${res.title || 'Paper'}" into Folio`
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Direct PDF import failed';
      const fallbackUrl =
        err instanceof ApiRequestError && err.openInBrowserUrl
          ? err.openInBrowserUrl
          : isSafeHttpUrl(clean)
            ? clean
            : undefined;
      setDirectImportError({ message, openInBrowserUrl: fallbackUrl });
      onNotify(message);
    } finally {
      setImportingDirect(false);
    }
  }

  async function handleLocalPdfUpload(files: FileList | null) {
    if (!files || files.length === 0) return;
    const pdfs = Array.from(files).filter(
      (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
    );
    if (pdfs.length === 0) {
      onNotify('Select one or more PDF files');
      return;
    }
    const targetResultId = uploadForResultIdRef.current;
    uploadForResultIdRef.current = null;
    setUploadingLocal(true);
    try {
      const res = await api.uploadPdfs(pdfs, importVisibility);
      const firstHit = res.results.find((r) => r.paperId);
      if (firstHit) {
        if (targetResultId && firstHit.paperId) {
          setImportedPaperMap((prev) => ({ ...prev, [targetResultId]: firstHit.paperId! }));
          setResultErrors((prev) => {
            const next = { ...prev };
            delete next[targetResultId];
            return next;
          });
        }
        setDirectImportError(null);
        setLastImported({
          paperId: firstHit.paperId,
          title: firstHit.title || firstHit.filename,
          message: firstHit.message,
        });
      }
      onPaperImported();
      const ingestedCount = res.results.filter((r) => r.status === 'ingested').length;
      const dupCount = res.results.filter((r) => r.status === 'duplicate').length;
      onNotify(
        `Uploaded ${ingestedCount} new PDF(s)${dupCount > 0 ? ` (${dupCount} already in library)` : ''}`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'PDF upload failed');
    } finally {
      setUploadingLocal(false);
      if (localUploadRef.current) {
        localUploadRef.current.value = '';
      }
    }
  }

  return (
    <div className="max-w-5xl mx-auto px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <GraduationCap className="w-5 h-5 text-blue-900" />
            <h1 className="font-display text-xl font-bold text-slate-900 tracking-tight">
              Google Scholar &amp; Institutional Search
            </h1>
          </div>
          <p className="text-xs text-slate-600 mt-1 max-w-2xl leading-relaxed">
            Search scholarly literature, open Google Scholar or publisher articles through your
            university library proxy for full subscription access, and import open-access or
            downloaded PDFs directly into Folio.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setSettingsExpanded((v) => !v)}
          className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
        >
          <Building2 className="w-3.5 h-3.5 text-blue-900" />
          <span>
            {scholarSettings.institutionName
              ? scholarSettings.institutionName
              : 'Configure Institution'}
          </span>
          {settingsExpanded ? (
            <ChevronUp className="w-3.5 h-3.5 text-slate-500" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
          )}
        </button>
      </div>

      {/* Academic Institution Access Configuration */}
      {settingsExpanded && (
        <form
          onSubmit={handleSaveInstitutionSettings}
          className="p-5 bg-slate-50 border border-slate-200 rounded-xl space-y-4"
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-xs font-semibold text-slate-900 uppercase tracking-wide">
                Academic Institution Library Access
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Add your university EZproxy / OpenAthens prefix to route Google Scholar and
                journal links through your institutional subscriptions in your browser.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Institution Name
              </label>
              <input
                type="text"
                value={institutionName}
                onChange={(e) => setInstitutionName(e.target.value)}
                placeholder="e.g. Stanford University"
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-blue-900"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Library Proxy Prefix (EZproxy / OpenAthens)
              </label>
              <input
                type="url"
                value={proxyPrefix}
                onChange={(e) => setProxyPrefix(e.target.value)}
                placeholder="https://ezproxy.university.edu/login?url="
                className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-blue-900"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                OpenURL Link Resolver (Optional)
              </label>
              <input
                type="url"
                value={openurlResolver}
                onChange={(e) => setOpenurlResolver(e.target.value)}
                placeholder="https://library.university.edu/openurl"
                className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-blue-900"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <p className="text-[11px] text-slate-500">
              Your proxy credentials stay in your browser session; Folio only stores the prefix URL
              for your account.
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSettingsExpanded(false)}
                className="px-3 py-1.5 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Close
              </button>
              <button
                type="submit"
                disabled={savingSettings}
                className="px-4 py-1.5 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-lg cursor-pointer"
              >
                {savingSettings ? 'Saving...' : 'Save Institution'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Search Form & Google Scholar Links */}
      <form
        onSubmit={handleSearch}
        className="p-5 bg-white border border-slate-200 rounded-xl space-y-4"
      >
        <div className="flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search papers by title, authors, keywords, or DOI..."
              className="w-full pl-10 pr-3 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-blue-900"
            />
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <input
              type="number"
              min={1900}
              max={2100}
              value={yearFrom}
              onChange={(e) => setYearFrom(e.target.value)}
              placeholder="From year"
              className="w-28 px-3 py-2.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:bg-white focus:outline-none focus:border-blue-900"
            />
            <button
              type="submit"
              disabled={searching || !query.trim()}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-lg whitespace-nowrap cursor-pointer"
            >
              <Search className="w-3.5 h-3.5" />
              {searching ? 'Searching...' : 'Search Papers'}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
          <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={oaOnly}
              onChange={(e) => setOaOnly(e.target.checked)}
              className="rounded border-slate-300 text-blue-900"
            />
            Show direct Open-Access PDFs only
          </label>

          <div className="flex flex-wrap items-center gap-3">
            <a
              href={googleScholarDirectQueryUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 hover:text-blue-900 hover:underline"
            >
              Open in Google Scholar
              <ExternalLink className="w-3.5 h-3.5" />
            </a>

            {googleScholarInstitutionUrl && (
              <>
                <span className="text-slate-300" aria-hidden="true">
                  ·
                </span>
                <a
                  href={googleScholarInstitutionUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-900 hover:underline"
                >
                  <Building2 className="w-3.5 h-3.5" />
                  Google Scholar via {scholarSettings.institutionName || 'Institution'}
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </>
            )}
          </div>
        </div>
      </form>

      {/* Direct PDF URL / DOI Import + Institutional Upload Bar */}
      <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
            <Link2 className="w-3.5 h-3.5 text-blue-900" />
            Direct PDF URL, arXiv, DOI, or Institutional Download Import
          </div>

          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-500">Import visibility:</span>
            <select
              value={importVisibility}
              onChange={(e) => setImportVisibility(e.target.value as PaperVisibility)}
              className="px-2.5 py-1 text-xs bg-white border border-slate-300 rounded-md text-slate-800"
            >
              <option value="private">Private (only me)</option>
              <option value="shared_all">Shared with workspace</option>
            </select>
          </div>
        </div>

        <form onSubmit={handleDirectUrlImport} className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="text"
            value={directUrl}
            onChange={(e) => setDirectUrl(e.target.value)}
            placeholder="Paste PDF link (e.g. https://arxiv.org/pdf/1706.03762.pdf) or DOI (10.48550/arXiv.1706.03762)"
            className="flex-1 px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:font-sans focus:outline-none focus:border-blue-900"
          />
          <button
            type="submit"
            disabled={importingDirect || !directUrl.trim()}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-lg whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            {importingDirect ? 'Importing...' : 'Import PDF URL'}
          </button>

          <input
            ref={localUploadRef}
            type="file"
            accept=".pdf,application/pdf"
            multiple
            className="hidden"
            onChange={(e) => void handleLocalPdfUpload(e.target.files)}
          />
          <button
            type="button"
            disabled={uploadingLocal}
            onClick={() => {
              uploadForResultIdRef.current = null;
              localUploadRef.current?.click();
            }}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-50 rounded-lg whitespace-nowrap cursor-pointer"
          >
            <FileUp className="w-3.5 h-3.5" />
            {uploadingLocal ? 'Uploading...' : 'Upload Downloaded PDF'}
          </button>
        </form>

        {directImportError && (
          <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-950 space-y-2">
            <p>{directImportError.message}</p>
            <div className="flex flex-wrap items-center gap-3">
              {directImportError.openInBrowserUrl && (
                <a
                  href={directImportError.openInBrowserUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-blue-900 hover:underline"
                >
                  Open PDF in Browser
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
              {directImportError.openInBrowserUrl &&
                buildProxiedUrl(directImportError.openInBrowserUrl, scholarSettings.proxyPrefix) && (
                  <a
                    href={
                      buildProxiedUrl(
                        directImportError.openInBrowserUrl,
                        scholarSettings.proxyPrefix
                      )!
                    }
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-blue-900 hover:underline"
                  >
                    <Building2 className="w-3.5 h-3.5" />
                    Open via {scholarSettings.institutionName || 'Institution'}
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              <button
                type="button"
                onClick={() => {
                  uploadForResultIdRef.current = null;
                  localUploadRef.current?.click();
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded cursor-pointer"
              >
                <FileUp className="w-3 h-3" />
                Upload Downloaded PDF
              </button>
            </div>
          </div>
        )}
      </div>

      {lastImported && (
        <div className="px-4 py-3 bg-blue-50 border border-blue-200 rounded-lg flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="text-blue-950">
            <span className="font-semibold">{lastImported.title}</span>
            <span className="text-blue-800 ml-2">{lastImported.message}</span>
          </div>
          {lastImported.paperId && (
            <button
              type="button"
              onClick={() => onOpenPaperById(lastImported.paperId!)}
              className="px-3 py-1.5 font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-md cursor-pointer"
            >
              Open in Library
            </button>
          )}
        </div>
      )}

      {/* Search Results */}
      {searchError && (
        <div className="p-4 border border-red-200 bg-red-50 rounded-lg text-xs text-red-800">
          {searchError}
        </div>
      )}

      {!hasSearched ? (
        <div className="py-12 px-6 text-center border border-dashed border-slate-200 rounded-xl space-y-2">
          <GraduationCap className="w-8 h-8 text-slate-300 mx-auto" />
          <p className="text-sm font-medium text-slate-800">
            Search scholarly papers or open Google Scholar via your institution
          </p>
          <p className="text-xs text-slate-500 max-w-lg mx-auto leading-relaxed">
            Results include open-access PDF links for 1-click import into Folio, as well as
            institutional proxy and Google Scholar links for subscription journals.
          </p>
        </div>
      ) : searching ? (
        <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl bg-white">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="p-5 space-y-2.5">
              <div className="h-4 bg-slate-100 rounded w-3/4" />
              <div className="h-3 bg-slate-100 rounded w-1/2" />
              <div className="h-3 bg-slate-100 rounded w-5/6" />
            </div>
          ))}
        </div>
      ) : results.length === 0 ? (
        <div className="py-10 px-6 text-center border border-slate-200 rounded-xl space-y-3">
          <p className="text-sm font-medium text-slate-800">No indexed results matched that query</p>
          <p className="text-xs text-slate-500">
            Try opening the query directly in Google Scholar
            {googleScholarInstitutionUrl ? ` via ${scholarSettings.institutionName || 'your institution'}` : ''}.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <a
              href={googleScholarDirectQueryUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-lg"
            >
              Search on Google Scholar
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
            {googleScholarInstitutionUrl && (
              <a
                href={googleScholarInstitutionUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-blue-900 bg-blue-50 hover:bg-blue-100 rounded-lg"
              >
                Google Scholar via {scholarSettings.institutionName || 'Institution'}
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </div>
        </div>
      ) : (
        <div className="border border-slate-200 rounded-xl divide-y divide-slate-200 bg-white overflow-hidden">
          {results.map((r) => {
            const isImporting = Boolean(importingIds[r.id]);
            const importedPaperId = importedPaperMap[r.id];
            const safeLandingUrl = isSafeHttpUrl(r.landingUrl) ? r.landingUrl : null;
            const institutionTarget =
              (r.doi ? `https://doi.org/${r.doi}` : null) || safeLandingUrl;
            const proxiedPaperUrl = institutionTarget
              ? buildProxiedUrl(institutionTarget, scholarSettings.proxyPrefix)
              : null;
            const proxiedScholarUrl = buildProxiedUrl(
              r.googleScholarUrl,
              scholarSettings.proxyPrefix
            );
            const openUrlLink = buildOpenUrlResolverLink(r, scholarSettings.openurlResolver);

            return (
              <div key={r.id} className="p-5 space-y-2.5 hover:bg-slate-50/60 transition-colors">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <h3 className="text-sm font-semibold text-slate-900 leading-snug">
                      {safeLandingUrl ? (
                        <a
                          href={proxiedPaperUrl || safeLandingUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="hover:text-blue-900 hover:underline"
                        >
                          {r.title}
                        </a>
                      ) : (
                        r.title
                      )}
                    </h3>

                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600">
                      <span>
                        {r.authors.length > 0
                          ? r.authors.slice(0, 5).join(', ') +
                            (r.authors.length > 5 ? ', et al.' : '')
                          : 'Unknown authors'}
                      </span>
                      <span className="text-slate-300" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-mono tabular-nums text-slate-700">
                        {r.year ?? 'n.d.'}
                      </span>
                      {r.venue && (
                        <>
                          <span className="text-slate-300" aria-hidden="true">
                            ·
                          </span>
                          <span className="truncate max-w-md">{r.venue}</span>
                        </>
                      )}
                      {r.citedByCount !== null && (
                        <>
                          <span className="text-slate-300" aria-hidden="true">
                            ·
                          </span>
                          <span className="font-mono tabular-nums text-slate-500">
                            Cited by {r.citedByCount}
                          </span>
                        </>
                      )}
                      {r.doi && (
                        <>
                          <span className="text-slate-300" aria-hidden="true">
                            ·
                          </span>
                          <span className="font-mono text-[11px] text-slate-500">{r.doi}</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {r.abstract && (
                  <p className="text-xs text-slate-600 leading-relaxed line-clamp-3">
                    {r.abstract}
                  </p>
                )}

                <div className="pt-1 flex flex-wrap items-center gap-3 text-xs">
                  {importedPaperId ? (
                    <button
                      type="button"
                      onClick={() => onOpenPaperById(importedPaperId)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-md cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      In Library — Open Paper
                    </button>
                  ) : r.pdfUrl && isSafeHttpUrl(r.pdfUrl) ? (
                    <button
                      type="button"
                      disabled={isImporting}
                      onClick={() => void handleImportResult(r, r.pdfUrl!)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-md cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      {isImporting ? 'Importing PDF...' : 'Import PDF to Folio'}
                    </button>
                  ) : r.doi ? (
                    <button
                      type="button"
                      disabled={isImporting}
                      onClick={() => void handleImportResult(r, r.doi)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-md cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      {isImporting ? 'Checking OA PDF...' : 'Try Direct PDF Import'}
                    </button>
                  ) : null}

                  {proxiedPaperUrl && (
                    <a
                      href={proxiedPaperUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-blue-900 hover:underline"
                    >
                      <Building2 className="w-3.5 h-3.5" />
                      Open via {scholarSettings.institutionName || 'Institution'}
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}

                  {openUrlLink && (
                    <a
                      href={openUrlLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-slate-700 hover:text-blue-900 hover:underline"
                    >
                      Check Library Access
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}

                  {isSafeHttpUrl(r.googleScholarUrl) && (
                    <a
                      href={proxiedScholarUrl || r.googleScholarUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900 hover:underline"
                    >
                      {proxiedScholarUrl ? 'Google Scholar (Institution)' : 'View in Google Scholar'}
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>

                {resultErrors[r.id] && !importedPaperId && (
                  <div className="mt-2 p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-950 space-y-2">
                    <p>{resultErrors[r.id].message}</p>
                    <div className="flex flex-wrap items-center gap-3">
                      {resultErrors[r.id].openInBrowserUrl && (
                        <a
                          href={resultErrors[r.id].openInBrowserUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-medium text-blue-900 hover:underline"
                        >
                          Open PDF in Browser
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                      {proxiedPaperUrl ? (
                        <a
                          href={proxiedPaperUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-medium text-blue-900 hover:underline"
                        >
                          <Building2 className="w-3.5 h-3.5" />
                          Open via {scholarSettings.institutionName || 'Institution'}
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setSettingsExpanded(true)}
                          className="font-medium text-blue-900 hover:underline cursor-pointer"
                        >
                          Configure Institution Proxy
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          uploadForResultIdRef.current = r.id;
                          localUploadRef.current?.click();
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded cursor-pointer"
                      >
                        <FileUp className="w-3 h-3" />
                        Upload Downloaded PDF
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
