/**
 * BrandVault — upload.js
 * Presigned R2 PUT URLs, multipart chunking for large files,
 * progress bar UI, retry logic.
 */

import { showToast, formatBytes } from "./app.js";

const CHUNK_SIZE = 5 * 1024 * 1024;  // 5 MB per chunk
const MAX_CONCURRENT = 4;             // parallel chunk uploads
const MAX_RETRIES = 3;
const MAX_FILE_SIZE = 100 * 1024 * 1024; // 100 MB
const API_BASE = "/api";

// ---------------------------------------------------------------------------
// Entry point — called from admin.js
// ---------------------------------------------------------------------------

export async function uploadFiles(files, sectionId) {
  const layout = await import("./app.js").then(m => {
    const l = m.getLayout();
    return l;
  });

  const section = layout?.sections?.find(s => s.id === sectionId);
  if (!section || section.type !== "files") {
    showToast("Cannot upload: section not found", "error");
    return;
  }

  const prefix = section.r2Prefix || "";

  for (const file of files) {
    if (file.size > MAX_FILE_SIZE) {
      showToast(`${file.name} exceeds 100MB limit`, "error");
      continue;
    }
    await uploadSingleFile(file, prefix, sectionId);
  }
}

// ---------------------------------------------------------------------------
// Single file upload dispatcher
// ---------------------------------------------------------------------------

async function uploadSingleFile(file, prefix, sectionId) {
  const key = prefix + sanitizeFilename(file.name);
  const item = createProgressItem(file.name, sectionId);

  try {
    if (file.size > CHUNK_SIZE) {
      await uploadMultipart(file, key, item);
    } else {
      await uploadSinglePart(file, key, item);
    }

    item.setStatus("done", "Done");
    showToast(`${file.name} uploaded`, "success");

    // Add the new file card to the grid
    refreshFileGrid(sectionId, key, file);
  } catch (err) {
    item.setStatus("error", "Failed");
    showToast(`Upload failed: ${file.name}`, "error");
    console.error("Upload error:", err);
  }
}

// ---------------------------------------------------------------------------
// Single-part upload (< 5MB)
// ---------------------------------------------------------------------------

async function uploadSinglePart(file, key, item) {
  const jwt = window.__bv_jwt || "";

  // Request a token/URL from the Worker
  const res = await fetch(`${API_BASE}/upload-url`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Cf-Access-Jwt-Assertion": jwt,
    },
    body: JSON.stringify({ key, contentType: file.type || "application/octet-stream" }),
  });

  if (!res.ok) throw new Error(`Failed to get upload URL: HTTP ${res.status}`);
  const { uploadUrl } = await res.json();

  // Upload directly via XHR for progress tracking
  await uploadWithProgress(file, uploadUrl, item);
}

// ---------------------------------------------------------------------------
// Multipart upload (>= 5MB)
// ---------------------------------------------------------------------------

async function uploadMultipart(file, key, item) {
  const jwt = window.__bv_jwt || "";
  const headers = {
    "Content-Type": "application/json",
    "Cf-Access-Jwt-Assertion": jwt,
  };

  // 1. Create multipart upload
  const createRes = await fetch(`${API_BASE}/multipart-create`, {
    method: "POST",
    headers,
    body: JSON.stringify({ key, contentType: file.type || "application/octet-stream" }),
  });
  if (!createRes.ok) throw new Error(`Multipart create failed: HTTP ${createRes.status}`);
  const { uploadId } = await createRes.json();

  // 2. Split file into chunks
  const chunks = [];
  for (let start = 0; start < file.size; start += CHUNK_SIZE) {
    chunks.push(file.slice(start, start + CHUNK_SIZE));
  }

  item.setTotal(chunks.length);

  // 3. Upload chunks in parallel (limited concurrency)
  const completedParts = new Array(chunks.length).fill(null);
  let completed = 0;

  try {
    for (let batchStart = 0; batchStart < chunks.length; batchStart += MAX_CONCURRENT) {
      const batch = chunks.slice(batchStart, batchStart + MAX_CONCURRENT);

      await Promise.all(batch.map(async (chunk, i) => {
        const partNumber = batchStart + i + 1; // 1-indexed
        const etag = await uploadChunkWithRetry(chunk, key, uploadId, partNumber, jwt, item);
        completedParts[partNumber - 1] = { partNumber, etag };
        completed++;
        item.setProgress(Math.round((completed / chunks.length) * 100));
      }));
    }

    // 4. Complete multipart upload
    const completeRes = await fetch(`${API_BASE}/upload-complete`, {
      method: "POST",
      headers,
      body: JSON.stringify({ key, uploadId, parts: completedParts }),
    });
    if (!completeRes.ok) throw new Error(`Complete failed: HTTP ${completeRes.status}`);
  } catch (err) {
    // Abort on failure
    await fetch(`${API_BASE}/upload-abort`, {
      method: "POST",
      headers,
      body: JSON.stringify({ key, uploadId }),
    }).catch(() => {});
    throw err;
  }
}

