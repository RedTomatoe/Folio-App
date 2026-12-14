import fs from 'fs';
import { GoogleGenAI, Type } from '@google/genai';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { Author, ExtractionSource, LibrarySettings } from '../src/types/folio.ts';

export interface ExtractedMetadata {
  title: string;
  authors: Author[];
  year: number | null;
  venue: string;
  volume: string;
  issue: string;
  pages: string;
  doi: string;
  abstract: string;
  pageCount: number | null;
  fullTextExcerpt: string;
  extractionSource: ExtractionSource;
  needsReview: boolean;
}

const DOI_REGEX = /\b(10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+)\b/i;

function cleanDoi(raw: string): string {
  return raw.replace(/[.,;)\]]+$/, '').trim();
}

function parseAuthorName(rawName: string): Author | null {
  const cleaned = rawName.replace(/\s+/g, ' ').trim();
  if (!cleaned || cleaned.length < 2) return null;
  if (cleaned.includes(',')) {
    const [last, first] = cleaned.split(',').map((s) => s.trim());
    if (!last) return null;
    return { first: first || '', last };
  }
  const parts = cleaned.split(' ').filter(Boolean);
  if (parts.length === 1) {
    return { first: '', last: parts[0] };
  }
  const last = parts[parts.length - 1];
  const first = parts.slice(0, -1).join(' ');
  return { first, last };
}

function parseAuthorList(raw: string): Author[] {
  if (!raw) return [];
  return raw
    .split(/\s*(?:;| and | & )\s*/i)
    .map(parseAuthorName)
    .filter((a): a is Author => Boolean(a));
}

function parseYearFromPdfDate(rawDate: unknown): number | null {
  if (typeof rawDate !== 'string') return null;
  const match = rawDate.match(/(?:D:)?(19\d{2}|20\d{2})/);
  if (!match) return null;
  const y = Number(match[1]);
  return y >= 1900 && y <= 2100 ? y : null;
}

function parseFilenameFallback(filename: string): {
  title: string;
  authors: Author[];
  year: number | null;
} {
  const base = filename.replace(/\.pdf$/i, '').replace(/[_]+/g, ' ').trim();
  const yearMatch = base.match(/\b(19\d{2}|20\d{2})\b/);
  const year = yearMatch ? Number(yearMatch[1]) : null;
  const parts = base.split(/\s+-\s+/);
  if (parts.length >= 3) {
    return {
      authors: parseAuthorList(parts[0]),
      year: year ?? (Number(parts[1]) || null),
      title: parts.slice(2).join(' - ').trim() || base,
    };
  }
  return {
    authors: [],
    year,
    title: base || 'Untitled Document',
  };
}

function extractAbstractFromText(text: string): string {
  const match = text.match(/\babstract\b[:.\s]*([\s\S]{40,1400}?)(?=\n\s*(?:1\.?\s*introduction|keywords|index terms|ccs concepts|\n\n))/i);
  if (!match) return '';
  return match[1].replace(/\s+/g, ' ').trim();
}

function extractTitleAndAuthorsFromText(text: string): {
  title: string;
  authors: Author[];
  year: number | null;
} {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 2 && !/^arXiv:/i.test(l) && !/^page \d+/i.test(l) && !/^https?:\/\//i.test(l));

  let title = '';
  const authors: Author[] = [];
  if (lines.length > 0) {
    title = lines[0];
    if (lines.length > 1 && lines[1].length < 90 && !/^(abstract|introduction|university|department)/i.test(lines[1]) && lines[0].length < 85 && !/[.!?]$/.test(lines[0])) {
      // Often academic titles wrap across 2 lines
      if (!lines[1].includes(',') || lines[1].split(' ').length > 6) {
        title = `${lines[0]} ${lines[1]}`.trim();
      }
    }
    const candidateAuthorLine = lines.find(
      (l, idx) =>
        idx > 0 &&
        idx <= 4 &&
        l !== title &&
        !title.includes(l) &&
        l.length < 160 &&
        !/^(abstract|keywords|introduction|doi:|published)/i.test(l) &&
        !l.includes('@')
    );
    if (candidateAuthorLine && /,| and | & /i.test(candidateAuthorLine)) {
      authors.push(...parseAuthorList(candidateAuthorLine.replace(/\d+|[*†‡§]/g, '')));
    }
  }

  const yearMatch = text.slice(0, 2500).match(/\b(19[5-9]\d|20[0-3]\d)\b/);
  const year = yearMatch ? Number(yearMatch[1]) : null;

  return { title, authors, year };
}

