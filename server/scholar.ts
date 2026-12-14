import crypto from 'crypto';
import type { ScholarSearchResult } from '../src/types/folio.ts';

function normalizeDoi(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\/(dx\.)?doi\.org\//i, '')
    .replace(/\s+/g, '');
}

function normalizeCandidatePdfUrl(raw: string | null | undefined, allowArxivAbs = false): string {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    if (allowArxivAbs && /(^|\.)arxiv\.org$/i.test(parsed.hostname)) {
      const absMatch = parsed.pathname.match(/^\/abs\/([^/]+?)(?:\.pdf)?$/i);
      if (absMatch) {
        return `https://arxiv.org/pdf/${absMatch[1]}.pdf`;
      }
    }
    return parsed.toString();
  } catch {
    return '';
  }
}

function dedupeUrls(urls: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of urls) {
    const clean = typeof raw === 'string' ? raw.trim() : '';
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

function buildGoogleScholarUrl(title: string, authors: string[], year: number | null): string {
  const firstAuthor = authors[0]?.split(/\s+/).pop() || '';
  const queryParts = [title, firstAuthor, year ? String(year) : ''].filter(Boolean);
  return `https://scholar.google.com/scholar?q=${encodeURIComponent(queryParts.join(' '))}`;
}

function reconstructAbstractFromInvertedIndex(
  idx: Record<string, number[]> | null | undefined
): string {
  if (!idx || typeof idx !== 'object') return '';
  const words: string[] = [];
  for (const [token, positions] of Object.entries(idx)) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (typeof pos === 'number' && pos >= 0 && pos < 1200) {
        words[pos] = token;
      }
    }
  }
  return words.filter(Boolean).join(' ').slice(0, 1500);
}

