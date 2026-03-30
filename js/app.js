/**
 * BrandVault — app.js
 * Fetches layout.json from the Worker and renders all 4 section types.
 */

const API_BASE = "https://brandvault-worker.sethlievens.workers.dev/api";

// ---------------------------------------------------------------------------
// Bootstrap
// ---------------------------------------------------------------------------

document.addEventListener("DOMContentLoaded", async () => {
  try {
    const layout = await fetchLayout();
    renderPortalHeader(layout);
    renderSections(layout.sections || []);
  } catch (err) {
    console.error("Failed to load portal:", err);
    document.getElementById("app").innerHTML = `
      <div class="loading-screen">
        <p>Failed to load portal. Please try again.</p>
      </div>`;
  }
});

// ---------------------------------------------------------------------------
// API helpers
// ---------------------------------------------------------------------------

export async function fetchLayout() {
  const res = await fetch(`${API_BASE}/layout`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function saveLayout(layout) {
  const jwt = window.__bv_jwt || "";
  const res = await fetch(`${API_BASE}/layout`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      "Cf-Access-Jwt-Assertion": jwt,
    },
    body: JSON.stringify(layout),
  });
  if (!res.ok) throw new Error(`Save failed: HTTP ${res.status}`);
  return res.json();
}

export async function listFiles(prefix) {
  const res = await fetch(`${API_BASE}/files?prefix=${encodeURIComponent(prefix)}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function deleteFile(key) {
  const jwt = window.__bv_jwt || "";
  const res = await fetch(`${API_BASE}/files?key=${encodeURIComponent(key)}`, {
    method: "DELETE",
    headers: { "Cf-Access-Jwt-Assertion": jwt },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function renameFile(fromKey, toKey) {
  const jwt = window.__bv_jwt || "";
  const res = await fetch(`${API_BASE}/files/rename`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Cf-Access-Jwt-Assertion": jwt,
    },
    body: JSON.stringify({ fromKey, toKey }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export function downloadUrl(key) {
  return `${API_BASE}/download?key=${encodeURIComponent(key)}`;
}

// ---------------------------------------------------------------------------
// Layout state (shared with admin.js)
// ---------------------------------------------------------------------------

let _layout = null;

export function getLayout() { return _layout; }
export function setLayout(layout) { _layout = layout; }

// ---------------------------------------------------------------------------
// Portal header
// ---------------------------------------------------------------------------

function renderPortalHeader(layout) {
  _layout = layout;

  const wrap = document.getElementById("portal-header");
  if (!wrap) return;

  const logoHtml = layout.logoKey
    ? `<div class="portal-logo">
         <img src="${downloadUrl(layout.logoKey)}" alt="${escHtml(layout.portalName)} logo">
       </div>`
    : "";

  const taglineHtml = layout.tagline
    ? `<p class="portal-tagline">${escHtml(layout.tagline)}</p>`
    : "";

  wrap.innerHTML = `
    ${logoHtml}
    <div class="portal-header-text">
      <h1 class="portal-name" id="portal-name-display">${escHtml(layout.portalName || "Brand Portal")}</h1>
      ${taglineHtml}
    </div>
    <div class="portal-header-actions" id="portal-header-actions"></div>
  `;
}

// ---------------------------------------------------------------------------
// Section list
// ---------------------------------------------------------------------------

export function renderSections(sections) {
  const list = document.getElementById("sections-list");
  if (!list) return;
  list.innerHTML = "";

  const sorted = [...sections].sort((a, b) => a.order - b.order);
  for (const section of sorted) {
    const el = createSectionElement(section);
    if (el) list.appendChild(el);
  }
}

export function createSectionElement(section) {
  const block = document.createElement("div");
  block.className = "section-block";
  block.dataset.sectionId = section.id;

  const header = `
    <div class="section-header">
      <div class="section-drag-handle" title="Drag to reorder">
        ${iconGrip()}
      </div>
      <h2 class="section-title" data-edit-title="${section.id}">${escHtml(section.title)}</h2>
      <div class="section-header-actions">
        <button class="btn btn-ghost btn-sm btn-icon" data-action="edit-section" data-section-id="${section.id}" title="Edit section title">
          ${iconEdit()}
        </button>
        <button class="btn btn-ghost btn-sm btn-icon" data-action="delete-section" data-section-id="${section.id}" title="Delete section">
          ${iconTrash()}
        </button>
      </div>
    </div>`;

  let body = "";
  switch (section.type) {
    case "colors": body = renderColorsSection(section); break;
    case "fonts":  body = renderFontsSection(section);  break;
    case "files":  body = renderFilesSectionShell(section); break;
    case "links":  body = renderLinksSection(section);  break;
    default:       body = `<div class="section-body"><p class="text-muted">Unknown section type: ${escHtml(section.type)}</p></div>`;
  }

  block.innerHTML = header + body;

  // Load fonts asynchronously
  if (section.type === "fonts") {
    loadGoogleFonts(section.fonts || []);
  }

  // Load files asynchronously
  if (section.type === "files") {
    loadFilesIntoSection(block, section);
  }

  return block;
}

// ---------------------------------------------------------------------------
// Colors section
// ---------------------------------------------------------------------------

function renderColorsSection(section) {
  const colors = section.colors || [];

  const tilesHtml = colors.map((c, i) => `
    <div class="color-tile" data-color-index="${i}" data-section-id="${section.id}" role="button" tabindex="0"
         title="Click to copy ${escHtml(c.hex)}"
         aria-label="Copy ${escHtml(c.name)} color ${escHtml(c.hex)}">
      <div class="color-swatch" style="background-color: ${escHtml(c.hex)}">
        <span class="color-copy-hint">Click to copy</span>
        <div class="color-tile-edit">
          <button class="btn btn-ghost btn-icon btn-sm" data-action="edit-color"
                  data-section-id="${section.id}" data-color-index="${i}" style="color:white;" title="Edit">
            ${iconEdit()}
          </button>
          <button class="btn btn-ghost btn-icon btn-sm" data-action="delete-color"
                  data-section-id="${section.id}" data-color-index="${i}" style="color:white;" title="Delete">
            ${iconTrash()}
          </button>
        </div>
      </div>
      <div class="color-info">
        <div class="color-name">${escHtml(c.name)}</div>
        <div class="color-hex">${escHtml(c.hex)}</div>
        ${c.rgb ? `<div class="color-rgb">rgb(${escHtml(c.rgb)})</div>` : ""}
        ${c.usage ? `<div class="color-usage">${escHtml(c.usage)}</div>` : ""}
      </div>
    </div>`).join("");

  return `
    <div class="section-body">
      <div class="colors-grid" id="colors-grid-${section.id}">
        ${tilesHtml || `<div class="empty-state"><p>No colors yet. Add one to get started.</p></div>`}
      </div>
      <button class="btn btn-secondary btn-sm add-color-btn" data-action="add-color" data-section-id="${section.id}">
        ${iconPlus()} Add Color
      </button>
    </div>`;
}

// ---------------------------------------------------------------------------
// Fonts section
// ---------------------------------------------------------------------------

function renderFontsSection(section) {
  const fonts = section.fonts || [];

  const cardsHtml = fonts.map((f, i) => `
    <div class="font-card" data-font-index="${i}" data-section-id="${section.id}">
      <div class="font-card-header">
        <div class="font-meta">
          <span class="font-name">${escHtml(f.name)}</span>
          <span class="font-weight-label">Weight ${escHtml(String(f.weight || "400"))}</span>
        </div>
        <div style="display:flex;align-items:center;gap:8px;">
          <span class="font-usage">${escHtml(f.usage || "")}</span>
          <div class="section-header-actions" style="display:none">
            <button class="btn btn-ghost btn-sm btn-icon" data-action="edit-font"
                    data-section-id="${section.id}" data-font-index="${i}" title="Edit font">
              ${iconEdit()}
            </button>
            <button class="btn btn-ghost btn-sm btn-icon" data-action="delete-font"
                    data-section-id="${section.id}" data-font-index="${i}" title="Delete font">
              ${iconTrash()}
            </button>
          </div>
        </div>
      </div>
      <div class="font-card-body">
        <div class="font-specimen-large"
             style="font-family: '${escAttr(f.name)}', serif; font-weight: ${escAttr(String(f.weight || "700"))}">
          ${escHtml(f.sampleText || "The Quick Brown Fox Jumps Over The Lazy Dog")}
        </div>
        <div class="font-specimen-body"
             style="font-family: '${escAttr(f.name)}', sans-serif; font-weight: ${escAttr(String(f.weight || "400"))}">
          ${escHtml(f.sampleText || "The quick brown fox jumps over the lazy dog. 0123456789")}
        </div>
        <div class="font-actions">
          ${f.googleFontsUrl ? `<a class="font-download-link" href="${escAttr(f.googleFontsUrl)}" target="_blank" rel="noopener">
            ${iconExternalLink()} View on Google Fonts
          </a>` : ""}
        </div>
      </div>
    </div>`).join("");

  return `
    <div class="section-body">
      <div class="fonts-list" id="fonts-list-${section.id}">
        ${cardsHtml || `<div class="empty-state"><p>No fonts yet. Add one to get started.</p></div>`}
      </div>
      <button class="btn btn-secondary btn-sm" style="margin-top:16px;display:none"
              class="add-font-btn" data-action="add-font" data-section-id="${section.id}">
        ${iconPlus()} Add Font
      </button>
    </div>`;
}

function loadGoogleFonts(fonts) {
  for (const f of fonts) {
    if (!f.googleFontsUrl && !f.name) continue;
    const fontName = encodeURIComponent(f.name);
    const weight = f.weight || "400;700";
    const linkId = `gfont-${fontName}`;
    if (document.getElementById(linkId)) continue;
    const link = document.createElement("link");
    link.id = linkId;
    link.rel = "stylesheet";
    link.href = `https://fonts.googleapis.com/css2?family=${fontName}:wght@${encodeURIComponent(weight)}&display=swap`;
    document.head.appendChild(link);
  }
}

