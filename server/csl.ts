import { createRequire } from 'module';
import { XMLParser } from 'fast-xml-parser';
import type { CitationSource, ZoteroStyleCatalogEntry } from '../src/types/folio.ts';

const require = createRequire(import.meta.url);
// eslint-disable-next-line @typescript-eslint/no-require-imports
const CSL = require('citeproc') as {
  Engine: new (
    sys: {
      retrieveLocale: (lang: string) => string;
      retrieveItem: (id: string) => Record<string, unknown>;
    },
    style: string,
    lang?: string
  ) => {
    updateItems: (ids: string[]) => void;
    makeBibliography: () => [{ entry_ids?: string[][] }, string[]] | false;
  };
};

const ZOTERO_STYLES_INDEX_URL = 'https://www.zotero.org/styles-files/styles.json';
const ZOTERO_STYLE_BASE = 'https://www.zotero.org/styles/';
const MAX_CSL_BYTES = 512 * 1024;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;

interface RawZoteroStyleItem {
  name?: string;
  id?: string;
  title?: string;
  href?: string;
  updated?: string;
  categories?: string[];
  fields?: string[];
  dependent?: number | boolean;
}

let cachedCatalog: { fetchedAt: number; entries: ZoteroStyleCatalogEntry[] } | null = null;

// Bundled standard CSL en-US locale so citeproc renders cleanly offline inside Docker.
const CSL_EN_US_LOCALE_XML = `<?xml version="1.0" encoding="utf-8"?>
<locale xmlns="http://purl.org/net/xbiblio/csl" version="1.0" xml:lang="en-US">
  <info>
    <updated>2024-01-01T00:00:00+00:00</updated>
  </info>
  <style-options punctuation-in-quote="true"/>
  <date form="text">
    <date-part name="month" suffix=" "/>
    <date-part name="day" suffix=", "/>
    <date-part name="year"/>
  </date>
  <date form="numeric">
    <date-part name="month" form="numeric-leading-zeros" suffix="/"/>
    <date-part name="day" form="numeric-leading-zeros" suffix="/"/>
    <date-part name="year"/>
  </date>
  <terms>
    <term name="accessed">accessed</term>
    <term name="and">and</term>
    <term name="and others">and others</term>
    <term name="anonymous">anonymous</term>
    <term name="anonymous" form="short">anon.</term>
    <term name="at">at</term>
    <term name="available at">available at</term>
    <term name="by">by</term>
    <term name="circa">circa</term>
    <term name="circa" form="short">c.</term>
    <term name="cited">cited</term>
    <term name="edition">
      <single>edition</single>
      <multiple>editions</multiple>
    </term>
    <term name="edition" form="short">ed.</term>
    <term name="et-al">et al.</term>
    <term name="forthcoming">forthcoming</term>
    <term name="from">from</term>
    <term name="ibid">ibid.</term>
    <term name="in">in</term>
    <term name="in press">in press</term>
    <term name="internet">internet</term>
    <term name="no date">no date</term>
    <term name="no date" form="short">n.d.</term>
    <term name="number">
      <single>number</single>
      <multiple>numbers</multiple>
    </term>
    <term name="number" form="short">no.</term>
    <term name="online">online</term>
    <term name="page">
      <single>page</single>
      <multiple>pages</multiple>
    </term>
    <term name="page" form="short">
      <single>p.</single>
      <multiple>pp.</multiple>
    </term>
    <term name="retrieved">retrieved</term>
    <term name="volume">
      <single>volume</single>
      <multiple>volumes</multiple>
    </term>
    <term name="volume" form="short">vol.</term>
    <term name="issue">
      <single>issue</single>
      <multiple>issues</multiple>
    </term>
    <term name="issue" form="short">no.</term>
    <term name="editor">
      <single>editor</single>
      <multiple>editors</multiple>
    </term>
    <term name="editor" form="short">
      <single>ed.</single>
      <multiple>eds.</multiple>
    </term>
    <term name="month-01">January</term>
    <term name="month-02">February</term>
    <term name="month-03">March</term>
    <term name="month-04">April</term>
    <term name="month-05">May</term>
    <term name="month-06">June</term>
    <term name="month-07">July</term>
    <term name="month-08">August</term>
    <term name="month-09">September</term>
    <term name="month-10">October</term>
    <term name="month-11">November</term>
    <term name="month-12">December</term>
    <term name="month-01" form="short">Jan.</term>
    <term name="month-02" form="short">Feb.</term>
    <term name="month-03" form="short">Mar.</term>
    <term name="month-04" form="short">Apr.</term>
    <term name="month-05" form="short">May</term>
    <term name="month-06" form="short">Jun.</term>
    <term name="month-07" form="short">Jul.</term>
    <term name="month-08" form="short">Aug.</term>
    <term name="month-09" form="short">Sep.</term>
    <term name="month-10" form="short">Oct.</term>
    <term name="month-11" form="short">Nov.</term>
    <term name="month-12" form="short">Dec.</term>
    <term name="open-quote">“</term>
    <term name="close-quote">”</term>
    <term name="open-inner-quote">‘</term>
    <term name="close-inner-quote">’</term>
  </terms>
</locale>`;

