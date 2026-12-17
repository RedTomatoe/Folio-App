import Database from 'better-sqlite3';
import crypto from 'crypto';
import { DB_PATH, INBOX_DIR, LIBRARY_DIR, ensureDirectories } from './config.ts';
import { decryptSecret, encryptSecret, maskApiKey } from './crypto.ts';
import type {
  AcademicAvatarId,
  BadgeCategory,
  BadgeIconKey,
  BadgeMetric,
  BadgeTier,
  CitationTemplate,
  FolderStructure,
  LibrarySettings,
  NamingPattern,
  UserPublic,
  UserRole,
} from '../src/types/folio.ts';

export const ALL_MEMBERS_GROUP_ID = 'group-all-members';

ensureDirectories();

export const ALLOWED_AVATARS: readonly AcademicAvatarId[] = [
  'atom',
  'microscope',
  'dna',
  'telescope',
  'flask',
  'compass',
  'manuscript',
  'circuit',
] as const;

export function normalizeAvatarId(raw: unknown): AcademicAvatarId {
  if (typeof raw === 'string' && (ALLOWED_AVATARS as readonly string[]).includes(raw)) {
    return raw as AcademicAvatarId;
  }
  return 'atom';
}

export function normalizeFolderStructure(raw: unknown): FolderStructure {
  if (
    raw === 'year_author_title' ||
    raw === 'author_year_title' ||
    raw === 'flat_author_year_title'
  ) {
    return raw;
  }
  return 'flat_author_year_title';
}