function stripHtmlTags(str: string): string {
  return str.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

interface OpenAlexWork {
  id: string;
  doi?: string | null;
  title?: string | null;
  publication_year?: number | null;
  cited_by_count?: number | null;
  authorships?: Array<{ author?: { display_name?: string } }>;
  primary_location?: {
    landing_page_url?: string | null;
    pdf_url?: string | null;
    source?: { display_name?: string | null } | null;
  } | null;
  best_oa_location?: {
    landing_page_url?: string | null;
    pdf_url?: string | null;
  } | null;
  open_access?: {
    is_oa?: boolean;
    oa_url?: string | null;
  } | null;
  biblio?: {
    volume?: string | null;
    issue?: string | null;
    first_page?: string | null;
    last_page?: string | null;
  } | null;
  abstract_inverted_index?: Record<string, number[]> | null;
}

async function queryOpenAlex(
  query: string,
  yearFrom?: number | null,
  oaOnly?: boolean,
  limit = 15
): Promise<ScholarSearchResult[]> {
  const params = new URLSearchParams({
    search: query,
    'per-page': String(limit),
    mailto: 'folio-library@example.org',
  });
  const filters: string[] = [];
  if (yearFrom && yearFrom > 1900) {
    filters.push(`publication_year:>=${yearFrom}`);
  }
  if (oaOnly) {
    filters.push('is_oa:true');
  }
  if (filters.length > 0) {
    params.set('filter', filters.join(','));
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const resp = await fetch(`https://api.openalex.org/works?${params.toString()}`, {
      signal: controller.signal,
      headers: { Accept: 'application/json', 'User-Agent': 'FolioAcademicLibrary/1.0' },
    });
    if (!resp.ok) return [];
    const data = (await resp.json()) as { results?: OpenAlexWork[] };
    const works = data.results || [];

    return works
      .filter((w) => Boolean(w.title))
      .map((w): ScholarSearchResult => {
        const doi = w.doi ? normalizeDoi(w.doi) : '';
        const authors = (w.authorships || [])
          .map((a) => a.author?.display_name || '')
          .filter(Boolean);
        const year = typeof w.publication_year === 'number' ? w.publication_year : null;
        const venue = w.primary_location?.source?.display_name || '';
        const volume = w.biblio?.volume || '';
        const issue = w.biblio?.issue || '';
        const pages =
          w.biblio?.first_page && w.biblio?.last_page
            ? `${w.biblio.first_page}-${w.biblio.last_page}`
            : w.biblio?.first_page || '';

        const landingUrl =
          w.primary_location?.landing_page_url ||
          w.best_oa_location?.landing_page_url ||
          (doi ? `https://doi.org/${doi}` : '') ||
          w.id;

        const oaUrl = w.open_access?.oa_url || '';
        const looksLikePdfOrArxiv =
          /\.pdf(\?|#|$)|\/pdf\b|arxiv\.org\/(abs|pdf)\//i.test(oaUrl);
        const pdfCandidates = dedupeUrls([
          normalizeCandidatePdfUrl(w.best_oa_location?.pdf_url, true),
          normalizeCandidatePdfUrl(w.primary_location?.pdf_url, true),
          looksLikePdfOrArxiv ? normalizeCandidatePdfUrl(oaUrl, true) : '',
        ]);

        const title = stripHtmlTags(w.title || 'Untitled');
        return {
          id: `oa:${w.id}`,
          title,
          authors,
          year,
          venue,
          volume,
          issue,
          pages,
          doi,
          abstract: reconstructAbstractFromInvertedIndex(w.abstract_inverted_index),
          citedByCount: typeof w.cited_by_count === 'number' ? w.cited_by_count : 0,
          landingUrl,
          pdfUrl: pdfCandidates[0] || '',
          alternatePdfUrls: pdfCandidates.slice(1),
          isOpenAccess: Boolean(w.open_access?.is_oa) || pdfCandidates.length > 0,
          source: 'openalex',
          googleScholarUrl: buildGoogleScholarUrl(title, authors, year),
        };
      });
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

interface CrossrefItem {
  DOI?: string;
  title?: string[];
  author?: Array<{ given?: string; family?: string; name?: string }>;
  'container-title'?: string[];
  volume?: string;
  issue?: string;
  page?: string;
  abstract?: string;
  URL?: string;
  'is-referenced-by-count'?: number;
  issued?: { 'date-parts'?: number[][] };
  link?: Array<{ URL?: string; 'content-type'?: string; 'intended-application'?: string }>;
}

async function queryCrossref(
  query: string,
  yearFrom?: number | null,
  limit = 10
): Promise<ScholarSearchResult[]> {
  const params = new URLSearchParams({
    query,
    rows: String(limit),
    mailto: 'folio-library@example.org',
  });
  if (yearFrom && yearFrom > 1900) {
    params.set('filter', `from-pub-date:${yearFrom}`);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const resp = await fetch(`https://api.crossref.org/works?${params.toString()}`, {
      signal: controller.signal,
      headers: { Accept: 'application/json', 'User-Agent': 'FolioAcademicLibrary/1.0' },
    });
    if (!resp.ok) return [];
    const data = (await resp.json()) as { message?: { items?: CrossrefItem[] } };
    const items = data.message?.items || [];

    return items
      .filter((item) => Boolean(item.title?.[0]))
      .map((item): ScholarSearchResult => {
        const doi = item.DOI ? normalizeDoi(item.DOI) : '';
        const title = stripHtmlTags(item.title?.[0] || 'Untitled');
        const authors = (item.author || [])
          .map((a) => {
            if (a.given && a.family) return `${a.given} ${a.family}`.trim();
            return (a.family || a.name || a.given || '').trim();
          })
          .filter(Boolean);
        const year = item.issued?.['date-parts']?.[0]?.[0] ?? null;
        const venue = item['container-title']?.[0] || '';

        const pdfCandidates = dedupeUrls(
          (item.link || [])
            .filter(
              (l) =>
                (l['content-type'] || '').toLowerCase().includes('pdf') ||
                /\.pdf(\?|#|$)/i.test(l.URL || '')
            )
            .map((l) => normalizeCandidatePdfUrl(l.URL, true))
        );

        return {
          id: `cr:${doi || crypto.randomUUID()}`,
          title,
          authors,
          year: typeof year === 'number' ? year : null,
          venue,
          volume: item.volume || '',
          issue: item.issue || '',
          pages: item.page || '',
          doi,
          abstract: item.abstract ? stripHtmlTags(item.abstract).slice(0, 1500) : '',
          citedByCount:
            typeof item['is-referenced-by-count'] === 'number'
              ? item['is-referenced-by-count']
              : 0,
          landingUrl: item.URL || (doi ? `https://doi.org/${doi}` : ''),
          pdfUrl: pdfCandidates[0] || '',
          alternatePdfUrls: pdfCandidates.slice(1),
          isOpenAccess: pdfCandidates.length > 0,
          source: 'crossref',
          googleScholarUrl: buildGoogleScholarUrl(
            title,
            authors,
            typeof year === 'number' ? year : null
          ),
        };
      });
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function searchScholarlyPapers(
  query: string,
  options: { yearFrom?: number | null; oaOnly?: boolean; limit?: number } = {}
): Promise<ScholarSearchResult[]> {
  const cleanQuery = query.trim();
  if (!cleanQuery) return [];
  const limit = Math.min(25, Math.max(5, options.limit || 18));

  const [oaResults, crResults] = await Promise.all([
    queryOpenAlex(cleanQuery, options.yearFrom, options.oaOnly, limit),
    options.oaOnly ? Promise.resolve([]) : queryCrossref(cleanQuery, options.yearFrom, 10),
  ]);

  const byKey = new Map<string, ScholarSearchResult>();
  const makeKey = (item: ScholarSearchResult): string => {
    if (item.doi) return `doi:${item.doi.toLowerCase()}`;
    return `title:${item.title.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 64)}:${item.year ?? ''}`;
  };

  for (const item of [...oaResults, ...crResults]) {
    const key = makeKey(item);
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, item);
      continue;
    }

    const mergedPdfCandidates = dedupeUrls([
      existing.pdfUrl,
      ...existing.alternatePdfUrls,
      item.pdfUrl,
      ...item.alternatePdfUrls,
    ]);

    byKey.set(key, {
      ...existing,
      volume: existing.volume || item.volume,
      issue: existing.issue || item.issue,
      pages: existing.pages || item.pages,
      abstract: existing.abstract || item.abstract,
      venue: existing.venue || item.venue,
      doi: existing.doi || item.doi,
      citedByCount: Math.max(existing.citedByCount, item.citedByCount),
      landingUrl: existing.landingUrl || item.landingUrl,
      pdfUrl: mergedPdfCandidates[0] || '',
      alternatePdfUrls: mergedPdfCandidates.slice(1),
      isOpenAccess: existing.isOpenAccess || item.isOpenAccess || mergedPdfCandidates.length > 0,
    });
  }

  let results = Array.from(byKey.values());
  if (options.oaOnly) {
    results = results.filter((r) => r.isOpenAccess);
  }
  return results.slice(0, limit);
}