function normalizeZoteroSlug(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\/(?:www\.)?zotero\.org\/styles\//i, '')
    .replace(/\.csl$/i, '')
    .replace(/[^a-zA-Z0-9._-]/g, '');
}

export async function searchZoteroStyles(query: string, limit = 30): Promise<ZoteroStyleCatalogEntry[]> {
  if (!cachedCatalog || Date.now() - cachedCatalog.fetchedAt > CACHE_TTL_MS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const res = await fetch(ZOTERO_STYLES_INDEX_URL, {
        headers: {
          'User-Agent': 'FolioAcademicOrganizer/1.0',
          Accept: 'application/json',
        },
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`Zotero style repository returned HTTP ${res.status}`);
      }
      const raw = (await res.json()) as RawZoteroStyleItem[];
      const entries: ZoteroStyleCatalogEntry[] = [];
      for (const item of Array.isArray(raw) ? raw : []) {
        const title = typeof item.title === 'string' ? item.title.trim() : '';
        const rawSlug =
          (typeof item.name === 'string' && item.name) ||
          (typeof item.id === 'string' && item.id) ||
          (typeof item.href === 'string' ? normalizeZoteroSlug(item.href) : '');
        const id = normalizeZoteroSlug(rawSlug);
        if (!id || !title) continue;
        entries.push({
          id,
          title,
          styleUrl: `${ZOTERO_STYLE_BASE}${encodeURIComponent(id)}`,
          updatedAt: typeof item.updated === 'string' ? item.updated : undefined,
          categories: Array.isArray(item.categories) ? item.categories : undefined,
          fields: Array.isArray(item.fields) ? item.fields : undefined,
          dependent: Boolean(item.dependent),
        });
      }
      cachedCatalog = { fetchedAt: Date.now(), entries };
    } finally {
      clearTimeout(timer);
    }
  }

  const all = cachedCatalog?.entries || [];
  const q = query.trim().toLowerCase();
  if (!q) {
    // Return popular independent styles first when no search term is supplied
    return all.filter((e) => !e.dependent).slice(0, limit);
  }

  const tokens = q.split(/\s+/).filter(Boolean);
  const scored: Array<{ score: number; entry: ZoteroStyleCatalogEntry }> = [];
  for (const entry of all) {
    const haystack = `${entry.title} ${entry.id} ${(entry.fields || []).join(' ')}`.toLowerCase();
    if (!tokens.every((t) => haystack.includes(t))) continue;
    let score = 0;
    const titleLower = entry.title.toLowerCase();
    const idLower = entry.id.toLowerCase();
    if (titleLower === q || idLower === q) score += 100;
    else if (titleLower.startsWith(q) || idLower.startsWith(q)) score += 50;
    if (!entry.dependent) score += 15;
    scored.push({ score, entry });
  }
  scored.sort((a, b) => b.score - a.score || a.entry.title.localeCompare(b.entry.title));
  return scored.slice(0, limit).map((s) => s.entry);
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  trimValues: true,
});

function extractXmlText(val: unknown): string {
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number') return String(val);
  if (val && typeof val === 'object') {
    const rec = val as Record<string, unknown>;
    if (typeof rec['#text'] === 'string') return rec['#text'].trim();
  }
  return '';
}

export function validateAndInspectCslXml(
  cslXml: string,
  fallbackTitle = ''
): { title: string; summary: string; dependentParentUrl: string | null } {
  const trimmed = cslXml.trim();
  if (!trimmed || Buffer.byteLength(trimmed, 'utf8') > MAX_CSL_BYTES) {
    throw new Error('CSL file is empty or exceeds the 512 KB size limit');
  }
  if (!trimmed.includes('<style') || !trimmed.includes('xbiblio/csl')) {
    throw new Error('Invalid CSL XML: missing <style> CSL namespace declaration');
  }

  const parsed = xmlParser.parse(trimmed) as { style?: Record<string, unknown> };
  const styleNode = parsed?.style;
  if (!styleNode || typeof styleNode !== 'object') {
    throw new Error('Invalid CSL XML structure');
  }

  const info = (styleNode.info || {}) as Record<string, unknown>;
  const title = extractXmlText(info.title) || fallbackTitle || 'Imported CSL Style';
  const summary = extractXmlText(info.summary) || '';

  let dependentParentUrl: string | null = null;
  const links = Array.isArray(info.link) ? info.link : info.link ? [info.link] : [];
  for (const link of links) {
    if (!link || typeof link !== 'object') continue;
    const rec = link as Record<string, unknown>;
    if (rec['@_rel'] === 'independent-parent' && typeof rec['@_href'] === 'string') {
      dependentParentUrl = rec['@_href'].trim();
      break;
    }
  }

  return { title, summary, dependentParentUrl };
}