export function normalizeNamingPattern(raw: unknown): NamingPattern {
  if (
    raw === 'author_year_title' ||
    raw === 'year_author_title' ||
    raw === 'author_paren_year_title'
  ) {
    return raw;
  }
  return 'author_year_title';
}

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
    role TEXT NOT NULL CHECK(role IN ('admin', 'supervisor', 'member')),
    is_active INTEGER NOT NULL DEFAULT 1,
    avatar_id TEXT NOT NULL DEFAULT 'atom',
    default_citation_template_id TEXT NOT NULL DEFAULT 'builtin-apa',
    default_collection TEXT NOT NULL DEFAULT 'all',
    folder_structure TEXT NOT NULL DEFAULT 'flat_author_year_title',
    naming_pattern TEXT NOT NULL DEFAULT 'author_year_title',
    encrypted_gemini_key TEXT NOT NULL DEFAULT '',
    gemini_key_hint TEXT NOT NULL DEFAULT '',
    library_proxy_url TEXT NOT NULL DEFAULT '',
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
    email_snapshot TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'resolved')),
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
    file_hash TEXT NOT NULL,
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
    deleted_at TEXT,
    added_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tags (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    bg_color TEXT NOT NULL DEFAULT '#f1f5f9',
    text_color TEXT NOT NULL DEFAULT '#334155'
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

  CREATE TABLE IF NOT EXISTS citation_collections (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS citation_collection_items (
    id TEXT PRIMARY KEY,
    collection_id TEXT NOT NULL REFERENCES citation_collections(id) ON DELETE CASCADE,
    paper_id TEXT REFERENCES papers(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    authors_json TEXT NOT NULL,
    year INTEGER,
    venue TEXT NOT NULL DEFAULT '',
    volume TEXT NOT NULL DEFAULT '',
    issue TEXT NOT NULL DEFAULT '',
    pages TEXT NOT NULL DEFAULT '',
    doi TEXT NOT NULL DEFAULT '',
    landing_url TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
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
    source_type TEXT NOT NULL DEFAULT 'template',
    csl_xml TEXT NOT NULL DEFAULT '',
    zotero_style_id TEXT NOT NULL DEFAULT '',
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
    type TEXT NOT NULL CHECK(type IN ('paper_shared', 'comment_mention', 'group_reading_now', 'supervisor_milestone')),
    paper_id TEXT REFERENCES papers(id) ON DELETE CASCADE,
    paper_title TEXT NOT NULL,
    comment_id TEXT REFERENCES comments(id) ON DELETE CASCADE,
    summary TEXT NOT NULL,
    batch_count INTEGER NOT NULL DEFAULT 1,
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL,
    sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    recipient_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    subject TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL,
    is_read INTEGER NOT NULL DEFAULT 0,
    deleted_by_sender INTEGER NOT NULL DEFAULT 0,
    deleted_by_recipient INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    read_at TEXT
  );

  CREATE TABLE IF NOT EXISTS groups (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    is_all_members INTEGER NOT NULL DEFAULT 0,
    created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    reading_now_paper_id TEXT REFERENCES papers(id) ON DELETE SET NULL,
    reading_now_note TEXT NOT NULL DEFAULT '',
    reading_now_set_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    reading_now_set_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS group_members (
    group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('admin', 'member')),
    added_at TEXT NOT NULL,
    PRIMARY KEY (group_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS group_messages (
    id TEXT PRIMARY KEY,
    group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    body TEXT NOT NULL,
    is_announcement INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS group_reads (
    group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    last_read_at TEXT NOT NULL,
    PRIMARY KEY (group_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS paper_reads (
    paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    read_at TEXT NOT NULL,
    read_year INTEGER NOT NULL,
    PRIMARY KEY (paper_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS badge_definitions (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL CHECK(category IN ('annual_reading', 'collection', 'tags', 'engagement')),
    metric TEXT NOT NULL CHECK(metric IN ('papers_read_year', 'papers_collected', 'distinct_tags', 'papers_rated_or_commented', 'group_messages')),
    threshold INTEGER NOT NULL CHECK(threshold >= 1),
    tier TEXT NOT NULL CHECK(tier IN ('bronze', 'silver', 'gold', 'platinum')),
    icon_key TEXT NOT NULL CHECK(icon_key IN ('book', 'flame', 'award', 'library', 'tag', 'compass', 'sparkles', 'message')),
    color_hex TEXT NOT NULL DEFAULT '#1e3a8a',
    is_yearly INTEGER NOT NULL DEFAULT 0,
    is_enabled INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS user_badges (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    badge_id TEXT NOT NULL REFERENCES badge_definitions(id) ON DELETE CASCADE,
    award_year INTEGER NOT NULL DEFAULT 0,
    progress_value INTEGER NOT NULL DEFAULT 0,
    earned_at TEXT NOT NULL,
    UNIQUE(user_id, badge_id, award_year)
  );

  CREATE TABLE IF NOT EXISTS paper_dismissals (
    paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    dismissed_at TEXT NOT NULL,
    PRIMARY KEY (paper_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS rss_feeds (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    feed_url TEXT NOT NULL,
    site_url TEXT NOT NULL DEFAULT '',
    is_enabled INTEGER NOT NULL DEFAULT 1,
    last_fetched_at TEXT,
    last_error TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(user_id, feed_url)
  );

  CREATE TABLE IF NOT EXISTS rss_entries (
    id TEXT PRIMARY KEY,
    feed_id TEXT NOT NULL REFERENCES rss_feeds(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    guid TEXT NOT NULL,
    title TEXT NOT NULL,
    link_url TEXT NOT NULL DEFAULT '',
    author TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    published_at TEXT NOT NULL,
    is_bookmarked INTEGER NOT NULL DEFAULT 0,
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    UNIQUE(feed_id, guid)
  );

  CREATE TABLE IF NOT EXISTS student_profiles (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    degree TEXT NOT NULL DEFAULT 'Doctorate' CHECK(degree IN ('Honours', 'Masters', 'Doctorate', 'Postdoc')),
    degree_status TEXT NOT NULL DEFAULT 'active' CHECK(degree_status IN ('active', 'completed')),
    completed_at TEXT NOT NULL DEFAULT '',
    expected_start_date TEXT NOT NULL DEFAULT '',
    expected_completion_date TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS supervision_links (
    student_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    supervisor_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    relationship_type TEXT NOT NULL CHECK(relationship_type IN ('primary', 'co_supervisor')),
    created_at TEXT NOT NULL,
    PRIMARY KEY (student_user_id, supervisor_user_id)
  );

  CREATE TABLE IF NOT EXISTS supervisor_paper_assignments (
    id TEXT PRIMARY KEY,
    supervisor_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    student_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    note TEXT NOT NULL DEFAULT '',
    assigned_at TEXT NOT NULL,
    UNIQUE(student_user_id, paper_id)
  );

  CREATE TABLE IF NOT EXISTS supervisor_milestones (
    id TEXT PRIMARY KEY,
    supervisor_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    student_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'other' CHECK(category IN ('chapter', 'meeting', 'reading', 'submission', 'report', 'other')),
    due_date TEXT NOT NULL,
    due_time TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    linked_paper_id TEXT REFERENCES papers(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'completed')),
    completed_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS supervision_records (
    id TEXT PRIMARY KEY,
    student_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    student_username TEXT NOT NULL,
    student_display_name TEXT NOT NULL,
    degree TEXT NOT NULL CHECK(degree IN ('Honours', 'Masters', 'Doctorate', 'Postdoc')),
    expected_start_date TEXT NOT NULL DEFAULT '',
    expected_completion_date TEXT NOT NULL DEFAULT '',
    completed_date TEXT NOT NULL,
    thesis_title TEXT NOT NULL DEFAULT '',
    outcome TEXT NOT NULL DEFAULT 'Completed',
    notes TEXT NOT NULL DEFAULT '',
    next_degree TEXT NOT NULL DEFAULT '',
    recorded_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS supervision_record_members (
    record_id TEXT NOT NULL REFERENCES supervision_records(id) ON DELETE CASCADE,
    supervisor_user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
    supervisor_username TEXT NOT NULL,
    supervisor_display_name TEXT NOT NULL,
    relationship_type TEXT NOT NULL CHECK(relationship_type IN ('primary', 'co_supervisor')),
    PRIMARY KEY (record_id, supervisor_username)
  );

  CREATE TABLE IF NOT EXISTS notification_preferences (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    notify_on_deadline_created INTEGER NOT NULL DEFAULT 1,
    notify_on_deadline_completed INTEGER NOT NULL DEFAULT 1,
    notify_upcoming_deadlines INTEGER NOT NULL DEFAULT 1,
    reminder_days_before INTEGER NOT NULL DEFAULT 3,
    notify_overdue_deadlines INTEGER NOT NULL DEFAULT 1,
    include_self_created INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS milestone_reminder_dispatches (
    milestone_id TEXT NOT NULL REFERENCES supervisor_milestones(id) ON DELETE CASCADE,
    recipient_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    stage TEXT NOT NULL CHECK(stage IN ('upcoming', 'overdue')),
    due_date_snapshot TEXT NOT NULL,
    dispatched_at TEXT NOT NULL,
    PRIMARY KEY (milestone_id, recipient_user_id, stage, due_date_snapshot)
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
ensureColumn('users', 'avatar_id', "TEXT NOT NULL DEFAULT 'atom'");
ensureColumn('users', 'default_citation_template_id', "TEXT NOT NULL DEFAULT 'builtin-apa'");
ensureColumn('users', 'default_collection', "TEXT NOT NULL DEFAULT 'all'");
ensureColumn('users', 'folder_structure', "TEXT NOT NULL DEFAULT 'flat_author_year_title'");
ensureColumn('users', 'naming_pattern', "TEXT NOT NULL DEFAULT 'author_year_title'");
ensureColumn('users', 'encrypted_gemini_key', "TEXT NOT NULL DEFAULT ''");
ensureColumn('users', 'gemini_key_hint', "TEXT NOT NULL DEFAULT ''");
ensureColumn('users', 'library_proxy_url', "TEXT NOT NULL DEFAULT ''");
ensureColumn(
  'student_profiles',
  'degree_status',
  "TEXT NOT NULL DEFAULT 'active' CHECK(degree_status IN ('active', 'completed'))"
);
ensureColumn('student_profiles', 'completed_at', "TEXT NOT NULL DEFAULT ''");

// Migrate legacy users CHECK constraint so 'supervisor' role is allowed
const usersTableDef = db
  .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'")
  .get() as { sql?: string } | undefined;

if (usersTableDef?.sql && !usersTableDef.sql.includes("'supervisor'")) {
  db.pragma('foreign_keys = OFF');
  try {
    db.transaction(() => {
      db.exec(`
        CREATE TABLE users_migrated (
          id TEXT PRIMARY KEY,
          username TEXT NOT NULL UNIQUE COLLATE NOCASE,
          display_name TEXT NOT NULL,
          email TEXT NOT NULL DEFAULT '',
          password_hash TEXT NOT NULL,
          recovery_code_hash TEXT,
          role TEXT NOT NULL CHECK(role IN ('admin', 'supervisor', 'member')),
          is_active INTEGER NOT NULL DEFAULT 1,
          avatar_id TEXT NOT NULL DEFAULT 'atom',
          default_citation_template_id TEXT NOT NULL DEFAULT 'builtin-apa',
          default_collection TEXT NOT NULL DEFAULT 'all',
          folder_structure TEXT NOT NULL DEFAULT 'flat_author_year_title',
          naming_pattern TEXT NOT NULL DEFAULT 'author_year_title',
          encrypted_gemini_key TEXT NOT NULL DEFAULT '',
          gemini_key_hint TEXT NOT NULL DEFAULT '',
          library_proxy_url TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL
        );

        INSERT INTO users_migrated (
          id, username, display_name, email, password_hash, recovery_code_hash,
          role, is_active, avatar_id, default_citation_template_id, default_collection,
          folder_structure, naming_pattern, encrypted_gemini_key, gemini_key_hint, library_proxy_url, created_at
        )
        SELECT
          id, username, display_name, email, password_hash, recovery_code_hash,
          role, is_active, avatar_id, default_citation_template_id, default_collection,
          folder_structure, naming_pattern, encrypted_gemini_key, gemini_key_hint, COALESCE(library_proxy_url, ''), created_at
        FROM users;

        DROP TABLE users;
        ALTER TABLE users_migrated RENAME TO users;
      `);
    })();
  } finally {
    db.pragma('foreign_keys = ON');
  }
}

ensureColumn('tags', 'bg_color', "TEXT NOT NULL DEFAULT '#f1f5f9'");
ensureColumn('tags', 'text_color', "TEXT NOT NULL DEFAULT '#334155'");

ensureColumn('papers', 'deleted_at', 'TEXT');

ensureColumn('comments', 'quote_text', "TEXT NOT NULL DEFAULT ''");
ensureColumn('comments', 'quote_page', 'INTEGER');
ensureColumn('comments', 'quote_rects_json', "TEXT NOT NULL DEFAULT '[]'");
ensureColumn('paper_ratings', 'created_at', "TEXT NOT NULL DEFAULT ''");

ensureColumn('citation_templates', 'source_type', "TEXT NOT NULL DEFAULT 'template'");
ensureColumn('citation_templates', 'csl_xml', "TEXT NOT NULL DEFAULT ''");
ensureColumn('citation_templates', 'zotero_style_id', "TEXT NOT NULL DEFAULT ''");
db.prepare(
  "UPDATE citation_templates SET source_type = 'builtin' WHERE is_built_in = 1 AND source_type = 'template'"
).run();

// Migrate legacy global UNIQUE(file_hash) on papers so each user can independently upload PDFs
// into their own isolated subfolder, and deleted items in Bin do not block re-upload.
const papersTableDef = db
  .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'papers'")
  .get() as { sql?: string } | undefined;

if (papersTableDef?.sql && /file_hash\s+TEXT\s+NOT\s+NULL\s+UNIQUE/i.test(papersTableDef.sql)) {
  db.pragma('foreign_keys = OFF');
  try {
    db.transaction(() => {
      db.exec(`
        CREATE TABLE papers_migrated (
          id TEXT PRIMARY KEY,
          owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          visibility TEXT NOT NULL DEFAULT 'private' CHECK(visibility IN ('private', 'shared_all', 'restricted')),
          file_hash TEXT NOT NULL,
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
          deleted_at TEXT,
          added_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        INSERT INTO papers_migrated (
          id, owner_id, visibility, file_hash, file_path, original_filename,
          title, authors_json, year, venue, volume, issue, pages, doi, abstract,
          full_text_excerpt, page_count, extraction_source, needs_review, deleted_at,
          added_at, updated_at
        )
        SELECT
          id, owner_id, visibility, file_hash, file_path, original_filename,
          title, authors_json, year, venue, volume, issue, pages, doi, abstract,
          full_text_excerpt, page_count, extraction_source, needs_review, deleted_at,
          added_at, updated_at
        FROM papers;

        DROP TABLE papers;
        ALTER TABLE papers_migrated RENAME TO papers;
      `);
    })();
  } finally {
    db.pragma('foreign_keys = ON');
  }
}

// Migrate legacy notifications CHECK constraint so group_reading_now & supervisor_milestone notifications are allowed.
const notifTableDef = db
  .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'notifications'")
  .get() as { sql?: string } | undefined;

if (
  notifTableDef?.sql &&
  (!notifTableDef.sql.includes('group_reading_now') ||
    !notifTableDef.sql.includes('supervisor_milestone'))
) {
  db.pragma('foreign_keys = OFF');
  try {
    db.transaction(() => {
      db.exec(`
        CREATE TABLE notifications_migrated (
          id TEXT PRIMARY KEY,
          recipient_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
          type TEXT NOT NULL CHECK(type IN ('paper_shared', 'comment_mention', 'group_reading_now', 'supervisor_milestone')),
          paper_id TEXT REFERENCES papers(id) ON DELETE CASCADE,
          paper_title TEXT NOT NULL,
          comment_id TEXT REFERENCES comments(id) ON DELETE CASCADE,
          summary TEXT NOT NULL,
          batch_count INTEGER NOT NULL DEFAULT 1,
          is_read INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        INSERT INTO notifications_migrated (
          id, recipient_user_id, actor_user_id, type, paper_id, paper_title,
          comment_id, summary, batch_count, is_read, created_at, updated_at
        )
        SELECT
          id, recipient_user_id, actor_user_id, type, paper_id, paper_title,
          comment_id, summary, batch_count, is_read, created_at, updated_at
        FROM notifications;

        DROP TABLE notifications;
        ALTER TABLE notifications_migrated RENAME TO notifications;
      `);
    })();
  } finally {
    db.pragma('foreign_keys = ON');
  }
}

db.exec(`
  CREATE UNIQUE INDEX IF NOT EXISTS idx_papers_owner_hash_active
  ON papers(owner_id, file_hash)
  WHERE deleted_at IS NULL;

  CREATE INDEX IF NOT EXISTS idx_messages_recipient
  ON messages(recipient_id, deleted_by_recipient, is_read, created_at);

  CREATE INDEX IF NOT EXISTS idx_messages_sender
  ON messages(sender_id, deleted_by_sender, created_at);

  CREATE INDEX IF NOT EXISTS idx_group_messages_group_created
  ON group_messages(group_id, created_at);

  CREATE INDEX IF NOT EXISTS idx_paper_reads_user_year
  ON paper_reads(user_id, read_year);

  CREATE INDEX IF NOT EXISTS idx_user_badges_user
  ON user_badges(user_id, award_year);

  CREATE INDEX IF NOT EXISTS idx_paper_dismissals_user
  ON paper_dismissals(user_id, paper_id);

  CREATE INDEX IF NOT EXISTS idx_rss_entries_user_published
  ON rss_entries(user_id, published_at DESC);

  CREATE UNIQUE INDEX IF NOT EXISTS idx_supervision_one_primary
  ON supervision_links(student_user_id)
  WHERE relationship_type = 'primary';

  CREATE INDEX IF NOT EXISTS idx_supervision_supervisor
  ON supervision_links(supervisor_user_id, relationship_type);

  CREATE INDEX IF NOT EXISTS idx_supervisor_assignments_student
  ON supervisor_paper_assignments(student_user_id, supervisor_user_id);

  CREATE INDEX IF NOT EXISTS idx_supervisor_milestones_student_due
  ON supervisor_milestones(student_user_id, due_date);

  CREATE INDEX IF NOT EXISTS idx_supervision_records_completed
  ON supervision_records(completed_date DESC, created_at DESC);

  CREATE INDEX IF NOT EXISTS idx_supervision_record_members_sup
  ON supervision_record_members(supervisor_user_id, relationship_type);
`);

const defaultSettings: Record<string, string> = {
  folderStructure: 'flat_author_year_title',
  namingPattern: 'author_year_title',
  enableCrossref: 'true',
  enableGeminiFallback: 'true',
  autoWatchInbox: 'true',
  defaultLibraryProxyUrl: '',
};

const insertSetting = db.prepare(
  'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)'
);
for (const [k, v] of Object.entries(defaultSettings)) {
  insertSetting.run(k, v);
}

const builtInTemplates: Array<Omit<CitationTemplate, 'createdAt' | 'sourceType'>> = [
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
  (id, name, description, format_string, et_al_threshold, author_style, is_built_in, source_type, created_by_user_id, created_at)
  VALUES (?, ?, ?, ?, ?, ?, 1, 'builtin', NULL, ?)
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

// Seed canonical All Members group message board
db.prepare(
  `INSERT OR IGNORE INTO groups (
     id, name, description, is_all_members, created_by_user_id,
     reading_now_paper_id, reading_now_note, reading_now_set_by_user_id, reading_now_set_at,
     created_at, updated_at
   ) VALUES (?, ?, ?, 1, NULL, NULL, '', NULL, NULL, ?, ?)`
).run(
  ALL_MEMBERS_GROUP_ID,
  'All Members Lounge',
  'General discussion, lab announcements, and shared Reading Now selections for all workspace members.',
  nowIso,
  nowIso
);

// Seed default achievement badges (yearly reading series + collection + tags + engagement)
const defaultBadges: Array<{
  id: string;
  slug: string;
  name: string;
  description: string;
  category: BadgeCategory;
  metric: BadgeMetric;
  threshold: number;
  tier: BadgeTier;
  iconKey: BadgeIconKey;
  colorHex: string;
  isYearly: boolean;
  sortOrder: number;
}> = [
  {
    id: 'badge-read-1',
    slug: 'first-page',
    name: 'First Page',
    description: 'Mark 1 paper as read during a calendar year.',
    category: 'annual_reading',
    metric: 'papers_read_year',
    threshold: 1,
    tier: 'bronze',
    iconKey: 'book',
    colorHex: '#92400e',
    isYearly: true,
    sortOrder: 10,
  },
  {
    id: 'badge-read-5',
    slug: 'seminar-reader',
    name: 'Seminar Reader',
    description: 'Complete 5 papers in a single calendar year.',
    category: 'annual_reading',
    metric: 'papers_read_year',
    threshold: 5,
    tier: 'silver',
    iconKey: 'flame',
    colorHex: '#1e40af',
    isYearly: true,
    sortOrder: 20,
  },
  {
    id: 'badge-read-15',
    slug: 'literature-scholar',
    name: 'Literature Scholar',
    description: 'Complete 15 papers in a single calendar year.',
    category: 'annual_reading',
    metric: 'papers_read_year',
    threshold: 15,
    tier: 'gold',
    iconKey: 'award',
    colorHex: '#b45309',
    isYearly: true,
    sortOrder: 30,
  },
  {
    id: 'badge-read-30',
    slug: 'deep-bibliophile',
    name: 'Deep Bibliophile',
    description: 'Complete 30 papers in a single calendar year.',
    category: 'annual_reading',
    metric: 'papers_read_year',
    threshold: 30,
    tier: 'platinum',
    iconKey: 'sparkles',
    colorHex: '#0f766e',
    isYearly: true,
    sortOrder: 40,
  },
  {
    id: 'badge-read-50',
    slug: 'canon-laureate',
    name: 'Canon Laureate',
    description: 'Complete 50 papers in a single calendar year.',
    category: 'annual_reading',
    metric: 'papers_read_year',
    threshold: 50,
    tier: 'platinum',
    iconKey: 'compass',
    colorHex: '#4338ca',
    isYearly: true,
    sortOrder: 50,
  },
  {
    id: 'badge-collect-5',
    slug: 'curators-shelf',
    name: "Curator's Shelf",
    description: 'Collect 5 active papers in your personal library.',
    category: 'collection',
    metric: 'papers_collected',
    threshold: 5,
    tier: 'bronze',
    iconKey: 'library',
    colorHex: '#334155',
    isYearly: false,
    sortOrder: 60,
  },
  {
    id: 'badge-collect-25',
    slug: 'lab-archivist',
    name: 'Lab Archivist',
    description: 'Collect 25 active papers in your personal library.',
    category: 'collection',
    metric: 'papers_collected',
    threshold: 25,
    tier: 'silver',
    iconKey: 'library',
    colorHex: '#1e3a8a',
    isYearly: false,
    sortOrder: 70,
  },
  {
    id: 'badge-collect-75',
    slug: 'grand-librarian',
    name: 'Grand Librarian',
    description: 'Collect 75 active papers in your personal library.',
    category: 'collection',
    metric: 'papers_collected',
    threshold: 75,
    tier: 'gold',
    iconKey: 'library',
    colorHex: '#b45309',
    isYearly: false,
    sortOrder: 80,
  },
  {
    id: 'badge-tags-5',
    slug: 'taxonomy-builder',
    name: 'Taxonomy Builder',
    description: 'Organize your papers with 5 distinct tags.',
    category: 'tags',
    metric: 'distinct_tags',
    threshold: 5,
    tier: 'silver',
    iconKey: 'tag',
    colorHex: '#0369a1',
    isYearly: false,
    sortOrder: 90,
  },
  {
    id: 'badge-tags-15',
    slug: 'tag-master',
    name: 'Tag Master',
    description: 'Organize your papers with 15 distinct tags.',
    category: 'tags',
    metric: 'distinct_tags',
    threshold: 15,
    tier: 'gold',
    iconKey: 'tag',
    colorHex: '#6d28d9',
    isYearly: false,
    sortOrder: 100,
  },
  {
    id: 'badge-review-5',
    slug: 'critical-reviewer',
    name: 'Critical Reviewer',
    description: 'Rate or annotate 5 research papers with comments.',
    category: 'engagement',
    metric: 'papers_rated_or_commented',
    threshold: 5,
    tier: 'silver',
    iconKey: 'sparkles',
    colorHex: '#047857',
    isYearly: false,
    sortOrder: 110,
  },
  {
    id: 'badge-group-5',
    slug: 'colloquium-voice',
    name: 'Colloquium Voice',
    description: 'Post 5 discussion messages in group boards.',
    category: 'engagement',
    metric: 'group_messages',
    threshold: 5,
    tier: 'bronze',
    iconKey: 'message',
    colorHex: '#1d4ed8',
    isYearly: false,
    sortOrder: 120,
  },
];

const insertBadge = db.prepare(`
  INSERT OR IGNORE INTO badge_definitions (
    id, slug, name, description, category, metric, threshold, tier,
    icon_key, color_hex, is_yearly, is_enabled, sort_order, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
`);
for (const b of defaultBadges) {
  insertBadge.run(
    b.id,
    b.slug,
    b.name,
    b.description,
    b.category,
    b.metric,
    b.threshold,
    b.tier,
    b.iconKey,
    b.colorHex,
    b.isYearly ? 1 : 0,
    b.sortOrder,
    nowIso,
    nowIso
  );
}

export const USER_PUBLIC_SELECT = `id, username, display_name, email, role, is_active, avatar_id, default_citation_template_id, default_collection, folder_structure, naming_pattern, gemini_key_hint, CASE WHEN encrypted_gemini_key != '' THEN 1 ELSE 0 END AS gemini_configured, library_proxy_url, created_at`;

export function userPublicColumns(alias: string): string {
  return `${alias}.id, ${alias}.username, ${alias}.display_name, ${alias}.email, ${alias}.role, ${alias}.is_active, ${alias}.avatar_id, ${alias}.default_citation_template_id, ${alias}.default_collection, ${alias}.folder_structure, ${alias}.naming_pattern, ${alias}.gemini_key_hint, CASE WHEN ${alias}.encrypted_gemini_key != '' THEN 1 ELSE 0 END AS gemini_configured, ${alias}.library_proxy_url, ${alias}.created_at`;
}

export interface RawUserRow {
  id: string;
  username: string;
  display_name: string;
  email: string;
  role: UserRole;
  is_active: number;
  avatar_id?: string | null;
  default_citation_template_id?: string | null;
  default_collection?: string | null;
  folder_structure?: string | null;
  naming_pattern?: string | null;
  gemini_configured?: number | boolean | null;
  gemini_key_hint?: string | null;
  library_proxy_url?: string | null;
  created_at: string;
  paper_count?: number;
}

export function getDefaultLibraryProxyUrl(): string {
  const row = db
    .prepare("SELECT value FROM settings WHERE key = 'defaultLibraryProxyUrl'")
    .get() as { value?: string } | undefined;
  return (row?.value || '').trim();
}

export function mapUserRowToPublic(row: RawUserRow): UserPublic {
  const customProxy = (row.library_proxy_url || '').trim();
  const defaultProxy = getDefaultLibraryProxyUrl();
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    email: row.email || '',
    role: row.role,
    isActive: Boolean(row.is_active),
    createdAt: row.created_at,
    ...(typeof row.paper_count === 'number' ? { paperCount: row.paper_count } : {}),
    avatarId: normalizeAvatarId(row.avatar_id),
    defaultCitationTemplateId: row.default_citation_template_id || 'builtin-apa',
    defaultCollection: row.default_collection || 'all',
    folderStructure: normalizeFolderStructure(row.folder_structure),
    namingPattern: normalizeNamingPattern(row.naming_pattern),
    geminiConfigured: Boolean(row.gemini_configured),
    geminiKeyHint: row.gemini_key_hint || '',
    libraryProxyUrl: customProxy,
    effectiveLibraryProxyUrl: customProxy || defaultProxy,
    isLibraryProxyCustom: Boolean(customProxy),
  };
}

export function setUserGeminiApiKey(
  userId: string,
  rawApiKey: string
): { geminiConfigured: boolean; geminiKeyHint: string } {
  const trimmed = rawApiKey.trim();
  if (trimmed.length < 16) {
    throw new Error('Please enter a valid Gemini API key');
  }
  const encrypted = encryptSecret(trimmed);
  const hint = maskApiKey(trimmed);
  db.prepare(
    'UPDATE users SET encrypted_gemini_key = ?, gemini_key_hint = ? WHERE id = ?'
  ).run(encrypted, hint, userId);
  return { geminiConfigured: true, geminiKeyHint: hint };
}

export function clearUserGeminiApiKey(userId: string): {
  geminiConfigured: boolean;
  geminiKeyHint: string;
} {
  db.prepare("UPDATE users SET encrypted_gemini_key = '', gemini_key_hint = '' WHERE id = ?").run(
    userId
  );
  return { geminiConfigured: false, geminiKeyHint: '' };
}

export function getUserGeminiApiKey(userId: string): string | null {
  const row = db
    .prepare('SELECT encrypted_gemini_key FROM users WHERE id = ?')
    .get(userId) as { encrypted_gemini_key?: string } | undefined;
  const payload = row?.encrypted_gemini_key?.trim();
  if (!payload) return null;
  try {
    const decrypted = decryptSecret(payload).trim();
    return decrypted || null;
  } catch {
    return null;
  }
}

export function getSettings(forUserId?: string): LibrarySettings {
  const rows = db.prepare('SELECT key, value FROM settings').all() as Array<{
    key: string;
    value: string;
  }>;
  const map = new Map(rows.map((r) => [r.key, r.value]));
  return {
    folderStructure: normalizeFolderStructure(map.get('folderStructure')),
    namingPattern: normalizeNamingPattern(map.get('namingPattern')),
    enableCrossref: map.get('enableCrossref') !== 'false',
    enableGeminiFallback: map.get('enableGeminiFallback') !== 'false',
    autoWatchInbox: map.get('autoWatchInbox') !== 'false',
    defaultLibraryProxyUrl: (map.get('defaultLibraryProxyUrl') || '').trim(),
    inboxDir: INBOX_DIR,
    libraryDir: LIBRARY_DIR,
    geminiConfigured: forUserId ? Boolean(getUserGeminiApiKey(forUserId)) : false,
  };
}

export function getUserOrganizationSettings(userId: string): LibrarySettings {
  const base = getSettings();
  const userRow = db
    .prepare('SELECT folder_structure, naming_pattern FROM users WHERE id = ?')
    .get(userId) as { folder_structure?: string | null; naming_pattern?: string | null } | undefined;
  if (!userRow) return base;
  return {
    ...base,
    folderStructure: userRow.folder_structure
      ? normalizeFolderStructure(userRow.folder_structure)
      : base.folderStructure,
    namingPattern: userRow.naming_pattern
      ? normalizeNamingPattern(userRow.naming_pattern)
      : base.namingPattern,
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
    'defaultLibraryProxyUrl',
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
