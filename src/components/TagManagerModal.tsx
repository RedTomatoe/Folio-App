import React, { useState } from 'react';
import { Check, Palette, Tag as TagIcon, X } from 'lucide-react';
import type { TagItem } from '../types/folio';

interface TagPreset {
  name: string;
  bgColor: string;
  textColor: string;
}

const TAG_COLOR_PRESETS: TagPreset[] = [
  { name: 'Slate', bgColor: '#f1f5f9', textColor: '#334155' },
  { name: 'Blue', bgColor: '#dbeafe', textColor: '#1e40af' },
  { name: 'Emerald', bgColor: '#d1fae5', textColor: '#065f46' },
  { name: 'Amber', bgColor: '#fef3c7', textColor: '#92400e' },
  { name: 'Rose', bgColor: '#ffe4e6', textColor: '#9f1239' },
  { name: 'Indigo', bgColor: '#e0e7ff', textColor: '#3730a3' },
  { name: 'Teal', bgColor: '#ccfbf1', textColor: '#115e59' },
  { name: 'Charcoal', bgColor: '#1e293b', textColor: '#f8fafc' },
];

export const TagManagerModal: React.FC<{
  tag: TagItem;
  onClose: () => void;
  onSave: (tagId: string, updates: { name: string; bgColor: string; textColor: string }) => Promise<void>;
}> = ({ tag, onClose, onSave }) => {
  const [name, setName] = useState(tag.name);
  const [bgColor, setBgColor] = useState(tag.bgColor || '#f1f5f9');
  const [textColor, setTextColor] = useState(tag.textColor || '#334155');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Tag name cannot be empty.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSave(tag.id, {
        name: name.trim(),
        bgColor,
        textColor,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update tag');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-md shadow-xl w-full max-w-md overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Palette className="w-4 h-4 text-slate-700" />
            <h3 className="text-[14px] font-semibold text-slate-900">Manage Tag Appearance</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 p-1 rounded"
            aria-label="Close tag editor"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-4">
          {error && (
            <div className="text-[12px] text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2">
              {error}
            </div>
          )}

          <div>
            <label className="block text-[11px] font-medium uppercase tracking-wider text-slate-500 mb-1">
              Tag Name
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={48}
              className="w-full h-9 px-2.5 text-[13px] border border-slate-300 rounded focus:outline-none focus:border-slate-900"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium uppercase tracking-wider text-slate-500 mb-1.5">
              Quick Presets
            </label>
            <div className="grid grid-cols-4 gap-2">
              {TAG_COLOR_PRESETS.map((preset) => {
                const isSelected =
                  bgColor.toLowerCase() === preset.bgColor.toLowerCase() &&
                  textColor.toLowerCase() === preset.textColor.toLowerCase();
                return (
                  <button
                    key={preset.name}
                    type="button"
                    onClick={() => {
                      setBgColor(preset.bgColor);
                      setTextColor(preset.textColor);
                    }}
                    className={`h-8 rounded border text-[11px] font-medium flex items-center justify-center gap-1 transition-all ${
                      isSelected ? 'ring-2 ring-slate-900 border-slate-900' : 'border-slate-200 hover:border-slate-400'
                    }`}
                    style={{ backgroundColor: preset.bgColor, color: preset.textColor }}
                  >
                    {isSelected && <Check className="w-3 h-3" />}
                    {preset.name}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium uppercase tracking-wider text-slate-500 mb-1">
                Label Colour
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={bgColor}
                  onChange={(e) => setBgColor(e.target.value)}
                  className="w-9 h-9 p-0.5 rounded border border-slate-300 bg-white cursor-pointer"
                />
                <input
                  type="text"
                  value={bgColor}
                  onChange={(e) => setBgColor(e.target.value)}
                  maxLength={7}
                  className="w-full h-9 px-2 text-[12px] font-mono border border-slate-300 rounded uppercase"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium uppercase tracking-wider text-slate-500 mb-1">
                Text Colour
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={textColor}
                  onChange={(e) => setTextColor(e.target.value)}
                  className="w-9 h-9 p-0.5 rounded border border-slate-300 bg-white cursor-pointer"
                />
                <input
                  type="text"
                  value={textColor}
                  onChange={(e) => setTextColor(e.target.value)}
                  maxLength={7}
                  className="w-full h-9 px-2 text-[12px] font-mono border border-slate-300 rounded uppercase"
                />
              </div>
            </div>
          </div>

          <div className="pt-1">
            <span className="block text-[11px] font-medium uppercase tracking-wider text-slate-500 mb-1.5">
              Preview
            </span>
            <div className="p-3 bg-slate-50 border border-slate-200 rounded flex items-center gap-2">
              <span
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium border border-black/10"
                style={{ backgroundColor: bgColor, color: textColor }}
              >
                <TagIcon className="w-3 h-3" />
                {name.trim() || 'Tag Name'}
              </span>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-3 rounded border border-slate-300 text-[12px] font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="h-8 px-3.5 rounded bg-slate-900 text-white text-[12px] font-medium hover:bg-slate-800 disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save Tag'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
