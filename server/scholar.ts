import crypto from 'crypto';
import dns from 'dns/promises';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { INBOX_DIR, resolveInside } from './config.ts';
import { db } from './db.ts';
import { ingestPdfFile, type IngestResult } from './ingest.ts';
import type {
  PaperVisibility,
  ScholarSearchResult,
  UserScholarSettings,
} from '../src/types/folio.ts';

const MAX_REDIRECTS = 6;
const MAX_PDF_BYTES = 50 * 1024 * 1024; // 50 MB
const FETCH_TIMEOUT_MS = 20000;

export class PdfImportBlockedError extends Error {
  public readonly openInBrowserUrl: string;
  public readonly statusCode: number | null;

  constructor(message: string, openInBrowserUrl: string, statusCode: number | null = 403) {
    super(message);
    this.name = 'PdfImportBlockedError';
    this.openInBrowserUrl = openInBrowserUrl;
    this.statusCode = statusCode;
  }
}

function validateOptionalHttpUrl(raw: string, fieldLabel: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`${fieldLabel} must be a valid http:// or https:// URL`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`${fieldLabel} must start with http:// or https://`);
  }
  if (parsed.username || parsed.password) {
    throw new Error(`${fieldLabel} cannot contain embedded credentials`);
  }
  if (!parsed.hostname) {
    throw new Error(`${fieldLabel} must include a valid host name`);
  }
  return trimmed;
}

export function getUserScholarSettings(userId: string): UserScholarSettings {
  const row = db
    .prepare(
      `SELECT institution_name, proxy_prefix, openurl_resolver, updated_at
       FROM user_scholar_settings
       WHERE user_id = ?`
    )
    .get(userId) as
    | {
        institution_name: string;
        proxy_prefix: string;
        openurl_resolver: string;
        updated_at: string;
      }
    | undefined;

  if (!row) {
    return {
      institutionName: '',
      proxyPrefix: '',
      openurlResolver: '',
      updatedAt: null,
    };
  }

  return {
    institutionName: row.institution_name || '',
    proxyPrefix: row.proxy_prefix || '',
    openurlResolver: row.openurl_resolver || '',
    updatedAt: row.updated_at || null,
  };
}

