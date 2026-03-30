/**
 * BrandVault — admin.js
 * Section drag-drop, CRUD (add/edit/delete), inline editing for
 * colors, fonts, links. Wires to PUT /api/layout via app.js helpers.
 */

import {
  getLayout, setLayout, saveLayout, fetchLayout,
  renderSections, createSectionElement,
  showToast, showSaveIndicator, escHtml, escAttr, generateId,
} from "./app.js";

const CHUNK_SIZE = 5 * 1024 * 1024; // 5MB

let sortable = null;
let saveTimer = null;
let isEditMode = false;

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------

export function initAdmin(role) {
  renderAdminControls(role);

  if (role === "admin" || role === "collaborator") {
    // Attach delegated event listeners for all admin actions
    document.addEventListener("click", handleAdminClick);
    document.addEventListener("change", handleAdminChange);
  }
}

// ---------------------------------------------------------------------------
// Edit mode toggle
// ---------------------------------------------------------------------------

function renderAdminControls(role) {
  const actionsEl = document.getElementById("portal-header-actions");
  if (!actionsEl) return;

  const saveIndicator = `<span class="save-indicator" id="save-indicator">
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
         stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
      <polyline points="20 6 9 17 4 12"/>
    </svg> Saved
  </span>`;

  const userEmail = window.__bv_email || "";
  const userBadge = userEmail
    ? `<span class="user-badge"><strong>${escHtml(userEmail)}</strong> · ${escHtml(role)}</span>`
    : "";

  const editBtn = `<button class="edit-toggle-btn" id="edit-toggle-btn" title="Toggle edit mode">
    <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
      <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
    </svg>
    Edit Portal
  </button>`;

  actionsEl.innerHTML = saveIndicator + userBadge + editBtn;

  document.getElementById("edit-toggle-btn")?.addEventListener("click", () => {
    isEditMode = !isEditMode;
    applyEditMode(isEditMode, role);
  });
}

function applyEditMode(active, role) {
  isEditMode = active;
  document.body.classList.toggle("edit-mode", active);
  document.getElementById("edit-toggle-btn")?.classList.toggle("active", active);

  document.querySelectorAll(".section-block").forEach(el => {
    el.classList.toggle("edit-mode", active);
  });

  // Show/hide per-role admin elements
  document.querySelectorAll(".admin-only").forEach(el => {
    el.style.display = active && role === "admin" ? "" : "none";
  });

  // Show font add buttons (they use display:none style inline)
  document.querySelectorAll("[data-action='add-font'], [data-action='add-link']").forEach(el => {
    el.style.display = active ? "inline-flex" : "none";
  });

  if (active) {
    initSortable();
  } else {
    destroySortable();
  }
}

// ---------------------------------------------------------------------------
// SortableJS drag-drop for sections
// ---------------------------------------------------------------------------

function initSortable() {
  if (typeof Sortable === "undefined") {
    console.warn("SortableJS not loaded");
    return;
  }
  const list = document.getElementById("sections-list");
  if (!list) return;

  sortable = Sortable.create(list, {
    handle: ".section-drag-handle",
    animation: 150,
    ghostClass: "sortable-ghost",
    chosenClass: "sortable-chosen",
    onEnd: () => {
      const items = [...list.querySelectorAll(".section-block")];
      const layout = getLayout();
      if (!layout) return;
      items.forEach((el, i) => {
        const id = el.dataset.sectionId;
        const section = layout.sections.find(s => s.id === id);
        if (section) section.order = i;
      });
      scheduleLayoutSave(layout);
    },
  });
}

function destroySortable() {
  if (sortable) {
    sortable.destroy();
    sortable = null;
  }
}

// ---------------------------------------------------------------------------
// Debounced layout save
// ---------------------------------------------------------------------------

function scheduleLayoutSave(layout) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => persistLayout(layout), 500);
}

async function persistLayout(layout) {
  try {
    await saveLayout(layout);
    showSaveIndicator();
  } catch (err) {
    showToast("Failed to save: " + err.message, "error");
  }
}

