import dns from 'dns/promises';
import net from 'net';
import { XMLParser } from 'fast-xml-parser';

const MAX_RSS_BYTES = 2 * 1024 * 1024;
const RSS_TIMEOUT_MS = 10000;
const MAX_REDIRECTS = 3;

export interface ParsedRssEntry {
  guid: string;
  title: string;
  linkUrl: string;
  author: string;
  summary: string;
  publishedAt: string;
}

export interface ParsedRssFeed {
  title: string;
  siteUrl: string;
  entries: ParsedRssEntry[];
}

function isDisallowedIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true; // unspecified, RFC1918, loopback
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 168) return true; // RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // multicast/reserved
  return false;
}

function isDisallowedIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();
  const version = net.isIP(normalized);
  if (version === 4) {
    return isDisallowedIpv4(normalized);
  }
  if (version === 6) {
    if (normalized === '::' || normalized === '::1') return true;
    if (normalized.startsWith('::ffff:')) {
      return isDisallowedIpv4(normalized.slice(7));
    }
    // Unique local (fc00::/7) and link-local (fe80::/10)
    if (/^f[cd][0-9a-f]{2}:/.test(normalized)) return true;
    if (/^fe[89ab][0-9a-f]:/.test(normalized)) return true;
    return false;
  }
  return true;
}

export async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Please enter a valid URL starting with http:// or https://');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// feed URLs are allowed');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Feed URLs must not contain embedded credentials');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Local or private network URLs cannot be subscribed to');
  }

  if (net.isIP(host)) {
    if (isDisallowedIp(host)) {
      throw new Error('Private or loopback IP addresses are not allowed');
    }
    return parsed;
  }

  let resolved: Array<{ address: string }>;
  try {
    resolved = await dns.lookup(host, { all: true });
  } catch {
    throw new Error(`Could not resolve feed host "${host}"`);
  }

  if (!resolved || resolved.length === 0 || resolved.some((r) => isDisallowedIp(r.address))) {
    throw new Error('Feed host resolves to a restricted or private network address');
  }

  return parsed;
}

function sanitizeHttpLink(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    // Ignore non-absolute or malformed link URLs
  }
  return '';
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}

function stripHtmlToPlainText(raw: string, maxLength = 520): string {
  if (!raw) return '';
  const decoded = decodeHtmlEntities(raw);
  const stripped = decodeHtmlEntities(decoded.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
  if (stripped.length <= maxLength) return stripped;
  return `${stripped.slice(0, maxLength - 3).trim()}...`;
}

function textValue(node: unknown): string {
  if (typeof node === 'string') return node.trim();
  if (typeof node === 'number') return String(node);
  if (Array.isArray(node)) {
    for (const item of node) {
      const v = textValue(item);
      if (v) return v;
    }
    return '';
  }
  if (node && typeof node === 'object') {
    const rec = node as Record<string, unknown>;
    if (typeof rec['#text'] === 'string') return rec['#text'].trim();
    if (typeof rec.name === 'string') return rec.name.trim();
    if (typeof rec['@_href'] === 'string') return rec['@_href'].trim();
  }
  return '';
}

function extractAtomLink(linkNode: unknown): string {
  const candidates = Array.isArray(linkNode) ? linkNode : linkNode ? [linkNode] : [];
  let fallback = '';
  for (const cand of candidates) {
    if (typeof cand === 'string') {
      if (!fallback) fallback = cand;
      continue;
    }
    if (cand && typeof cand === 'object') {
      const rec = cand as Record<string, unknown>;
      const href = typeof rec['@_href'] === 'string' ? rec['@_href'].trim() : '';
      const rel = typeof rec['@_rel'] === 'string' ? rec['@_rel'].trim() : 'alternate';
      if (href && rel === 'alternate') return href;
      if (href && !fallback) fallback = href;
    }
  }
  return fallback;
}

function normalizeIsoDate(raw: string, fallbackIso: string): string {
  if (!raw) return fallbackIso;
  const parsed = Date.parse(raw);
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).toISOString();
  }
  return fallbackIso;
}

const rssParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  removeNSPrefix: true,
  trimValues: true,
});

