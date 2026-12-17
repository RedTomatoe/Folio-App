import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Copy,
  Download,
  FileText,
  Highlighter,
  Maximize2,
  MessageSquarePlus,
  Minimize2,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { fetchPaperPdfData } from '../lib/api.ts';
import { copyTextToClipboard } from '../lib/clipboard.ts';
import type {
  HighlightColor,
  HighlightRect,
  PaperComment,
  PaperRecord,
  PdfHighlight,
  UserPublic,
} from '../types/folio.ts';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface PendingTextSelection {
  pageNumber: number;
  selectedText: string;
  rects: HighlightRect[];
}

interface ActiveSelectionState extends PendingTextSelection {
  anchorX: number;
  anchorY: number;
}

interface PdfReaderPaneProps {
  paper: PaperRecord;
  currentUser: UserPublic;
  highlights: PdfHighlight[];
  comments: PaperComment[];
  focusLocation: { pageNumber: number; highlightId?: string | null; nonce: number } | null;
  isExpanded: boolean;
  onToggleExpand: () => void;
  onClose: () => void;
  onCreateHighlight: (sel: PendingTextSelection, color: HighlightColor) => Promise<void>;
  onDeleteHighlight: (highlightId: string) => Promise<void>;
  onPinCommentToSelection: (sel: PendingTextSelection) => void;
  onOpenCommentTab?: () => void;
}

function mergeLineRects(rects: HighlightRect[]): HighlightRect[] {
  if (rects.length <= 1) return rects;
  const sorted = [...rects].sort((a, b) => a.y - b.y || a.x - b.x);
  const merged: HighlightRect[] = [];
  for (const r of sorted) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      Math.abs(prev.y - r.y) < Math.max(prev.h, r.h) * 0.45 &&
      r.x <= prev.x + prev.w + 0.015
    ) {
      const minX = Math.min(prev.x, r.x);
      const minY = Math.min(prev.y, r.y);
      const maxX = Math.max(prev.x + prev.w, r.x + r.w);
      const maxY = Math.max(prev.y + prev.h, r.y + r.h);
      prev.x = minX;
      prev.y = minY;
      prev.w = maxX - minX;
      prev.h = maxY - minY;
    } else {
      merged.push({ ...r });
    }
  }
  return merged;
}

const HIGHLIGHT_FILL: Record<HighlightColor, string> = {
  amber: 'rgba(251, 191, 36, 0.36)',
  blue: 'rgba(59, 130, 246, 0.28)',
  emerald: 'rgba(16, 185, 129, 0.28)',
};

const HIGHLIGHT_BORDER: Record<HighlightColor, string> = {
  amber: 'rgba(217, 119, 6, 0.55)',
  blue: 'rgba(30, 58, 138, 0.65)',
  emerald: 'rgba(5, 150, 105, 0.55)',
};

interface PdfPageViewProps {
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  pageHighlights: PdfHighlight[];
  activeHighlightId: string | null;
  activeSelection: ActiveSelectionState | null;
  onSelectionCaptured: (sel: ActiveSelectionState | null) => void;
  onHighlightClicked: (hl: PdfHighlight) => void;
  onSaveHighlight: (sel: PendingTextSelection, color: HighlightColor) => Promise<void>;
  onPinComment: (sel: PendingTextSelection) => void;
  registerPageRef: (pageNumber: number, el: HTMLDivElement | null) => void;
}

