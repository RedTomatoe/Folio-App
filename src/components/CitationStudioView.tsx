import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Bookmark,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FolderPlus,
  Globe,
  Plus,
  Search,
  Trash2,
  Upload,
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
  formatPaperCitation,
  isCslTemplate,
} from '../lib/citationFormatter.ts';
import type {
  AuthorCitationStyle,
  CitationCollection,
  CitationTemplate,
  PaperRecord,
  ZoteroStyleCatalogEntry,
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
  onOpenLinkedPaper?: (paperId: string) => void;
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
  onOpenLinkedPaper,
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
  const [cslPreviews, setCslPreviews] = useState<Record<string, string>>({});

  // Style builder / importer tab in Templates sub-view
  const [styleBuilderTab, setStyleBuilderTab] = useState<'zotero' | 'upload' | 'custom'>('zotero');
  const [zoteroQuery, setZoteroQuery] = useState('apa');
  const [zoteroResults, setZoteroResults] = useState<ZoteroStyleCatalogEntry[]>([]);
  const [searchingZotero, setSearchingZotero] = useState(false);
  const [importingStyleId, setImportingStyleId] = useState<string | null>(null);
  const [uploadName, setUploadName] = useState('');
  const [uploadDesc, setUploadDesc] = useState('');
  const [uploadCslXml, setUploadCslXml] = useState('');
  const [uploadingCsl, setUploadingCsl] = useState(false);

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
  const [editingIsCsl, setEditingIsCsl] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [formatString, setFormatString] = useState(
    '{authors} ({year}). "{title}." {venue}, {volume}({issue}), {pages}. {url}'
  );
  const [etAlThreshold, setEtAlThreshold] = useState(3);
  const [authorStyle, setAuthorStyle] = useState<AuthorCitationStyle>('apa');
  const [saving, setSaving] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copyingBusy, setCopyingBusy] = useState(false);
  const [pendingDeleteCollection, setPendingDeleteCollection] =
    useState<CitationCollection | null>(null);
  const [deletingCollection, setDeletingCollection] = useState(false);

  const previewPaper = useMemo(
    () => papers.find((p) => p.id === previewPaperId) || papers[0] || null,
    [papers, previewPaperId]
  );

  useEffect(() => {
    if (!previewPaper || subView !== 'templates') return;
    const cslTpls = templates.filter((t) => isCslTemplate(t));
    if (cslTpls.length === 0) return;
    let cancelled = false;
    void Promise.all(
      cslTpls.map(async (t) => {
        try {
          const [formatted] = await formatCitationsResolved([previewPaper], t);
          return [t.id, formatted || previewPaper.title] as const;
        } catch {
          return [t.id, 'CSL preview unavailable'] as const;
        }
      })
    ).then((entries) => {
      if (cancelled) return;
      setCslPreviews((prev) => {
        const next = { ...prev };
        for (const [id, text] of entries) {
          next[`${id}:${previewPaper.id}`] = text;
        }
        return next;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [previewPaper, templates, subView]);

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
    sourceType: 'template',
    createdAt: '',
  };

  function startNewTemplate() {
    setEditingId(null);
    setEditingIsCsl(false);
    setName('');
    setDescription('');
    setFormatString('{authors} ({year}). "{title}." {venue}, {volume}({issue}), {pages}. {url}');
    setEtAlThreshold(3);
    setAuthorStyle('apa');
  }

  function startEditTemplate(t: CitationTemplate) {
    setStyleBuilderTab('custom');
    setEditingId(t.id);
    setEditingIsCsl(isCslTemplate(t));
    setName(t.name);
    setDescription(t.description);
    setFormatString(t.formatString);
    setEtAlThreshold(t.etAlThreshold);
    setAuthorStyle(t.authorStyle);
  }

  async function handleSearchZotero(e?: React.FormEvent) {
    if (e) e.preventDefault();
    setSearchingZotero(true);
    try {
      const res = await api.searchZoteroStyles(zoteroQuery);
      setZoteroResults(res.styles || []);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to search Zotero styles');
    } finally {
      setSearchingZotero(false);
    }
  }

  async function handleImportZoteroStyle(entry: ZoteroStyleCatalogEntry) {
    setImportingStyleId(entry.id);
    try {
      const res = await api.importZoteroCslStyle(entry.id);
      onTemplatesChanged();
      setSelectedTemplateId(res.template.id);
      onNotify(
        res.duplicate
          ? `"${res.template.name}" is already in your citation styles`
          : `Imported "${res.template.name}" from Zotero`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to import Zotero CSL style');
    } finally {
      setImportingStyleId(null);
    }
  }

  async function handleCslFilePicked(file: File | null) {
    if (!file) return;
    try {
      const text = await file.text();
      setUploadCslXml(text);
      if (!uploadName.trim()) {
        setUploadName(file.name.replace(/\.(csl|xml)$/i, ''));
      }
    } catch {
      onNotify('Could not read the selected .csl file');
    }
  }

  async function handleUploadCsl(e: React.FormEvent) {
    e.preventDefault();
    if (!uploadCslXml.trim()) return;
    setUploadingCsl(true);
    try {
      const created = await api.uploadCslStyle({
        name: uploadName.trim() || undefined,
        description: uploadDesc.trim() || undefined,
        cslXml: uploadCslXml,
      });
      setUploadName('');
      setUploadDesc('');
      setUploadCslXml('');
      setSelectedTemplateId(created.id);
      onTemplatesChanged();
      onNotify(`Imported CSL style "${created.name}"`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not import CSL file');
    } finally {
      setUploadingCsl(false);
    }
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
      onNotify('Removed item from collection');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not remove item');
    }
  }

  async function handleCopySingleCollectionItem(itemId: string) {
    if (!activeCollection || !collectionTemplate) return;
    const item = activeCollection.items.find((i) => i.id === itemId);
    if (!item) return;
    setCopyingBusy(true);
    try {
      const [formatted] = await formatCitationsResolved([item], collectionTemplate);
      const ok = await copyTextToClipboard(formatted || item.title);
      if (!ok) {
        onNotify('Could not copy citation to clipboard');
        return;
      }
      setCopiedId(item.id);
      setTimeout(() => setCopiedId((prev) => (prev === item.id ? null : prev)), 1500);
      onNotify(`Copied citation (${collectionTemplate.name})`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not format citation');
    } finally {
      setCopyingBusy(false);
    }
  }

  async function handleCiteAllCollection() {
    if (!collectionTemplate || exportCollectionItems.length === 0) return;
    setCopyingBusy(true);
    try {
      const text = await formatCitationListResolved(exportCollectionItems, collectionTemplate);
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
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not format citations');
    } finally {
      setCopyingBusy(false);
    }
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
    if (!name.trim() || (!editingIsCsl && !formatString.trim())) return;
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
        onNotify('Updated citation style');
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
      if (editingId === id) {
        startNewTemplate();
      }
      onTemplatesChanged();
      onNotify('Deleted citation style');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete template');
    }
  }

  async function handleCiteAllLibrary() {
    if (!collectionTemplate || targetLibraryPapers.length === 0) return;
    setCopyingBusy(true);
    try {
      const text = await formatCitationListResolved(targetLibraryPapers, collectionTemplate);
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
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not format citations');
    } finally {
      setCopyingBusy(false);
    }
  }

  function handleBatchExport(ext: 'bib' | 'ris') {
    if (targetLibraryPapers.length === 0) return;
    const tpl = findExportTemplate(templates, ext);
    const content = formatCitationListPlainText(targetLibraryPapers, tpl);
    downloadTextFile(`folio-library-${targetLibraryPapers.length}-refs.${ext}`, content);
    onNotify(`Exported ${targetLibraryPapers.length} paper(s) to .${ext}`);
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-8 py-5 sm:py-8 space-y-6">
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
            disabled={targetLibraryPapers.length === 0 || copyingBusy}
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
                      disabled={exportCollectionItems.length === 0 || copyingBusy}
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
                    This collection has no saved items yet. Add papers from your library or results
                    from Scholar Search.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200">
                    {activeCollection.items.map((item) => {
                      const safeUrl = toSafeHttpUrl(item.landingUrl);
                      const isChecked = selectedItemIds.has(item.id);
                      return (
                        <div
                          key={item.id}
                          onClick={() => {
                            if (item.paperId && onOpenLinkedPaper) {
                              onOpenLinkedPaper(item.paperId);
                            } else {
                              toggleCollectionItem(item.id);
                            }
                          }}
                          className={`px-4 sm:px-5 py-3.5 transition-colors flex flex-col sm:flex-row sm:items-start justify-between gap-3 sm:gap-4 cursor-pointer ${
                            isChecked ? 'bg-blue-50/40 hover:bg-blue-50/70' : 'hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-start gap-3 min-w-0 flex-1">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              aria-label={`Select ${item.title}`}
                              onClick={(e) => e.stopPropagation()}
                              onChange={() => toggleCollectionItem(item.id)}
                              className="mt-1 rounded border-slate-300 text-blue-900 focus:ring-blue-900 cursor-pointer shrink-0"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="text-sm font-semibold text-slate-900 truncate">
                                {item.title}
                              </div>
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
                                    <span className="font-mono text-slate-500">
                                      DOI: {item.doi}
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>

                          <div
                            className="flex flex-wrap items-center gap-2 shrink-0 pt-0.5 pl-7 sm:pl-0"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {item.paperId && onOpenLinkedPaper && (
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
                                title="Open publisher link"
                                className="p-1.5 text-slate-500 hover:text-blue-900 hover:bg-slate-100 rounded"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </a>
                            )}
                            <button
                              type="button"
                              disabled={copyingBusy}
                              onClick={() => void handleCopySingleCollectionItem(item.id)}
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
              <h2 className="text-sm font-semibold text-slate-900">Your Citation Styles</h2>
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
                const cslStyle = isCslTemplate(t);
                const previewText = previewPaper
                  ? cslStyle
                    ? cslPreviews[`${t.id}:${previewPaper.id}`] || 'Formatting CSL preview...'
                    : formatPaperCitation(previewPaper, t)
                  : cslStyle
                    ? 'Citation Style Language (.csl) processor active'
                    : t.formatString;
                const badgeLabel = t.isBuiltIn
                  ? 'Built-in'
                  : t.sourceType === 'zotero'
                    ? 'Zotero CSL'
                    : t.sourceType === 'upload'
                      ? 'Uploaded CSL'
                      : `Custom · et al. > ${t.etAlThreshold}`;

                return (
                  <div key={t.id} className="p-4 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <span className="text-sm font-semibold text-slate-900">{t.name}</span>
                        <span className="text-xs text-slate-400 ml-2">{badgeLabel}</span>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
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
                              {cslStyle ? 'Rename' : 'Edit'}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteTemplate(t.id)}
                              className="text-slate-400 hover:text-red-700 cursor-pointer"
                              title="Delete style"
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

          {/* Right: Zotero CSL Search / Upload .csl / Custom Template Builder */}
          <div className="lg:col-span-5">
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-5 space-y-4 sticky top-6">
              <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg text-xs font-medium">
                <button
                  type="button"
                  onClick={() => setStyleBuilderTab('zotero')}
                  className={`flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                    styleBuilderTab === 'zotero'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Globe className="w-3.5 h-3.5" />
                  Zotero Repo
                </button>
                <button
                  type="button"
                  onClick={() => setStyleBuilderTab('upload')}
                  className={`flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                    styleBuilderTab === 'upload'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Upload className="w-3.5 h-3.5" />
                  Upload .csl
                </button>
                <button
                  type="button"
                  onClick={() => setStyleBuilderTab('custom')}
                  className={`flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                    styleBuilderTab === 'custom'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <FileCode2 className="w-3.5 h-3.5" />
                  Pattern
                </button>
              </div>

              {styleBuilderTab === 'zotero' && (
                <div className="space-y-4">
                  <div>
                    <h2 className="font-display text-base font-semibold text-slate-900">
                      Search Zotero Style Repository
                    </h2>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Import official journal and discipline Citation Style Language (.csl) styles
                      into your personal styles.
                    </p>
                  </div>

                  <form onSubmit={handleSearchZotero} className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="search"
                        value={zoteroQuery}
                        onChange={(e) => setZoteroQuery(e.target.value)}
                        placeholder="Search e.g. Nature, Elsevier, APA, IEEE..."
                        className="w-full pl-8 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-900"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={searchingZotero}
                      className="px-3.5 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-md cursor-pointer shrink-0"
                    >
                      {searchingZotero ? 'Searching...' : 'Search'}
                    </button>
                  </form>

                  <div className="border border-slate-200 rounded-lg bg-white divide-y divide-slate-200 max-h-96 overflow-y-auto">
                    {zoteroResults.length === 0 ? (
                      <div className="p-5 text-center text-xs text-slate-500">
                        {searchingZotero
                          ? 'Querying Zotero CSL repository...'
                          : 'Enter a journal, publisher, or style name and click Search.'}
                      </div>
                    ) : (
                      zoteroResults.map((entry) => {
                        const alreadyImported = templates.some(
                          (t) =>
                            t.zoteroStyleId &&
                            t.zoteroStyleId.toLowerCase() === entry.id.toLowerCase()
                        );
                        return (
                          <div
                            key={entry.id}
                            className="px-3.5 py-2.5 flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-slate-900 truncate">
                                {entry.title}
                              </div>
                              <div className="text-[11px] font-mono text-slate-400 truncate">
                                {entry.id}
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={alreadyImported || importingStyleId === entry.id}
                              onClick={() => void handleImportZoteroStyle(entry)}
                              className="px-2.5 py-1 text-xs font-medium text-blue-900 bg-blue-50 hover:bg-blue-100 disabled:opacity-50 rounded cursor-pointer shrink-0"
                            >
                              {alreadyImported
                                ? 'Imported'
                                : importingStyleId === entry.id
                                  ? 'Importing...'
                                  : 'Import'}
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              {styleBuilderTab === 'upload' && (
                <form onSubmit={handleUploadCsl} className="space-y-4">
                  <div>
                    <h2 className="font-display text-base font-semibold text-slate-900">
                      Upload Local .csl Stylesheet
                    </h2>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Load any standard CSL 1.0 XML file from your computer for personal formatting.
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Select .csl / .xml File
                    </label>
                    <input
                      type="file"
                      accept=".csl,.xml,text/xml,application/xml"
                      onChange={(e) => void handleCslFilePicked(e.target.files?.[0] || null)}
                      className="block w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border-0 file:text-xs file:font-medium file:bg-white file:text-blue-900 file:border file:border-slate-300 hover:file:bg-slate-100 cursor-pointer"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Style Name (optional — defaults to CSL title)
                    </label>
                    <input
                      type="text"
                      value={uploadName}
                      onChange={(e) => setUploadName(e.target.value)}
                      placeholder="e.g. Journal of Neuroscience"
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-900"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Description (optional)
                    </label>
                    <input
                      type="text"
                      value={uploadDesc}
                      onChange={(e) => setUploadDesc(e.target.value)}
                      placeholder="Short note on when to use this CSL file"
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-900"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      CSL XML Content
                    </label>
                    <textarea
                      rows={6}
                      required
                      value={uploadCslXml}
                      onChange={(e) => setUploadCslXml(e.target.value)}
                      placeholder='Paste <style xmlns="http://purl.org/net/xbiblio/csl" ...> XML or pick a .csl file above'
                      className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-900"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={uploadingCsl || !uploadCslXml.trim()}
                    className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-4 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {uploadingCsl ? 'Importing CSL...' : 'Import .csl Style'}
                  </button>
                </form>
              )}

              {styleBuilderTab === 'custom' && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-base font-semibold text-slate-900">
                      {editingId
                        ? editingIsCsl
                          ? 'Rename CSL Style'
                          : 'Edit Custom Template'
                        : 'New Custom Pattern'}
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
                        Style Name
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

                    {!editingIsCsl && (
                      <>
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
                              onChange={(e) =>
                                setEtAlThreshold(Math.max(1, Number(e.target.value) || 1))
                              }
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
                      </>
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
                          ? 'Save Style Changes'
                          : 'Save Custom Template'}
                    </button>
                  </form>
                </div>
              )}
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
