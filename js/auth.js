/**
 * BrandVault — auth.js
 * Checks Cloudflare Access JWT from cookie/header, determines role,
 * and initialises admin mode if authenticated.
 */

import { initAdmin } from "./admin.js";

const API_BASE = "/api";

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

export async function initAuth() {
  try {
    const { email, role } = await whoAmI();
    window.__bv_email = email || null;
    window.__bv_role  = role  || "public";

    if (role === "admin" || role === "collaborator") {
      initAdmin(role);
    } else {
      // Public visitor — attach read-only click-to-copy for colors
      attachPublicColorCopy();
    }
  } catch (err) {
    // Network error or worker not running — treat as public
    console.warn("Auth check failed:", err);
    window.__bv_role = "public";
    attachPublicColorCopy();
  }
}

// ---------------------------------------------------------------------------
// Who Am I call
// ---------------------------------------------------------------------------

async function whoAmI() {
  const jwt = getJwtFromCookie();
  window.__bv_jwt = jwt || "";

  const res = await fetch(`${API_BASE}/whoami`, {
    headers: jwt ? { "Cf-Access-Jwt-Assertion": jwt } : {},
  });

  if (!res.ok) return { email: null, role: "public" };
  return res.json();
}

// ---------------------------------------------------------------------------
// JWT extraction from Cloudflare Access cookie
// Cloudflare Access sets a cookie named CF_Authorization with the JWT.
// ---------------------------------------------------------------------------

function getJwtFromCookie() {
  const match = document.cookie.match(/(?:^|;\s*)CF_Authorization=([^;]+)/);
  return match ? match[1] : null;
}

// ---------------------------------------------------------------------------
// Public color click-to-copy
// Admins get this wired in admin.js; public visitors need it too.
// ---------------------------------------------------------------------------

function attachPublicColorCopy() {
  document.addEventListener("click", e => {
    const tile = e.target.closest(".color-tile");
    if (!tile) return;
    if (e.target.closest("[data-action]")) return;
    const hex = tile.querySelector(".color-hex")?.textContent?.trim();
    if (!hex) return;
    copyText(hex);
  });

  document.addEventListener("keydown", e => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const tile = e.target.closest(".color-tile");
    if (!tile) return;
    const hex = tile.querySelector(".color-hex")?.textContent?.trim();
    if (hex) copyText(hex);
  });
}

function copyText(text) {
  navigator.clipboard?.writeText(text).then(() => {
    showCopyToast(text);
  }).catch(() => {
    const el = document.createElement("textarea");
    el.value = text;
    el.style.cssText = "position:fixed;opacity:0;top:-9999px";
    document.body.appendChild(el);
    el.select();
    document.execCommand("copy");
    document.body.removeChild(el);
    showCopyToast(text);
  });
}

function showCopyToast(text) {
  // Delegate to app.js showToast if available, otherwise build inline
  if (window.__bv_showToast) {
    window.__bv_showToast(`Copied ${text}`, "success");
    return;
  }
  let container = document.querySelector(".toast-container");
  if (!container) {
    container = document.createElement("div");
    container.className = "toast-container";
    document.body.appendChild(container);
  }
  const toast = document.createElement("div");
  toast.className = "toast success";
  toast.textContent = `Copied ${text}`;
  container.appendChild(toast);
  setTimeout(() => toast.remove(), 3000);
}