function PdfPageView({
  pdfDoc,
  pageNumber,
  scale,
  pageHighlights,
  activeHighlightId,
  activeSelection,
  onSelectionCaptured,
  onHighlightClicked,
  onSaveHighlight,
  onPinComment,
  registerPageRef,
}: PdfPageViewProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const [dims, setDims] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const [savingHl, setSavingHl] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;
    let textLayerInstance: pdfjsLib.TextLayer | null = null;

    pdfDoc
      .getPage(pageNumber)
      .then(async (page) => {
        if (cancelled) return;
        const canvas = canvasRef.current;
        const textLayerDiv = textLayerRef.current;
        if (!canvas || !textLayerDiv) return;
        const context = canvas.getContext('2d');
        if (!context) return;

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = page.getViewport({ scale });
        const cssW = Math.floor(viewport.width);
        const cssH = Math.floor(viewport.height);
        setDims({ width: cssW, height: cssH });

        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${cssW}px`;
        canvas.style.height = `${cssH}px`;

        context.setTransform(dpr, 0, 0, dpr, 0, 0);

        renderTask = page.render({
          canvasContext: context,
          canvas,
          viewport,
        });

        textLayerDiv.innerHTML = '';
        textLayerDiv.style.setProperty('--scale-factor', String(viewport.scale));
        textLayerDiv.style.setProperty('--total-scale-factor', String(viewport.scale));

        const textContent = await page.getTextContent();
        if (cancelled) return;

        textLayerInstance = new pdfjsLib.TextLayer({
          textContentSource: textContent,
          container: textLayerDiv,
          viewport,
        });

        await Promise.all([renderTask.promise, textLayerInstance.render()]);
      })
      .catch(() => {
        // Ignore cancelled render tasks during rapid zoom or paper switch
      });

    return () => {
      cancelled = true;
      if (renderTask) {
        renderTask.cancel();
      }
      if (textLayerInstance) {
        textLayerInstance.cancel();
      }
    };
  }, [pdfDoc, pageNumber, scale]);

  function handleMouseUp(e: React.MouseEvent<HTMLDivElement>) {
    // Ignore clicks on the floating selection toolbar itself
    if ((e.target as HTMLElement).closest('[data-selection-toolbar="true"]')) {
      return;
    }

    const wrap = wrapRef.current;
    if (!wrap) return;

    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      // Check if user clicked inside an existing highlight
      const pageRect = wrap.getBoundingClientRect();
      if (pageRect.width > 0 && pageRect.height > 0) {
        const nx = (e.clientX - pageRect.left) / pageRect.width;
        const ny = (e.clientY - pageRect.top) / pageRect.height;
        const hit = pageHighlights.find((hl) =>
          hl.rects.some(
            (r) => nx >= r.x && nx <= r.x + r.w && ny >= r.y && ny <= r.y + r.h
          )
        );
        if (hit) {
          onHighlightClicked(hit);
          return;
        }
      }
      onSelectionCaptured(null);
      return;
    }

    const text = sel.toString().replace(/\s+/g, ' ').trim();
    if (!text) {
      onSelectionCaptured(null);
      return;
    }

    const range = sel.getRangeAt(0);
    if (!wrap.contains(range.commonAncestorContainer)) {
      return;
    }

    const pageRect = wrap.getBoundingClientRect();
    if (pageRect.width < 10 || pageRect.height < 10) return;

    const clientRects = Array.from(range.getClientRects());
    const rawRects: HighlightRect[] = [];
    for (const cr of clientRects) {
      if (cr.width < 2 || cr.height < 4) continue;
      const left = Math.max(cr.left, pageRect.left);
      const right = Math.min(cr.right, pageRect.right);
      const top = Math.max(cr.top, pageRect.top);
      const bottom = Math.min(cr.bottom, pageRect.bottom);
      if (right <= left || bottom <= top) continue;

      rawRects.push({
        x: (left - pageRect.left) / pageRect.width,
        y: (top - pageRect.top) / pageRect.height,
        w: (right - left) / pageRect.width,
        h: (bottom - top) / pageRect.height,
      });
    }

    const normalizedRects = mergeLineRects(rawRects);
    if (normalizedRects.length === 0) return;

    const firstRect = normalizedRects[0];
    onSelectionCaptured({
      pageNumber,
      selectedText: text,
      rects: normalizedRects,
      anchorX: Math.min(Math.max(firstRect.x * pageRect.width, 12), Math.max(pageRect.width - 260, 12)),
      anchorY: Math.max(firstRect.y * pageRect.height - 44, 8),
    });
  }

  const isSelectionOnThisPage = activeSelection?.pageNumber === pageNumber;

  return (
    <div className="flex flex-col items-center">
      <div
        ref={(el) => {
          wrapRef.current = el;
          registerPageRef(pageNumber, el);
        }}
        onMouseUp={handleMouseUp}
        style={dims.width > 0 ? { width: `${dims.width}px`, height: `${dims.height}px` } : undefined}
        className="relative bg-white border border-slate-200 shadow-sm select-text"
      >
        <canvas ref={canvasRef} className="block" />

        {/* Persisted highlights layer (below textLayer so text remains cleanly selectable) */}
        <div className="absolute inset-0 pointer-events-none z-[1]">
          {pageHighlights.map((hl) => {
            const isFocused = activeHighlightId === hl.id;
            return hl.rects.map((r, idx) => (
              <div
                key={`${hl.id}-${idx}`}
                style={{
                  left: `${r.x * 100}%`,
                  top: `${r.y * 100}%`,
                  width: `${r.w * 100}%`,
                  height: `${r.h * 100}%`,
                  backgroundColor: HIGHLIGHT_FILL[hl.color],
                  outline: isFocused
                    ? `2px solid ${HIGHLIGHT_BORDER[hl.color]}`
                    : hl.commentId
                      ? `1px solid ${HIGHLIGHT_BORDER[hl.color]}`
                      : 'none',
                }}
                className="absolute rounded-[2px] transition-all"
              />
            ));
          })}
        </div>

        {/* Selectable PDF text overlay */}
        <div ref={textLayerRef} className="textLayer" />

        {/* Floating Selection Action Bar */}
        {isSelectionOnThisPage && activeSelection && (
          <div
            data-selection-toolbar="true"
            style={{
              left: `${activeSelection.anchorX}px`,
              top: `${activeSelection.anchorY}px`,
            }}
            className="absolute z-20 flex items-center gap-1 px-2 py-1.5 bg-slate-900 text-white rounded-lg shadow-lg text-xs whitespace-nowrap"
          >
            <button
              type="button"
              disabled={savingHl}
              onClick={async () => {
                setSavingHl(true);
                try {
                  await onSaveHighlight(activeSelection, 'amber');
                  window.getSelection()?.removeAllRanges();
                  onSelectionCaptured(null);
                } finally {
                  setSavingHl(false);
                }
              }}
              title="Highlight in amber"
              className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-slate-800 cursor-pointer"
            >
              <Highlighter className="w-3.5 h-3.5 text-amber-300" />
              <span>Highlight</span>
            </button>

            <button
              type="button"
              disabled={savingHl}
              onClick={async () => {
                setSavingHl(true);
                try {
                  await onSaveHighlight(activeSelection, 'emerald');
                  window.getSelection()?.removeAllRanges();
                  onSelectionCaptured(null);
                } finally {
                  setSavingHl(false);
                }
              }}
              title="Highlight in green"
              className="w-4 h-4 rounded-full bg-emerald-400 hover:ring-2 hover:ring-white cursor-pointer mx-0.5"
            />

            <span className="w-px h-4 bg-slate-700 mx-0.5" aria-hidden="true" />

            <button
              type="button"
              onClick={() => {
                onPinComment(activeSelection);
                window.getSelection()?.removeAllRanges();
                onSelectionCaptured(null);
              }}
              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-blue-800 hover:bg-blue-700 text-white font-medium cursor-pointer"
            >
              <MessageSquarePlus className="w-3.5 h-3.5" />
              <span>Pin Comment</span>
            </button>

            <button
              type="button"
              onClick={() => {
                void copyTextToClipboard(activeSelection.selectedText);
                window.getSelection()?.removeAllRanges();
                onSelectionCaptured(null);
              }}
              title="Copy selected text"
              className="p-1 rounded hover:bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      <span className="mt-1.5 text-[11px] font-mono tabular-nums text-slate-400">
        Page {pageNumber}
      </span>
    </div>
  );
}

export function PdfReaderPane({
  paper,
  currentUser,
  highlights,
  comments,
  focusLocation,
  isExpanded,
  onToggleExpand,
  onClose,
  onCreateHighlight,
  onDeleteHighlight,
  onPinCommentToSelection,
  onOpenCommentTab,
}: PdfReaderPaneProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const pageRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [scale, setScale] = useState(1.15);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [activeSelection, setActiveSelection] = useState<ActiveSelectionState | null>(null);
  const [inspectedHighlight, setInspectedHighlight] = useState<PdfHighlight | null>(null);
  const [showHighlightsMenu, setShowHighlightsMenu] = useState(false);

  useEffect(() => {
    let active = true;
    let createdBlobUrl: string | null = null;
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;

    setLoading(true);
    setError(null);
    setPdfDoc(null);
    setNumPages(0);
    setBlobUrl(null);
    setActiveSelection(null);
    setInspectedHighlight(null);

    fetchPaperPdfData(paper.id)
      .then(async ({ bytes, blobUrl: nextBlobUrl }) => {
        if (!active) {
          URL.revokeObjectURL(nextBlobUrl);
          return;
        }
        createdBlobUrl = nextBlobUrl;
        setBlobUrl(nextBlobUrl);

        loadingTask = pdfjsLib.getDocument({ data: bytes });
        const doc = await loadingTask.promise;
        if (!active) {
          await loadingTask.destroy();
          return;
        }
        setPdfDoc(doc);
        setNumPages(doc.numPages);

        if (containerRef.current) {
          const firstPage = await doc.getPage(1);
          const unscaledViewport = firstPage.getViewport({ scale: 1 });
          const availableWidth = Math.max(containerRef.current.clientWidth - 48, 320);
          const fitScale = Math.min(Math.max(availableWidth / unscaledViewport.width, 0.75), 1.45);
          if (active) {
            setScale(Number(fitScale.toFixed(2)));
          }
        }

        if (active) {
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to render PDF');
        setLoading(false);
      });

    return () => {
      active = false;
      if (createdBlobUrl) {
        URL.revokeObjectURL(createdBlobUrl);
      }
      if (loadingTask) {
        void loadingTask.destroy();
      }
    };
  }, [paper.id, paper.filePath]);

  useEffect(() => {
    if (!focusLocation || loading) return;
    const el = pageRefs.current.get(focusLocation.pageNumber);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    if (focusLocation.highlightId) {
      const target = highlights.find((h) => h.id === focusLocation.highlightId) || null;
      setInspectedHighlight(target);
    }
  }, [focusLocation, loading, highlights]);

  const highlightsByPage = useMemo(() => {
    const map = new Map<number, PdfHighlight[]>();
    for (const h of highlights) {
      const list = map.get(h.pageNumber) || [];
      list.push(h);
      map.set(h.pageNumber, list);
    }
    return map;
  }, [highlights]);

  function registerPageRef(pageNumber: number, el: HTMLDivElement | null) {
    if (el) {
      pageRefs.current.set(pageNumber, el);
    } else {
      pageRefs.current.delete(pageNumber);
    }
  }

  const downloadName = paper.filePath.split('/').pop() || `${paper.title}.pdf`;

  const linkedComment = inspectedHighlight?.commentId
    ? comments.find((c) => c.id === inspectedHighlight.commentId)
    : null;

  const canDeleteInspected =
    inspectedHighlight &&
    (currentUser.role === 'admin' ||
      inspectedHighlight.userId === currentUser.id ||
      paper.ownerId === currentUser.id);

  return (
    <div className="flex flex-col h-full bg-slate-100 border-r border-slate-200 relative">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-white border-b border-slate-200 shrink-0">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <FileText className="w-4 h-4 text-slate-500 shrink-0" />
          <span title={paper.filePath} className="font-mono text-xs text-slate-700 truncate">
            {paper.filePath}
          </span>
          {(numPages > 0 || paper.pageCount) && (
            <span className="text-xs text-slate-400 tabular-nums shrink-0">
              · {numPages || paper.pageCount} pp.
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0 relative">
          <button
            type="button"
            onClick={() => setShowHighlightsMenu((v) => !v)}
            title="View PDF highlights & pinned quotes"
            className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              highlights.length > 0
                ? 'text-amber-800 bg-amber-50 hover:bg-amber-100'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <Highlighter className="w-3.5 h-3.5" />
            <span className="font-mono tabular-nums">{highlights.length}</span>
          </button>

          {showHighlightsMenu && (
            <div className="absolute right-0 top-9 z-30 w-72 sm:w-80 max-w-[calc(100vw-1.5rem)] bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden">
              <div className="px-3.5 py-2.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
                <span className="text-xs font-semibold text-slate-900">
                  Saved Highlights ({highlights.length})
                </span>
                <button
                  type="button"
                  onClick={() => setShowHighlightsMenu(false)}
                  className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  Close
                </button>
              </div>
              {highlights.length === 0 ? (
                <p className="p-4 text-xs text-slate-500">
                  Select any text on a PDF page to highlight it or pin a comment to that passage.
                </p>
              ) : (
                <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                  {highlights.map((hl) => {
                    const canDel =
                      currentUser.role === 'admin' ||
                      hl.userId === currentUser.id ||
                      paper.ownerId === currentUser.id;
                    return (
                      <div key={hl.id} className="p-3 hover:bg-slate-50 space-y-1">
                        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                          <span className="font-mono">
                            p. {hl.pageNumber} · @{hl.username}
                            {hl.commentId ? ' · Pinned comment' : ''}
                          </span>
                          {canDel && (
                            <button
                              type="button"
                              onClick={() => void onDeleteHighlight(hl.id)}
                              className="text-slate-400 hover:text-red-700 cursor-pointer"
                              title="Remove highlight"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const el = pageRefs.current.get(hl.pageNumber);
                            if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                            setInspectedHighlight(hl);
                            setShowHighlightsMenu(false);
                          }}
                          className="w-full text-left text-xs text-slate-800 line-clamp-2 italic hover:text-blue-900 cursor-pointer"
                        >
                          &ldquo;{hl.selectedText}&rdquo;
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={() => setScale((s) => Math.max(0.5, Number((s - 0.15).toFixed(2))))}
            title="Zoom out"
            className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="text-xs font-mono tabular-nums text-slate-600 w-11 text-center">
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setScale((s) => Math.min(2.4, Number((s + 0.15).toFixed(2))))}
            title="Zoom in"
            className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>

          {blobUrl && (
            <a
              href={blobUrl}
              download={downloadName}
              title="Download PDF"
              className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Download</span>
            </a>
          )}
          <button
            type="button"
            onClick={onToggleExpand}
            title={isExpanded ? 'Exit full reader' : 'Expand reader'}
            className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
          >
            {isExpanded ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={onClose}
            title="Close paper"
            className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Inspected highlight / pinned comment bar */}
      {inspectedHighlight && (
        <div className="px-4 py-2.5 bg-amber-50 border-b border-amber-200 flex items-start justify-between gap-3 text-xs shrink-0">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 text-amber-900 font-medium">
              <span>
                Page {inspectedHighlight.pageNumber} · Highlighted by @{inspectedHighlight.username}
              </span>
              {linkedComment && (
                <button
                  type="button"
                  onClick={() => onOpenCommentTab?.()}
                  className="text-blue-900 underline cursor-pointer"
                >
                  View comment
                </button>
              )}
            </div>
            <p className="text-slate-800 italic line-clamp-2">
              &ldquo;{inspectedHighlight.selectedText}&rdquo;
            </p>
            {linkedComment && (
              <p className="text-slate-700 font-medium">
                Note (@{linkedComment.authorUsername}): {linkedComment.body}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {canDeleteInspected && (
              <button
                type="button"
                onClick={async () => {
                  const id = inspectedHighlight.id;
                  setInspectedHighlight(null);
                  await onDeleteHighlight(id);
                }}
                className="inline-flex items-center gap-1 px-2 py-1 text-red-700 hover:bg-red-100 rounded cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Remove
              </button>
            )}
            <button
              type="button"
              onClick={() => setInspectedHighlight(null)}
              className="p-1 text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      <div ref={containerRef} className="flex-1 overflow-y-auto overflow-x-auto p-6 relative min-h-0">
        {loading && (
          <div className="absolute inset-0 flex items-center justify-center bg-slate-50 text-sm text-slate-500">
            Rendering PDF document...
          </div>
        )}
        {error && (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-slate-50">
            <p className="text-sm font-medium text-red-700 mb-1">Could not display PDF</p>
            <p className="text-xs text-slate-600">{error}</p>
          </div>
        )}
        {pdfDoc && !loading && !error && (
          <div className="flex flex-col items-center gap-5 pb-8">
            {Array.from({ length: numPages }, (_, idx) => {
              const pNum = idx + 1;
              return (
                <PdfPageView
                  key={`${paper.id}-p-${pNum}`}
                  pdfDoc={pdfDoc}
                  pageNumber={pNum}
                  scale={scale}
                  pageHighlights={highlightsByPage.get(pNum) || []}
                  activeHighlightId={inspectedHighlight?.id || null}
                  activeSelection={activeSelection}
                  onSelectionCaptured={setActiveSelection}
                  onHighlightClicked={(hl) => setInspectedHighlight(hl)}
                  onSaveHighlight={onCreateHighlight}
                  onPinComment={onPinCommentToSelection}
                  registerPageRef={registerPageRef}
                />
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
