# Folio — Academic PDF Organizer

**Folio** (`v1.1`) is a self-hosted, Docker-ready academic PDF library, discovery, supervision, and citation workspace. Drop research papers into a watched shared folder, upload them from the browser, import directly from Scholar Search via your institutional library proxy, follow journal RSS feeds, or sync with Google Drive—Folio extracts bibliographic metadata, organizes files into a clean directory tree, and provides an interactive PDF reader with highlights, pinned collaborative comments, ratings, messaging, and CSL-powered citations across desktop, tablet, and mobile devices.

---

## Key Features

- **Shared Folder & Web Ingestion**: Automatically watches a mounted inbox directory (`./shared-inbox`) on startup and in real time, alongside drag-and-drop browser uploads.
- **Scholar Search & Direct PDF Import**: Search Crossref and OpenAlex literature directly from the **Discover → Scholar Search** tab, save references into Citation Collections, and import open-access or authenticated institutional PDFs using your library proxy or browser-assisted cookie/URL fetch.
- **Workspace Default Library Proxy (with Personal Override & Revert)**: Administrators can configure a workspace-wide default institutional EZproxy / OpenAthens prefix in **Settings**. Every user inherits that default automatically and can optionally set a personal override or revert to the workspace default in one click.
- **Journal RSS & Atom Feeds**: Subscribe to academic journal RSS/Atom feeds in **Discover → Journal RSS Feeds**, track unread articles, bookmark items, and refresh feeds automatically or on demand.
- **Automated Metadata Extraction**: Parses embedded PDF metadata and text locally, enriches bibliographic fields via **Crossref DOI/title lookup**, and supports an optional **Gemini API** fallback when metadata is incomplete.
- **Structured File Renaming & Organization**: Moves and renames PDFs into structured folders (e.g. `2024/Vaswani - 2024 - Paper Title.pdf`) with configurable directory hierarchy and filename templates. Re-editing metadata automatically renames and moves the PDF on disk.
- **Per-User Google Drive & Shared Drive Sync**: Each user can connect their Google account in **Settings**, choose their own Google Drive or Shared Drive ingestion and storage folders, import PDFs into Folio, and archive renamed PDFs back to Drive.
- **Interactive PDF Reader & Annotations**: Built-in `pdfjs-dist` viewer supporting text selection, color-coded highlights, and comments pinned directly to quoted passages.
- **Searchable Tags, Collections & Full-Text Search**: Filter by collection, folder, year, read status, or tag, and search across titles, authors, DOIs, abstracts, tags, comments, and extracted PDF text.
- **3-Dimension Article Ratings & Reading Badges**: Score papers across **Quality**, **Interest**, and **Applicability**, track annual reading goals, and unlock configurable reading and library milestones.
- **Research Supervision & Shared Deadlines**: Supervisors and admins manage student cohorts with degree timeline progress bars, shared deadlines (with optional linked papers and per-user notification lead times), assigned readings, degree completion archival, and exportable **Student Supervision Records**.
- **Group Boards, Reading Now & Direct Messaging**: Collaborate on shared reading boards, highlight a current "Reading Now" paper for a group, and send `@username` direct messages.
- **Citation Studio & CSL Support**: One-click formatting and `.bib`/`.ris` export for APA, MLA, Chicago, IEEE, Harvard, BibTeX, RIS, plus custom patterns, `.csl` stylesheet uploads, and Zotero Style Repository imports.
- **Compact Metadata-Only Backups & Auto-Snapshots**: Administrators can export, upload, and restore lightweight JSON/gzip workspace backups containing all library metadata, collections, annotations, ratings, supervision records, RSS feeds, messages, and users—excluding bulky PDF binaries. Folio also creates automatic snapshots every 12 hours and retains the most recent 5.
- **Responsive Navigation & Mobile/Tablet Optimization**: Streamlined header with a **Discover** menu, profile utility menu, slide-over mobile/tablet navigation and filter drawers, and adaptive single-pane mobile switching for the PDF reader, Direct Messages, RSS Feeds, and Supervision workspace.

---

## Install with Docker & Docker Compose

### Prerequisites