// ---------------------------------------------------------------------------
// Delegated click handler
// ---------------------------------------------------------------------------

function handleAdminClick(e) {
  const btn = e.target.closest("[data-action]");
  if (!btn) return;

  const action = btn.dataset.action;
  const sectionId = btn.dataset.sectionId;

  switch (action) {
    // Section management
    case "delete-section": confirmDeleteSection(sectionId); break;
    case "edit-section":   openEditSectionTitle(sectionId); break;
    case "add-section":    openAddSectionModal(); break;

    // Colors
    case "add-color":      openAddColorModal(sectionId); break;
    case "edit-color":     openEditColorModal(sectionId, parseInt(btn.dataset.colorIndex)); break;
    case "delete-color":   confirmDeleteColor(sectionId, parseInt(btn.dataset.colorIndex)); break;

    // Fonts
    case "add-font":       openAddFontModal(sectionId); break;
    case "edit-font":      openEditFontModal(sectionId, parseInt(btn.dataset.fontIndex)); break;
    case "delete-font":    confirmDeleteFont(sectionId, parseInt(btn.dataset.fontIndex)); break;

    // Links
    case "add-link":       openAddLinkModal(sectionId); break;
    case "edit-link":      openEditLinkModal(sectionId, parseInt(btn.dataset.linkIndex)); break;
    case "delete-link":    confirmDeleteLink(sectionId, parseInt(btn.dataset.linkIndex)); break;

    // Files
    case "delete-file":    confirmDeleteFileFn(btn.dataset.fileKey, sectionId); break;
    case "rename-file":    openRenameFileModal(btn.dataset.fileKey, btn.dataset.fileName, sectionId); break;
    case "upload-trigger": triggerUploadInput(sectionId); break;

    // Color tile click-to-copy (public)
    default: break;
  }

  // Color tile click-to-copy (handle on tile itself)
  const colorTile = e.target.closest(".color-tile");
  if (colorTile && !btn) {
    const hex = colorTile.querySelector(".color-hex")?.textContent;
    if (hex) copyToClipboard(hex);
  }
}

function handleAdminChange(e) {
  if (e.target.dataset.action === "file-input") {
    const sectionId = e.target.dataset.sectionId;
    handleFileInputChange(e.target.files, sectionId);
  }
}

// ---------------------------------------------------------------------------
// Section CRUD
// ---------------------------------------------------------------------------

function confirmDeleteSection(sectionId) {
  const layout = getLayout();
  const section = layout?.sections.find(s => s.id === sectionId);
  if (!section) return;

  openConfirmModal(
    "Delete Section",
    `Delete "<strong>${escHtml(section.title)}</strong>"? This removes it from the portal but does NOT delete files from storage.`,
    "Delete",
    async () => {
      layout.sections = layout.sections.filter(s => s.id !== sectionId);
      await persistLayout(layout);
      document.querySelector(`[data-section-id="${sectionId}"].section-block`)?.remove();
      showToast("Section deleted", "success");
    }
  );
}

function openEditSectionTitle(sectionId) {
  const layout = getLayout();
  const section = layout?.sections.find(s => s.id === sectionId);
  if (!section) return;

  const titleEl = document.querySelector(`[data-edit-title="${sectionId}"]`);
  if (!titleEl) return;

  const input = document.createElement("input");
  input.type = "text";
  input.className = "section-title-input";
  input.value = section.title;
  titleEl.replaceWith(input);
  input.focus();
  input.select();

  const commit = async () => {
    const newTitle = input.value.trim() || section.title;
    section.title = newTitle;
    const h2 = document.createElement("h2");
    h2.className = "section-title";
    h2.dataset.editTitle = sectionId;
    h2.textContent = newTitle;
    input.replaceWith(h2);
    await scheduleLayoutSave(layout);
  };

  input.addEventListener("blur", commit);
  input.addEventListener("keydown", e => {
    if (e.key === "Enter") { e.preventDefault(); commit(); }
    if (e.key === "Escape") { input.value = section.title; commit(); }
  });
}