async function uploadChunkWithRetry(chunk, key, uploadId, partNumber, jwt, item) {
  let lastError;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      return await uploadChunk(chunk, key, uploadId, partNumber, jwt);
    } catch (err) {
      lastError = err;
      if (attempt < MAX_RETRIES) {
        await sleep(1000 * attempt); // exponential back-off
        item.setStatus("retry", `Retrying part ${partNumber}…`);
      }
    }
  }
  throw lastError;
}

async function uploadChunk(chunk, key, uploadId, partNumber, jwt) {
  const headers = {
    "Content-Type": "application/json",
    "Cf-Access-Jwt-Assertion": jwt,
  };

  const urlRes = await fetch(`${API_BASE}/upload-part-url`, {
    method: "POST",
    headers,
    body: JSON.stringify({ key, uploadId, partNumber }),
  });
  if (!urlRes.ok) throw new Error(`Part URL failed: HTTP ${urlRes.status}`);
  const { uploadUrl } = await urlRes.json();

  const res = await fetch(uploadUrl, {
    method: "PUT",
    body: chunk,
  });
  if (!res.ok) throw new Error(`Chunk upload failed: HTTP ${res.status}`);

  const etag = res.headers.get("ETag") || res.headers.get("etag") || `part-${partNumber}`;
  return etag.replace(/"/g, "");
}

// ---------------------------------------------------------------------------
// XHR upload with progress
// ---------------------------------------------------------------------------

function uploadWithProgress(file, url, item) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");

    xhr.upload.addEventListener("progress", e => {
      if (e.lengthComputable) {
        item.setProgress(Math.round((e.loaded / e.total) * 100));
      }
    });

    xhr.addEventListener("load", () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error(`HTTP ${xhr.status}`));
    });

    xhr.addEventListener("error", () => reject(new Error("Network error")));
    xhr.addEventListener("abort", () => reject(new Error("Upload aborted")));

    xhr.send(file);
  });
}

// ---------------------------------------------------------------------------
// UI: progress item
// ---------------------------------------------------------------------------

function createProgressItem(filename, sectionId) {
  const list = document.getElementById(`upload-list-${sectionId}`);
  if (!list) return createNullItem();

  const item = document.createElement("div");
  item.className = "upload-item";
  item.innerHTML = `
    <span class="file-name" title="${escAttrUpload(filename)}">${escHtmlUpload(filename)}</span>
    <div class="upload-progress-bar-wrap">
      <div class="upload-progress-bar" style="width:0%"></div>
    </div>
    <span class="upload-status">0%</span>`;
  list.appendChild(item);

  const bar = item.querySelector(".upload-progress-bar");
  const status = item.querySelector(".upload-status");

  return {
    setProgress(pct) {
      bar.style.width = `${pct}%`;
      status.textContent = `${pct}%`;
    },
    setStatus(type, text) {
      status.textContent = text;
      status.className = `upload-status ${type}`;
      if (type === "done") {
        bar.style.width = "100%";
        setTimeout(() => item.remove(), 2000);
      }
    },
    setTotal(n) {
      status.textContent = `0 / ${n} parts`;
    },
  };
}

function createNullItem() {
  return {
    setProgress() {},
    setStatus() {},
    setTotal() {},
  };
}

