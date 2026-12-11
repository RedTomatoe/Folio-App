import Database from 'better-sqlite3';
import crypto from 'crypto';
import { DB_PATH, INBOX_DIR, LIBRARY_DIR, ensureDirectories } from './config.ts';
import type {
  CitationTemplate,
  FolderStructure,
  LibrarySettings,
  NamingPattern,
} from '../src/types/folio.ts';

ensureDirectories();

export const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name TEXT NOT NULL,
    email TEXT NOT NULL DEFAULT '',
    password_hash TEXT NOT NULL,
    recovery_code_hash TEXT,
    role TEXT NOT NULL CHECK(role IN ('admin', 'member')),
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS password_reset_tokens (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS password_reset_requests (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    identifier TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'pending', 'resolved', 'dismissed')),
    resolved_at TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS papers (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    visibility TEXT NOT NULL DEFAULT 'private' CHECK(visibility IN ('private', 'shared_all', 'restricted')),
    file_hash TEXT NOT NULL UNIQUE,
    file_path TEXT NOT NULL,
    original_filename TEXT NOT NULL,
    title TEXT NOT NULL,
    authors_json TEXT NOT NULL,
    year INTEGER,
    venue TEXT NOT NULL DEFAULT '',
    volume TEXT NOT NULL DEFAULT '',
    issue TEXT NOT NULL DEFAULT '',
    pages TEXT NOT NULL DEFAULT '',
    doi TEXT NOT NULL DEFAULT '',
    abstract TEXT NOT NULL DEFAULT '',
    full_text_excerpt TEXT NOT NULL DEFAULT '',
    page_count INTEGER,
    extraction_source TEXT NOT NULL DEFAULT 'local',
    needs_review INTEGER NOT NULL DEFAULT 0,
    added_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tags (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE
  );

  CREATE TABLE IF NOT EXISTS paper_tags (
    paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    PRIMARY KEY (paper_id, tag_id)
  );

  CREATE TABLE IF NOT EXISTS paper_shares (
    paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    permission TEXT NOT NULL DEFAULT 'read' CHECK(permission IN ('read', 'edit')),
    shared_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    PRIMARY KEY (paper_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS paper_ratings (
    paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    quality INTEGER NOT NULL CHECK(quality BETWEEN 1 AND 5),
    interest INTEGER NOT NULL CHECK(interest BETWEEN 1 AND 5),
    applicability INTEGER NOT NULL CHECK(applicability BETWEEN 1 AND 5),
    created_at TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL,
    PRIMARY KEY (paper_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS paper_favourites (
    paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    pinned_at TEXT NOT NULL,
    PRIMARY KEY (paper_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS user_scholar_settings (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    institution_name TEXT NOT NULL DEFAULT '',
    proxy_prefix TEXT NOT NULL DEFAULT '',
    openurl_resolver TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS user_drive_settings (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    inbox_folder_id TEXT NOT NULL DEFAULT '',
    inbox_folder_name TEXT NOT NULL DEFAULT '',
    storage_folder_id TEXT NOT NULL DEFAULT '',
    storage_folder_name TEXT NOT NULL DEFAULT '',
    default_visibility TEXT NOT NULL DEFAULT 'private' CHECK(default_visibility IN ('private', 'restricted', 'shared_all')),
    sync_subfolders INTEGER NOT NULL DEFAULT 1,
    archive_ingested_to_storage INTEGER NOT NULL DEFAULT 1,
    last_synced_at TEXT,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS paper_drive_links (
    paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    drive_file_id TEXT NOT NULL,
    drive_folder_id TEXT NOT NULL DEFAULT '',
    drive_web_link TEXT NOT NULL DEFAULT '',
    synced_at TEXT NOT NULL,
    PRIMARY KEY (paper_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS comments (
    id TEXT PRIMARY KEY,
    paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    body TEXT NOT NULL,
    page_ref INTEGER,
    quote_text TEXT NOT NULL DEFAULT '',
    quote_page INTEGER,
    quote_rects_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS pdf_highlights (
    id TEXT PRIMARY KEY,
    paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    page_number INTEGER NOT NULL,
    selected_text TEXT NOT NULL,
    rects_json TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT 'amber' CHECK(color IN ('amber', 'blue', 'emerald')),
    comment_id TEXT REFERENCES comments(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS comment_mentions (
    comment_id TEXT NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
    mentioned_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (comment_id, mentioned_user_id)
  );

  CREATE TABLE IF NOT EXISTS citation_templates (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    format_string TEXT NOT NULL,
    et_al_threshold INTEGER NOT NULL DEFAULT 3,
    author_style TEXT NOT NULL DEFAULT 'custom',
    is_built_in INTEGER NOT NULL DEFAULT 0,
    created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ingest_logs (
    id TEXT PRIMARY KEY,
    filename TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('ingested', 'duplicate', 'error')),
    message TEXT NOT NULL,
    paper_id TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    recipient_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    type TEXT NOT NULL CHECK(type IN ('paper_shared', 'comment_mention')),
    paper_id TEXT REFERENCES papers(id) ON DELETE CASCADE,
    paper_title TEXT NOT NULL,
    comment_id TEXT REFERENCES comments(id) ON DELETE CASCADE,
    summary TEXT NOT NULL,
    batch_count INTEGER NOT NULL DEFAULT 1,
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`);

function ensureColumn(table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

ensureColumn('users', 'email', "TEXT NOT NULL DEFAULT ''");
ensureColumn('users', 'recovery_code_hash', 'TEXT');
ensureColumn('comments', 'quote_text', "TEXT NOT NULL DEFAULT ''");
ensureColumn('comments', 'quote_page', 'INTEGER');
ensureColumn('comments', 'quote_rects_json', "TEXT NOT NULL DEFAULT '[]'");
ensureColumn('paper_ratings', 'created_at', "TEXT NOT NULL DEFAULT ''");

// Safely upgrade legacy password_reset_requests table if it lacks identifier/resolved_at or uses narrow status CHECK
(() => {
  const cols = db.prepare('PRAGMA table_info(password_reset_requests)').all() as Array<{ name: string }>;
  const hasIdentifier = cols.some((c) => c.name === 'identifier');
  const hasResolvedAt = cols.some((c) => c.name === 'resolved_at');
  const tableSqlRow = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'password_reset_requests'")
    .get() as { sql?: string } | undefined;
  const needsCheckUpgrade = Boolean(tableSqlRow?.sql && !tableSqlRow.sql.includes("'open'"));

  if (!hasIdentifier || !hasResolvedAt || needsCheckUpgrade) {
    const hasEmailSnapshot = cols.some((c) => c.name === 'email_snapshot');
    db.transaction(() => {
      db.exec(`
        CREATE TABLE password_reset_requests_new (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          identifier TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'pending', 'resolved', 'dismissed')),
          resolved_at TEXT,
          created_at TEXT NOT NULL
        );
      `);
      const idCol = hasIdentifier
        ? 'identifier'
        : hasEmailSnapshot
          ? 'email_snapshot'
          : "''";
      const resCol = hasResolvedAt ? 'resolved_at' : 'NULL';
      db.exec(`
        INSERT INTO password_reset_requests_new (id, user_id, identifier, status, resolved_at, created_at)
        SELECT id, user_id, ${idCol},
               CASE WHEN status = 'pending' THEN 'open' ELSE status END,
               ${resCol}, created_at
        FROM password_reset_requests;
      `);
      db.exec('DROP TABLE password_reset_requests;');
      db.exec('ALTER TABLE password_reset_requests_new RENAME TO password_reset_requests;');
    })();
  }
})();

const defaultSettings: Record<string, string> = {
  folderStructure: 'year_author_title',
  namingPattern: 'author_year_title',
  enableCrossref: 'true',
  enableGeminiFallback: 'true',
  autoWatchInbox: 'true',
};

const insertSetting = db.prepare(
  'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)'
);
for (const [k, v] of Object.entries(defaultSettings)) {
  insertSetting.run(k, v);
}

const builtInTemplates: Array<Omit<CitationTemplate, 'createdAt'>> = [
  {
    id: 'builtin-apa',
    name: 'APA 7th Edition',
    description: 'American Psychological Association author-date format',
    formatString: '{authors} ({year}). {title}. {venue}{volume_issue}{pages_comma}{doi_url}',
    etAlThreshold: 20,
    authorStyle: 'apa',
    isBuiltIn: true,
  },
  {
    id: 'builtin-mla',
    name: 'MLA 9th Edition',
    description: 'Modern Language Association humanities format',
    formatString: '{authors}. "{title}." {venue}{volume_mla}{year_comma}{pages_mla}{doi_comma}',
    etAlThreshold: 3,
    authorStyle: 'mla',
    isBuiltIn: true,
  },
  {
    id: 'builtin-chicago',
    name: 'Chicago (Author-Date)',
    description: 'Chicago Manual of Style 17th ed. author-date reference',
    formatString: '{authors}. {year}. "{title}." {venue}{volume_chicago}{pages_colon}{doi_url}',
    etAlThreshold: 4,
    authorStyle: 'chicago',
    isBuiltIn: true,
  },
  {
    id: 'builtin-ieee',
    name: 'IEEE',
    description: 'Institute of Electrical and Electronics Engineers technical style',
    formatString: '{authors}, "{title}," {venue}{volume_ieee}{pages_ieee}, {year}{doi_comma}',
    etAlThreshold: 6,
    authorStyle: 'ieee',
    isBuiltIn: true,
  },
  {
    id: 'builtin-harvard',
    name: 'Harvard',
    description: 'Standard Harvard author-date academic reference',
    formatString: '{authors} ({year}) \'{title}\', {venue}{volume_issue}{pages_comma}{doi_available}',
    etAlThreshold: 3,
    authorStyle: 'harvard',
    isBuiltIn: true,
  },
  {
    id: 'builtin-bibtex',
    name: 'BibTeX',
    description: 'LaTeX / BibTeX @article entry',
    formatString: '@article{{citeKey},\n  author = {{authors}},\n  title = {{title}},\n  journal = {{venue}},\n  year = {{year}},\n  volume = {{volume}},\n  number = {{issue}},\n  pages = {{pages}},\n  doi = {{doi}}\n}',
    etAlThreshold: 50,
    authorStyle: 'bibtex',
    isBuiltIn: true,
  },
  {
    id: 'builtin-ris',
    name: 'RIS (Zotero / EndNote)',
    description: 'Standard RIS reference interchange format',
    formatString: 'TY  - JOUR\n{ris_authors}PY  - {year}\nTI  - {title}\nJO  - {venue}\nVL  - {volume}\nIS  - {issue}\nSP  - {pages}\nDO  - {doi}\nER  -',
    etAlThreshold: 50,
    authorStyle: 'ris',
    isBuiltIn: true,
  },
];

const insertTemplate = db.prepare(`
  INSERT OR IGNORE INTO citation_templates
  (id, name, description, format_string, et_al_threshold, author_style, is_built_in, created_by_user_id, created_at)
  VALUES (?, ?, ?, ?, ?, ?, 1, NULL, ?)
`);

const nowIso = new Date().toISOString();
for (const tpl of builtInTemplates) {
  insertTemplate.run(
    tpl.id,
    tpl.name,
    tpl.description,
    tpl.formatString,
    tpl.etAlThreshold,
    tpl.authorStyle,
    nowIso
  );
}

export function getSettings(): LibrarySettings {
  const rows = db.prepare('SELECT key, value FROM settings').all() as Array<{
    key: string;
    value: string;
  }>;
  const map = new Map(rows.map((r) => [r.key, r.value]));
  return {
    folderStructure: (map.get('folderStructure') as FolderStructure) || 'year_author_title',
    namingPattern: (map.get('namingPattern') as NamingPattern) || 'author_year_title',
    enableCrossref: map.get('enableCrossref') !== 'false',
    enableGeminiFallback: map.get('enableGeminiFallback') !== 'false',
    autoWatchInbox: map.get('autoWatchInbox') !== 'false',
    inboxDir: INBOX_DIR,
    libraryDir: LIBRARY_DIR,
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'),
  };
}

export function updateSettings(partial: Partial<LibrarySettings>): LibrarySettings {
  const upsert = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  );
  const allowed: Array<keyof LibrarySettings> = [
    'folderStructure',
    'namingPattern',
    'enableCrossref',
    'enableGeminiFallback',
    'autoWatchInbox',
  ];
  for (const key of allowed) {
    if (partial[key] !== undefined) {
      upsert.run(key, String(partial[key]));
    }
  }
  return getSettings();
}

export function logIngest(
  filename: string,
  status: 'ingested' | 'duplicate' | 'error',
  message: string,
  paperId: string | null = null
): void {
  db.prepare(
    'INSERT INTO ingest_logs (id, filename, status, message, paper_id, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(crypto.randomUUID(), filename, status, message, paperId, new Date().toISOString());
}