async function readLocalPdf(filePath: string): Promise<{
  pageCount: number | null;
  infoTitle: string;
  infoAuthor: string;
  infoYear: number | null;
  text: string;
}> {
  const data = new Uint8Array(fs.readFileSync(filePath));
  const loadingTask = pdfjsLib.getDocument({
    data,
    useSystemFonts: true,
    disableFontFace: true,
    verbosity: 0,
  });
  const doc = await loadingTask.promise;
  const pageCount = doc.numPages || null;

  let infoTitle = '';
  let infoAuthor = '';
  let infoYear: number | null = null;
  try {
    const meta = await doc.getMetadata();
    const info = (meta?.info || {}) as Record<string, unknown>;
    if (typeof info.Title === 'string' && info.Title.trim() && !/^(untitled|microsoft word)/i.test(info.Title.trim())) {
      infoTitle = info.Title.trim();
    }
    if (typeof info.Author === 'string' && info.Author.trim()) {
      infoAuthor = info.Author.trim();
    }
    infoYear = parseYearFromPdfDate(info.CreationDate) ?? parseYearFromPdfDate(info.ModDate);
  } catch {
    // Ignore malformed embedded PDF info
  }

  const pagesToRead = Math.min(doc.numPages || 0, 3);
  const pageTexts: string[] = [];
  for (let i = 1; i <= pagesToRead; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    let currentY: number | null = null;
    let line = '';
    const lines: string[] = [];
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const y = Array.isArray(item.transform) ? Math.round(item.transform[5]) : null;
      if (currentY !== null && y !== null && Math.abs(y - currentY) > 4) {
        if (line.trim()) lines.push(line.trim());
        line = item.str;
      } else {
        line += (line && item.str ? ' ' : '') + item.str;
      }
      currentY = y;
    }
    if (line.trim()) lines.push(line.trim());
    pageTexts.push(lines.join('\n'));
  }

  await loadingTask.destroy();

  return {
    pageCount,
    infoTitle,
    infoAuthor,
    infoYear,
    text: pageTexts.join('\n\n'),
  };
}

interface CrossrefWork {
  DOI?: string;
  title?: string[];
  author?: Array<{ given?: string; family?: string; name?: string }>;
  'container-title'?: string[];
  volume?: string;
  issue?: string;
  page?: string;
  abstract?: string;
  published?: { 'date-parts'?: number[][] };
  'published-print'?: { 'date-parts'?: number[][] };
  'published-online'?: { 'date-parts'?: number[][] };
  issued?: { 'date-parts'?: number[][] };
}

function mapCrossrefWork(work: CrossrefWork, fallbackYear: number | null): Partial<ExtractedMetadata> | null {
  const title = Array.isArray(work.title) && work.title[0] ? work.title[0].replace(/\s+/g, ' ').trim() : '';
  if (!title) return null;

  const authors: Author[] = Array.isArray(work.author)
    ? work.author
        .map((a) => {
          if (a.family) return { first: (a.given || '').trim(), last: a.family.trim() };
          if (a.name) return parseAuthorName(a.name);
          return null;
        })
        .filter((a): a is Author => Boolean(a))
    : [];

  const dateParts =
    work.published?.['date-parts']?.[0] ||
    work['published-print']?.['date-parts']?.[0] ||
    work['published-online']?.['date-parts']?.[0] ||
    work.issued?.['date-parts']?.[0];
  const year = dateParts && typeof dateParts[0] === 'number' ? dateParts[0] : fallbackYear;

  const venue = Array.isArray(work['container-title']) && work['container-title'][0]
    ? work['container-title'][0].trim()
    : '';
  const abstract = typeof work.abstract === 'string'
    ? work.abstract.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
    : '';

  return {
    title,
    authors,
    year,
    venue,
    volume: work.volume || '',
    issue: work.issue || '',
    pages: work.page || '',
    doi: work.DOI || '',
    abstract,
  };
}