// ---------------------------------------------------------------------------
// Add uploaded file to grid
// ---------------------------------------------------------------------------

function refreshFileGrid(sectionId, key, file) {
  const gridEl = document.getElementById(`files-grid-${sectionId}`);
  if (!gridEl) return;

  // Remove empty state if present
  const empty = gridEl.querySelector(".empty-state");
  if (empty) empty.remove();

  const name = file.name;
  const ext = name.split(".").pop().toLowerCase();
  const isImage = ["png", "jpg", "jpeg", "webp", "gif", "svg"].includes(ext);

  const downloadUrlStr = `/api/download?key=${encodeURIComponent(key)}`;

  let thumbHtml;
  if (isImage) {
    thumbHtml = `<img src="${downloadUrlStr}" alt="${escAttrUpload(name)}" loading="lazy" onerror="this.style.display='none'">`;
  } else {
    thumbHtml = buildFileTypeIconHtml(ext);
  }

  const card = document.createElement("div");
  card.className = "file-card";
  card.dataset.fileKey = key;
  card.dataset.sectionId = sectionId;
  card.innerHTML = `
    <div class="file-select-check" data-action="select-file" data-file-key="${escAttrUpload(key)}">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><polyline points="20 6 9 17 4 12"/></svg>
    </div>
    <div class="file-thumb">${thumbHtml}</div>
    <div class="file-info">
      <div class="file-name" title="${escAttrUpload(name)}">${escHtmlUpload(name)}</div>
      <div class="file-meta">
        <span>${formatBytes(file.size)}</span>
        <span>${new Date().toLocaleDateString()}</span>
      </div>
    </div>
    <div class="file-actions">
      <a href="${downloadUrlStr}" download="${escAttrUpload(name)}" class="btn btn-ghost btn-sm" title="Download">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
      </a>
      <button class="btn btn-ghost btn-sm admin-only" data-action="rename-file"
              data-file-key="${escAttrUpload(key)}" data-file-name="${escAttrUpload(name)}"
              data-section-id="${sectionId}" title="Rename">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
      </button>
      <button class="btn btn-ghost btn-sm admin-only" data-action="delete-file"
              data-file-key="${escAttrUpload(key)}" data-section-id="${sectionId}" title="Delete">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>
      </button>
    </div>`;

  gridEl.prepend(card);
}

function buildFileTypeIconHtml(ext) {
  return `<div class="file-type-icon">
    <svg width="32" height="40" viewBox="0 0 32 40" fill="none">
      <path d="M4 0h18l10 10v30H4z" fill="#e8e8e4" stroke="#d0d0cc" stroke-width="1"/>
      <path d="M22 0l10 10H22z" fill="#d0d0cc"/>
    </svg>
    <span class="file-type-ext">${escHtmlUpload(ext)}</span>
  </div>`;
}

// ---------------------------------------------------------------------------
// Drag & drop zone setup (called from admin.js when edit mode activates)
// ---------------------------------------------------------------------------

export function initDropZones() {
  document.querySelectorAll(".drop-zone").forEach(zone => {
    const sectionId = zone.dataset.sectionId;
    if (zone._dropInitialized) return;
    zone._dropInitialized = true;

    zone.addEventListener("dragenter", e => { e.preventDefault(); zone.classList.add("drag-over"); });
    zone.addEventListener("dragover",  e => { e.preventDefault(); });
    zone.addEventListener("dragleave", e => {
      if (!zone.contains(e.relatedTarget)) zone.classList.remove("drag-over");
    });
    zone.addEventListener("drop", e => {
      e.preventDefault();
      zone.classList.remove("drag-over");
      const files = [...(e.dataTransfer.files || [])];
      if (files.length) uploadFiles(files, sectionId);
    });
  });
}

// ---------------------------------------------------------------------------
// Utility
// ---------------------------------------------------------------------------

function sanitizeFilename(name) {
  return name.replace(/[^a-zA-Z0-9._\- ]/g, "_").replace(/\s+/g, "-");
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function escHtmlUpload(str) {
  if (str == null) return "";
  return String(str)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function escAttrUpload(str) { return escHtmlUpload(str); }
