import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  Copy,
  ExternalLink,
  FolderPlus,
  Globe,
  GraduationCap,
  Quote,
  Search,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { copyTextToClipboard } from '../lib/clipboard.ts';
import {
  formatPaperCitation,
  parseAuthorNamesToObjects,
} from '../lib/citationFormatter.ts';
import type {
  CitationCollection,
  CitationSource,
  CitationTemplate,
  ScholarSearchResult,
} from '../types/folio.ts';

interface GoogleScholarViewProps {
  templates: CitationTemplate[];
  defaultTemplateId?: string;
  citationCollections: CitationCollection[];
  onCollectionsChanged: () => void;
  onOpenManualUpload: () => void;
  onNotify: (msg: string) => void;
}

function toSafeHttpUrl(raw: string): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function toCitationSource(item: ScholarSearchResult): CitationSource {
  return {
    title: item.title,
    authors: parseAuthorNamesToObjects(item.authors),
    year: item.year,
    venue: item.venue,
    volume: item.volume,
    issue: item.issue,
    pages: item.pages,
    doi: item.doi,
  };
}

export function GoogleScholarView({
  templates,
  defaultTemplateId,
  citationCollections,
  onCollectionsChanged,
  onOpenManualUpload,
  onNotify,
}: GoogleScholarViewProps) {
  const [query, setQuery] = useState('');
  const [yearFrom, setYearFrom] = useState('');
  const [oaOnly, setOaOnly] = useState(false);
  const [searching, setSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [results, setResults] = useState<ScholarSearchResult[]>([]);

  // Direct citation modal state
  const [citeTarget, setCiteTarget] = useState<ScholarSearchResult | null>(null);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(
    defaultTemplateId || templates[0]?.id || 'builtin-apa'
  );
  const [copiedCite, setCopiedCite] = useState(false);

  // Add-to-collection modal state
  const [collectionTarget, setCollectionTarget] = useState<ScholarSearchResult | null>(null);
  const [selectedCollectionId, setSelectedCollectionId] = useState<string>('');
  const [newCollectionName, setNewCollectionName] = useState('');
  const [savingCollectionItem, setSavingCollectionItem] = useState(false);

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (defaultTemplateId && templates.some((t) => t.id === defaultTemplateId)) {
      setSelectedTemplateId(defaultTemplateId);
    }
  }, [defaultTemplateId, templates]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      const isEditing =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.key === 'Escape') {
        if (collectionTarget) {
          e.preventDefault();
          setCollectionTarget(null);
        } else if (citeTarget) {
          e.preventDefault();
          setCiteTarget(null);
        }
        return;
      }

      if (e.key === '/' && !isEditing && !citeTarget && !collectionTarget) {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [citeTarget, collectionTarget]);

  const activeTemplate = useMemo(
    () => templates.find((t) => t.id === selectedTemplateId) || templates[0],
    [templates, selectedTemplateId]
  );

  const directCitationText = useMemo(() => {
    if (!citeTarget || !activeTemplate) return '';
    return formatPaperCitation(toCitationSource(citeTarget), activeTemplate);
  }, [citeTarget, activeTemplate]);

  async function runSearch(customQuery?: string) {
    const q = (customQuery ?? query).trim();
    if (!q) return;
    if (customQuery !== undefined) {
      setQuery(customQuery);
    }
    setSearching(true);
    setHasSearched(true);
    setSearchError(null);
    try {
      const parsedYear = yearFrom.trim() ? Number(yearFrom.trim()) : null;
      const res = await api.searchScholar({
        q,
        yearFrom: parsedYear && !Number.isNaN(parsedYear) ? parsedYear : null,
        oaOnly,
      });
      setResults(res.results);
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Scholar search failed');
      setResults([]);
    } finally {
      setSearching(false);
    }
  }

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    void runSearch();
  }

  function openCollectionModal(item: ScholarSearchResult) {
    setCollectionTarget(item);
    setSelectedCollectionId(citationCollections[0]?.id || '');
    setNewCollectionName('');
  }

  async function handleSaveToCollection(e: React.FormEvent) {
    e.preventDefault();
    if (!collectionTarget) return;

    setSavingCollectionItem(true);
    try {
      let targetColId = selectedCollectionId;
      if (newCollectionName.trim()) {
        const createdCol = await api.createCitationCollection({
          name: newCollectionName.trim(),
        });
        targetColId = createdCol.id;
      } else if (!targetColId) {
        const createdDefault = await api.createCitationCollection({
          name: 'Saved References',
          description: 'Citations collected from paper search',
        });
        targetColId = createdDefault.id;
      }

      const authors = parseAuthorNamesToObjects(collectionTarget.authors);
      const res = await api.addCitationCollectionItem(targetColId, {
        title: collectionTarget.title,
        authors,
        year: collectionTarget.year,
        venue: collectionTarget.venue,
        volume: collectionTarget.volume,
        issue: collectionTarget.issue,
        pages: collectionTarget.pages,
        doi: collectionTarget.doi,
        landingUrl: collectionTarget.landingUrl,
      });

      onCollectionsChanged();
      setCollectionTarget(null);
      onNotify(
        res.duplicate
          ? 'This reference is already in that collection'
          : 'Citation added to collection'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not add citation to collection');
    } finally {
      setSavingCollectionItem(false);
    }
  }

  return (
    <div className="max-w-5xl mx-auto px-8 py-8 space-y-6">
      {/* Header */}
      <div className="pb-5 border-b border-slate-200 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-900">
            Scholar Paper Search
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Search academic literature, visit publisher or Google Scholar pages in your browser,
            copy formatted citations, or save references into My Collections.
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenManualUpload}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Upload className="w-3.5 h-3.5" />
          Upload Downloaded PDF
        </button>
      </div>

      {/* Search Form */}
      <form
        onSubmit={handleSearchSubmit}
        className="flex flex-wrap items-center gap-3 bg-slate-50 border border-slate-200 rounded-xl p-3"
      >
        <div className="relative flex-1 min-w-[260px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            ref={searchInputRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by paper title, topic, author, or DOI... (press /)"
            className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-900"
          />
        </div>

        <input
          type="number"
          min={1900}
          max={2100}
          value={yearFrom}
          onChange={(e) => setYearFrom(e.target.value)}
          placeholder="Since year"
          className="w-28 px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-900"
        />

        <button
          type="button"
          onClick={() => setOaOnly((v) => !v)}
          className={`px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            oaOnly
              ? 'bg-blue-900 text-white border-blue-900'
              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
          }`}
        >
          Open Access Only
        </button>

        <button
          type="submit"
          disabled={searching || !query.trim()}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Search className="w-3.5 h-3.5" />
          {searching ? 'Searching...' : 'Search'}
        </button>
      </form>

      {/* Results States */}
      {searching ? (
        <div className="border border-slate-200 rounded-xl divide-y divide-slate-200 bg-white">
          {Array.from({ length: 5 }).map((_, idx) => (
            <div key={idx} className="p-5 space-y-2.5">
              <div className="h-4 bg-slate-100 rounded w-3/4" />
              <div className="h-3 bg-slate-100 rounded w-1/2" />
              <div className="h-3 bg-slate-100 rounded w-5/6" />
            </div>
          ))}
        </div>
      ) : searchError ? (
        <div className="p-6 border border-red-200 bg-red-50 rounded-xl text-sm text-red-800">
          {searchError}
        </div>
      ) : !hasSearched ? (
        <div className="py-16 px-6 text-center border border-slate-200 rounded-xl bg-white space-y-4">
          <GraduationCap className="w-10 h-10 text-slate-300 mx-auto" />
          <div className="space-y-1 max-w-md mx-auto">
            <h2 className="font-display text-base font-semibold text-slate-900">
              Explore scholarly publications
            </h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              Enter keywords, an author name, or a DOI above. Follow publisher or Google Scholar
              links to download PDFs with your browser session, then upload them into Folio.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {[
              'Attention Is All You Need',
              'CRISPR prime editing',
              'Retrieval-Augmented Generation',
            ].map((sample) => (
              <button
                key={sample}
                type="button"
                onClick={() => void runSearch(sample)}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors cursor-pointer"
              >
                Try: {sample}
              </button>
            ))}
          </div>
        </div>
      ) : results.length === 0 ? (
        <div className="py-12 px-6 text-center border border-slate-200 rounded-xl bg-white space-y-2">
          <h2 className="font-display text-base font-semibold text-slate-900">No results found</h2>
          <p className="text-xs text-slate-500">
            Try broadening your keywords, clearing the year filter, or turning off Open Access Only.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span className="tabular-nums">
              Showing {results.length} {results.length === 1 ? 'result' : 'results'}
            </span>
          </div>

          <div className="border border-slate-200 rounded-xl divide-y divide-slate-200 bg-white">
            {results.map((item) => {
              const safePublisherUrl = toSafeHttpUrl(item.landingUrl);
              const safeScholarUrl = toSafeHttpUrl(item.googleScholarUrl);
              const authorLine =
                item.authors.length > 3
                  ? `${item.authors.slice(0, 3).join(', ')} et al.`
                  : item.authors.join(', ') || 'Unknown Author';

              return (
                <article key={item.id} className="p-5 space-y-3">
                  <div className="space-y-1.5">
                    <h2 className="font-display text-base font-semibold text-slate-900 leading-snug">
                      {item.title}
                    </h2>

                    {/* Clean zero-pill metadata line */}
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
                      <span>{authorLine}</span>
                      {item.year && (
                        <>
                          <span className="text-slate-300" aria-hidden="true">
                            ·
                          </span>
                          <span className="font-mono tabular-nums text-slate-800">{item.year}</span>
                        </>
                      )}
                      {item.venue && (
                        <>
                          <span className="text-slate-300" aria-hidden="true">
                            ·
                          </span>
                          <span className="truncate max-w-md">{item.venue}</span>
                        </>
                      )}
                      <span className="text-slate-300" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-mono tabular-nums">
                        Cited by {item.citedByCount.toLocaleString()}
                      </span>
                      {item.doi && (
                        <>
                          <span className="text-slate-300" aria-hidden="true">
                            ·
                          </span>
                          <span className="font-mono text-slate-500">DOI: {item.doi}</span>
                        </>
                      )}
                      {item.isOpenAccess && (
                        <>
                          <span className="text-slate-300" aria-hidden="true">
                            ·
                          </span>
                          <span className="text-emerald-700 font-medium">Open Access</span>
                        </>
                      )}
                    </div>
                  </div>

                  {item.abstract && (
                    <p className="text-xs text-slate-600 leading-relaxed line-clamp-3">
                      {item.abstract}
                    </p>
                  )}

                  {/* Per-Result Action Bar */}
                  <div className="pt-1 flex flex-wrap items-center gap-2">
                    {safePublisherUrl && (
                      <a
                        href={safePublisherUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap"
                      >
                        <Globe className="w-3.5 h-3.5" />
                        Publisher Site
                        <ExternalLink className="w-3 h-3 text-slate-400" />
                      </a>
                    )}

                    {safeScholarUrl && (
                      <a
                        href={safeScholarUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap"
                      >
                        <GraduationCap className="w-3.5 h-3.5" />
                        Google Scholar
                        <ExternalLink className="w-3 h-3 text-slate-400" />
                      </a>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setCiteTarget(item);
                        setCopiedCite(false);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Quote className="w-3.5 h-3.5" />
                      Cite Directly
                    </button>

                    <button
                      type="button"
                      onClick={() => openCollectionModal(item)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <BookmarkPlus className="w-3.5 h-3.5" />
                      Add to Collection
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      )}

      {/* Cite Directly Modal */}
      {citeTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <h2 className="font-display text-base font-semibold text-slate-900 truncate">
                Cite Paper
              </h2>
              <button
                type="button"
                onClick={() => setCiteTarget(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <p className="text-xs font-medium text-slate-700 leading-snug">{citeTarget.title}</p>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Citation Style
                </label>
                <select
                  value={activeTemplate?.id || ''}
                  onChange={(e) => {
                    setSelectedTemplateId(e.target.value);
                    setCopiedCite(false);
                  }}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-900"
                >
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>

              <pre className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono text-slate-900 whitespace-pre-wrap break-words leading-relaxed">
                {directCitationText}
              </pre>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  const target = citeTarget;
                  setCiteTarget(null);
                  openCollectionModal(target);
                }}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-900 hover:underline cursor-pointer"
              >
                <BookmarkPlus className="w-3.5 h-3.5" />
                Save to Collection
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCiteTarget(null)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!directCitationText) return;
                    void copyTextToClipboard(directCitationText).then((ok) => {
                      if (ok) {
                        setCopiedCite(true);
                        setTimeout(() => setCopiedCite(false), 1800);
                      } else {
                        onNotify('Could not copy citation to clipboard');
                      }
                    });
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-lg cursor-pointer"
                >
                  {copiedCite ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedCite ? 'Copied' : 'Copy Citation'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Add to My Collections Modal */}
      {collectionTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveToCollection}
            className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-md overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-slate-900">
                Add to Collection
              </h2>
              <button
                type="button"
                onClick={() => setCollectionTarget(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <p className="font-medium text-slate-800 leading-snug line-clamp-2">
                {collectionTarget.title}
              </p>

              {citationCollections.length > 0 && (
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Existing Collection
                  </label>
                  <select
                    value={selectedCollectionId}
                    disabled={Boolean(newCollectionName.trim())}
                    onChange={(e) => setSelectedCollectionId(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900 disabled:bg-slate-50"
                  >
                    {citationCollections.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.items.length})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  {citationCollections.length > 0
                    ? 'Or Create a New Collection'
                    : 'New Collection Name'}
                </label>
                <div className="relative">
                  <FolderPlus className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={newCollectionName}
                    onChange={(e) => setNewCollectionName(e.target.value)}
                    placeholder={
                      citationCollections.length > 0
                        ? 'Leave blank to use selected collection'
                        : 'e.g. Literature Review 2026 (defaults to Saved References)'
                    }
                    className="w-full pl-8 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-900"
                  />
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setCollectionTarget(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingCollectionItem}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-lg cursor-pointer"
              >
                <BookmarkPlus className="w-3.5 h-3.5" />
                {savingCollectionItem ? 'Saving...' : 'Save Citation'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
