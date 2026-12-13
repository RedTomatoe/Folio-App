import React, { useEffect, useMemo, useState } from 'react';
import {
  Bookmark,
  Check,
  Copy,
  Download,
  ExternalLink,
  FolderPlus,
  Plus,
  Trash2,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { copyTextToClipboard } from '../lib/clipboard.ts';
import {
  downloadTextFile,
  findExportTemplate,
  formatAuthorsSummary,
  formatCitationListPlainText,
  formatPaperCitation,
} from '../lib/citationFormatter.ts';
import type {
  AuthorCitationStyle,
  CitationCollection,
  CitationTemplate,
  PaperRecord,
} from '../types/folio.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';

interface CitationStudioViewProps {
  papers: PaperRecord[];
  selectedPaperIds?: Set<string>;
  templates: CitationTemplate[];
  defaultTemplateId?: string;
  citationCollections: CitationCollection[];
  onCollectionsChanged: () => void;
  onTemplatesChanged: () => void;
  onNotify: (msg: string) => void;
}

const TEMPLATE_TOKENS = [
  '{authors}',
  '{firstAuthorLast}',
  '{year}',
  '{title}',
  '{venue}',
  '{volume}',
  '{issue}',
  '{pages}',
  '{doi}',
  '{url}',
  '{citeKey}',
];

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

export function CitationStudioView({
  papers,
  selectedPaperIds,
  templates,
  defaultTemplateId,
  citationCollections,
  onCollectionsChanged,
  onTemplatesChanged,
  onNotify,
}: CitationStudioViewProps) {
  const [subView, setSubView] = useState<'collections' | 'templates'>(
    citationCollections.length > 0 ? 'collections' : 'templates'
  );
  const [selectedCollectionId, setSelectedCollectionId] = useState<string>(
    citationCollections[0]?.id || ''
  );
  const [collectionTemplateId, setCollectionTemplateId] = useState<string>(
    defaultTemplateId || templates[0]?.id || 'builtin-apa'
  );
  const [selectedItemIds, setSelectedItemIds] = useState<Set<string>>(new Set());
  const [newCollectionName, setNewCollectionName] = useState('');
  const [newCollectionDesc, setNewCollectionDesc] = useState('');
  const [creatingCollection, setCreatingCollection] = useState(false);

  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(
    defaultTemplateId || templates[0]?.id || 'builtin-apa'
  );
  const [previewPaperId, setPreviewPaperId] = useState<string>(papers[0]?.id || '');

  useEffect(() => {
    if (defaultTemplateId && templates.some((t) => t.id === defaultTemplateId)) {
      setCollectionTemplateId(defaultTemplateId);
      setSelectedTemplateId(defaultTemplateId);
    }
  }, [defaultTemplateId, templates]);

  useEffect(() => {
    setSelectedItemIds(new Set());
  }, [selectedCollectionId]);

  // Template creator/editor
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [formatString, setFormatString] = useState(
    '{authors} ({year}). "{title}." {venue}, {volume}({issue}), {pages}. {url}'
  );
  const [etAlThreshold, setEtAlThreshold] = useState(3);
  const [authorStyle, setAuthorStyle] = useState<AuthorCitationStyle>('apa');
  const [saving, setSaving] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [pendingDeleteCollection, setPendingDeleteCollection] =
    useState<CitationCollection | null>(null);
  const [deletingCollection, setDeletingCollection] = useState(false);

  const previewPaper = useMemo(
    () => papers.find((p) => p.id === previewPaperId) || papers[0] || null,
    [papers, previewPaperId]
  );

  const activeCollection = useMemo(
    () =>
      citationCollections.find((c) => c.id === selectedCollectionId) ||
      citationCollections[0] ||
      null,
    [citationCollections, selectedCollectionId]
  );

  const collectionTemplate = useMemo(
    () => templates.find((t) => t.id === collectionTemplateId) || templates[0],
    [templates, collectionTemplateId]
  );

  const selectedCollectionItems = useMemo(() => {
    if (!activeCollection) return [];
    return activeCollection.items.filter((item) => selectedItemIds.has(item.id));
  }, [activeCollection, selectedItemIds]);

  const exportCollectionItems = activeCollection
    ? selectedCollectionItems.length > 0
      ? selectedCollectionItems
      : activeCollection.items
    : [];

  const targetLibraryPapers = useMemo(() => {
    if (!selectedPaperIds || selectedPaperIds.size === 0) return papers;
    const matched = papers.filter((p) => selectedPaperIds.has(p.id));
    return matched.length > 0 ? matched : papers;
  }, [papers, selectedPaperIds]);

  const hasLibrarySelection = Boolean(
    selectedPaperIds && selectedPaperIds.size > 0 && papers.some((p) => selectedPaperIds.has(p.id))
  );

  function toggleCollectionItem(itemId: string) {
    setSelectedItemIds((prev) => {
      const next = new Set(prev);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  }

  const draftTemplate: CitationTemplate = {
    id: editingId || 'draft',
    name: name || 'Custom Template',
    description,
    formatString,
    etAlThreshold,
    authorStyle,
    isBuiltIn: false,
    createdAt: '',
  };

  function startNewTemplate() {
    setEditingId(null);
    setName('');
    setDescription('');
    setFormatString('{authors} ({year}). "{title}." {venue}, {volume}({issue}), {pages}. {url}');
    setEtAlThreshold(3);
    setAuthorStyle('apa');
  }

  function startEditTemplate(t: CitationTemplate) {
    setEditingId(t.id);
    setName(t.name);
    setDescription(t.description);
    setFormatString(t.formatString);
    setEtAlThreshold(t.etAlThreshold);
    setAuthorStyle(t.authorStyle);
  }

  async function handleCreateCollection(e: React.FormEvent) {
    e.preventDefault();
    if (!newCollectionName.trim()) return;
    setCreatingCollection(true);
    try {
      const created = await api.createCitationCollection({
        name: newCollectionName.trim(),
        description: newCollectionDesc.trim(),
      });
      setNewCollectionName('');
      setNewCollectionDesc('');
      setSelectedCollectionId(created.id);
      onCollectionsChanged();
      onNotify(`Created collection "${created.name}"`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create collection');
    } finally {
      setCreatingCollection(false);
    }
  }

  async function handleConfirmDeleteCollection() {
    if (!pendingDeleteCollection) return;
    setDeletingCollection(true);
    try {
      await api.deleteCitationCollection(pendingDeleteCollection.id);
      if (selectedCollectionId === pendingDeleteCollection.id) {
        setSelectedCollectionId('');
      }
      setPendingDeleteCollection(null);
      onCollectionsChanged();
      onNotify('Deleted collection');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete collection');
    } finally {
      setDeletingCollection(false);
    }
  }

  async function handleRemoveCollectionItem(collectionId: string, itemId: string) {
    try {
      await api.deleteCitationCollectionItem(collectionId, itemId);
      onCollectionsChanged();
      onNotify('Removed citation from collection');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not remove citation');
    }
  }

  async function handleCiteAllCollection() {
    if (!collectionTemplate || exportCollectionItems.length === 0) return;
    const text = formatCitationListPlainText(exportCollectionItems, collectionTemplate);
    const ok = await copyTextToClipboard(text);
    if (!ok) {
      onNotify('Could not copy citations to clipboard');
      return;
    }
    setCopiedId('collection-all');
    setTimeout(() => setCopiedId(null), 1800);
    onNotify(
      `Copied ${exportCollectionItems.length} ${exportCollectionItems.length === 1 ? 'citation' : 'citations'} (${collectionTemplate.name})`
    );
  }

  function handleExportCollection(ext: 'bib' | 'ris') {
    if (!activeCollection || exportCollectionItems.length === 0) return;
    const tpl = findExportTemplate(templates, ext);
    const content = formatCitationListPlainText(exportCollectionItems, tpl);
    const slug = activeCollection.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    downloadTextFile(`${slug || 'collection'}.${ext}`, content);
    onNotify(`Exported ${exportCollectionItems.length} citation(s) to .${ext}`);
  }

  async function handleSaveTemplate(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !formatString.trim()) return;
    setSaving(true);
    try {
      if (editingId) {
        await api.updateCitationTemplate(editingId, {
          name,
          description,
          formatString,
          etAlThreshold,
          authorStyle,
        });
        onNotify('Updated custom citation template');
      } else {
        const created = await api.createCitationTemplate({
          name,
          description,
          formatString,
          etAlThreshold,
          authorStyle,
        });
        setSelectedTemplateId(created.id);
        onNotify('Created custom citation template');
      }
      startNewTemplate();
      onTemplatesChanged();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save template');
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteTemplate(id: string) {
    try {
      await api.deleteCitationTemplate(id);
      if (selectedTemplateId === id && templates[0]) {
        setSelectedTemplateId(templates[0].id);
      }
      onTemplatesChanged();
      onNotify('Deleted custom template');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete template');
    }
  }

  async function handleCiteAllLibrary() {
    if (!collectionTemplate || targetLibraryPapers.length === 0) return;
    const text = formatCitationListPlainText(targetLibraryPapers, collectionTemplate);
    const ok = await copyTextToClipboard(text);
    if (!ok) {
      onNotify('Could not copy citations to clipboard');
      return;
    }
    setCopiedId('library-all');
    setTimeout(() => setCopiedId(null), 1800);
    onNotify(
      `Copied ${targetLibraryPapers.length} ${targetLibraryPapers.length === 1 ? 'citation' : 'citations'} (${collectionTemplate.name})`
    );
  }

  function handleBatchExport(ext: 'bib' | 'ris') {
    if (targetLibraryPapers.length === 0) return;
    const tpl = findExportTemplate(templates, ext);
    const content = formatCitationListPlainText(targetLibraryPapers, tpl);
    downloadTextFile(`folio-library-${targetLibraryPapers.length}-refs.${ext}`, content);
    onNotify(`Exported ${targetLibraryPapers.length} paper(s) to .${ext}`);
  }

  return (
    <div className="max-w-6xl mx-auto px-8 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-900">
            Citations & My Collections
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Organize saved collections from Scholar searches, export bibliographies, or manage
            custom citation templates.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setSubView('collections')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                subView === 'collections'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              My Collections ({citationCollections.length})
            </button>
            <button
              type="button"
              onClick={() => setSubView('templates')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                subView === 'templates'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Templates ({templates.length})
            </button>
          </div>

          <button
            type="button"
            disabled={targetLibraryPapers.length === 0}
            onClick={() => void handleCiteAllLibrary()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copiedId === 'library-all' ? (
              <Check className="w-3.5 h-3.5" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            {copiedId === 'library-all'
              ? 'Copied'
              : hasLibrarySelection
                ? `Cite Selected (${targetLibraryPapers.length})`
                : `Cite All (${targetLibraryPapers.length})`}
          </button>
          <button
            type="button"
            disabled={targetLibraryPapers.length === 0}
            onClick={() => handleBatchExport('bib')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            {hasLibrarySelection
              ? `Export Selected .bib (${targetLibraryPapers.length})`
              : `Export Library .bib (${targetLibraryPapers.length})`}
          </button>
          <button
            type="button"
            disabled={targetLibraryPapers.length === 0}
            onClick={() => handleBatchExport('ris')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            {hasLibrarySelection ? 'Export Selected .ris' : 'Export Library .ris'}
          </button>
        </div>
      </div>

      {subView === 'collections' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          {/* Left: Collections List + Create Collection */}
          <div className="lg:col-span-4 space-y-5">
            <div className="border border-slate-200 rounded-xl bg-white overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                <h2 className="text-xs font-semibold text-slate-800 uppercase tracking-wide">
                  My Collections
                </h2>
                <span className="font-mono text-xs tabular-nums text-slate-500">
                  {citationCollections.length}
                </span>
              </div>

              {citationCollections.length === 0 ? (
                <div className="p-5 text-xs text-slate-500 text-center">
                  No collections yet. Create one below or save citations directly from the Scholar
                  tab.
                </div>
              ) : (
                <div className="divide-y divide-slate-200">
                  {citationCollections.map((col) => {
                    const isActive = activeCollection?.id === col.id;
                    return (
                      <div
                        key={col.id}
                        className={`px-4 py-3 flex items-center justify-between gap-2 transition-colors ${
                          isActive ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedCollectionId(col.id)}
                          className="min-w-0 flex-1 text-left cursor-pointer"
                        >
                          <div className="text-sm font-semibold text-slate-900 truncate">
                            {col.name}
                          </div>
                          {col.description && (
                            <div className="text-xs text-slate-500 truncate mt-0.5">
                              {col.description}
                            </div>
                          )}
                        </button>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-mono text-xs tabular-nums text-slate-500">
                            {col.items.length}
                          </span>
                          <button
                            type="button"
                            onClick={() => setPendingDeleteCollection(col)}
                            title="Delete collection"
                            className="p-1 text-slate-400 hover:text-red-700 cursor-pointer"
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

            <form
              onSubmit={handleCreateCollection}
              className="bg-slate-50 border border-slate-200 rounded-xl p-5 space-y-3"
            >
              <h3 className="font-display text-sm font-semibold text-slate-900">
                New Collection
              </h3>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Name</label>
                <input
                  type="text"
                  required
                  value={newCollectionName}
                  onChange={(e) => setNewCollectionName(e.target.value)}
                  placeholder="e.g. Grant Proposal Bibliography"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Description (optional)
                </label>
                <input
                  type="text"
                  value={newCollectionDesc}
                  onChange={(e) => setNewCollectionDesc(e.target.value)}
                  placeholder="Topic or paper section"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-900"
                />
              </div>
              <button
                type="submit"
                disabled={creatingCollection || !newCollectionName.trim()}
                className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-4 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-lg cursor-pointer"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                {creatingCollection ? 'Creating...' : 'Create Collection'}
              </button>
            </form>
          </div>

          {/* Right: Active Collection References */}
          <div className="lg:col-span-8 space-y-4">
            {!activeCollection ? (
              <div className="py-16 px-6 text-center border border-slate-200 rounded-xl bg-white space-y-2">
                <Bookmark className="w-9 h-9 text-slate-300 mx-auto" />
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Select or create a collection
                </h2>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  Save references directly from Scholar searches into collections, then format or
                  export them together here.
                </p>
              </div>
            ) : (
              <div className="border border-slate-200 rounded-xl bg-white overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="font-display text-base font-semibold text-slate-900 truncate">
                      {activeCollection.name}
                    </h2>
                    <p className="text-xs text-slate-500 tabular-nums mt-0.5">
                      {activeCollection.items.length}{' '}
                      {activeCollection.items.length === 1 ? 'reference' : 'references'}
                      {activeCollection.description ? ` · ${activeCollection.description}` : ''}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={collectionTemplate?.id || ''}
                      onChange={(e) => setCollectionTemplateId(e.target.value)}
                      className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-900"
                    >
                      {templates.map((t) => (
                        <option key={t.id} value={t.id}>
                          Style: {t.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={exportCollectionItems.length === 0}
                      onClick={() => void handleCiteAllCollection()}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {copiedId === 'collection-all' ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedId === 'collection-all'
                        ? 'Copied'
                        : selectedCollectionItems.length > 0
                          ? `Cite Selected (${selectedCollectionItems.length})`
                          : `Cite All (${activeCollection.items.length})`}
                    </button>
                    <button
                      type="button"
                      disabled={exportCollectionItems.length === 0}
                      onClick={() => handleExportCollection('bib')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-50 rounded-md cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      .bib
                    </button>
                    <button
                      type="button"
                      disabled={exportCollectionItems.length === 0}
                      onClick={() => handleExportCollection('ris')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-50 rounded-md cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      .ris
                    </button>
                  </div>
                </div>

                {activeCollection.items.length === 0 ? (
                  <div className="p-10 text-center text-xs text-slate-500">
                    This collection has no saved citations yet. Use &ldquo;Add to Collection&rdquo;
                    on any result in the Scholar tab.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200">
                    {activeCollection.items.map((item) => {
                      const formatted = collectionTemplate
                        ? formatPaperCitation(item, collectionTemplate)
                        : item.title;
                      const safeUrl = toSafeHttpUrl(item.landingUrl);
                      const isChecked = selectedItemIds.has(item.id);
                      return (
                        <div key={item.id} className={`p-4 space-y-2 ${isChecked ? 'bg-blue-50/40' : ''}`}>
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex items-start gap-2.5 min-w-0">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                aria-label={`Select ${item.title}`}
                                onChange={() => toggleCollectionItem(item.id)}
                                className="mt-1 rounded border-slate-300 text-blue-900 focus:ring-blue-900 cursor-pointer shrink-0"
                              />
                              <div className="min-w-0">
                                <div className="text-sm font-semibold text-slate-900 leading-snug">
                                  {item.title}
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                                  <span>{formatAuthorsSummary(item.authors)}</span>
                                  {item.year && (
                                    <>
                                      <span className="text-slate-300" aria-hidden="true">
                                        ·
                                      </span>
                                      <span className="font-mono tabular-nums">{item.year}</span>
                                    </>
                                  )}
                                  {item.venue && (
                                    <>
                                      <span className="text-slate-300" aria-hidden="true">
                                        ·
                                      </span>
                                      <span>{item.venue}</span>
                                    </>
                                  )}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              {safeUrl && (
                                <a
                                  href={safeUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title="Open publisher link"
                                  className="p-1.5 text-slate-500 hover:text-blue-900 hover:bg-slate-100 rounded"
                                >
                                  <ExternalLink className="w-3.5 h-3.5" />
                                </a>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  void copyTextToClipboard(formatted).then((ok) => {
                                    if (ok) {
                                      setCopiedId(item.id);
                                      setTimeout(() => setCopiedId(null), 1500);
                                    } else {
                                      onNotify('Could not copy citation to clipboard');
                                    }
                                  });
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded cursor-pointer"
                              >
                                {copiedId === item.id ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                                Copy
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void handleRemoveCollectionItem(activeCollection.id, item.id)
                                }
                                title="Remove from collection"
                                className="p-1.5 text-slate-400 hover:text-red-700 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          <pre className="p-3 bg-slate-50 border border-slate-200 rounded text-xs font-mono text-slate-800 whitespace-pre-wrap break-words leading-relaxed">
                            {formatted}
                          </pre>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {subView === 'templates' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          {/* Left: Style Library + Live Bibliography Preview */}
          <div className="lg:col-span-7 space-y-6">
            <div className="flex items-center justify-between gap-4">
              <h2 className="text-sm font-semibold text-slate-900">Available Templates</h2>
              {papers.length > 0 && (
                <select
                  value={previewPaper?.id || ''}
                  onChange={(e) => setPreviewPaperId(e.target.value)}
                  className="max-w-xs px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-900"
                >
                  {papers.map((p) => (
                    <option key={p.id} value={p.id}>
                      Preview: {p.title}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="border border-slate-200 rounded-lg divide-y divide-slate-200 bg-white">
              {templates.map((t) => {
                const previewText = previewPaper
                  ? formatPaperCitation(previewPaper, t)
                  : t.formatString;
                return (
                  <div key={t.id} className="p-4 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <span className="text-sm font-semibold text-slate-900">{t.name}</span>
                        <span className="text-xs text-slate-400 ml-2">
                          {t.isBuiltIn ? 'Built-in' : 'Custom'} · et al. &gt; {t.etAlThreshold}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        {previewPaper && (
                          <button
                            type="button"
                            onClick={() => {
                              void copyTextToClipboard(previewText).then((ok) => {
                                if (ok) {
                                  setCopiedId(t.id);
                                  setTimeout(() => setCopiedId(null), 1500);
                                } else {
                                  onNotify('Could not copy citation to clipboard');
                                }
                              });
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded cursor-pointer"
                          >
                            {copiedId === t.id ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            Copy
                          </button>
                        )}
                        {!t.isBuiltIn && (
                          <>
                            <button
                              type="button"
                              onClick={() => startEditTemplate(t)}
                              className="text-xs font-medium text-blue-900 hover:underline cursor-pointer"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteTemplate(t.id)}
                              className="text-slate-400 hover:text-red-700 cursor-pointer"
                              title="Delete template"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {t.description && <p className="text-xs text-slate-500">{t.description}</p>}

                    <pre className="p-3 bg-slate-50 border border-slate-200 rounded text-xs font-mono text-slate-800 whitespace-pre-wrap break-words leading-relaxed">
                      {previewText}
                    </pre>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right: Custom Template Builder */}
          <div className="lg:col-span-5">
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-6 space-y-5 sticky top-6">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-semibold text-slate-900">
                  {editingId ? 'Edit Custom Template' : 'New Citation Template'}
                </h2>
                {editingId && (
                  <button
                    type="button"
                    onClick={startNewTemplate}
                    className="text-xs text-blue-900 hover:underline cursor-pointer"
                  >
                    Cancel edit
                  </button>
                )}
              </div>

              <form onSubmit={handleSaveTemplate} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Template Name
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Lab Seminar Reading List"
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-900"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Description (optional)
                  </label>
                  <input
                    type="text"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Short note on when to use this template"
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-900"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Author Formatting
                    </label>
                    <select
                      value={authorStyle}
                      onChange={(e) => setAuthorStyle(e.target.value as AuthorCitationStyle)}
                      className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900"
                    >
                      <option value="apa">APA (Last, F. M.)</option>
                      <option value="mla">MLA (Last, First)</option>
                      <option value="ieee">IEEE (F. M. Last)</option>
                      <option value="harvard">Harvard (Last, FM)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      et al. Threshold
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={50}
                      value={etAlThreshold}
                      onChange={(e) => setEtAlThreshold(Math.max(1, Number(e.target.value) || 1))}
                      className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md text-slate-900"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Format Pattern (click token to insert)
                  </label>
                  <div className="flex flex-wrap gap-1.5 mb-2">
                    {TEMPLATE_TOKENS.map((tok) => (
                      <button
                        key={tok}
                        type="button"
                        onClick={() => setFormatString((prev) => `${prev}${tok}`)}
                        className="px-2 py-1 text-xs font-mono bg-white border border-slate-200 hover:border-blue-900 rounded text-slate-700 cursor-pointer"
                      >
                        {tok}
                      </button>
                    ))}
                  </div>
                  <textarea
                    rows={4}
                    required
                    value={formatString}
                    onChange={(e) => setFormatString(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-900"
                  />
                </div>

                {previewPaper && (
                  <div>
                    <p className="text-xs font-medium text-slate-700 mb-1">Live Preview</p>
                    <div className="p-3 bg-white border border-slate-200 rounded-md text-xs text-slate-800 leading-relaxed">
                      {formatPaperCitation(previewPaper, draftTemplate)}
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={saving}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-4 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {saving
                    ? 'Saving...'
                    : editingId
                      ? 'Save Template Changes'
                      : 'Save Custom Template'}
                </button>
              </form>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingDeleteCollection)}
        title="Delete Collection"
        description={
          pendingDeleteCollection
            ? `Delete "${pendingDeleteCollection.name}" and its ${pendingDeleteCollection.items.length} saved citation${pendingDeleteCollection.items.length === 1 ? '' : 's'}? This does not affect any PDFs in your library.`
            : ''
        }
        confirmLabel="Delete Collection"
        busy={deletingCollection}
        onCancel={() => setPendingDeleteCollection(null)}
        onConfirm={() => void handleConfirmDeleteCollection()}
      />
    </div>
  );
}
