import { XMLParser } from 'fast-xml-parser';
import CSL from 'citeproc';
import type { CitationSource, ZoteroStyleCatalogEntry } from '../src/types/folio.ts';

const ZOTERO_STYLES_JSON_URL = 'https://www.zotero.org/styles-files/styles.json';
const CACHE_TTL_MS = 15 * 60 * 1000;

interface RawZoteroStyleEntry {
  name?: string;
  title?: string;
  href?: string;
  updated?: string;
  categories?: string[];
  fields?: string[];
  dependent?: number | boolean;
}

let cachedCatalog: { fetchedAt: number; items: ZoteroStyleCatalogEntry[] } | null = null;

const DEFAULT_EN_US_LOCALE = `<?xml version="1.0" encoding="utf-8"?>
<locale xmlns="http://purl.org/net/xbiblio/csl" version="1.0" xml:lang="en-US">
  <info>
    <updated>2015-10-10T23:31:02+00:00</updated>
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
    <term name="available at">available at</term>
    <term name="by">by</term>
    <term name="circa">circa</term>
    <term name="cited">cited</term>
    <term name="edition"><single>edition</single><multiple>editions</multiple></term>
    <term name="et-al">et al.</term>
    <term name="from">from</term>
    <term name="ibid">ibid.</term>
    <term name="in">in</term>
    <term name="in press">in press</term>
    <term name="internet">internet</term>
    <term name="no date">n.d.</term>
    <term name="number" form="short"><single>no.</single><multiple>nos.</multiple></term>
    <term name="page" form="short"><single>p.</single><multiple>pp.</multiple></term>
    <term name="retrieved">retrieved</term>
    <term name="volume" form="short"><single>vol.</single><multiple>vols.</multiple></term>
    <term name="editor" form="short"><single>ed.</single><multiple>eds.</multiple></term>
    <term name="translator" form="short"><single>trans.</single><multiple>trans.</multiple></term>
  </terms>
</locale>`;

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  trimValues: true,
});

function extractTextNode(val: unknown): string {
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number') return String(val);
  if (val && typeof val === 'object' && '#text' in val) {
    return String((val as { '#text': unknown })['#text'] ?? '').trim();
  }
  return '';
}

function decodeHtmlAndStripTags(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, '')
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function getZoteroStyleCatalog(): Promise<ZoteroStyleCatalogEntry[]> {
  if (cachedCatalog && Date.now() - cachedCatalog.fetchedAt < CACHE_TTL_MS) {
    return cachedCatalog.items;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(ZOTERO_STYLES_JSON_URL, {
      headers: {
        'User-Agent': 'FolioAcademicOrganizer/1.0',
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Zotero style repository returned HTTP ${res.status}`);
    }
    const rawList = (await res.json()) as RawZoteroStyleEntry[];
    if (!Array.isArray(rawList)) {
      throw new Error('Unexpected response format from Zotero style repository');
    }

    const items: ZoteroStyleCatalogEntry[] = [];
    for (const raw of rawList) {
      const id = (raw.name || '').trim();
      const title = (raw.title || '').trim();
      if (!id || !title || !/^[a-z0-9-]+$/i.test(id)) continue;
      items.push({
        id,
        title,
        styleUrl: `https://www.zotero.org/styles/${encodeURIComponent(id)}`,
        updatedAt: raw.updated,
        categories: Array.isArray(raw.categories) ? raw.categories : [],
        fields: Array.isArray(raw.fields) ? raw.fields : [],
        dependent: Boolean(raw.dependent),
      });
    }

    cachedCatalog = { fetchedAt: Date.now(), items };
    return items;
  } finally {
    clearTimeout(timer);
  }
}