function tokenOverlap(a: string, b: string): number {
  const tok = (s: string) =>
    new Set(
      s
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length > 2)
    );
  const setA = tok(a);
  const setB = tok(b);
  if (setA.size === 0 || setB.size === 0) return 0;
  let shared = 0;
  for (const w of setA) {
    if (setB.has(w)) shared++;
  }
  return shared / Math.max(setA.size, setB.size);
}

async function lookupCrossrefByDoi(doi: string): Promise<Partial<ExtractedMetadata> | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6500);
  try {
    const res = await fetch(`https://api.crossref.org/works/${encodeURIComponent(doi)}`, {
      headers: {
        'User-Agent': 'FolioAcademicOrganizer/1.0 (mailto:support@folio.local)',
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { message?: CrossrefWork };
    if (!json.message) return null;
    return mapCrossrefWork(json.message, null);
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function lookupCrossrefByQuery(titleQuery: string): Promise<Partial<ExtractedMetadata> | null> {
  if (!titleQuery || titleQuery.length < 12) return null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6500);
  try {
    const res = await fetch(
      `https://api.crossref.org/works?query.bibliographic=${encodeURIComponent(titleQuery.slice(0, 220))}&rows=3`,
      {
        headers: {
          'User-Agent': 'FolioAcademicOrganizer/1.0 (mailto:support@folio.local)',
          Accept: 'application/json',
        },
        signal: controller.signal,
      }
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { message?: { items?: CrossrefWork[] } };
    const items = json.message?.items || [];
    for (const item of items) {
      const mapped = mapCrossrefWork(item, null);
      if (mapped?.title && tokenOverlap(titleQuery, mapped.title) >= 0.6) {
        return mapped;
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function extractWithGemini(
  pdfText: string,
  originalFilename: string,
  apiKey?: string | null
): Promise<Partial<ExtractedMetadata>> {
  const cleanKey = (apiKey || '').trim();
  if (!cleanKey) {
    throw new Error('Personal Gemini API key is not configured in Settings');
  }

  const ai = new GoogleGenAI({
    apiKey: cleanKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const prompt = `Extract bibliographic metadata from this academic PDF excerpt and filename.
Original filename: ${originalFilename}

PDF Excerpt:
${pdfText.slice(0, 9000)}

Return accurate authors (split into first and last names), publication year, paper title, venue/journal/conference, volume, issue, pages, DOI, and a concise abstract if present.`;

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      systemInstruction:
        'You are a scholarly bibliographic metadata extractor. Only return facts supported by the provided PDF text. Leave unknown string fields empty.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          authors: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                first: { type: Type.STRING },
                last: { type: Type.STRING },
              },
              required: ['first', 'last'],
            },
          },
          year: { type: Type.INTEGER },
          venue: { type: Type.STRING },
          volume: { type: Type.STRING },
          issue: { type: Type.STRING },
          pages: { type: Type.STRING },
          doi: { type: Type.STRING },
          abstract: { type: Type.STRING },
        },
        required: ['title', 'authors'],
      },
    },
  });

  const raw = (response.text || '{}').trim();
  const parsed = JSON.parse(raw) as {
    title?: string;
    authors?: Array<{ first?: string; last?: string }>;
    year?: number;
    venue?: string;
    volume?: string;
    issue?: string;
    pages?: string;
    doi?: string;
    abstract?: string;
  };

  return {
    title: parsed.title?.trim() || '',
    authors: Array.isArray(parsed.authors)
      ? parsed.authors
          .map((a) => ({ first: (a.first || '').trim(), last: (a.last || '').trim() }))
          .filter((a) => a.last || a.first)
      : [],
    year: typeof parsed.year === 'number' && parsed.year >= 1900 && parsed.year <= 2100 ? parsed.year : null,
    venue: parsed.venue?.trim() || '',
    volume: parsed.volume?.trim() || '',
    issue: parsed.issue?.trim() || '',
    pages: parsed.pages?.trim() || '',
    doi: parsed.doi ? cleanDoi(parsed.doi) : '',
    abstract: parsed.abstract?.trim() || '',
  };
}

export async function extractMetadataFromPdf(
  filePath: string,
  originalFilename: string,
  settings: LibrarySettings,
  options?: {
    forceMode?: 'primary' | 'gemini';
    geminiApiKey?: string | null;
  }
): Promise<ExtractedMetadata> {
  const forceMode = options?.forceMode;
  const geminiApiKey = (options?.geminiApiKey || '').trim();
  let pageCount: number | null = null;
  let infoTitle = '';
  let infoAuthor = '';
  let infoYear: number | null = null;
  let text = '';

  try {
    const local = await readLocalPdf(filePath);
    pageCount = local.pageCount;
    infoTitle = local.infoTitle;
    infoAuthor = local.infoAuthor;
    infoYear = local.infoYear;
    text = local.text;
  } catch {
    // Fall back to filename heuristics if PDF text stream fails
  }

  const fileFallback = parseFilenameFallback(originalFilename);
  const textParsed = extractTitleAndAuthorsFromText(text);
  const doiMatch = text.match(DOI_REGEX);
  const foundDoi = doiMatch ? cleanDoi(doiMatch[1]) : '';

  let title = infoTitle || textParsed.title || fileFallback.title;
  let authors =
    parseAuthorList(infoAuthor).length > 0
      ? parseAuthorList(infoAuthor)
      : textParsed.authors.length > 0
        ? textParsed.authors
        : fileFallback.authors;
  let year = textParsed.year ?? infoYear ?? fileFallback.year;
  let venue = '';
  let volume = '';
  let issue = '';
  let pages = '';
  let doi = foundDoi;
  let abstract = extractAbstractFromText(text);
  let extractionSource: ExtractionSource = 'local';

  // Primary external enrichment: Crossref DOI or title match
  if (settings.enableCrossref && forceMode !== 'gemini') {
    let crossref: Partial<ExtractedMetadata> | null = null;
    if (foundDoi) {
      crossref = await lookupCrossrefByDoi(foundDoi);
    }
    if (!crossref && (infoTitle || textParsed.title)) {
      crossref = await lookupCrossrefByQuery(infoTitle || textParsed.title);
    }
    if (crossref) {
      if (crossref.title) title = crossref.title;
      if (crossref.authors && crossref.authors.length > 0) authors = crossref.authors;
      if (crossref.year) year = crossref.year;
      if (crossref.venue) venue = crossref.venue;
      if (crossref.volume) volume = crossref.volume;
      if (crossref.issue) issue = crossref.issue;
      if (crossref.pages) pages = crossref.pages;
      if (crossref.doi) doi = crossref.doi;
      if (crossref.abstract) abstract = crossref.abstract;
      extractionSource = 'crossref';
    }
  }

  const missingCoreFields = !title || title === 'Untitled Document' || authors.length === 0 || !year;

  // Optional Gemini AI fallback (or explicit AI re-extraction) using the user's personal API key
  if (
    geminiApiKey &&
    (forceMode === 'gemini' || (settings.enableGeminiFallback && missingCoreFields && text.trim().length > 40))
  ) {
    try {
      const aiData = await extractWithGemini(
        text || originalFilename,
        originalFilename,
        geminiApiKey
      );
      if (aiData.title) title = aiData.title;
      if (aiData.authors && aiData.authors.length > 0) authors = aiData.authors;
      if (aiData.year) year = aiData.year;
      if (aiData.venue) venue = aiData.venue;
      if (aiData.volume) volume = aiData.volume;
      if (aiData.issue) issue = aiData.issue;
      if (aiData.pages) pages = aiData.pages;
      if (aiData.doi) doi = aiData.doi;
      if (aiData.abstract) abstract = aiData.abstract;
      extractionSource = 'gemini';
    } catch (err) {
      if (forceMode === 'gemini') {
        throw err;
      }
      // Keep local/Crossref result when optional AI extraction fails
    }
  }

  const needsReview = !title || title === 'Untitled Document' || authors.length === 0 || !year;

  return {
    title: title || 'Untitled Document',
    authors,
    year,
    venue,
    volume,
    issue,
    pages,
    doi,
    abstract,
    pageCount,
    fullTextExcerpt: text.slice(0, 6000),
    extractionSource,
    needsReview,
  };
}
