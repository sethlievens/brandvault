# BrandVault

A self-hostable, open-source brand asset portal. Centralize your organization's colors, fonts, logos, design files, and external links — all on Cloudflare's free tier.

## Stack

| Layer | Technology |
|---|---|
| Frontend | Vanilla HTML / CSS / JS (no build step) |
| Hosting | Cloudflare Pages |
| Storage | Cloudflare R2 |
| API | Cloudflare Worker |
| Auth | Cloudflare Access (email OTP) |
| Drag & Drop | SortableJS (vendored) |

---

## Project Structure

```
brandvault/
  index.html              Main portal page
  css/style.css           All styles (CSS custom properties for theming)
  js/
    app.js                Fetch layout, render all section types
    admin.js              Drag-drop, section CRUD, inline editing
    upload.js             Multipart upload with progress + retry
    auth.js               Cloudflare Access JWT check, role gating
  vendor/
    sortable.min.js       SortableJS (vendored, no CDN dependency)
  worker/
    index.js              Cloudflare Worker — all API endpoints
    wrangler.toml         Worker config — R2 binding, routes
    seed/
      layout.json         Initial portal structure (upload to R2 root)
      roles.json          Initial admin/collaborator list (upload to R2 root)
```

---

## Deployment

### 1. Cloudflare Account

Create a free account at https://dash.cloudflare.com

### 2. Create the R2 Bucket

In the Cloudflare dashboard → R2 → Create bucket → name it `brandvault-assets`.

### 3. Upload Seed Files

Upload `worker/seed/layout.json` and `worker/seed/roles.json` to the **root** of the bucket.

Edit `roles.json` first to add your admin email before uploading.

### 4. Cloudflare Access (optional but recommended)

Create an Access Application to protect write operations:
- Application type: Self-hosted
- Domain: your-portal.pages.dev
- Policy: Allow specific emails
- Auth method: One-time PIN

Note the **Team Domain** (e.g. `yourteam.cloudflareaccess.com`) — you'll need it.

### 5. Deploy the Worker

```bash
cd worker
npm install -g wrangler   # if not already installed
wrangler login
wrangler deploy
```

The Worker will be available at `brandvault-worker.<your-account>.workers.dev`.

### 6. Deploy the Frontend (Cloudflare Pages)

Option A — Connect GitHub repo:
1. Push this repo to GitHub
2. In Cloudflare Pages → Create project → Connect to Git
3. Build command: *(leave blank — no build step)*
4. Build output directory: `/` (project root)
5. Deploy

Option B — Direct upload:
```bash
wrangler pages deploy . --project-name brandvault
```

### 7. Wire the Worker to Your Pages Domain

In `wrangler.toml`, add a route or use the Pages Functions proxy to forward `/api/*` to your Worker.

For Cloudflare Pages, the simplest approach is to add the Worker URL in your JS:
- In `js/app.js`, change `const API_BASE = "/api"` to point to your Worker URL during development.
- In production, use a Pages proxy rule: `/api/*` → `https://brandvault-worker.yourname.workers.dev/api/*`

---

## Fonts

BrandVault's UI chrome uses:
- **Sentinel** (Hoefler&Co) — large section titles and portal name
- **Gotham** (Hoefler&Co) — all body text, labels, and UI

These are licensed commercial fonts. To use them:
1. Obtain licenses from https://www.typography.com
2. Place font files in `/fonts/` directory
3. The `@font-face` declarations in `css/style.css` will pick them up automatically

**Without the font files**, the UI falls back gracefully to:
- Sentinel → Georgia / Times New Roman (serif)
- Gotham → Inter / system-ui / sans-serif

---

## Local Development

```bash
cd worker
wrangler dev
```

This starts a local Worker on `http://localhost:8787` with R2 emulated via Miniflare.

For the frontend, serve the project root with any static file server:
```bash
npx serve .
# or
python -m http.server 3000
```

Open `http://localhost:3000` — the frontend will talk to the local Worker at port 8787.

---

## Configuration

### Roles (`roles.json`)

Stored in the R2 bucket root. Edit via the admin UI or upload directly.

```json
{
  "admins": ["you@yourorg.com"],
  "collaborators": ["teammate@yourorg.com"]
}
```

- **Admins**: Full CRUD on all content, sections, files, and roles
- **Collaborators**: Upload files and add links only
- **Public**: Read-only portal access (no auth required)

### Layout (`layout.json`)

The single source of truth for all portal content. Stored in R2 bucket root.
The admin UI writes to it automatically; you can also edit it directly in R2.

---

## Section Types

| Type | What it shows |
|---|---|
| `colors` | Color swatches — click to copy hex |
| `fonts` | Live Google Font specimens |
| `files` | Browse/download files from R2 with thumbnail previews |
| `links` | External links (Canva, Drive, Figma, etc.) |

---

## File Preview Strategy

| File type | Preview |
|---|---|
| PNG, JPG, WebP, GIF | Rendered inline as thumbnail |
| SVG | Rendered inline in browser |
| .ai, .psd, .indd, .sketch | Looks for `previews/filename.ext.thumb.png` in R2; shows file-type icon if not found |
| PDF | Same convention-based preview (upload `filename.pdf.thumb.png` to `previews/`) |

---

## Architecture Notes

- No build step. No npm for the frontend. Pure ES modules in modern browsers.
- Worker uses R2 binding (`env.BUCKET`) — no AWS SDK, no credentials.
- `layout.json` is the single source of truth for portal structure.
- All section IDs use the pattern `sec_` + random 8-char string.
- Auto-save on every admin edit (debounced 500ms).
- Large file uploads (>5MB) use R2 multipart with 4 parallel chunks and 3-retry logic.