export function saveUserScholarSettings(
  userId: string,
  partial: Partial<UserScholarSettings>
): UserScholarSettings {
  const current = getUserScholarSettings(userId);

  const institutionName =
    partial.institutionName !== undefined
      ? partial.institutionName.trim().slice(0, 120)
      : current.institutionName;

  const proxyPrefix =
    partial.proxyPrefix !== undefined
      ? validateOptionalHttpUrl(partial.proxyPrefix, 'Institutional Proxy URL')
      : current.proxyPrefix;

  const openurlResolver =
    partial.openurlResolver !== undefined
      ? validateOptionalHttpUrl(partial.openurlResolver, 'OpenURL Resolver URL')
      : current.openurlResolver;

  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO user_scholar_settings (user_id, institution_name, proxy_prefix, openurl_resolver, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       institution_name = excluded.institution_name,
       proxy_prefix = excluded.proxy_prefix,
       openurl_resolver = excluded.openurl_resolver,
       updated_at = excluded.updated_at`
  ).run(userId, institutionName, proxyPrefix, openurlResolver, now);

  return {
    institutionName,
    proxyPrefix,
    openurlResolver,
    updatedAt: now,
  };
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let val = 0;
  for (const p of parts) {
    if (!/^\d+$/.test(p)) return null;
    const n = Number(p);
    if (n < 0 || n > 255) return null;
    val = (val << 8) | n;
  }
  return val >>> 0;
}

function isBlockedIpv4(ip: string): boolean {
  const n = ipv4ToInt(ip);
  if (n === null) return true;

  const inRange = (cidrBase: string, maskBits: number) => {
    const base = ipv4ToInt(cidrBase)!;
    const mask = maskBits === 0 ? 0 : (~0 << (32 - maskBits)) >>> 0;
    return (n & mask) === (base & mask);
  };

  return (
    inRange('0.0.0.0', 8) ||
    inRange('10.0.0.0', 8) ||
    inRange('100.64.0.0', 10) ||
    inRange('127.0.0.0', 8) ||
    inRange('169.254.0.0', 16) ||
    inRange('172.16.0.0', 12) ||
    inRange('192.0.0.0', 24) ||
    inRange('192.0.2.0', 24) ||
    inRange('192.168.0.0', 16) ||
    inRange('198.18.0.0', 15) ||
    inRange('198.51.100.0', 24) ||
    inRange('203.0.113.0', 24) ||
    inRange('224.0.0.0', 4) ||
    inRange('240.0.0.0', 4)
  );
}

function isBlockedIp(rawIp: string): boolean {
  const ip = rawIp.split('%')[0].trim().toLowerCase();
  const ver = net.isIP(ip);
  if (ver === 4) {
    return isBlockedIpv4(ip);
  }
  if (ver === 6) {
    if (ip === '::' || ip === '::1') return true;
    if (ip.startsWith('::ffff:')) {
      const mapped = ip.slice(7);
      if (net.isIPv4(mapped)) {
        return isBlockedIpv4(mapped);
      }
      const hexParts = mapped.split(':');
      if (hexParts.length === 2) {
        const hi = parseInt(hexParts[0], 16);
        const lo = parseInt(hexParts[1], 16);
        if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
          const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
          return isBlockedIpv4(ipv4);
        }
      }
      return true;
    }
    if (/^fe[89ab][0-9a-f]:/i.test(ip)) return true;
    if (/^f[cd][0-9a-f]{2}:/i.test(ip)) return true;
    if (ip.startsWith('ff')) return true;
    if (ip.startsWith('2001:db8:')) return true;
    return false;
  }
  return true;
}

async function assertSafeRemoteUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL format');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// URLs are permitted');
  }
  if (parsed.username || parsed.password) {
    throw new Error('URLs with embedded credentials are not allowed');
  }

  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Local and internal network addresses cannot be fetched');
  }

  if (net.isIP(host) !== 0) {
    if (isBlockedIp(host)) {
      throw new Error('Private, loopback, or link-local IP addresses are blocked');
    }
    return parsed;
  }

  let resolved: Array<{ address: string; family: number }>;
  try {
    resolved = await dns.lookup(host, { all: true, verbatim: true });
  } catch {
    throw new Error(`Could not resolve host: ${host}`);
  }
  if (!resolved || resolved.length === 0) {
    throw new Error(`Host resolved to no IP addresses: ${host}`);
  }
  for (const entry of resolved) {
    if (isBlockedIp(entry.address)) {
      throw new Error('Resolved host points to a restricted private or local network');
    }
  }
  return parsed;
}

function normalizeDoi(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
    .trim()
    .toLowerCase();
}

function extractDoiFromString(raw: string): string | null {
  try {
    const u = new URL(raw);
    const wrapped = u.searchParams.get('url') || u.searchParams.get('qurl');
    if (wrapped) {
      const innerDoi = extractDoiFromString(wrapped);
      if (innerDoi) return innerDoi;
    }
  } catch {
    // Ignore non-URL input
  }
  const match = raw.match(/\b(10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+?)(?:\.pdf)?(?:[?#]|$)/i);
  if (!match) return null;
  return match[1].replace(/[.,;)]+$/, '');
}

function normalizeSingleFetchUrl(rawInput: string): string {
  const trimmed = rawInput.trim();
  const arxivAbs = trimmed.match(/^https?:\/\/arxiv\.org\/abs\/([a-z\-./0-9]+?)(?:\?.*)?$/i);
  if (arxivAbs) {
    return `https://arxiv.org/pdf/${arxivAbs[1]}.pdf`;
  }
  const openReviewForum = trimmed.match(
    /^https?:\/\/openreview\.net\/forum\?id=([A-Za-z0-9_-]+)/i
  );
  if (openReviewForum) {
    return `https://openreview.net/pdf?id=${openReviewForum[1]}`;
  }
  return trimmed;
}

function normalizeInputToFetchUrl(rawInput: string): { url: string; doi: string | null } {
  const trimmed = rawInput.trim();
  const doiMatch = trimmed.match(/^(?:doi:\s*)?(10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+)$/i);
  if (doiMatch) {
    const doi = doiMatch[1];
    if (/^10\.48550\/arXiv\.(\d{4}\.\d{4,5}(?:v\d+)?)$/i.test(doi)) {
      const arxivId = doi.replace(/^10\.48550\/arXiv\./i, '');
      return { url: `https://arxiv.org/pdf/${arxivId}.pdf`, doi };
    }
    return { url: `https://doi.org/${doi}`, doi };
  }

  return {
    url: normalizeSingleFetchUrl(trimmed),
    doi: extractDoiFromString(trimmed),
  };
}

/**
 * Higher score = more likely to allow direct server-side PDF fetch without CDN/reCAPTCHA 403 blocks.
 */
