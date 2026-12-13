import type {
  Author,
  AuthorCitationStyle,
  CitationSource,
  CitationTemplate,
} from '../types/folio.ts';
import { api } from './api.ts';

export function isCslTemplate(template?: CitationTemplate | null): boolean {
  return Boolean(
    template && (template.sourceType === 'zotero' || template.sourceType === 'upload')
  );
}

function toMinimalCitationSource(s: CitationSource): CitationSource {
  return {
    title: s.title || '',
    authors: Array.isArray(s.authors) ? s.authors : [],
    year: s.year ?? null,
    venue: s.venue || '',
    volume: s.volume || '',
    issue: s.issue || '',
    pages: s.pages || '',
    doi: s.doi || '',
  };
}

export function parseAuthorNamesToObjects(names: string[]): Author[] {
  return (names || [])
    .map((raw) => raw.trim())
    .filter(Boolean)
    .map((name) => {
      if (name.includes(',')) {
        const [lastPart, ...firstParts] = name.split(',');
        return {
          first: firstParts.join(' ').trim(),
          last: lastPart.trim(),
        };
      }
      const parts = name.split(/\s+/).filter(Boolean);
      if (parts.length === 1) {
        return { first: '', last: parts[0] };
      }
      return {
        first: parts.slice(0, -1).join(' '),
        last: parts[parts.length - 1],
      };
    });
}