export async function searchZoteroStyles(query: string): Promise<ZoteroStyleCatalogEntry[]> {
  const catalog = await getZoteroStyleCatalog();
  const q = query.trim().toLowerCase();
  const terms = q.split(/\s+/).filter(Boolean);

  if (terms.length === 0) {
    return catalog.filter((s) => !s.dependent).slice(0, 40);
  }

  const scored: Array<{ score: number; entry: ZoteroStyleCatalogEntry }> = [];
  for (const entry of catalog) {
    const titleLower = entry.title.toLowerCase();
    const idLower = entry.id.toLowerCase();
    const hay = `${titleLower} ${idLower} ${(entry.fields || []).join(' ').toLowerCase()} ${(entry.categories || []).join(' ').toLowerCase()}`;
    if (!terms.every((t) => hay.includes(t))) continue;

    let score = 0;
    if (idLower === q || titleLower === q) score += 100;
    if (titleLower.startsWith(q) || idLower.startsWith(q)) score += 40;
    if (!entry.dependent) score += 15;
    scored.push({ score, entry });
  }

  scored.sort((a, b) => b.score - a.score || a.entry.title.localeCompare(b.entry.title));
  return scored.slice(0, 40).map((s) => s.entry);
}

function parseZoteroParentStyleId(href: string): string | null {
  try {
    const parsed = new URL(href.trim());
    if (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      (parsed.hostname === 'www.zotero.org' || parsed.hostname === 'zotero.org')
    ) {
      const match = /^\/styles\/([a-z0-9-]+)\/?$/i.exec(parsed.pathname);
      if (match) return match[1];
    }
  } catch {
    // Ignore invalid URL
  }
  return null;
}

function inspectStyleHeader(cslXml: string): {
  title: string;
  styleId: string;
  hasLayout: boolean;
  parentStyleId: string | null;
} {
  const trimmed = cslXml.trim();
  if (!trimmed || trimmed.length > 512 * 1024) {
    throw new Error('CSL file must be non-empty and under 512 KB');
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = xmlParser.parse(trimmed) as Record<string, unknown>;
  } catch {
    throw new Error('Could not parse CSL XML file');
  }

  const style = parsed.style as Record<string, unknown> | undefined;
  if (!style || typeof style !== 'object') {
    throw new Error('File does not contain a valid CSL <style> root element');
  }

  const info = (style.info || {}) as Record<string, unknown>;
  const title = extractTextNode(info.title);
  const rawId = extractTextNode(info.id);
  const styleId = rawId.split('/').pop() || '';
  const hasLayout = Boolean(style.bibliography || style.citation);

  const rawLinks = Array.isArray(info.link) ? info.link : info.link ? [info.link] : [];
  let parentStyleId: string | null = null;
  for (const link of rawLinks) {
    if (!link || typeof link !== 'object') continue;
    const rel = String((link as Record<string, unknown>)['@_rel'] || '').trim().toLowerCase();
    const href = String((link as Record<string, unknown>)['@_href'] || '').trim();
    if (rel === 'independent-parent' && href) {
      parentStyleId = parseZoteroParentStyleId(href);
      if (parentStyleId) break;
    }
  }

  return { title, styleId, hasLayout, parentStyleId };
}

async function downloadRawZoteroStyleXml(styleId: string): Promise<string> {
  const cleanId = styleId.trim();
  if (!/^[a-z0-9-]+$/i.test(cleanId)) {
    throw new Error('Invalid Zotero style identifier');
  }

  const url = `https://www.zotero.org/styles/${encodeURIComponent(cleanId)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'FolioAcademicOrganizer/1.0',
        Accept: 'application/vnd.citationstyles.style+xml, application/xml, text/xml, */*;q=0.8',
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Could not download style "${cleanId}" from Zotero (HTTP ${res.status})`);
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchZoteroCslStyle(
  styleId: string
): Promise<{ title: string; styleId: string; cslXml: string }> {
  const cleanId = styleId.trim();
  if (!/^[a-z0-9-]+$/i.test(cleanId)) {
    throw new Error('Invalid Zotero style identifier');
  }

  const visited = new Set<string>([cleanId.toLowerCase()]);
  let currentXml = await downloadRawZoteroStyleXml(cleanId);
  let header = inspectStyleHeader(currentXml);
  const requestedTitle = header.title;

  let hops = 0;
  while (!header.hasLayout && header.parentStyleId && hops < 3) {
    const parentId = header.parentStyleId;
    if (visited.has(parentId.toLowerCase())) {
      throw new Error('Circular independent-parent reference in Zotero style');
    }
    visited.add(parentId.toLowerCase());
    currentXml = await downloadRawZoteroStyleXml(parentId);
    header = inspectStyleHeader(currentXml);
    hops += 1;
  }

  const inspected = validateAndInspectCslXml(currentXml);
  return {
    title: requestedTitle || inspected.title || cleanId,
    styleId: cleanId,
    cslXml: currentXml,
  };
}