// ---------------------------------------------------------------------------
// Files section (shell — content loaded async)
// ---------------------------------------------------------------------------

function renderFilesSectionShell(section) {
  return `
    <div class="section-body" id="files-body-${section.id}">
      <div class="loading-screen" style="min-height:120px">
        <div class="spinner"></div>
      </div>
    </div>`;
}

async function loadFilesIntoSection(sectionEl, section) {
  const body = sectionEl.querySelector(`#files-body-${section.id}`);
  if (!body) return;
  try {
    const { files } = await listFiles(section.r2Prefix || "");
    body.innerHTML = renderFilesBody(section, files || []);
    attachFileSectionEvents(body, section);
  } catch (err) {
    body.innerHTML = `<div class="empty-state"><p>Failed to load files.</p></div>`;
  }
}

function renderFilesBody(section, files) {
  const toolbarHtml = `
    <div class="file-section-toolbar">
      <div class="batch-bar" id="batch-bar-${section.id}">
        <span id="batch-count-${section.id}">0 files selected</span>
        <span class="spacer"></span>
        <button class="btn btn-secondary btn-sm" data-action="batch-download" data-section-id="${section.id}">
          ${iconDownload()} Download ZIP
        </button>
        <button class="btn btn-ghost btn-sm" data-action="batch-clear" data-section-id="${section.id}">
          Clear
        </button>
      </div>
      <span class="spacer"></span>
      <div class="view-toggle">
        <button class="view-toggle-btn active" data-view="grid" data-section-id="${section.id}" title="Grid view">
          ${iconGrid()}
        </button>
        <button class="view-toggle-btn" data-view="list" data-section-id="${section.id}" title="List view">
          ${iconList()}
        </button>
      </div>
    </div>
    <div class="drop-zone" id="drop-zone-${section.id}" data-section-id="${section.id}">
      ${iconUpload()} Drop files here or
      <label style="color:var(--color-edit-border);text-decoration:underline;cursor:pointer">
        browse
        <input type="file" multiple style="display:none" data-action="file-input" data-section-id="${section.id}">
      </label>
      <div class="upload-progress-list" id="upload-list-${section.id}"></div>
    </div>`;

  const fileToolbarEdit = `
    <div class="file-section-upload-btn" style="display:none">
      <button class="btn btn-secondary btn-sm" data-action="upload-trigger" data-section-id="${section.id}">
        ${iconUpload()} Upload Files
      </button>
    </div>`;

  if (!files.length) {
    return toolbarHtml + fileToolbarEdit + `<div class="empty-state"><div class="empty-icon">📁</div><p>No files yet.</p></div>`;
  }

  const cards = files.map(f => renderFileCard(f, section.id)).join("");
  return toolbarHtml + fileToolbarEdit + `<div class="files-grid" id="files-grid-${section.id}">${cards}</div>`;
}