function toInitials(firstName: string, withDots = true): string {
  const parts = firstName
    .split(/[\s-]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return '';
  return parts.map((p) => (withDots ? `${p[0].toUpperCase()}.` : p[0].toUpperCase())).join(' ');
}

export function formatAuthorsSummary(authors: Author[]): string {
  if (!authors || authors.length === 0) return 'Unknown Author';
  const nameOf = (a: Author) => (a.last ? (a.first ? `${a.first} ${a.last}` : a.last) : a.first);
  if (authors.length === 1) return nameOf(authors[0]);
  if (authors.length === 2) return `${nameOf(authors[0])} & ${nameOf(authors[1])}`;
  return `${nameOf(authors[0])} et al.`;
}

function formatAuthorsForStyle(
  authors: Author[],
  style: AuthorCitationStyle,
  etAlThreshold: number
): string {
  if (!authors || authors.length === 0) return 'Unknown Author';

  const threshold = Math.max(1, etAlThreshold || 3);

  const fmtSingle = (a: Author, idx: number): string => {
    const first = a.first.trim();
    const last = a.last.trim();
    switch (style) {
      case 'apa':
        return last ? `${last}, ${toInitials(first, true)}`.replace(/,\s*$/, '') : first;
      case 'harvard':
        return last ? `${last}, ${toInitials(first, false)}`.replace(/,\s*$/, '') : first;
      case 'mla':
      case 'chicago':
        if (idx === 0) {
          return last ? `${last}${first ? `, ${first}` : ''}` : first;
        }
        return first ? `${first} ${last}`.trim() : last;
      case 'ieee':
        return first ? `${toInitials(first, true)} ${last}`.trim() : last;
      case 'bibtex':
        return last ? `${last}${first ? `, ${first}` : ''}` : first;
      default:
        return last ? `${last}${first ? `, ${toInitials(first, true)}` : ''}` : first;
    }
  };

  if (style === 'bibtex') {
    return authors.map((a, i) => fmtSingle(a, i)).join(' and ');
  }

  if (authors.length > threshold) {
    if (style === 'apa') {
      return `${fmtSingle(authors[0], 0)} et al.`;
    }
    return `${fmtSingle(authors[0], 0)} et al.`;
  }

  const formatted = authors.map((a, i) => fmtSingle(a, i));
  if (formatted.length === 1) return formatted[0];
  if (formatted.length === 2) {
    const joiner = style === 'apa' ? ', & ' : style === 'harvard' ? ' and ' : ' and ';
    return `${formatted[0]}${joiner}${formatted[1]}`;
  }
  const last = formatted[formatted.length - 1];
  const rest = formatted.slice(0, -1).join(', ');
  const sep = style === 'apa' ? ', & ' : ', and ';
  return `${rest}${sep}${last}`;
}

export function buildCiteKey(paper: CitationSource): string {
  const firstLast = (paper.authors[0]?.last || 'unknown')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  const year = paper.year ? String(paper.year) : 'nd';
  const titleWord = (paper.title || 'paper')
    .toLowerCase()
    .split(/\s+/)
    .find((w) => w.length > 3 && !['with', 'from', 'that', 'this', 'into'].includes(w))
    ?.replace(/[^a-z0-9]/g, '') || 'work';
  return `${firstLast}${year}${titleWord}`;
}

export function formatPaperCitation(
  paper: CitationSource,
  template: CitationTemplate,
  overrideEtAl?: number
): string {
  const threshold = overrideEtAl ?? template.etAlThreshold;
  const authors = formatAuthorsForStyle(paper.authors, template.authorStyle, threshold);
  const firstAuthorLast = paper.authors[0]?.last || paper.authors[0]?.first || 'Unknown';
  const year = paper.year ? String(paper.year) : 'n.d.';
  const title = paper.title || 'Untitled Document';
  const venue = paper.venue || '';
  const volume = paper.volume || '';
  const issue = paper.issue || '';
  const pages = paper.pages || '';
  const doi = paper.doi || '';
  const citeKey = buildCiteKey(paper);

  const volumeIssue = volume
    ? issue
      ? `, ${volume}(${issue})`
      : `, ${volume}`
    : '';
  const pagesComma = pages ? `, ${pages}` : '';
  const doiUrl = doi ? `. https://doi.org/${doi}` : '.';
  const doiComma = doi ? `, doi: ${doi}.` : '.';
  const doiAvailable = doi ? `. Available at: https://doi.org/${doi}` : '.';

  const volumeMla = volume ? `, vol. ${volume}${issue ? `, no. ${issue}` : ''}` : '';
  const yearComma = paper.year ? `, ${paper.year}` : '';
  const pagesMla = pages ? `, pp. ${pages}` : '';

  const volumeChicago = volume ? ` ${volume}${issue ? ` (${issue})` : ''}` : '';
  const pagesColon = pages ? `: ${pages}` : '';

  const volumeIeee = volume ? `, vol. ${volume}${issue ? `, no. ${issue}` : ''}` : '';
  const pagesIeee = pages ? `, pp. ${pages}` : '';

  const risAuthors =
    paper.authors.length > 0
      ? paper.authors
          .map((a) => `AU  - ${a.last}${a.first ? `, ${a.first}` : ''}\n`)
          .join('')
      : 'AU  - Unknown\n';

  if (template.authorStyle === 'bibtex') {
    const lines = [
      `@article{${citeKey},`,
      `  author = {${authors}},`,
      `  title = {${title}},`,
      venue ? `  journal = {${venue}},` : null,
      paper.year ? `  year = {${paper.year}},` : null,
      volume ? `  volume = {${volume}},` : null,
      issue ? `  number = {${issue}},` : null,
      pages ? `  pages = {${pages}},` : null,
      doi ? `  doi = {${doi}},` : null,
      `}`,
    ].filter(Boolean);
    return lines.join('\n');
  }

  const tokens: Record<string, string> = {
    '{authors}': authors,
    '{firstAuthorLast}': firstAuthorLast,
    '{year}': year,
    '{title}': title,
    '{venue}': venue,
    '{volume}': volume,
    '{issue}': issue,
    '{pages}': pages,
    '{doi}': doi,
    '{url}': doi ? `https://doi.org/${doi}` : '',
    '{citeKey}': citeKey,
    '{volume_issue}': volumeIssue,
    '{pages_comma}': pagesComma,
    '{doi_url}': doiUrl,
    '{doi_comma}': doiComma,
    '{doi_available}': doiAvailable,
    '{volume_mla}': volumeMla,
    '{year_comma}': yearComma,
    '{pages_mla}': pagesMla,
    '{volume_chicago}': volumeChicago,
    '{pages_colon}': pagesColon,
    '{volume_ieee}': volumeIeee,
    '{pages_ieee}': pagesIeee,
    '{ris_authors}': risAuthors,
  };

  let output = template.formatString;
  for (const [token, val] of Object.entries(tokens)) {
    output = output.split(token).join(val);
  }

  // Clean up accidental double punctuation when optional fields like venue are blank
  return output
    .replace(/\s+\./g, '.')
    .replace(/\.\.+/g, '.')
    .replace(/,\s*,/g, ',')
    .replace(/,\s*\./g, '.')
    .trim();
}

const FALLBACK_BIBTEX_TEMPLATE: CitationTemplate = {
  id: 'builtin-bibtex',
  name: 'BibTeX',
  description: 'LaTeX / BibTeX @article entry',
  formatString:
    '@article{{citeKey},\n  author = {{authors}},\n  title = {{title}},\n  journal = {{venue}},\n  year = {{year}},\n  volume = {{volume}},\n  number = {{issue}},\n  pages = {{pages}},\n  doi = {{doi}}\n}',
  etAlThreshold: 50,
  authorStyle: 'bibtex',
  isBuiltIn: true,
  sourceType: 'builtin',
  createdAt: '',
};

const FALLBACK_RIS_TEMPLATE: CitationTemplate = {
  id: 'builtin-ris',
  name: 'RIS (Zotero / EndNote)',
  description: 'Standard RIS reference interchange format',
  formatString:
    'TY  - JOUR\n{ris_authors}PY  - {year}\nTI  - {title}\nJO  - {venue}\nVL  - {volume}\nIS  - {issue}\nSP  - {pages}\nDO  - {doi}\nER  -',
  etAlThreshold: 50,
  authorStyle: 'ris',
  isBuiltIn: true,
  sourceType: 'builtin',
  createdAt: '',
};

export function findExportTemplate(
  templates: CitationTemplate[],
  ext: 'bib' | 'ris'
): CitationTemplate {
  if (ext === 'bib') {
    return (
      templates.find((t) => t.authorStyle === 'bibtex' || t.id === 'builtin-bibtex') ||
      FALLBACK_BIBTEX_TEMPLATE
    );
  }
  return (
    templates.find((t) => t.authorStyle === 'ris' || t.id === 'builtin-ris') ||
    FALLBACK_RIS_TEMPLATE
  );
}

export function formatCitationListPlainText(
  sources: CitationSource[],
  template: CitationTemplate
): string {
  return sources.map((s) => formatPaperCitation(s, template)).join('\n\n');
}

export async function formatCitationsResolved(
  sources: CitationSource[],
  template: CitationTemplate,
  overrideEtAl?: number
): Promise<string[]> {
  if (sources.length === 0) return [];
  if (isCslTemplate(template)) {
    const res = await api.formatCitations(
      template.id,
      sources.map(toMinimalCitationSource)
    );
    if (!res.useClientFormatter && Array.isArray(res.citations) && res.citations.length > 0) {
      return res.citations;
    }
  }
  return sources.map((s) => formatPaperCitation(s, template, overrideEtAl));
}

export async function formatCitationListResolved(
  sources: CitationSource[],
  template: CitationTemplate,
  overrideEtAl?: number
): Promise<string> {
  const list = await formatCitationsResolved(sources, template, overrideEtAl);
  return list.join('\n\n');
}

export function downloadTextFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