async function fetchTextWithCap(url: string): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'FolioAcademicOrganizer/1.0',
        Accept: 'application/vnd.citationstyles.style+xml, application/xml, text/xml',
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Failed to fetch CSL style from Zotero (HTTP ${res.status})`);
    }
    const text = await res.text();
    if (Buffer.byteLength(text, 'utf8') > MAX_CSL_BYTES) {
      throw new Error('Downloaded CSL file exceeds 512 KB size limit');
    }
    return text;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchZoteroCslStyle(
  styleId: string,
  preferredTitle = ''
): Promise<{ styleId: string; title: string; summary: string; cslXml: string }> {
  const cleanId = normalizeZoteroSlug(styleId);
  if (!cleanId || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}$/.test(cleanId)) {
    throw new Error('Invalid Zotero style identifier');
  }

  const rawXml = await fetchTextWithCap(`${ZOTERO_STYLE_BASE}${encodeURIComponent(cleanId)}`);
  const inspected = validateAndInspectCslXml(rawXml, preferredTitle || cleanId);

  let executableXml = rawXml;
  let finalSummary = inspected.summary;

  if (inspected.dependentParentUrl) {
    const parentUrl = inspected.dependentParentUrl;
    if (!/^https?:\/\/(?:www\.)?zotero\.org\/styles\/[a-zA-Z0-9._-]+$/i.test(parentUrl)) {
      throw new Error('Dependent CSL style points outside the Zotero styles repository');
    }
    executableXml = await fetchTextWithCap(parentUrl.replace(/^http:\/\//i, 'https://'));
    const parentInfo = validateAndInspectCslXml(executableXml, inspected.title);
    if (!finalSummary) finalSummary = parentInfo.summary;
  }

  // Verify citeproc compiles cleanly on a sample item
  formatCitationsWithCsl(executableXml, [
    {
      title: 'Verification Sample Article',
      authors: [{ first: 'Ada', last: 'Lovelace' }],
      year: 2024,
      venue: 'Journal of Computing',
      volume: '12',
      issue: '3',
      pages: '10-20',
      doi: '10.1000/test',
    },
  ]);

  return {
    styleId: cleanId,
    title: inspected.title,
    summary: finalSummary || `Imported from Zotero Style Repository (${cleanId})`,
    cslXml: executableXml,
  };
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}

function cleanRenderedCslEntry(html: string): string {
  const noTags = html
    .replace(/<div[^>]*class="csl-left-margin"[^>]*>([\s\S]*?)<\/div>/gi, '$1 ')
    .replace(/<[^>]+>/g, '');
  return decodeHtmlEntities(noTags).replace(/\s+/g, ' ').trim();
}

export function formatCitationsWithCsl(cslXml: string, sources: CitationSource[]): string[] {
  if (sources.length === 0) return [];
  const itemMap = new Map<string, Record<string, unknown>>();
  const ids: string[] = [];

  sources.forEach((src, index) => {
    const id = `item-${index}`;
    ids.push(id);
    const authors = (src.authors || [])
      .map((a) => {
        const last = (a.last || '').trim();
        const first = (a.first || '').trim();
        if (!last && !first) return null;
        if (!last) return { family: first };
        return first ? { family: last, given: first } : { family: last };
      })
      .filter(Boolean);

    const item: Record<string, unknown> = {
      id,
      type: 'article-journal',
      title: src.title || 'Untitled Document',
      author: authors,
    };
    if (src.year) {
      item.issued = { 'date-parts': [[src.year]] };
    }
    if (src.venue) item['container-title'] = src.venue;
    if (src.volume) item.volume = src.volume;
    if (src.issue) item.issue = src.issue;
    if (src.pages) item.page = src.pages;
    if (src.doi) {
      item.DOI = src.doi;
      item.URL = `https://doi.org/${src.doi}`;
    }
    itemMap.set(id, item);
  });

  const engine = new CSL.Engine(
    {
      retrieveLocale: () => CSL_EN_US_LOCALE_XML,
      retrieveItem: (id) => itemMap.get(id) || { id, type: 'article-journal', title: '' },
    },
    cslXml,
    'en-US'
  );

  engine.updateItems(ids);
  const bib = engine.makeBibliography();
  if (!bib || !Array.isArray(bib[1])) {
    return sources.map((s) => s.title || 'Untitled Document');
  }

  const [meta, entriesHtml] = bib;
  const renderedById = new Map<string, string>();
  const entryIds = Array.isArray(meta?.entry_ids) ? meta.entry_ids : [];
  entriesHtml.forEach((html, idx) => {
    const idGroup = entryIds[idx];
    const entryId = Array.isArray(idGroup) && idGroup[0] ? idGroup[0] : ids[idx];
    if (entryId) {
      renderedById.set(entryId, cleanRenderedCslEntry(html));
    }
  });

  return ids.map((id, idx) => renderedById.get(id) || cleanRenderedCslEntry(entriesHtml[idx] || ''));
}