export function validateAndInspectCslXml(cslXml: string): {
  title: string;
  styleId: string;
} {
  const trimmed = cslXml.trim();
  const header = inspectStyleHeader(trimmed);
  if (!header.hasLayout) {
    if (header.parentStyleId) {
      throw new Error(
        `This is a dependent CSL style referencing "${header.parentStyleId}". Please import it from the Zotero Style Repository instead.`
      );
    }
    throw new Error('CSL style must define a <bibliography> or <citation> layout');
  }

  try {
    formatCitationsWithCsl(trimmed, [
      {
        title: 'Sample Citation Validation Title',
        authors: [{ first: 'Ada', last: 'Lovelace' }],
        year: 2024,
        venue: 'Journal of Verification',
        volume: '1',
        issue: '1',
        pages: '1-10',
        doi: '10.0000/test',
      },
    ]);
  } catch (err) {
    throw new Error(
      `Invalid or unsupported CSL style structure: ${err instanceof Error ? err.message : 'citeproc engine failed'}`
    );
  }

  return {
    title: header.title,
    styleId: header.styleId,
  };
}

function toCslItem(id: string, source: CitationSource): Record<string, unknown> {
  const item: Record<string, unknown> = {
    id,
    type: 'article-journal',
    title: source.title || 'Untitled Document',
  };

  if (Array.isArray(source.authors) && source.authors.length > 0) {
    item.author = source.authors.map((a) => ({
      family: a.last || a.first || 'Unknown',
      given: a.first || '',
    }));
  }
  if (typeof source.year === 'number' && !Number.isNaN(source.year)) {
    item.issued = { 'date-parts': [[source.year]] };
  }
  if (source.venue) item['container-title'] = source.venue;
  if (source.volume) item.volume = source.volume;
  if (source.issue) item.issue = source.issue;
  if (source.pages) item.page = source.pages;
  if (source.doi) item.DOI = source.doi;

  return item;
}

export function formatCitationsWithCsl(
  cslXml: string,
  sources: CitationSource[]
): string[] {
  if (sources.length === 0) return [];

  const itemsMap = new Map<string, Record<string, unknown>>();
  const orderedIds: string[] = [];
  sources.forEach((src, idx) => {
    const id = `item-${idx + 1}`;
    orderedIds.push(id);
    itemsMap.set(id, toCslItem(id, src));
  });

  const engine = new CSL.Engine(
    {
      retrieveLocale: () => DEFAULT_EN_US_LOCALE,
      retrieveItem: (id: string) => itemsMap.get(id) || { id, type: 'article-journal', title: '' },
    },
    cslXml,
    'en-US'
  );

  const output: string[] = [];
  for (const id of orderedIds) {
    engine.updateItems([id]);
    const bib = engine.makeBibliography();
    if (bib && Array.isArray(bib[1]) && bib[1].length > 0) {
      output.push(decodeHtmlAndStripTags(bib[1][0]));
    } else if (engine.makeCitationCluster) {
      const inline = engine.makeCitationCluster([{ id }]);
      output.push(decodeHtmlAndStripTags(inline));
    } else {
      output.push(String(itemsMap.get(id)?.title || 'Untitled Document'));
    }
  }

  return output;
}