export async function fetchAndParseRssFeed(feedUrl: string): Promise<ParsedRssFeed> {
  let currentUrl = await assertSafePublicUrl(feedUrl);
  let xmlText = '';

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), RSS_TIMEOUT_MS);
    try {
      const res = await fetch(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent': 'FolioAcademicOrganizer/1.0 (RSS Reader)',
          Accept:
            'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.1',
        },
        signal: controller.signal,
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location || hop === MAX_REDIRECTS) {
          throw new Error('Too many redirects while fetching RSS feed');
        }
        const resolvedRedirect = new URL(location, currentUrl).toString();
        currentUrl = await assertSafePublicUrl(resolvedRedirect);
        continue;
      }

      if (!res.ok) {
        throw new Error(`Feed server returned HTTP ${res.status}`);
      }

      const contentLength = Number(res.headers.get('content-length') || 0);
      if (contentLength > MAX_RSS_BYTES) {
        throw new Error('RSS feed exceeds the 2 MB size limit');
      }

      xmlText = await res.text();
      if (Buffer.byteLength(xmlText, 'utf8') > MAX_RSS_BYTES) {
        throw new Error('RSS feed exceeds the 2 MB size limit');
      }
      break;
    } finally {
      clearTimeout(timer);
    }
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = rssParser.parse(xmlText) as Record<string, unknown>;
  } catch {
    throw new Error('Could not parse RSS/Atom XML response');
  }

  const nowIso = new Date().toISOString();
  const entries: ParsedRssEntry[] = [];
  let feedTitle = '';
  let siteUrl = '';

  // Format 1: RSS 2.0 (<rss><channel>...)
  const rssRoot = parsed.rss as Record<string, unknown> | undefined;
  const channel = (rssRoot?.channel || parsed.channel) as Record<string, unknown> | undefined;
  if (channel && typeof channel === 'object') {
    feedTitle = stripHtmlToPlainText(textValue(channel.title), 180);
    siteUrl = sanitizeHttpLink(textValue(channel.link));
    const rawItems = Array.isArray(channel.item)
      ? channel.item
      : channel.item
        ? [channel.item]
        : [];
    for (const rawItem of rawItems.slice(0, 60)) {
      if (!rawItem || typeof rawItem !== 'object') continue;
      const item = rawItem as Record<string, unknown>;
      const title = stripHtmlToPlainText(textValue(item.title), 260) || 'Untitled Article';
      const linkUrl = sanitizeHttpLink(textValue(item.link));
      const guid =
        textValue(item.guid) ||
        linkUrl ||
        `${title}:${textValue(item.pubDate) || textValue(item.date)}`;
      const author = stripHtmlToPlainText(
        textValue(item.creator) || textValue(item.author),
        160
      );
      const rawDesc =
        textValue(item.encoded) ||
        textValue(item.description) ||
        textValue(item.summary);
      const summary = stripHtmlToPlainText(rawDesc, 520);
      const publishedAt = normalizeIsoDate(
        textValue(item.pubDate) || textValue(item.date),
        nowIso
      );
      if (guid) {
        entries.push({ guid, title, linkUrl, author, summary, publishedAt });
      }
    }
  } else if (parsed.feed && typeof parsed.feed === 'object') {
    // Format 2: Atom (<feed><entry>...)
    const feed = parsed.feed as Record<string, unknown>;
    feedTitle = stripHtmlToPlainText(textValue(feed.title), 180);
    siteUrl = sanitizeHttpLink(extractAtomLink(feed.link));
    const rawEntries = Array.isArray(feed.entry)
      ? feed.entry
      : feed.entry
        ? [feed.entry]
        : [];
    for (const rawEntry of rawEntries.slice(0, 60)) {
      if (!rawEntry || typeof rawEntry !== 'object') continue;
      const entry = rawEntry as Record<string, unknown>;
      const title = stripHtmlToPlainText(textValue(entry.title), 260) || 'Untitled Article';
      const linkUrl = sanitizeHttpLink(extractAtomLink(entry.link));
      const guid = textValue(entry.id) || linkUrl || title;
      const author = stripHtmlToPlainText(textValue(entry.author), 160);
      const rawDesc = textValue(entry.summary) || textValue(entry.content);
      const summary = stripHtmlToPlainText(rawDesc, 520);
      const publishedAt = normalizeIsoDate(
        textValue(entry.published) || textValue(entry.updated),
        nowIso
      );
      if (guid) {
        entries.push({ guid, title, linkUrl, author, summary, publishedAt });
      }
    }
  } else if (parsed.RDF && typeof parsed.RDF === 'object') {
    // Format 3: RSS 1.0 / RDF (<rdf:RDF><channel/><item/>...</rdf:RDF>)
    const rdf = parsed.RDF as Record<string, unknown>;
    const rdfChannel = (rdf.channel || {}) as Record<string, unknown>;
    feedTitle = stripHtmlToPlainText(textValue(rdfChannel.title), 180);
    siteUrl = sanitizeHttpLink(textValue(rdfChannel.link));
    const rawItems = Array.isArray(rdf.item) ? rdf.item : rdf.item ? [rdf.item] : [];
    for (const rawItem of rawItems.slice(0, 60)) {
      if (!rawItem || typeof rawItem !== 'object') continue;
      const item = rawItem as Record<string, unknown>;
      const title = stripHtmlToPlainText(textValue(item.title), 260) || 'Untitled Article';
      const linkUrl = sanitizeHttpLink(textValue(item.link));
      const guid = textValue(item['@_about']) || linkUrl || title;
      const author = stripHtmlToPlainText(textValue(item.creator) || textValue(item.author), 160);
      const summary = stripHtmlToPlainText(textValue(item.description), 520);
      const publishedAt = normalizeIsoDate(textValue(item.date) || textValue(item.pubDate), nowIso);
      if (guid) {
        entries.push({ guid, title, linkUrl, author, summary, publishedAt });
      }
    }
  } else {
    throw new Error('URL does not appear to be a valid RSS or Atom feed');
  }

  return {
    title: feedTitle || currentUrl.hostname,
    siteUrl,
    entries,
  };
}