function renderFileCard(file, sectionId) {
  const name = file.name;
  const key = file.key;
  const ext = name.split(".").pop().toLowerCase();
  const isImage = ["png", "jpg", "jpeg", "webp", "gif", "svg"].includes(ext);
  const thumbKey = `previews/${name}.thumb.png`;

  let thumbHtml;
  if (isImage) {
    thumbHtml = `<img src="${downloadUrl(key)}" alt="${escAttr(name)}" loading="lazy" onerror="this.style.display='none'">`;
  } else {
    // Check for manual preview — try to load it, fall back to icon
    thumbHtml = `
      <img src="${downloadUrl(thumbKey)}" alt="preview" loading="lazy"
           onerror="this.parentElement.innerHTML=\`${escAttr(fileTypeIconHtml(ext))}\`">`;
  }

  const sizeStr = formatBytes(file.size || 0);
  const dateStr = file.uploaded ? new Date(file.uploaded).toLocaleDateString() : "";

  return `
    <div class="file-card" data-file-key="${escAttr(key)}" data-section-id="${sectionId}">
      <div class="file-select-check" data-action="select-file" data-file-key="${escAttr(key)}">
        ${iconCheck()}
      </div>
      <div class="file-thumb">${thumbHtml}</div>
      <div class="file-info">
        <div class="file-name" title="${escAttr(name)}">${escHtml(name)}</div>
        <div class="file-meta">
          <span>${sizeStr}</span>
          <span>${dateStr}</span>
        </div>
      </div>
      <div class="file-actions">
        <a href="${downloadUrl(key)}" download="${escAttr(name)}"
           class="btn btn-ghost btn-sm" title="Download">
          ${iconDownload()}
        </a>
        <button class="btn btn-ghost btn-sm admin-only" data-action="rename-file"
                data-file-key="${escAttr(key)}" data-file-name="${escAttr(name)}"
                data-section-id="${sectionId}" style="display:none" title="Rename">
          ${iconEdit()}
        </button>
        <button class="btn btn-ghost btn-sm admin-only" data-action="delete-file"
                data-file-key="${escAttr(key)}" data-section-id="${sectionId}"
                style="display:none" title="Delete">
          ${iconTrash()}
        </button>
      </div>
    </div>`;
}