function scorePdfCandidateUrl(url: string): number {
  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return -100;
  }

  if (
    host === 'arxiv.org' ||
    host.endsWith('.arxiv.org') ||
    host === 'hal.science' ||
    host.endsWith('.hal.science') ||
    host === 'zenodo.org' ||
    host === 'aclanthology.org' ||
    host === 'openreview.net' ||
    host === 'proceedings.mlr.press' ||
    host === 'papers.nips.cc'
  ) {
    return 100;
  }

  if (
    host.includes('eprints') ||
    host.includes('dspace') ||
    host.includes('repository') ||
    host.includes('openresearch') ||
    host.includes('scholarworks') ||
    host.endsWith('.ac.uk') ||
    host.endsWith('.edu') ||
    host.includes('nerc.ac.uk') ||
    host === 'osf.io' ||
    host === 'biorxiv.org' ||
    host === 'medrxiv.org'
  ) {
    return 80;
  }

  if (
    host.includes('plos.org') ||
    host.includes('mdpi.com') ||
    host.includes('frontiersin.org') ||
    host.includes('biomedcentral.com') ||
    host.includes('hindawi.com')
  ) {
    return 70;
  }

  // Known strict Cloudflare/BunnyCDN/reCAPTCHA/paywall domains (keep as fallback, try open repos first)
  if (
    host.includes('tandfonline.com') ||
    host.includes('academic.oup.com') ||
    host.includes('sciencedirect.com') ||
    host.includes('elsevier.com') ||
    host.includes('wiley.com') ||
    host.includes('link.springer.com') ||
    host.includes('nature.com') ||
    host.includes('scielo.') ||
    host.includes('pmc.ncbi.nlm.nih.gov') ||
    host.includes('europepmc.org') ||
    host.includes('jstor.org') ||
    host.includes('ieeexplore.ieee.org') ||
    host.includes('dl.acm.org') ||
    host.includes('sagepub.com') ||
    host.includes('cambridge.org') ||
    host === 'doi.org' ||
    host === 'dx.doi.org'
  ) {
    return 10;
  }

  return 45;
}

function reconstructOpenAlexAbstract(
  invertedIndex: Record<string, number[]> | null | undefined
): string {
  if (!invertedIndex || typeof invertedIndex !== 'object') return '';
  const positioned: Array<[number, string]> = [];
  for (const [word, positions] of Object.entries(invertedIndex)) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (typeof pos === 'number' && pos >= 0) {
        positioned.push([pos, word]);
      }
    }
  }
  if (positioned.length === 0) return '';
  positioned.sort((a, b) => a[0] - b[0]);
  return positioned
    .map((p) => p[1])
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1600);
}

