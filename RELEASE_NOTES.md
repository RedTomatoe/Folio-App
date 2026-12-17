# Release Notes — Folio v1.1

## Highlights

Folio **v1.1** introduces workspace-wide library proxy defaults, compact metadata-only backups with automatic snapshot retention, a reorganized top navigation bar, and full mobile and tablet responsiveness across every workspace view.

---

## What's New

### Workspace Default Library Proxy with Override & Revert
- **Admin Workspace Default**: Administrators can now set a workspace-wide default **Library Proxy URL** (e.g., EZproxy or OpenAthens prefix) in **Settings → Workspace Settings**.
- **Automatic Inheritance**: All workspace users automatically inherit the admin-configured proxy prefix in **Scholar Search** without needing individual configuration.
- **Per-User Override & Revert**: Users can still customize their own proxy URL in **Settings → Institutional Library Proxy** and click **Revert to Default** at any time to clear their override and return to the workspace default.

### Compact Metadata-Only Backups & Automatic Snapshots
- **Lightweight Exports**: Administrators can download a full `.json` backup or save compressed `.json.gz` snapshots on the server from **Settings → Workspace Metadata Backups & Restore**.
- **PDFs Excluded for Small Size**: Backups export all database records—paper metadata, tags, collections, highlights, comments, ratings, citations, supervision records, messages, RSS feeds, settings, and user accounts—while excluding PDF binary files on disk so backups stay small and portable.
- **Periodic Auto-Backups with Retention**: Folio automatically generates a compressed backup every **12 hours** (including startup catch-up) and retains the **5 most recent snapshots**.
- **One-Click & Upload Restore**: Admins can restore directly from any retained server snapshot or upload a `.json` / `.json.gz` backup file, while preserving their active administrator session.

### Reorganized Top Navigation Bar
- **Streamlined 3-Zone Header**:
  - **Primary Workspace Tabs**: `Library`, `Discover` dropdown (`Scholar Search`, `Journal RSS Feeds`), `Citations`, `Messages`, and `Supervisor` / `My Supervision`.
  - **Action & Account Menu**: `Upload PDF` CTA and a clean **Profile Dropdown** housing `Reading Progress & Badges`, `Users & Access` (admin), `Profile, Drive & Settings`, and `Sign Out`.
- **Responsive Mobile & Tablet Drawer**: Screen widths below `lg` automatically collapse top navigation links into an accessible slide-over menu with touch-friendly `44px+` controls.

### Desktop, Mobile, and Tablet Optimization
- **Library Workspace**: Sidebar collections and facet filters move into an on-demand slide-over drawer on mobile and tablet, and the paper detail workspace adds a segmented `PDF Reader` / `Inspector & Notes` switcher on smaller screens.
- **Messages, RSS Feeds & Supervision**: Split-pane views (Group Boards / Inbox / Message Detail, Journal RSS Sidebar / Reader, and Student Directory / Workspace) adapt cleanly to single-pane drill-down navigation on narrow screens.
- **Tables & Modals**: Wide tables scroll smoothly within bounded containers, search/filter toolbars wrap cleanly without horizontal overflow, and modals stay safely within `100dvh`.

### Privacy, Versioning & Security Hygiene
- Removed institution-specific sample domains and identifiers across UI placeholders and documentation.
- Updated `scripts/compute-version.mjs` to cleanly build release tags without pre-release suffixes (`v1.1`).
- Builds on hardened HTTP security headers (CSP, frame protection, `X-Content-Type-Options`, HSTS, and locally bundled typography).