function fileTypeIconHtml(ext) {
  return `<div class="file-type-icon">
    <svg width="32" height="40" viewBox="0 0 32 40" fill="none">
      <path d="M4 0h18l10 10v30H4z" fill="#e8e8e4" stroke="#d0d0cc" stroke-width="1"/>
      <path d="M22 0l10 10H22z" fill="#d0d0cc"/>
    </svg>
    <span class="file-type-ext">${escHtml(ext)}</span>
  </div>`;
}

function attachFileSectionEvents(body, section) {
  // View toggle
  body.querySelectorAll("[data-view]").forEach(btn => {
    btn.addEventListener("click", () => {
      const view = btn.dataset.view;
      body.querySelectorAll("[data-view]").forEach(b => b.classList.toggle("active", b.dataset.view === view));
      const grid = body.querySelector(`#files-grid-${section.id}`);
      if (grid) grid.classList.toggle("list-view", view === "list");
    });
  });

  // File selection for batch download
  body.addEventListener("click", e => {
    const selectBtn = e.target.closest("[data-action='select-file']");
    if (selectBtn) {
      const card = selectBtn.closest(".file-card");
      card.classList.toggle("selected");
      updateBatchBar(body, section.id);
    }
  });

  // Batch clear
  body.querySelectorAll("[data-action='batch-clear']").forEach(btn => {
    btn.addEventListener("click", () => {
      body.querySelectorAll(".file-card.selected").forEach(c => c.classList.remove("selected"));
      updateBatchBar(body, section.id);
    });
  });

  // Batch download
  body.querySelectorAll("[data-action='batch-download']").forEach(btn => {
    btn.addEventListener("click", () => {
      const keys = [...body.querySelectorAll(".file-card.selected")].map(c => c.dataset.fileKey);
      if (keys.length) triggerZipDownload(keys);
    });
  });
}

function updateBatchBar(body, sectionId) {
  const selected = body.querySelectorAll(".file-card.selected");
  const bar = body.querySelector(`#batch-bar-${sectionId}`);
  const count = body.querySelector(`#batch-count-${sectionId}`);
  if (bar) bar.classList.toggle("visible", selected.length > 0);
  if (count) count.textContent = `${selected.length} file${selected.length !== 1 ? "s" : ""} selected`;
}

async function triggerZipDownload(keys) {
  try {
    showToast("Preparing ZIP…", "info");
    const res = await fetch(`${API_BASE}/zip`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ keys }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "brandvault-assets.zip";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  } catch (err) {
    showToast("Failed to create ZIP", "error");
  }
}