function stripXmlTags(text: string): string {
  return text
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildGoogleScholarUrl(title: string, authors: string[]): string {
  const firstAuthorLast = authors[0]?.trim().split(/\s+/).slice(-1)[0] || '';
  const query = firstAuthorLast ? `"${title}" ${firstAuthorLast}` : `"${title}"`;
  return `https://scholar.google.com/scholar?q=${encodeURIComponent(query)}`;
}

function deriveArxivPdfUrl(urlOrDoi: string): string | null {
  const mAbs = urlOrDoi.match(/arxiv\.org\/(?:abs|pdf)\/([a-z\-./0-9]+?)(?:\.pdf)?(?:\?.*)?$/i);
  if (mAbs) {
    return `https://arxiv.org/pdf/${mAbs[1]}.pdf`;
  }
  const mDoi = urlOrDoi.match(/10\.48550\/arXiv\.(\d{4}\.\d{4,5}(?:v\d+)?)/i);
  if (mDoi) {
    return `https://arxiv.org/pdf/${mDoi[1]}.pdf`;
  }
  return null;
}

interface OpenAlexLocation {
  landing_page_url?: string | null;
  pdf_url?: string | null;
  is_oa?: boolean;
  source?: { display_name?: string | null } | null;
}

interface OpenAlexWork {
  id?: string;
  doi?: string | null;
  title?: string | null;
  display_name?: string | null;
  publication_year?: number | null;
  cited_by_count?: number | null;
  open_access?: {
    is_oa?: boolean;
    oa_url?: string | null;
  };
  primary_location?: OpenAlexLocation | null;
  best_oa_location?: OpenAlexLocation | null;
  locations?: OpenAlexLocation[];
  authorships?: Array<{
    author?: { display_name?: string | null } | null;
  }>;
  abstract_inverted_index?: Record<string, number[]> | null;
}

interface CrossrefItem {
  DOI?: string;
  title?: string[];
  abstract?: string;
  URL?: string;
  'container-title'?: string[];
  'is-referenced-by-count'?: number;
  issued?: { 'date-parts'?: number[][] };
  published?: { 'date-parts'?: number[][] };
  author?: Array<{ given?: string; family?: string; name?: string }>;
  link?: Array<{ URL?: string; 'content-type'?: string }>;
}

function collectOpenAlexPdfUrls(w: OpenAlexWork, doi: string): string[] {
  const rawSet = new Set<string>();
  const add = (u: string | null | undefined) => {
    if (!u || typeof u !== 'string') return;
    const clean = u.trim();
    if (/^https?:\/\//i.test(clean)) {
      rawSet.add(normalizeSingleFetchUrl(clean));
    }
  };

  for (const loc of w.locations || []) {
    add(loc.pdf_url);
    if (loc.landing_page_url) {
      const arxiv = deriveArxivPdfUrl(loc.landing_page_url);
      if (arxiv) add(arxiv);
    }
  }
  add(w.best_oa_location?.pdf_url);
  add(w.primary_location?.pdf_url);
  if (w.open_access?.oa_url) {
    const oaUrl = w.open_access.oa_url.trim();
    if (/\.pdf(?:$|\?)/i.test(oaUrl) || deriveArxivPdfUrl(oaUrl)) {
      add(deriveArxivPdfUrl(oaUrl) || oaUrl);
    }
  }
  if (doi) {
    const arxiv = deriveArxivPdfUrl(doi);
    if (arxiv) add(arxiv);
  }

  return Array.from(rawSet).sort((a, b) => scorePdfCandidateUrl(b) - scorePdfCandidateUrl(a));
}

async function queryOpenAlex(
  query: string,
  yearFrom: number | null,
  oaOnly: boolean,
  limit: number
): Promise<ScholarSearchResult[]> {
  const qs = new URLSearchParams();
  qs.set('search', query);
  qs.set('per-page', String(limit));
  const filters: string[] = [];
  if (yearFrom && yearFrom >= 1900) {
    filters.push(`publication_year:>${yearFrom - 1}`);
  }
  if (oaOnly) {
    filters.push('is_oa:true');
  }
  if (filters.length > 0) {
    qs.set('filter', filters.join(','));
  }

  const res = await fetch(`https://api.openalex.org/works?${qs.toString()}`, {
    signal: AbortSignal.timeout(10000),
    headers: {
      'User-Agent': 'Folio-Academic-Manager/1.0 (mailto:folio-library@localhost)',
      Accept: 'application/json',
    },
  });
  if (!res.ok) {
    throw new Error(`OpenAlex returned ${res.status}`);
  }

  const json = (await res.json()) as { results?: OpenAlexWork[] };
  const works = json.results || [];
  return works
    .map((w): ScholarSearchResult | null => {
      const title = (w.title || w.display_name || '').trim();
      if (!title) return null;
      const authors = (w.authorships || [])
        .map((a) => (a.author?.display_name || '').trim())
        .filter(Boolean);
      const doi = normalizeDoi(w.doi);
      const landingUrl =
        w.primary_location?.landing_page_url ||
        w.best_oa_location?.landing_page_url ||
        (doi ? `https://doi.org/${doi}` : w.id || '');
      const pdfCandidates = collectOpenAlexPdfUrls(w, doi);
      const pdfUrl = pdfCandidates[0] ?? null;

      return {
        id: w.id || `oa-${crypto.randomUUID()}`,
        title,
        authors,
        year: typeof w.publication_year === 'number' ? w.publication_year : null,
        venue: (w.primary_location?.source?.display_name || '').trim(),
        doi,
        abstract: reconstructOpenAlexAbstract(w.abstract_inverted_index),
        citedByCount: typeof w.cited_by_count === 'number' ? w.cited_by_count : null,
        landingUrl,
        pdfUrl,
        alternatePdfUrls: pdfCandidates.slice(1),
        isOpenAccess: Boolean(w.open_access?.is_oa || pdfUrl),
        source: 'openalex',
        googleScholarUrl: buildGoogleScholarUrl(title, authors),
      };
    })
    .filter((item): item is ScholarSearchResult => item !== null);
}

async function queryCrossref(
  query: string,
  yearFrom: number | null,
  limit: number
): Promise<ScholarSearchResult[]> {
  const qs = new URLSearchParams();
  qs.set('query', query);
  qs.set('rows', String(limit));
  if (yearFrom && yearFrom >= 1900) {
    qs.set('filter', `from-pub-date:${yearFrom}-01-01`);
  }

  const res = await fetch(`https://api.crossref.org/works?${qs.toString()}`, {
    signal: AbortSignal.timeout(10000),
    headers: {
      'User-Agent': 'Folio-Academic-Manager/1.0 (mailto:folio-library@localhost)',
      Accept: 'application/json',
    },
  });
  if (!res.ok) {
    throw new Error(`Crossref returned ${res.status}`);
  }

  const json = (await res.json()) as { message?: { items?: CrossrefItem[] } };
  const items = json.message?.items || [];
  return items
    .map((item): ScholarSearchResult | null => {
      const title = (item.title?.[0] || '').trim();
      if (!title) return null;
      const authors = (item.author || [])
        .map((a) => {
          if (a.name) return a.name.trim();
          return [a.given, a.family].filter(Boolean).join(' ').trim();
        })
        .filter(Boolean);
      const doi = normalizeDoi(item.DOI);
      const yearPart =
        item.issued?.['date-parts']?.[0]?.[0] ??
        item.published?.['date-parts']?.[0]?.[0] ??
        null;
      const landingUrl = item.URL || (doi ? `https://doi.org/${doi}` : '');
      const pdfLinks = (item.link || [])
        .filter(
          (l) =>
            l.URL &&
            (l['content-type'] === 'application/pdf' || /\.pdf(?:$|\?)/i.test(l.URL))
        )
        .map((l) => l.URL!)
        .concat(
          [deriveArxivPdfUrl(landingUrl), deriveArxivPdfUrl(doi)].filter(
            (u): u is string => Boolean(u)
          )
        )
        .sort((a, b) => scorePdfCandidateUrl(b) - scorePdfCandidateUrl(a));

      return {
        id: doi ? `cr-${doi}` : `cr-${crypto.randomUUID()}`,
        title,
        authors,
        year: typeof yearPart === 'number' ? yearPart : null,
        venue: (item['container-title']?.[0] || '').trim(),
        doi,
        abstract: item.abstract ? stripXmlTags(item.abstract).slice(0, 1600) : '',
        citedByCount:
          typeof item['is-referenced-by-count'] === 'number'
            ? item['is-referenced-by-count']
            : null,
        landingUrl,
        pdfUrl: pdfLinks[0] ?? null,
        alternatePdfUrls: pdfLinks.slice(1),
        isOpenAccess: pdfLinks.length > 0,
        source: 'crossref',
        googleScholarUrl: buildGoogleScholarUrl(title, authors),
      };
    })
    .filter((item): item is ScholarSearchResult => item !== null);
}

export async function searchScholarlyPapers(
  query: string,
  options: { yearFrom?: number | null; oaOnly?: boolean; limit?: number } = {}
): Promise<ScholarSearchResult[]> {
  const cleanQuery = query.trim();
  if (!cleanQuery) return [];
  const limit = Math.min(25, Math.max(5, options.limit ?? 15));
  const yearFrom = options.yearFrom ?? null;
  const oaOnly = Boolean(options.oaOnly);

  const [oaSettled, crSettled] = await Promise.allSettled([
    queryOpenAlex(cleanQuery, yearFrom, oaOnly, limit),
    oaOnly ? Promise.resolve([] as ScholarSearchResult[]) : queryCrossref(cleanQuery, yearFrom, limit),
  ]);

  const oaResults = oaSettled.status === 'fulfilled' ? oaSettled.value : [];
  const crResults = crSettled.status === 'fulfilled' ? crSettled.value : [];

  if (oaSettled.status === 'rejected' && crSettled.status === 'rejected') {
    throw new Error('Could not reach scholarly search providers');
  }

  const merged: ScholarSearchResult[] = [];
  const byKey = new Map<string, number>();

  for (const r of [...oaResults, ...crResults]) {
    const key = r.doi
      ? `doi:${r.doi}`
      : `title:${r.title.toLowerCase().replace(/[^a-z0-9]/g, '')}:${r.year ?? ''}`;
    const existingIdx = byKey.get(key);
    if (existingIdx === undefined) {
      if (oaOnly && !r.pdfUrl && !r.isOpenAccess) continue;
      byKey.set(key, merged.length);
      merged.push(r);
    } else {
      const prev = merged[existingIdx];
      const allPdfCandidates = Array.from(
        new Set(
          [
            prev.pdfUrl,
            ...(prev.alternatePdfUrls || []),
            r.pdfUrl,
            ...(r.alternatePdfUrls || []),
          ].filter((u): u is string => Boolean(u))
        )
      ).sort((a, b) => scorePdfCandidateUrl(b) - scorePdfCandidateUrl(a));

      merged[existingIdx] = {
        ...prev,
        abstract: prev.abstract || r.abstract,
        venue: prev.venue || r.venue,
        pdfUrl: allPdfCandidates[0] ?? null,
        alternatePdfUrls: allPdfCandidates.slice(1),
        isOpenAccess: prev.isOpenAccess || r.isOpenAccess,
        citedByCount: prev.citedByCount ?? r.citedByCount,
        authors: prev.authors.length >= r.authors.length ? prev.authors : r.authors,
      };
    }
  }

  return merged.slice(0, limit);
}

class HostCookieJar {
  private readonly store = new Map<string, Map<string, string>>();

  addFromHeaders(headers: Headers, requestHost: string): void {
    const host = requestHost.toLowerCase();
    const rawCookies =
      typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [];
    if (rawCookies.length === 0) return;

    let map = this.store.get(host);
    if (!map) {
      map = new Map<string, string>();
      this.store.set(host, map);
    }

    for (const entry of rawCookies) {
      const pair = entry.split(';')[0];
      const eqIdx = pair.indexOf('=');
      if (eqIdx > 0) {
        const name = pair.slice(0, eqIdx).trim();
        const val = pair.slice(eqIdx + 1).trim();
        if (name) map.set(name, val);
      }
    }
  }

  getHeaderForHost(requestHost: string): string | null {
    const host = requestHost.toLowerCase();
    const map = this.store.get(host);
    if (!map || map.size === 0) return null;
    return Array.from(map.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }
}

async function fetchOnceWithProfile(
  startUrl: string,
  headerProfile: 'browser' | 'academic'
): Promise<{
  ok: boolean;
  status: number;
  finalUrl: string;
  contentType: string;
  buffer: Buffer;
}> {
  const jar = new HostCookieJar();
  let currentUrl = startUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const parsed = await assertSafeRemoteUrl(currentUrl);
    const headers: Record<string, string> =
      headerProfile === 'browser'
        ? {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            Accept:
              'application/pdf,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.9',
            Referer: 'https://scholar.google.com/',
          }
        : {
            'User-Agent': 'Folio-Academic-Manager/1.0',
            Accept: 'application/pdf,*/*;q=0.8',
          };

    const cookieHeader = jar.getHeaderForHost(parsed.hostname);
    if (cookieHeader) {
      headers.Cookie = cookieHeader;
    }

    const res = await fetch(currentUrl, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers,
    });

    jar.addFromHeaders(res.headers, parsed.hostname);

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) {
        throw new Error(`Redirect response (${res.status}) missing location header`);
      }
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        finalUrl: currentUrl,
        contentType: (res.headers.get('content-type') || '').toLowerCase(),
        buffer: Buffer.alloc(0),
      };
    }

    const contentLenHeader = res.headers.get('content-length');
    if (contentLenHeader) {
      const declaredSize = Number(contentLenHeader);
      if (!Number.isNaN(declaredSize) && declaredSize > MAX_PDF_BYTES) {
        throw new Error('Remote PDF exceeds the 50 MB import limit');
      }
    }

    const reader = res.body?.getReader();
    if (!reader) {
      return {
        ok: false,
        status: res.status,
        finalUrl: currentUrl,
        contentType: (res.headers.get('content-type') || '').toLowerCase(),
        buffer: Buffer.alloc(0),
      };
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > MAX_PDF_BYTES) {
          await reader.cancel().catch(() => {});
          throw new Error('Remote file exceeds the 50 MB import limit');
        }
        chunks.push(Buffer.from(value));
      }
    }

    return {
      ok: true,
      status: res.status,
      finalUrl: currentUrl,
      contentType: (res.headers.get('content-type') || '').toLowerCase(),
      buffer: Buffer.concat(chunks),
    };
  }

  throw new Error('Too many redirects while fetching PDF');
}

