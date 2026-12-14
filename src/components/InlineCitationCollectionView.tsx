import React, { useEffect, useMemo, useState } from 'react';
import {
  Bookmark,
  BookOpen,
  Check,
  Copy,
  Download,
  ExternalLink,
  Search,
  Trash2,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { copyTextToClipboard } from '../lib/clipboard.ts';
import {
  downloadTextFile,
  findExportTemplate,
  formatAuthorsSummary,
  formatCitationListPlainText,
  formatCitationListResolved,
  formatCitationsResolved,
} from '../lib/citationFormatter.ts';
import type { CitationCollection, CitationTemplate } from '../types/folio.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';

interface InlineCitationCollectionViewProps {
  collection: CitationCollection;
  templates: CitationTemplate[];
  defaultTemplateId?: string;
  searchInputRef?: React.RefObject<HTMLInputElement | null>;
  onCollectionsChanged: () => void;
  onCollectionDeleted: () => void;
  onOpenLinkedPaper: (paperId: string) => void;
  onOpenScholar: () => void;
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

export function InlineCitationCollectionView({
  collection,
  templates,
  defaultTemplateId,
  searchInputRef,
  onCollectionsChanged,
  onCollectionDeleted,
  onOpenLinkedPaper,
  onOpenScholar,
  onNotify,
}: InlineCitationCollectionViewProps) {
  const [filterQuery, setFilterQuery] = useState('');
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(
    defaultTemplateId || templates[0]?.id || 'builtin-apa'
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedAll, setCopiedAll] = useState(false);
  const [copyingCitation, setCopyingCitation] = useState(false);
  const [selectedItemIds, setSelectedItemIds] = useState<Set<string>>(new Set());
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deletingCollection, setDeletingCollection] = useState(false);

  useEffect(() => {
    if (defaultTemplateId && templates.some((t) => t.id === defaultTemplateId)) {
      setSelectedTemplateId(defaultTemplateId);
    }
  }, [defaultTemplateId, templates]);

  useEffect(() => {
    setSelectedItemIds(new Set());
  }, [collection.id]);

  const activeTemplate = useMemo(
    () => templates.find((t) => t.id === selectedTemplateId) || templates[0],
    [templates, selectedTemplateId]
  );

  const filteredItems = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    if (!q) return collection.items;
    return collection.items.filter((item) => {
      const authorText = item.authors.map((a) => `${a.first} ${a.last}`).join(' ');
      return (
        item.title.toLowerCase().includes(q) ||
        authorText.toLowerCase().includes(q) ||
        item.venue.toLowerCase().includes(q) ||
        item.doi.toLowerCase().includes(q) ||
        String(item.year ?? '').includes(q)
      );
    });
  }, [collection.items, filterQuery]);

  async function handleRemoveItem(itemId: string) {
    try {
      await api.deleteCitationCollectionItem(collection.id, itemId);
      onCollectionsChanged();
      onNotify('Removed citation from collection');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not remove citation');
    }
  }

  async function handleDeleteCollection() {
    setDeletingCollection(true);
    try {
      await api.deleteCitationCollection(collection.id);
      setConfirmDeleteOpen(false);
      onCollectionDeleted();
      onCollectionsChanged();
      onNotify(`Deleted collection "${collection.name}"`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete collection');
    } finally {
      setDeletingCollection(false);
    }
  }

  const selectedItems = useMemo(
    () => filteredItems.filter((item) => selectedItemIds.has(item.id)),
    [filteredItems, selectedItemIds]
  );

  const exportItems = selectedItems.length > 0 ? selectedItems : filteredItems;

  function toggleItemSelection(itemId: string) {
    setSelectedItemIds((prev) => {
      const next = new Set(prev);
      if (next.has(itemId)) {
        next.delete(itemId);
      } else {
        next.add(itemId);
      }
      return next;
    });
  }

  function toggleSelectAllItems() {
    if (filteredItems.length === 0) return;
    const allSelected = filteredItems.every((item) => selectedItemIds.has(item.id));
    if (allSelected) {
      setSelectedItemIds(new Set());
    } else {
      setSelectedItemIds(new Set(filteredItems.map((item) => item.id)));
    }
  }

  async function handleCopySingleItem(itemId: string) {
    const item = filteredItems.find((i) => i.id === itemId);
    if (!item || !activeTemplate) return;
    setCopyingCitation(true);
    try {
      const [formatted] = await formatCitationsResolved([item], activeTemplate);
      const ok = await copyTextToClipboard(formatted || item.title);
      if (!ok) {
        onNotify('Could not copy citation to clipboard');
        return;
      }
      setCopiedId(item.id);
      setTimeout(() => setCopiedId((prev) => (prev === item.id ? null : prev)), 1500);
      onNotify(`Copied citation (${activeTemplate.name})`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not format citation');
    } finally {
      setCopyingCitation(false);
    }
  }

  async function handleCiteAll() {
    if (!activeTemplate || exportItems.length === 0) return;
    setCopyingCitation(true);
    try {
      const text = await formatCitationListResolved(exportItems, activeTemplate);
      const ok = await copyTextToClipboard(text);
      if (!ok) {
        onNotify('Could not copy citations to clipboard');
        return;
      }
      setCopiedAll(true);
      setTimeout(() => setCopiedAll(false), 1800);
      onNotify(
        `Copied ${exportItems.length} ${exportItems.length === 1 ? 'citation' : 'citations'} (${activeTemplate.name})`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not format citations');
    } finally {
      setCopyingCitation(false);
    }
  }

  function handleExport(ext: 'bib' | 'ris') {
    if (exportItems.length === 0) return;
    const tpl = findExportTemplate(templates, ext);
    const content = formatCitationListPlainText(exportItems, tpl);
    const slug = collection.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    downloadTextFile(`${slug || 'citation-collection'}.${ext}`, content);
    onNotify(`Exported ${exportItems.length} citation(s) to .${ext}`);
  }

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-white">
      {/* Toolbar */}
      <div className="px-6 py-3.5 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-4 shrink-0">
        <div className="min-w-0 flex items-center gap-3">
          {filteredItems.length > 0 && (
            <input
              type="checkbox"
              checked={
                filteredItems.length > 0 &&
                filteredItems.every((item) => selectedItemIds.has(item.id))
              }
              onChange={toggleSelectAllItems}
              aria-label="Select all items in collection"
              className="rounded border-slate-300 text-blue-900 focus:ring-blue-900 cursor-pointer shrink-0"
            />
          )}
          <Bookmark className="w-4 h-4 text-blue-900 shrink-0" />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="font-display text-sm font-semibold text-slate-900 truncate">
                {collection.name}
              </h2>
              <span className="text-xs text-slate-500 font-mono tabular-nums shrink-0">
                · {collection.items.length} {collection.items.length === 1 ? 'item' : 'items'}
              </span>
            </div>
            {collection.description && (
              <p className="text-xs text-slate-500 truncate">{collection.description}</p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="relative w-56">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              ref={searchInputRef}
              type="search"
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              placeholder="Filter collection items..."
              className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-blue-900"
            />
          </div>

          <select
            value={activeTemplate?.id || ''}
            onChange={(e) => setSelectedTemplateId(e.target.value)}
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-700 max-w-[200px]"
          >
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                Style: {t.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={exportItems.length === 0 || copyingCitation}
            onClick={() => void handleCiteAll()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copiedAll ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedAll
              ? 'Copied'
              : selectedItems.length > 0
                ? `Cite Selected (${selectedItems.length})`
                : `Cite All (${filteredItems.length})`}
          </button>

          <button
            type="button"
            disabled={exportItems.length === 0}
            onClick={() => handleExport('bib')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            .bib
          </button>

          <button
            type="button"
            disabled={exportItems.length === 0}
            onClick={() => handleExport('ris')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            .ris
          </button>

          <button
            type="button"
            onClick={() => setConfirmDeleteOpen(true)}
            title="Delete collection"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Delete
          </button>
        </div>
      </div>

      {/* Items aligned with main library row interface */}
      <div className="flex-1 overflow-y-auto">
        {collection.items.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center p-10 text-center max-w-md mx-auto">
            <Bookmark className="w-9 h-9 text-slate-300 mb-3" />
            <h3 className="font-display text-base font-semibold text-slate-900">
              No items in this collection yet
            </h3>
            <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
              Drag library papers onto this collection, save results from Scholar Search, or use the
              batch selection bar to add items.
            </p>
            <button
              type="button"
              onClick={onOpenScholar}
              className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-lg cursor-pointer"
            >
              Browse Scholar Search
            </button>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            No items match &ldquo;{filterQuery}&rdquo;.
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {filteredItems.map((item) => {
              const safeUrl = toSafeHttpUrl(item.landingUrl);
              const isChecked = selectedItemIds.has(item.id);
              return (
                <div
                  key={item.id}
                  onClick={() => {
                    if (item.paperId) {
                      onOpenLinkedPaper(item.paperId);
                    } else {
                      toggleItemSelection(item.id);
                    }
                  }}
                  className={`px-6 py-3.5 transition-colors flex items-start justify-between gap-4 cursor-pointer ${
                    isChecked ? 'bg-blue-50/40 hover:bg-blue-50/70' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <input
                      type="checkbox"
                      checked={isChecked}
                      aria-label={`Select ${item.title}`}
                      onClick={(e) => e.stopPropagation()}
                      onChange={() => toggleItemSelection(item.id)}
                      className="mt-1 rounded border-slate-300 text-blue-900 focus:ring-blue-900 cursor-pointer shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <h3 className="text-sm font-semibold text-slate-900 truncate">
                        {item.title}
                      </h3>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600">
                        <span>{formatAuthorsSummary(item.authors)}</span>
                        <span className="text-slate-300" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono tabular-nums text-slate-700">
                          {item.year || 'n.d.'}
                        </span>
                        {item.venue && (
                          <>
                            <span className="text-slate-300" aria-hidden="true">
                              ·
                            </span>
                            <span className="truncate max-w-md">{item.venue}</span>
                          </>
                        )}
                        {item.doi && (
                          <>
                            <span className="text-slate-300" aria-hidden="true">
                              ·
                            </span>
                            <span className="font-mono text-slate-500">DOI: {item.doi}</span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <div
                    className="flex items-center gap-2 shrink-0 pt-0.5"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {item.paperId && (
                      <button
                        type="button"
                        onClick={() => onOpenLinkedPaper(item.paperId!)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-900 bg-blue-50 hover:bg-blue-100 rounded whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <BookOpen className="w-3.5 h-3.5" />
                        Open PDF
                      </button>
                    )}
                    {safeUrl && (
                      <a
                        href={safeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Open publisher site"
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded whitespace-nowrap shrink-0"
                      >
                        Publisher
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                    <button
                      type="button"
                      disabled={copyingCitation}
                      onClick={() => void handleCopySingleItem(item.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {copiedId === item.id ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedId === item.id ? 'Copied' : 'Copy Cite'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleRemoveItem(item.id)}
                      title="Remove from collection"
                      className="p-1.5 text-slate-400 hover:text-red-700 rounded cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirmDeleteOpen}
        title="Delete Collection"
        description={`Delete "${collection.name}" and its ${collection.items.length} saved citation${collection.items.length === 1 ? '' : 's'}? Linked PDF papers in your library will not be deleted.`}
        confirmLabel="Delete Collection"
        busy={deletingCollection}
        onConfirm={() => void handleDeleteCollection()}
        onCancel={() => setConfirmDeleteOpen(false)}
      />
    </div>
  );
}
