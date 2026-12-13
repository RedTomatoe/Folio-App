import fs from 'fs';
import path from 'path';
import { LIBRARY_DIR, resolveInside } from './config.ts';
import type { Author, LibrarySettings } from '../src/types/folio.ts';

function sanitizeSegment(input: string, maxLen = 80): string {
  const cleaned = input
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  const slice = cleaned.slice(0, maxLen);
  const lastSpace = slice.lastIndexOf(' ');
  return (lastSpace > 20 ? slice.slice(0, lastSpace) : slice).trim();
}

export function sanitizeUserSubfolder(username: string): string {
  const clean = (username || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '_')
    .replace(/^\.+/, '');
  return clean.slice(0, 32) || 'user';
}

export function formatAuthorsForFilename(authors: Author[]): string {
  if (!authors || authors.length === 0) return 'Unknown Author';
  const lastOf = (a: Author) => sanitizeSegment(a.last || a.first || 'Unknown', 32);
  if (authors.length === 1) return lastOf(authors[0]);
  if (authors.length === 2) return `${lastOf(authors[0])} & ${lastOf(authors[1])}`;
  return `${lastOf(authors[0])} et al.`;
}

export function buildStructuredRelativePath(
  meta: { authors: Author[]; year: number | null; title: string },
  settings: LibrarySettings,
  ownerUsername?: string
): string {
  const authorLabel = formatAuthorsForFilename(meta.authors);
  const firstAuthorFolder = sanitizeSegment(
    meta.authors[0]?.last || meta.authors[0]?.first || 'Unknown Author',
    48
  );
  const yearLabel = meta.year ? String(meta.year) : 'Unknown Year';
  const titleLabel = sanitizeSegment(meta.title || 'Untitled Document', 90) || 'Untitled Document';

  let baseFilename: string;
  switch (settings.namingPattern) {
    case 'year_author_title':
      baseFilename = `${yearLabel} - ${authorLabel} - ${titleLabel}`;
      break;
    case 'author_paren_year_title':
      baseFilename = `${authorLabel} (${yearLabel}) ${titleLabel}`;
      break;
    case 'author_year_title':
    default:
      baseFilename = `${authorLabel} - ${yearLabel} - ${titleLabel}`;
      break;
  }

  const filename = `${sanitizeSegment(baseFilename, 150)}.pdf`;

  let innerRel: string;
  switch (settings.folderStructure) {
    case 'author_year_title':
      innerRel = path.posix.join(firstAuthorFolder, filename);
      break;
    case 'year_author_title':
      innerRel = path.posix.join(yearLabel, filename);
      break;
    case 'flat_author_year_title':
    default:
      innerRel = filename;
      break;
  }

  if (ownerUsername && ownerUsername.trim()) {
    return path.posix.join(sanitizeUserSubfolder(ownerUsername), innerRel);
  }
  return innerRel;
}

export function moveFileSafely(srcAbs: string, destAbs: string): void {
  if (path.resolve(srcAbs) === path.resolve(destAbs)) return;
  fs.mkdirSync(path.dirname(destAbs), { recursive: true });
  try {
    fs.renameSync(srcAbs, destAbs);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'EXDEV') {
      fs.copyFileSync(srcAbs, destAbs);
      fs.unlinkSync(srcAbs);
    } else {
      throw err;
    }
  }
}

export function cleanupEmptyParentDirs(fileAbs: string): void {
  let dir = path.dirname(fileAbs);
  const libraryRoot = path.resolve(LIBRARY_DIR);
  while (dir !== libraryRoot && dir.startsWith(libraryRoot + path.sep)) {
    try {
      const entries = fs.readdirSync(dir);
      if (entries.length === 0) {
        fs.rmdirSync(dir);
        dir = path.dirname(dir);
      } else {
        break;
      }
    } catch {
      break;
    }
  }
}

export function placeFileInLibrary(
  sourceAbsPath: string,
  meta: { authors: Author[]; year: number | null; title: string },
  settings: LibrarySettings,
  existingRelPath?: string,
  ownerUsername?: string
): string {
  const desiredRel = buildStructuredRelativePath(meta, settings, ownerUsername);
  const parsed = path.posix.parse(desiredRel);

  let candidateRel = desiredRel;
  let counter = 2;
  while (true) {
    const candidateAbs = resolveInside(LIBRARY_DIR, candidateRel);
    const existingAbs = existingRelPath ? resolveInside(LIBRARY_DIR, existingRelPath) : null;
    if (existingAbs && path.resolve(candidateAbs) === path.resolve(existingAbs)) {
      return candidateRel;
    }
    if (!fs.existsSync(candidateAbs)) {
      moveFileSafely(sourceAbsPath, candidateAbs);
      if (existingAbs && fs.existsSync(sourceAbsPath) === false) {
        cleanupEmptyParentDirs(existingAbs);
      }
      return candidateRel;
    }
    candidateRel = path.posix.join(parsed.dir, `${parsed.name} (${counter})${parsed.ext}`);
    counter++;
  }
}