// ---------------------------------------------------------------------------
// Links section
// ---------------------------------------------------------------------------

function renderLinksSection(section) {
  const links = section.links || [];

  const cardsHtml = links.map((l, i) => `
    <div class="link-card" data-link-index="${i}" data-section-id="${section.id}">
      <div class="link-icon">${iconLink()}</div>
      <div class="link-body">
        <div class="link-label">${escHtml(l.label)}</div>
        <div class="link-desc">${escHtml(l.description || "")}</div>
      </div>
      <div class="link-edit-actions">
        <button class="btn btn-ghost btn-sm btn-icon" data-action="edit-link"
                data-section-id="${section.id}" data-link-index="${i}" title="Edit">
          ${iconEdit()}
        </button>
        <button class="btn btn-ghost btn-sm btn-icon" data-action="delete-link"
                data-section-id="${section.id}" data-link-index="${i}" title="Delete">
          ${iconTrash()}
        </button>
      </div>
      <a href="${escAttr(l.url)}" target="_blank" rel="noopener" class="link-open-btn">
        Open ${iconExternalLink()}
      </a>
    </div>`).join("");

  return `
    <div class="section-body">
      <div class="links-list" id="links-list-${section.id}">
        ${cardsHtml || `<div class="empty-state"><p>No links yet. Add one to get started.</p></div>`}
      </div>
      <button class="btn btn-secondary btn-sm" style="margin-top:16px;display:none"
              data-action="add-link" data-section-id="${section.id}">
        ${iconPlus()} Add Link
      </button>
    </div>`;
}

// ---------------------------------------------------------------------------
// Toast
// ---------------------------------------------------------------------------

export function showToast(message, type = "info") {
  let container = document.querySelector(".toast-container");
  if (!container) {
    container = document.createElement("div");
    container.className = "toast-container";
    document.body.appendChild(container);
  }
  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => toast.remove(), 3000);
}

// ---------------------------------------------------------------------------
// Save indicator
// ---------------------------------------------------------------------------

export function showSaveIndicator() {
  const el = document.getElementById("save-indicator");
  if (!el) return;
  el.classList.remove("visible");
  void el.offsetWidth;
  el.classList.add("visible");
  setTimeout(() => el.classList.remove("visible"), 2500);
}

// ---------------------------------------------------------------------------
// Utility functions
// ---------------------------------------------------------------------------

export function escHtml(str) {
  if (str == null) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function escAttr(str) {
  return escHtml(str);
}

export function formatBytes(bytes) {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

export function generateId() {
  return "sec_" + Math.random().toString(36).slice(2, 10);
}

// ---------------------------------------------------------------------------
// SVG Icons (inline, no external dependencies)
// ---------------------------------------------------------------------------

function iconGrip() {
  return `<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
    <rect x="5" y="3" width="2" height="2" rx="1"/>
    <rect x="9" y="3" width="2" height="2" rx="1"/>
    <rect x="5" y="7" width="2" height="2" rx="1"/>
    <rect x="9" y="7" width="2" height="2" rx="1"/>
    <rect x="5" y="11" width="2" height="2" rx="1"/>
    <rect x="9" y="11" width="2" height="2" rx="1"/>
  </svg>`;
}

function iconEdit() {
  return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
    <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
  </svg>`;
}

function iconTrash() {
  return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <polyline points="3 6 5 6 21 6"/>
    <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
    <path d="M10 11v6M14 11v6"/>
    <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>
  </svg>`;
}

function iconPlus() {
  return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
    <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
  </svg>`;
}

function iconDownload() {
  return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
    <polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>
  </svg>`;
}

function iconUpload() {
  return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
    <polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>
  </svg>`;
}

function iconGrid() {
  return `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
    <rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/>
    <rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>
  </svg>`;
}

function iconList() {
  return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
    <line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/>
    <line x1="8" y1="18" x2="21" y2="18"/>
    <circle cx="3" cy="6" r="1" fill="currentColor"/><circle cx="3" cy="12" r="1" fill="currentColor"/>
    <circle cx="3" cy="18" r="1" fill="currentColor"/>
  </svg>`;
}

function iconLink() {
  return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/>
    <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>
  </svg>`;
}

function iconExternalLink() {
  return `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>
    <polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>
  </svg>`;
}

function iconCheck() {
  return `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
    <polyline points="20 6 9 17 4 12"/>
  </svg>`;
}
