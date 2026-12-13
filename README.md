# Folio — Academic PDF Organizer

**Folio** is a self-hosted, Docker-ready academic PDF library and citation workspace built with Google AI Studio. Drop research papers into a watched shared folder, upload them from the browser, or pull them from a personal Google Drive / Shared Drive folder—Folio extracts bibliographic metadata, renames and organizes files into a clean directory tree, and provides an interactive PDF reader with highlights, pinned collaborative comments, ratings, and templated citations.

---

## Key Features

- **Shared Folder & Web Ingestion**: Automatically watches a mounted inbox directory (`./shared-inbox`) on startup and in real time, alongside drag-and-drop browser uploads.
- **Automated Metadata Extraction**: Parses embedded PDF metadata and text locally, enriches bibliographic fields via **Crossref DOI/title lookup**, and supports an optional **Gemini API** fallback when metadata is incomplete.
- **Structured File Renaming & Organization**: Moves and renames PDFs into structured folders (e.g. `2024/Vaswani - 2024 - Paper Title.pdf`) with configurable directory hierarchy and filename templates. Re-editing metadata automatically renames and moves the PDF on disk.
- **Per-User Google Drive & Shared Drive Sync**: Each user can connect their Google account in **Settings**, choose their own Google Drive or Shared Drive ingestion and storage folders, import PDFs into Folio, and archive renamed PDFs back to Drive.
- **Interactive PDF Reader & Annotations**: Built-in `pdfjs-dist` viewer supporting text selection, color-coded highlights, and comments pinned directly to quoted passages.
- **Searchable Tags, Comments & Full-Text Search**: Filter by collection, folder, year, or tag, and search across titles, authors, DOIs, abstracts, tags, comments, and extracted PDF text.
- **3-Dimension Article Ratings**: Readers can score papers from 1 to 5 stars across **Quality**, **Interest**, and **Applicability**, view reviewer breakdowns, and sort the library by rating.
- **Multi-User Access Control & Sharing**: First registered user becomes Administrator; create member/admin accounts with optional recovery emails, share papers privately, with specific collaborators (read/edit), or workspace-wide, `@mention` users in comments to share notes and access, and receive batched notifications.
- **Password Recovery**: Supports personal recovery keys, 1-hour administrator-issued reset codes, self-service profile/email editing, and a non-enumerating admin reset-request queue.
- **Citation Studio**: One-click formatting and `.bib`/`.ris` export for APA, MLA, Chicago, IEEE, Harvard, BibTeX, RIS, plus custom user-defined citation templates.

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
| `./folio-data` | `/data` | Persistent SQLite database (`folio.db`) |

### 4. First-Time Setup

1. Open **`http://localhost:3000`** in your browser.
2. Create the initial **Administrator** account (username, full name, optional recovery email, and password).
3. Copy and store the generated **Personal Recovery Key** (`FOLIO-...`) in a safe place.
4. Drop PDFs into `./shared-inbox` on your host machine—or click **Upload PDF** in the top bar—to start organizing your library.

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
| `FOLIO_DATA_DIR` | `/data` | Directory where `folio.db` is stored |
| `FOLIO_INBOX_DIR` | `/data/inbox` | Watched shared folder scanned for new PDFs |
| `FOLIO_LIBRARY_DIR` | `/data/library` | Output root for renamed & structured PDFs |
| `GEMINI_API_KEY` | *(empty)* | Optional Google Gemini API key for AI metadata fallback |

### Useful Docker Compose Commands

```bash
# View container logs
docker compose logs -f folio

# Rebuild and restart after pulling updates
git pull
docker compose up -d --build

# Stop the service (preserves data in mounted folders)
docker compose down

# Trigger an immediate shared-inbox scan or manage users via the web UI
```

> **Backups:** Back up `./folio-data/folio.db` and `./organized-library` together so database file paths stay synchronized with your PDFs on disk.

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

- **Backend**: Node.js, Express, TypeScript (`tsx`), SQLite (`better-sqlite3`), `chokidar`, `multer`, `@google/genai`
- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Vite, `pdfjs-dist`, Firebase Auth (client-side Google Drive OAuth), `lucide-react`
