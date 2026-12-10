import React, { useMemo, useState } from 'react';
import { Check, Copy, Download, Plus, Trash2 } from 'lucide-react';
import { api } from '../lib/api.ts';
import { formatPaperCitation } from '../lib/citationFormatter.ts';
import type { AuthorCitationStyle, CitationTemplate, PaperRecord } from '../types/folio.ts';

interface CitationStudioViewProps {
  papers: PaperRecord[];
  templates: CitationTemplate[];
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

export function CitationStudioView({
  papers,
  templates,
  onTemplatesChanged,
  onNotify,
}: CitationStudioViewProps) {
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(
    templates[0]?.id || 'builtin-apa'
  );
  const [previewPaperId, setPreviewPaperId] = useState<string>(papers[0]?.id || '');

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

  const previewPaper = useMemo(
    () => papers.find((p) => p.id === previewPaperId) || papers[0] || null,
    [papers, previewPaperId]
  );

  const selectedTemplate = useMemo(
    () => templates.find((t) => t.id === selectedTemplateId) || templates[0],
    [templates, selectedTemplateId]
  );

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

  function handleBatchExport(ext: 'bib' | 'ris') {
    const tpl = templates.find((t) => t.authorStyle === ext);
    if (!tpl || papers.length === 0) return;
    const content = papers.map((p) => formatPaperCitation(p, tpl)).join('\n\n');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `folio-library-${papers.length}-refs.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="max-w-6xl mx-auto px-8 py-8 space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-900">
            Citations & Templates
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Preview citations across built-in academic styles, export your library, or build custom
            reference templates.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={papers.length === 0}
            onClick={() => handleBatchExport('bib')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export All .bib ({papers.length})
          </button>
          <button
            type="button"
            disabled={papers.length === 0}
            onClick={() => handleBatchExport('ris')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export All .ris
          </button>
        </div>
      </div>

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
                            void navigator.clipboard.writeText(previewText);
                            setCopiedId(t.id);
                            setTimeout(() => setCopiedId(null), 1500);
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
    </div>
  );
}