function openAddSectionModal() {
  const sectionTypes = [
    { type: "colors", icon: "🎨", name: "Colors",     desc: "Color palette swatches" },
    { type: "fonts",  icon: "Aa", name: "Typography", desc: "Font specimens" },
    { type: "files",  icon: "📁", name: "Files",      desc: "Downloadable files" },
    { type: "links",  icon: "🔗", name: "Links",      desc: "External links & templates" },
  ];

  let selectedType = "files";

  const typeGrid = sectionTypes.map(st => `
    <div class="section-type-option ${st.type === selectedType ? "selected" : ""}" data-type="${st.type}">
      <div class="type-icon">${st.icon}</div>
      <div class="type-name">${st.name}</div>
      <div class="type-desc">${st.desc}</div>
    </div>`).join("");

  const content = `
    <div class="section-type-grid">${typeGrid}</div>
    <div class="field">
      <label>Section Title</label>
      <input type="text" id="new-section-title" placeholder="e.g. Logos, Social Media Assets" value="">
    </div>
    <div class="field" id="prefix-field" style="">
      <label>Folder Name (R2 prefix)</label>
      <input type="text" id="new-section-prefix" placeholder="e.g. logos, social-media">
      <small style="color:var(--color-text-muted);font-size:0.75rem;">Files will be stored at files/{folder-name}/</small>
    </div>`;

  openModal("Add Section", content, "Create", async () => {
    const title = document.getElementById("new-section-title").value.trim();
    const prefix = document.getElementById("new-section-prefix").value.trim().replace(/^\/|\/$/g, "");

    if (!title) { showToast("Please enter a section title", "error"); return false; }
    if (selectedType === "files" && !prefix) { showToast("Please enter a folder name", "error"); return false; }

    const layout = getLayout();
    const maxOrder = Math.max(-1, ...(layout.sections?.map(s => s.order) || []));

    const newSection = {
      id: generateId(),
      type: selectedType,
      title,
      order: maxOrder + 1,
    };

    if (selectedType === "files")  newSection.r2Prefix = `files/${prefix}/`;
    if (selectedType === "colors") newSection.colors = [];
    if (selectedType === "fonts")  newSection.fonts = [];
    if (selectedType === "links")  newSection.links = [];

    layout.sections = layout.sections || [];
    layout.sections.push(newSection);

    await persistLayout(layout);

    const el = createSectionElement(newSection);
    if (el) {
      el.classList.add("section-block", "edit-mode");
      document.getElementById("sections-list").appendChild(el);
    }

    showToast("Section created", "success");
    return true;
  });

  // Wire type selection
  document.querySelectorAll(".section-type-option").forEach(opt => {
    opt.addEventListener("click", () => {
      document.querySelectorAll(".section-type-option").forEach(o => o.classList.remove("selected"));
      opt.classList.add("selected");
      selectedType = opt.dataset.type;
      const prefixField = document.getElementById("prefix-field");
      if (prefixField) prefixField.style.display = selectedType === "files" ? "" : "none";
    });
  });

  // Auto-generate prefix from title
  document.getElementById("new-section-title")?.addEventListener("input", e => {
    const prefixInput = document.getElementById("new-section-prefix");
    if (prefixInput && !prefixInput.dataset.touched) {
      prefixInput.value = e.target.value.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "");
    }
  });
  document.getElementById("new-section-prefix")?.addEventListener("input", function() {
    this.dataset.touched = "1";
  });
}

// ---------------------------------------------------------------------------
// Color CRUD
// ---------------------------------------------------------------------------

function openAddColorModal(sectionId) {
  openColorModal("Add Color", null, async (colorData) => {
    const layout = getLayout();
    const section = layout.sections.find(s => s.id === sectionId);
    if (!section) return;
    section.colors = section.colors || [];
    section.colors.push(colorData);
    await persistLayout(layout);
    refreshColorsGrid(sectionId, section.colors);
    showToast("Color added", "success");
    return true;
  });
}