- [Docker Engine](https://docs.docker.com/get-docker/) (24+)
- [Docker Compose v2](https://docs.docker.com/compose/install/) (`docker compose` plugin)

### 1. Clone the Repository

```bash
git clone <your-github-repo-url>
cd folio
```

### 2. Configure Environment Variables (Optional)

Create a `.env` file in the project root if you want to enable the optional Gemini AI metadata fallback:

```bash
cp .env.example .env
```

Edit `.env` and set `GEMINI_API_KEY` if desired (if omitted, Folio still runs normally using local PDF parsing + Crossref lookup):

```env
GEMINI_API_KEY="your-gemini-api-key"
```

### 3. Build and Start the Container

```bash
docker compose up -d --build
```

Docker Compose builds the multi-stage Node.js 22 image (including native SQLite bindings), compiles the Vite frontend, starts the Express server on port `3000`, and creates three persistent host directories alongside `docker-compose.yml`:

| Host Directory | Container Path | Purpose |
| :--- | :--- | :--- |
| `./shared-inbox` | `/data/inbox` | Watched shared drop folder for incoming PDFs |
| `./organized-library` | `/data/library` | Structured directory holding renamed PDFs |
| `./folio-data` | `/data` | Persistent SQLite database (`folio.db`) and metadata backups (`/data/backups`) |

### 4. First-Time Setup

1. Open **`http://localhost:3000`** in your browser.
2. Create the initial **Administrator** account (username, full name, optional recovery email, and password).
3. Copy and store the generated **Personal Recovery Key** (`FOLIO-...`) in a safe place.
4. Optionally configure your workspace's **Default Institutional Library Proxy URL** and **Metadata Backups** under **Profile → Settings**.
5. Drop PDFs into `./shared-inbox` on your host machine—or click **Upload PDF** in the top bar—to start organizing your library.

---

## Docker Configuration Reference

### `docker-compose.yml` Overview

```yaml
services:
  folio:
    build: .
    container_name: folio-pdf-organizer
    ports:
      - "3000:3000"
    environment:
      - NODE_ENV=production
      - PORT=3000
      - FOLIO_DATA_DIR=/data
      - FOLIO_INBOX_DIR=/data/inbox
      - FOLIO_LIBRARY_DIR=/data/library
      - GEMINI_API_KEY=${GEMINI_API_KEY:-}
    volumes:
      - ./shared-inbox:/data/inbox
      - ./organized-library:/data/library
      - ./folio-data:/data
    restart: unless-stopped
```

### Environment Variables

| Variable | Default in Docker | Description |
| :--- | :--- | :--- |
| `PORT` | `3000` | HTTP port exposed by the Folio server |
| `NODE_ENV` | `production` | Runs Express serving the built `dist/` bundle |
| `FOLIO_DATA_DIR` | `/data` | Directory where `folio.db` and `backups/` are stored |
| `FOLIO_INBOX_DIR` | `/data/inbox` | Watched shared folder scanned for new PDFs |
| `FOLIO_LIBRARY_DIR` | `/data/library` | Output root for renamed & structured PDFs |
| `GEMINI_API_KEY` | *(empty)* | Optional Google Gemini API key for AI metadata fallback |

### Backups & Disaster Recovery

- **Automatic Metadata Snapshots**: Folio saves a compressed `.json.gz` snapshot to `/data/backups` every 12 hours (retaining the latest 5 snapshots) containing all database records—papers metadata, notes, highlights, tags, ratings, citations, supervision history, messages, RSS feeds, settings, and user accounts—while omitting PDF binary files to keep backups fast and compact.
- **Manual Download & Restore**: Administrators can download an immediate `.json` backup, trigger a server snapshot, or upload and restore a `.json` / `.json.gz` backup directly from **Settings → Workspace Metadata Backups & Restore**.
- **Full File Backup**: Pair metadata backups with periodic copies of `./organized-library` so restored metadata entries continue pointing to their PDF files on disk.

---

## Optional: Google Drive Setup for Custom Self-Hosted Domains

If you host Folio on a custom domain (`https://folio.example.com`) and want users to sign in with Google Drive:

1. Ensure the **Google Drive API** is enabled in your Google Cloud project (`firebase-applet-config.json`).
2. Add your hosted origin (for example `http://localhost:3000` or `https://folio.example.com`) to **Authorized domains** in Firebase Authentication and **Authorized JavaScript origins** on your OAuth client.
3. Each user can then open **Settings → Personal Google Drive & Shared Drive Folders**, click **Sign in with Google**, and choose their own ingestion and storage folders.

---

## Local Development (Without Docker)

Requires **Node.js 22+** and native C++ build tools (`python3`, `make`, `g++`) for `better-sqlite3`.

```bash
# Install dependencies
npm install

# Copy example environment configuration
cp .env.example .env

# Run TypeScript server + Vite middleware in development mode on port 3000
npm run dev

# Type-check and build production assets
npm run lint
npm run build
```

---

## Tech Stack

- **Backend**: Node.js, Express, TypeScript (`tsx`), SQLite (`better-sqlite3`), `chokidar`, `multer`, `@google/genai`, `helmet`
- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Vite, `pdfjs-dist`, Firebase Auth (client-side Google Drive OAuth), `lucide-react`