async function fetchSafeWithManualRedirects(startUrl: string): Promise<{
  ok: boolean;
  status: number;
  finalUrl: string;
  contentType: string;
  buffer: Buffer;
}> {
  const first = await fetchOnceWithProfile(startUrl, 'browser');
  if (first.ok && isPdfBuffer(first.buffer)) {
    return first;
  }
  if (first.status === 403 || first.status === 406) {
    const second = await fetchOnceWithProfile(startUrl, 'academic');
    if (second.ok) {
      return second;
    }
  }
  return first;
}

function isPdfBuffer(buf: Buffer): boolean {
  if (buf.length < 100) return false;
  return buf.subarray(0, 1024).includes(Buffer.from('%PDF-'));
}

async function resolveAllOpenAccessPdfMirrorsForDoi(doi: string): Promise<string[]> {
  const cleanDoi = normalizeDoi(doi);
  if (!cleanDoi) return [];

  const urls = new Set<string>();
  const arxiv = deriveArxivPdfUrl(cleanDoi);
  if (arxiv) urls.add(arxiv);

  const [oaSettled, upwSettled, s2Settled] = await Promise.allSettled([
    fetch(`https://api.openalex.org/works/https://doi.org/${encodeURIComponent(cleanDoi)}`, {
      signal: AbortSignal.timeout(7000),
      headers: {
        'User-Agent': 'Folio-Academic-Manager/1.0 (mailto:folio-library@localhost)',
        Accept: 'application/json',
      },
    }),
    fetch(
      `https://api.unpaywall.org/v2/${encodeURIComponent(cleanDoi)}?email=folio.research.manager@gmail.com`,
      {
        signal: AbortSignal.timeout(7000),
        headers: { Accept: 'application/json' },
      }
    ),
    fetch(
      `https://api.semanticscholar.org/graph/v1/paper/DOI:${encodeURIComponent(cleanDoi)}?fields=openAccessPdf`,
      {
        signal: AbortSignal.timeout(7000),
        headers: { Accept: 'application/json' },
      }
    ),
  ]);

  if (oaSettled.status === 'fulfilled' && oaSettled.value.ok) {
    try {
      const work = (await oaSettled.value.json()) as OpenAlexWork;
      for (const u of collectOpenAlexPdfUrls(work, cleanDoi)) {
        urls.add(u);
      }
    } catch {
      // Ignore parse error
    }
  }

  if (upwSettled.status === 'fulfilled' && upwSettled.value.ok) {
    try {
      const upw = (await upwSettled.value.json()) as {
        best_oa_location?: { url_for_pdf?: string | null } | null;
        oa_locations?: Array<{ url_for_pdf?: string | null }>;
      };
      if (upw.best_oa_location?.url_for_pdf) {
        urls.add(normalizeSingleFetchUrl(upw.best_oa_location.url_for_pdf));
      }
      for (const loc of upw.oa_locations || []) {
        if (loc.url_for_pdf) {
          urls.add(normalizeSingleFetchUrl(loc.url_for_pdf));
        }
      }
    } catch {
      // Ignore parse error
    }
  }

  if (s2Settled.status === 'fulfilled' && s2Settled.value.ok) {
    try {
      const s2 = (await s2Settled.value.json()) as {
        openAccessPdf?: { url?: string | null } | null;
      };
      if (s2.openAccessPdf?.url) {
        urls.add(normalizeSingleFetchUrl(s2.openAccessPdf.url));
      }
    } catch {
      // Ignore parse error
    }
  }

  return Array.from(urls)
    .filter((u) => /^https?:\/\//i.test(u))
    .sort((a, b) => scorePdfCandidateUrl(b) - scorePdfCandidateUrl(a));
}

function extractMetaTagContent(html: string, metaName: string): string | null {
  const re = new RegExp(
    `<meta[^>]+name=["']${metaName}["'][^>]+content=["']([^"']+)["']|<meta[^>]+content=["']([^"']+)["'][^>]+name=["']${metaName}["']`,
    'i'
  );
  const match = html.match(re);
  return (match?.[1] || match?.[2] || '').trim() || null;
}

export async function importPdfFromUrl(
  rawUrl: string,
  ownerId: string,
  visibility: PaperVisibility = 'private',
  options:
    | string
    | { titleHint?: string; doi?: string; alternateUrls?: string[] }
    | undefined = undefined
): Promise<IngestResult> {
  const opts =
    typeof options === 'string' ? { titleHint: options } : options || {};
  const titleHint = opts.titleHint;

  const normalized = normalizeInputToFetchUrl(rawUrl);
  const detectedDoi = normalizeDoi(opts.doi || normalized.doi);

  const candidateQueue: string[] = [];
  const seenCandidates = new Set<string>();
  const enqueue = (u: string | null | undefined) => {
    if (!u || typeof u !== 'string') return;
    const clean = normalizeSingleFetchUrl(u);
    if (!seenCandidates.has(clean)) {
      seenCandidates.add(clean);
      candidateQueue.push(clean);
    }
  };

  // Validate initial input immediately so invalid/SSRF URLs are always rejected before mirror lookup
  await assertSafeRemoteUrl(normalized.url);

  // If a DOI or alternate URLs are present, order unrestricted open repositories before strict publisher CDNs
  const initialPool: string[] = [
    normalized.url,
    ...(Array.isArray(opts.alternateUrls) ? opts.alternateUrls : []),
  ];

  // If the input URL wraps another URL via institutional proxy (?url=...), check if inner target has an OA mirror
  try {
    const parsedInput = new URL(rawUrl.trim());
    const wrappedTarget =
      parsedInput.searchParams.get('url') || parsedInput.searchParams.get('qurl');
    if (wrappedTarget && /^https?:\/\//i.test(wrappedTarget)) {
      initialPool.push(wrappedTarget);
    }
  } catch {
    // Ignore
  }

  if (detectedDoi) {
    const mirrors = await resolveAllOpenAccessPdfMirrorsForDoi(detectedDoi);
    initialPool.push(...mirrors);
  }

  initialPool
    .filter((u) => /^https?:\/\//i.test(u))
    .sort((a, b) => scorePdfCandidateUrl(b) - scorePdfCandidateUrl(a))
    .forEach(enqueue);

  let successFetch: { finalUrl: string; buffer: Buffer } | null = null;
  let lastHttpStatus: number | null = null;
  let sawHtmlChallenge = false;

  const MAX_CANDIDATES = 7;
  let tried = 0;

  while (candidateQueue.length > 0 && tried < MAX_CANDIDATES) {
    const candidateUrl = candidateQueue.shift()!;
    tried++;

    let res: {
      ok: boolean;
      status: number;
      finalUrl: string;
      contentType: string;
      buffer: Buffer;
    };

    try {
      res = await fetchSafeWithManualRedirects(candidateUrl);
    } catch (err) {
      // Preserve explicit SSRF / URL safety rejections on the primary URL
      if (tried === 1 && err instanceof Error && /blocked|permitted|credentials|local|internal/i.test(err.message)) {
        throw err;
      }
      continue;
    }

    if (!res.ok) {
      lastHttpStatus = res.status;
      continue;
    }

    if (isPdfBuffer(res.buffer)) {
      successFetch = { finalUrl: res.finalUrl, buffer: res.buffer };
      break;
    }

    // HTML landing page or challenge returned — check embedded PDF/DOI meta tags
    sawHtmlChallenge = true;
    const htmlPreview = res.buffer.subarray(0, 128 * 1024).toString('utf8');
    const pdfMeta = extractMetaTagContent(htmlPreview, 'citation_pdf_url');
    if (pdfMeta) {
      try {
        enqueue(new URL(pdfMeta, res.finalUrl).toString());
      } catch {
        // Ignore invalid meta URL
      }
    }

    const doiMeta = extractMetaTagContent(htmlPreview, 'citation_doi');
    if (doiMeta && !detectedDoi) {
      const extraMirrors = await resolveAllOpenAccessPdfMirrorsForDoi(doiMeta);
      extraMirrors.forEach(enqueue);
    }
  }

  if (!successFetch) {
    const openUrl = /^https?:\/\//i.test(normalized.url) ? normalized.url : rawUrl.trim();
    if (lastHttpStatus === 403 || lastHttpStatus === 401) {
      throw new PdfImportBlockedError(
        `The publisher blocked automated PDF download (HTTP ${lastHttpStatus}) and no unrestricted open-access mirror was available. Open the PDF in your browser (or via your institution) and upload the downloaded file.`,
        openUrl,
        lastHttpStatus
      );
    }
    if (sawHtmlChallenge) {
      throw new PdfImportBlockedError(
        'The remote link returned a publisher web page, verification challenge, or login wall instead of a direct PDF. Open it in your browser (or via your institution) and upload the downloaded file.',
        openUrl,
        lastHttpStatus
      );
    }
    throw new PdfImportBlockedError(
      lastHttpStatus
        ? `Could not fetch a direct PDF from the remote server (HTTP ${lastHttpStatus}). Try opening it in your browser and uploading the PDF.`
        : 'Could not download a direct PDF from this link. Try opening it in your browser and uploading the PDF.',
      openUrl,
      lastHttpStatus
    );
  }

  const parsedFinal = new URL(successFetch.finalUrl);
  const baseFromPath = path.basename(parsedFinal.pathname || '').replace(/[^a-zA-Z0-9._-]/g, '_');
  const cleanHint = (titleHint || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-\s]/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 80);

  let originalFilename = baseFromPath.toLowerCase().endsWith('.pdf')
    ? baseFromPath
    : cleanHint
      ? `${cleanHint}.pdf`
      : 'scholar_import.pdf';
  if (!originalFilename || originalFilename === '.pdf') {
    originalFilename = 'scholar_import.pdf';
  }

  fs.mkdirSync(INBOX_DIR, { recursive: true });
  const tempName = `.scholar_${Date.now()}_${crypto.randomUUID().slice(0, 8)}.pdf`;
  const tempPath = resolveInside(INBOX_DIR, tempName);

  try {
    fs.writeFileSync(tempPath, successFetch.buffer);
    return await ingestPdfFile(tempPath, originalFilename, ownerId, visibility, true);
  } finally {
    if (fs.existsSync(tempPath)) {
      try {
        fs.unlinkSync(tempPath);
      } catch {
        // Ignore cleanup failure
      }
    }
  }
}