function openEditColorModal(sectionId, colorIndex) {
  const layout = getLayout();
  const section = layout?.sections.find(s => s.id === sectionId);
  const existing = section?.colors?.[colorIndex];
  if (!existing) return;

  openColorModal("Edit Color", existing, async (colorData) => {
    section.colors[colorIndex] = colorData;
    await persistLayout(layout);
    refreshColorsGrid(sectionId, section.colors);
    showToast("Color updated", "success");
    return true;
  });
}

function openColorModal(title, existing, onSave) {
  const content = `
    <div class="field">
      <label>Name</label>
      <input type="text" id="color-name" placeholder="Primary Blue" value="${escAttr(existing?.name || "")}">
    </div>
    <div class="field">
      <label>Hex Color</label>
      <div style="display:flex;gap:8px;align-items:center">
        <input type="color" id="color-picker" value="${escAttr(existing?.hex || "#000000")}" style="width:50px;padding:2px">
        <input type="text" id="color-hex" placeholder="#1E3A5F" value="${escAttr(existing?.hex || "")}" style="flex:1;font-variant-numeric:tabular-nums">
      </div>
    </div>
    <div class="field">
      <label>RGB</label>
      <input type="text" id="color-rgb" placeholder="30, 58, 95" value="${escAttr(existing?.rgb || "")}">
    </div>
    <div class="field">
      <label>Usage Note</label>
      <input type="text" id="color-usage" placeholder="Headers, buttons, primary CTAs" value="${escAttr(existing?.usage || "")}">
    </div>`;

  openModal(title, content, "Save", async () => {
    const name = document.getElementById("color-name").value.trim();
    const hex = document.getElementById("color-hex").value.trim();
    if (!name || !hex) { showToast("Name and hex are required", "error"); return false; }
    if (!/^#[0-9a-fA-F]{3,6}$/.test(hex)) { showToast("Invalid hex color", "error"); return false; }

    const rgb = document.getElementById("color-rgb").value.trim() || hexToRgbString(hex);
    const usage = document.getElementById("color-usage").value.trim();

    return onSave({ name, hex, rgb, usage });
  });

  // Sync color picker ↔ hex text
  const picker = document.getElementById("color-picker");
  const hexInput = document.getElementById("color-hex");
  picker?.addEventListener("input", () => { if (hexInput) hexInput.value = picker.value; });
  hexInput?.addEventListener("input", () => {
    if (/^#[0-9a-fA-F]{6}$/.test(hexInput.value)) picker.value = hexInput.value;
  });
}

function confirmDeleteColor(sectionId, colorIndex) {
  const layout = getLayout();
  const section = layout?.sections.find(s => s.id === sectionId);
  const color = section?.colors?.[colorIndex];
  if (!color) return;

  openConfirmModal("Delete Color", `Delete color "<strong>${escHtml(color.name)}</strong>"?`, "Delete", async () => {
    section.colors.splice(colorIndex, 1);
    await persistLayout(layout);
    refreshColorsGrid(sectionId, section.colors);
    showToast("Color deleted", "success");
  });
}

function refreshColorsGrid(sectionId, colors) {
  const grid = document.getElementById(`colors-grid-${sectionId}`);
  if (!grid) return;

  const tilesHtml = colors.map((c, i) => `
    <div class="color-tile" data-color-index="${i}" data-section-id="${sectionId}" role="button" tabindex="0">
      <div class="color-swatch" style="background-color: ${escHtml(c.hex)}">
        <span class="color-copy-hint">Click to copy</span>
        <div class="color-tile-edit" ${isEditMode ? "" : "style='display:none'"}>
          <button class="btn btn-ghost btn-icon btn-sm" data-action="edit-color"
                  data-section-id="${sectionId}" data-color-index="${i}" style="color:white;">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
          </button>
          <button class="btn btn-ghost btn-icon btn-sm" data-action="delete-color"
                  data-section-id="${sectionId}" data-color-index="${i}" style="color:white;">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>
          </button>
        </div>
      </div>
      <div class="color-info">
        <div class="color-name">${escHtml(c.name)}</div>
        <div class="color-hex">${escHtml(c.hex)}</div>
        ${c.rgb ? `<div class="color-rgb">rgb(${escHtml(c.rgb)})</div>` : ""}
        ${c.usage ? `<div class="color-usage">${escHtml(c.usage)}</div>` : ""}
      </div>
    </div>`).join("") || `<div class="empty-state"><p>No colors yet.</p></div>`;

  grid.innerHTML = tilesHtml;

  // Re-attach click-to-copy
  grid.querySelectorAll(".color-tile").forEach(tile => {
    tile.addEventListener("click", e => {
      if (e.target.closest("[data-action]")) return;
      const hex = tile.querySelector(".color-hex")?.textContent;
      if (hex) copyToClipboard(hex);
    });
    tile.addEventListener("keydown", e => {
      if (e.key === "Enter" || e.key === " ") {
        const hex = tile.querySelector(".color-hex")?.textContent;
        if (hex) copyToClipboard(hex);
      }
    });
  });
}

// ---------------------------------------------------------------------------
// Font CRUD
// ---------------------------------------------------------------------------

function openAddFontModal(sectionId) {
  openFontModal("Add Font", null, async (fontData) => {
    const layout = getLayout();
    const section = layout.sections.find(s => s.id === sectionId);
    if (!section) return;
    section.fonts = section.fonts || [];
    section.fonts.push(fontData);
    await persistLayout(layout);
    refreshFontsList(sectionId, section.fonts);
    showToast("Font added", "success");
    return true;
  });
}

function openEditFontModal(sectionId, fontIndex) {
  const layout = getLayout();
  const section = layout?.sections.find(s => s.id === sectionId);
  const existing = section?.fonts?.[fontIndex];
  if (!existing) return;

  openFontModal("Edit Font", existing, async (fontData) => {
    section.fonts[fontIndex] = fontData;
    await persistLayout(layout);
    refreshFontsList(sectionId, section.fonts);
    showToast("Font updated", "success");
    return true;
  });
}

function openFontModal(title, existing, onSave) {
  const content = `
    <div class="field">
      <label>Font Family Name</label>
      <input type="text" id="font-name" placeholder="Montserrat" value="${escAttr(existing?.name || "")}">
    </div>
    <div class="field">
      <label>Weight</label>
      <input type="text" id="font-weight" placeholder="700" value="${escAttr(existing?.weight || "400")}">
    </div>
    <div class="field">
      <label>Usage</label>
      <input type="text" id="font-usage" placeholder="Headlines and section titles" value="${escAttr(existing?.usage || "")}">
    </div>
    <div class="field">
      <label>Google Fonts URL</label>
      <input type="url" id="font-url" placeholder="https://fonts.google.com/specimen/Montserrat" value="${escAttr(existing?.googleFontsUrl || "")}">
    </div>
    <div class="field">
      <label>Sample Text</label>
      <input type="text" id="font-sample" placeholder="The Quick Brown Fox…"
             value="${escAttr(existing?.sampleText || "The Quick Brown Fox Jumps Over The Lazy Dog")}">
    </div>`;

  openModal(title, content, "Save", async () => {
    const name = document.getElementById("font-name").value.trim();
    if (!name) { showToast("Font name is required", "error"); return false; }
    return onSave({
      name,
      weight: document.getElementById("font-weight").value.trim() || "400",
      usage: document.getElementById("font-usage").value.trim(),
      googleFontsUrl: document.getElementById("font-url").value.trim(),
      sampleText: document.getElementById("font-sample").value.trim() || "The Quick Brown Fox Jumps Over The Lazy Dog",
    });
  });
}

function confirmDeleteFont(sectionId, fontIndex) {
  const layout = getLayout();
  const section = layout?.sections.find(s => s.id === sectionId);
  const font = section?.fonts?.[fontIndex];
  if (!font) return;

  openConfirmModal("Delete Font", `Delete font "<strong>${escHtml(font.name)}</strong>"?`, "Delete", async () => {
    section.fonts.splice(fontIndex, 1);
    await persistLayout(layout);
    refreshFontsList(sectionId, section.fonts);
    showToast("Font deleted", "success");
  });
}

function refreshFontsList(sectionId, fonts) {
  const list = document.getElementById(`fonts-list-${sectionId}`);
  if (!list) return;

  if (!fonts.length) {
    list.innerHTML = `<div class="empty-state"><p>No fonts yet.</p></div>`;
    return;
  }

  list.innerHTML = fonts.map((f, i) => `
    <div class="font-card" data-font-index="${i}" data-section-id="${sectionId}">
      <div class="font-card-header">
        <div class="font-meta">
          <span class="font-name">${escHtml(f.name)}</span>
          <span class="font-weight-label">Weight ${escHtml(String(f.weight || "400"))}</span>
        </div>
        <div style="display:flex;align-items:center;gap:8px;">
          <span class="font-usage">${escHtml(f.usage || "")}</span>
          <div style="display:${isEditMode ? "flex" : "none"};gap:4px">
            <button class="btn btn-ghost btn-sm btn-icon" data-action="edit-font"
                    data-section-id="${sectionId}" data-font-index="${i}">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
            </button>
            <button class="btn btn-ghost btn-sm btn-icon" data-action="delete-font"
                    data-section-id="${sectionId}" data-font-index="${i}">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>
            </button>
          </div>
        </div>
      </div>
      <div class="font-card-body">
        <div class="font-specimen-large"
             style="font-family:'${escAttr(f.name)}',serif;font-weight:${escAttr(String(f.weight || "700"))}">
          ${escHtml(f.sampleText || "The Quick Brown Fox")}
        </div>
        <div class="font-specimen-body"
             style="font-family:'${escAttr(f.name)}',sans-serif;font-weight:${escAttr(String(f.weight || "400"))}">
          ${escHtml(f.sampleText || "The quick brown fox jumps over the lazy dog.")}
        </div>
        ${f.googleFontsUrl ? `<div class="font-actions">
          <a class="font-download-link" href="${escAttr(f.googleFontsUrl)}" target="_blank" rel="noopener">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
            View on Google Fonts
          </a>
        </div>` : ""}
      </div>
    </div>`).join("");
}

// ---------------------------------------------------------------------------
// Link CRUD
// ---------------------------------------------------------------------------

function openAddLinkModal(sectionId) {
  openLinkModal("Add Link", null, async (linkData) => {
    const layout = getLayout();
    const section = layout.sections.find(s => s.id === sectionId);
    if (!section) return;
    section.links = section.links || [];
    section.links.push(linkData);
    await persistLayout(layout);
    refreshLinksList(sectionId, section.links);
    showToast("Link added", "success");
    return true;
  });
}

function openEditLinkModal(sectionId, linkIndex) {
  const layout = getLayout();
  const section = layout?.sections.find(s => s.id === sectionId);
  const existing = section?.links?.[linkIndex];
  if (!existing) return;

  openLinkModal("Edit Link", existing, async (linkData) => {
    section.links[linkIndex] = linkData;
    await persistLayout(layout);
    refreshLinksList(sectionId, section.links);
    showToast("Link updated", "success");
    return true;
  });
}

function openLinkModal(title, existing, onSave) {
  const content = `
    <div class="field">
      <label>Label</label>
      <input type="text" id="link-label" placeholder="Sunday Bulletin Template" value="${escAttr(existing?.label || "")}">
    </div>
    <div class="field">
      <label>URL (must start with https://)</label>
      <input type="url" id="link-url" placeholder="https://www.canva.com/design/..." value="${escAttr(existing?.url || "")}">
    </div>
    <div class="field">
      <label>Description</label>
      <input type="text" id="link-desc" placeholder="Editable weekly bulletin layout" value="${escAttr(existing?.description || "")}">
    </div>`;

  openModal(title, content, "Save", async () => {
    const label = document.getElementById("link-label").value.trim();
    const url = document.getElementById("link-url").value.trim();
    if (!label) { showToast("Label is required", "error"); return false; }
    if (!url.startsWith("https://")) { showToast("URL must start with https://", "error"); return false; }
    return onSave({ label, url, description: document.getElementById("link-desc").value.trim() });
  });
}

function confirmDeleteLink(sectionId, linkIndex) {
  const layout = getLayout();
  const section = layout?.sections.find(s => s.id === sectionId);
  const link = section?.links?.[linkIndex];
  if (!link) return;

  openConfirmModal("Delete Link", `Delete "<strong>${escHtml(link.label)}</strong>"?`, "Delete", async () => {
    section.links.splice(linkIndex, 1);
    await persistLayout(layout);
    refreshLinksList(sectionId, section.links);
    showToast("Link deleted", "success");
  });
}

function refreshLinksList(sectionId, links) {
  const list = document.getElementById(`links-list-${sectionId}`);
  if (!list) return;

  if (!links.length) {
    list.innerHTML = `<div class="empty-state"><p>No links yet.</p></div>`;
    return;
  }

  list.innerHTML = links.map((l, i) => `
    <div class="link-card" data-link-index="${i}" data-section-id="${sectionId}">
      <div class="link-icon">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>
      </div>
      <div class="link-body">
        <div class="link-label">${escHtml(l.label)}</div>
        <div class="link-desc">${escHtml(l.description || "")}</div>
      </div>
      <div class="link-edit-actions" style="display:${isEditMode ? "flex" : "none"}">
        <button class="btn btn-ghost btn-sm btn-icon" data-action="edit-link"
                data-section-id="${sectionId}" data-link-index="${i}">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
        </button>
        <button class="btn btn-ghost btn-sm btn-icon" data-action="delete-link"
                data-section-id="${sectionId}" data-link-index="${i}">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>
        </button>
      </div>
      <a href="${escAttr(l.url)}" target="_blank" rel="noopener" class="link-open-btn">
        Open
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
      </a>
    </div>`).join("");
}

// ---------------------------------------------------------------------------
// File actions (delete, rename)
// ---------------------------------------------------------------------------

function confirmDeleteFileFn(key, sectionId) {
  const name = key.split("/").pop();
  openConfirmModal("Delete File", `Delete "<strong>${escHtml(name)}</strong>"? This cannot be undone.`, "Delete", async () => {
    await deleteFileAction(key, sectionId);
  });
}

async function deleteFileAction(key, sectionId) {
  try {
    await import("./app.js").then(m => m.deleteFile(key));
    const card = document.querySelector(`[data-file-key="${CSS.escape(key)}"]`);
    card?.remove();
    showToast("File deleted", "success");
  } catch (err) {
    showToast("Delete failed: " + err.message, "error");
  }
}

function openRenameFileModal(key, currentName, sectionId) {
  const ext = currentName.includes(".") ? "." + currentName.split(".").pop() : "";
  const basename = ext ? currentName.slice(0, -ext.length) : currentName;
  const prefix = key.slice(0, key.length - currentName.length);

  const content = `
    <div class="field">
      <label>New Name</label>
      <input type="text" id="rename-input" value="${escAttr(basename)}">
      ${ext ? `<small style="color:var(--color-text-muted);font-size:0.75rem">Extension will remain: ${escHtml(ext)}</small>` : ""}
    </div>`;

  openModal("Rename File", content, "Rename", async () => {
    const newBasename = document.getElementById("rename-input").value.trim();
    if (!newBasename) { showToast("Name is required", "error"); return false; }
    const newName = newBasename + ext;
    const toKey = prefix + newName;
    try {
      await import("./app.js").then(m => m.renameFile(key, toKey));
      const card = document.querySelector(`[data-file-key="${CSS.escape(key)}"]`);
      if (card) {
        card.dataset.fileKey = toKey;
        const nameEl = card.querySelector(".file-name");
        if (nameEl) nameEl.textContent = newName;
        card.querySelectorAll("[data-file-key]").forEach(el => el.dataset.fileKey = toKey);
        card.querySelectorAll("[data-file-name]").forEach(el => el.dataset.fileName = newName);
      }
      showToast("File renamed", "success");
      return true;
    } catch (err) {
      showToast("Rename failed: " + err.message, "error");
      return false;
    }
  });

  setTimeout(() => {
    const input = document.getElementById("rename-input");
    if (input) { input.focus(); input.select(); }
  }, 50);
}

// ---------------------------------------------------------------------------
// File upload trigger
// ---------------------------------------------------------------------------

function triggerUploadInput(sectionId) {
  const input = document.querySelector(`[data-action='file-input'][data-section-id='${sectionId}']`);
  input?.click();
}

function handleFileInputChange(files, sectionId) {
  if (!files?.length) return;
  import("./upload.js").then(m => m.uploadFiles([...files], sectionId));
}

// ---------------------------------------------------------------------------
// Click-to-copy (colors)
// ---------------------------------------------------------------------------

function copyToClipboard(text) {
  navigator.clipboard?.writeText(text).then(() => {
    showToast(`Copied ${text}`, "success");
  }).catch(() => {
    // Fallback
    const el = document.createElement("textarea");
    el.value = text;
    el.style.position = "fixed";
    el.style.opacity = "0";
    document.body.appendChild(el);
    el.select();
    document.execCommand("copy");
    document.body.removeChild(el);
    showToast(`Copied ${text}`, "success");
  });
}

// ---------------------------------------------------------------------------
// Modal system
// ---------------------------------------------------------------------------

function openModal(title, bodyHtml, confirmLabel, onConfirm) {
  closeModal();

  const overlay = document.createElement("div");
  overlay.className = "modal-overlay open";
  overlay.id = "bv-modal";

  overlay.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
      <h2 class="modal-title" id="modal-title">${escHtml(title)}</h2>
      <div class="modal-body">${bodyHtml}</div>
      <div class="modal-footer">
        <button class="btn btn-secondary" id="modal-cancel">Cancel</button>
        <button class="btn btn-primary" id="modal-confirm">${escHtml(confirmLabel)}</button>
      </div>
    </div>`;

  document.body.appendChild(overlay);

  overlay.querySelector("#modal-cancel").addEventListener("click", closeModal);
  overlay.addEventListener("click", e => { if (e.target === overlay) closeModal(); });

  overlay.querySelector("#modal-confirm").addEventListener("click", async () => {
    const result = await onConfirm();
    if (result !== false) closeModal();
  });

  // Autofocus first input
  setTimeout(() => {
    const first = overlay.querySelector("input, select, textarea");
    if (first) first.focus();
  }, 50);

  // Trap escape
  overlay._keyHandler = e => { if (e.key === "Escape") closeModal(); };
  document.addEventListener("keydown", overlay._keyHandler);
}

function openConfirmModal(title, bodyHtml, confirmLabel, onConfirm) {
  closeModal();

  const overlay = document.createElement("div");
  overlay.className = "modal-overlay open";
  overlay.id = "bv-modal";

  overlay.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true">
      <h2 class="modal-title">${escHtml(title)}</h2>
      <div class="modal-body"><p style="line-height:1.6">${bodyHtml}</p></div>
      <div class="modal-footer">
        <button class="btn btn-secondary" id="modal-cancel">Cancel</button>
        <button class="btn btn-danger" id="modal-confirm">${escHtml(confirmLabel)}</button>
      </div>
    </div>`;

  document.body.appendChild(overlay);
  overlay.querySelector("#modal-cancel").addEventListener("click", closeModal);
  overlay.addEventListener("click", e => { if (e.target === overlay) closeModal(); });
  overlay.querySelector("#modal-confirm").addEventListener("click", async () => {
    await onConfirm();
    closeModal();
  });
  overlay._keyHandler = e => { if (e.key === "Escape") closeModal(); };
  document.addEventListener("keydown", overlay._keyHandler);
}

function closeModal() {
  const overlay = document.getElementById("bv-modal");
  if (overlay) {
    document.removeEventListener("keydown", overlay._keyHandler);
    overlay.remove();
  }
}

// ---------------------------------------------------------------------------
// Utility helpers
// ---------------------------------------------------------------------------

function hexToRgbString(hex) {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return isNaN(r) ? "" : `${r}, ${g}, ${b}`;
}
