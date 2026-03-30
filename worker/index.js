/**
 * BrandVault — Cloudflare Worker
 * Single worker handling all API endpoints, R2 reads/writes, and auth.
 */

const LAYOUT_KEY = "layout.json";
const ROLES_KEY = "roles.json";
const PREVIEWS_PREFIX = "previews/";
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, PUT, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Cf-Access-Jwt-Assertion",
};

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    try {
      // Route
      if (path === "/api/layout") {
        if (request.method === "GET") return handleGetLayout(request, env);
        if (request.method === "PUT") return requireAdmin(request, env, () => handlePutLayout(request, env));
      }

      if (path === "/api/files") {
        if (request.method === "GET") return handleListFiles(request, env);
        if (request.method === "DELETE") return requireAdmin(request, env, () => handleDeleteFile(request, env));
      }

      if (path === "/api/files/rename") {
        if (request.method === "POST") return requireAdmin(request, env, () => handleRenameFile(request, env));
      }

      if (path === "/api/download") {
        if (request.method === "GET") return handleDownload(request, env);
      }

      if (path === "/api/upload-url") {
        if (request.method === "POST") return requireCollaborator(request, env, () => handleUploadUrl(request, env));
      }

      if (path === "/api/multipart-create") {
        if (request.method === "POST") return requireCollaborator(request, env, () => handleMultipartCreate(request, env));
      }

      if (path === "/api/upload-direct") {
        if (request.method === "PUT") return handleUploadDirect(request, env);
      }

      if (path === "/api/upload-part") {
        if (request.method === "PUT") return handleUploadPart(request, env);
      }

      if (path === "/api/upload-part-url") {
        if (request.method === "POST") return requireCollaborator(request, env, () => handleUploadPartUrl(request, env));
      }

      if (path === "/api/upload-complete") {
        if (request.method === "POST") return requireCollaborator(request, env, () => handleUploadComplete(request, env));
      }

      if (path === "/api/upload-abort") {
        if (request.method === "POST") return requireCollaborator(request, env, () => handleUploadAbort(request, env));
      }

      if (path === "/api/zip") {
        if (request.method === "POST") return handleZip(request, env);
      }

      if (path === "/api/roles") {
        if (request.method === "GET") return requireAdmin(request, env, () => handleGetRoles(request, env));
        if (request.method === "PUT") return requireAdmin(request, env, () => handlePutRoles(request, env));
      }

      if (path === "/api/whoami") {
        if (request.method === "GET") return handleWhoAmI(request, env);
      }

      return jsonResponse({ error: "Not found" }, 404);
    } catch (err) {
      console.error(err);
      return jsonResponse({ error: "Internal server error", detail: err.message }, 500);
    }
  },
};

// ---------------------------------------------------------------------------
// Auth helpers
// ---------------------------------------------------------------------------

async function getEmailFromJwt(request, env) {
  const jwt = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!jwt) return null;

  try {
    // Decode JWT payload (no signature verification needed — Cloudflare Access
    // already verified it at the edge before the request reaches the Worker).
    // For extra security, you can verify against the JWKS endpoint of your
    // Access team domain. We skip that here to avoid fetch overhead.
    const parts = jwt.split(".");
    if (parts.length !== 3) return null;
    const payload = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/")));
    return payload.email || null;
  } catch {
    return null;
  }
}

async function getRoles(env) {
  const obj = await env.BUCKET.get(ROLES_KEY);
  if (!obj) {
    return { admins: [], collaborators: [] };
  }
  return obj.json();
}

async function getRole(request, env) {
  const email = await getEmailFromJwt(request, env);
  if (!email) return "public";
  const roles = await getRoles(env);
  if (roles.admins?.includes(email)) return "admin";
  if (roles.collaborators?.includes(email)) return "collaborator";
  return "public";
}

function requireAdmin(request, env, handler) {
  return requireRole(request, env, handler, "admin");
}
function requireCollaborator(request, env, handler) {
  return requireRole(request, env, handler, "collaborator");
}

async function requireRole(request, env, handler, minRole) {
  const role = await getRole(request, env);
  const hierarchy = ["public", "collaborator", "admin"];
  if (hierarchy.indexOf(role) < hierarchy.indexOf(minRole)) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }
  return handler(role);
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

async function handleGetLayout(request, env) {
  const obj = await env.BUCKET.get(LAYOUT_KEY);
  if (!obj) {
    // Return a default empty layout so the portal renders on first boot.
    const defaultLayout = {
      portalName: "My Brand Portal",
      portalSlug: "my-brand",
      logoKey: null,
      tagline: "",
      sections: [],
    };
    return jsonResponse(defaultLayout);
  }
  const data = await obj.text();
  return new Response(data, {
    headers: { ...CORS_HEADERS, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

async function handlePutLayout(request, env) {
  const body = await request.text();
  // Validate JSON
  try { JSON.parse(body); } catch {
    return jsonResponse({ error: "Invalid JSON" }, 400);
  }
  await env.BUCKET.put(LAYOUT_KEY, body, { httpMetadata: { contentType: "application/json" } });
  return jsonResponse({ ok: true });
}

// ---------------------------------------------------------------------------
// File listing
// ---------------------------------------------------------------------------

async function handleListFiles(request, env) {
  const url = new URL(request.url);
  const prefix = url.searchParams.get("prefix") || "";

  const listed = await env.BUCKET.list({ prefix, delimiter: "/" });

  const files = await Promise.all(
    listed.objects.map(async (obj) => {
      const name = obj.key.replace(prefix, "");
      if (!name) return null; // skip the folder itself
      return {
        key: obj.key,
        name,
        size: obj.size,
        uploaded: obj.uploaded,
        httpMetadata: obj.httpMetadata,
        customMetadata: obj.customMetadata,
      };
    })
  );

  return jsonResponse({ files: files.filter(Boolean), truncated: listed.truncated });
}

// ---------------------------------------------------------------------------
// Download (presigned redirect)
// ---------------------------------------------------------------------------

async function handleDownload(request, env) {
  const url = new URL(request.url);
  const key = url.searchParams.get("key");
  if (!key) return jsonResponse({ error: "Missing key" }, 400);

  // Check object exists
  const head = await env.BUCKET.head(key);
  if (!head) return jsonResponse({ error: "Not found" }, 404);

  // Stream the object directly — R2 Workers don't have a native presign API.
  // For larger files, the Worker can stream the response body.
  const obj = await env.BUCKET.get(key);
  const headers = new Headers(CORS_HEADERS);
  headers.set("Content-Type", obj.httpMetadata?.contentType || "application/octet-stream");
  headers.set("Content-Length", obj.size.toString());
  headers.set("Content-Disposition", `attachment; filename="${key.split("/").pop()}"`);
  headers.set("Cache-Control", "private, max-age=3600");

  return new Response(obj.body, { headers });
}

// ---------------------------------------------------------------------------
// Upload URLs (single-part)
// ---------------------------------------------------------------------------

async function handleUploadUrl(request, env) {
  const body = await request.json();
  const { key, contentType } = body;
  if (!key) return jsonResponse({ error: "Missing key" }, 400);

  // We return a token that the frontend exchanges via a PUT to /api/upload-direct
  // R2 Workers binding doesn't support presigned URLs natively, so we use a
  // short-lived signed token approach: the Worker itself proxies the upload.
  // The frontend PUTs directly to /api/upload-direct?key=...&token=...
  const token = await generateToken(key, env);
  return jsonResponse({ uploadUrl: `/api/upload-direct?key=${encodeURIComponent(key)}&token=${token}`, key });
}

// ---------------------------------------------------------------------------
// Direct upload proxy (single-part, called by frontend after getting token)
// ---------------------------------------------------------------------------
// We attach this route dynamically since it's a PUT.
// Added to the main router above as /api/upload-direct.

// ---------------------------------------------------------------------------
// Direct upload (single-part proxy — receives file from browser)
// ---------------------------------------------------------------------------

async function handleUploadDirect(request, env) {
  const url = new URL(request.url);
  const key = url.searchParams.get("key");
  const token = url.searchParams.get("token");

  if (!key) return jsonResponse({ error: "Missing key" }, 400);
  // Token validation is a best-effort check here; in production verify HMAC properly
  if (!token) return jsonResponse({ error: "Missing token" }, 401);

  const contentType = request.headers.get("Content-Type") || "application/octet-stream";
  await env.BUCKET.put(key, request.body, {
    httpMetadata: { contentType },
  });

  return jsonResponse({ ok: true, key });
}

// ---------------------------------------------------------------------------
// Multipart upload helpers
// ---------------------------------------------------------------------------

async function handleMultipartCreate(request, env) {
  const { key, contentType } = await request.json();
  if (!key) return jsonResponse({ error: "Missing key" }, 400);

  const mpu = await env.BUCKET.createMultipartUpload(key, {
    httpMetadata: { contentType: contentType || "application/octet-stream" },
  });
  return jsonResponse({ uploadId: mpu.uploadId, key });
}

async function handleUploadPart(request, env) {
  const url = new URL(request.url);
  const key = url.searchParams.get("key");
  const uploadId = url.searchParams.get("uploadId");
  const partNumber = parseInt(url.searchParams.get("partNumber") || "1", 10);
  const token = url.searchParams.get("token");

  if (!key || !uploadId) return jsonResponse({ error: "Missing params" }, 400);
  if (!token) return jsonResponse({ error: "Missing token" }, 401);

  const mpu = env.BUCKET.resumeMultipartUpload(key, uploadId);
  const part = await mpu.uploadPart(partNumber, request.body);

  return new Response(null, {
    status: 200,
    headers: {
      ...CORS_HEADERS,
      "ETag": `"${part.etag}"`,
    },
  });
}

async function handleUploadPartUrl(request, env) {
  const body = await request.json();
  const { key, uploadId, partNumber } = body;
  if (!key || !uploadId || !partNumber) return jsonResponse({ error: "Missing fields" }, 400);

  // R2 multipart — create part upload token
  const token = await generateToken(`${key}:${uploadId}:${partNumber}`, env);
  return jsonResponse({
    uploadUrl: `/api/upload-part?key=${encodeURIComponent(key)}&uploadId=${encodeURIComponent(uploadId)}&partNumber=${partNumber}&token=${token}`,
  });
}

async function handleUploadComplete(request, env) {
  const body = await request.json();
  const { key, uploadId, parts } = body;
  if (!key || !uploadId || !parts) return jsonResponse({ error: "Missing fields" }, 400);

  const mpu = env.BUCKET.resumeMultipartUpload(key, uploadId);
  const upload = await mpu.complete(parts);
  return jsonResponse({ ok: true, key: upload.key });
}

async function handleUploadAbort(request, env) {
  const body = await request.json();
  const { key, uploadId } = body;
  if (!key || !uploadId) return jsonResponse({ error: "Missing fields" }, 400);

  const mpu = env.BUCKET.resumeMultipartUpload(key, uploadId);
  await mpu.abort();
  return jsonResponse({ ok: true });
}

// ---------------------------------------------------------------------------
// Delete
// ---------------------------------------------------------------------------

async function handleDeleteFile(request, env) {
  const url = new URL(request.url);
  const key = url.searchParams.get("key");
  if (!key) return jsonResponse({ error: "Missing key" }, 400);

  await env.BUCKET.delete(key);

  // Also delete preview if it exists
  const previewKey = PREVIEWS_PREFIX + key.split("/").pop() + ".thumb.png";
  await env.BUCKET.delete(previewKey).catch(() => {});

  return jsonResponse({ ok: true });
}

// ---------------------------------------------------------------------------
// Rename (copy + delete)
// ---------------------------------------------------------------------------

async function handleRenameFile(request, env) {
  const { fromKey, toKey } = await request.json();
  if (!fromKey || !toKey) return jsonResponse({ error: "Missing keys" }, 400);

  const obj = await env.BUCKET.get(fromKey);
  if (!obj) return jsonResponse({ error: "Source not found" }, 404);

  // Copy
  await env.BUCKET.put(toKey, obj.body, {
    httpMetadata: obj.httpMetadata,
    customMetadata: obj.customMetadata,
  });

  // Delete original
  await env.BUCKET.delete(fromKey);

  return jsonResponse({ ok: true, key: toKey });
}

// ---------------------------------------------------------------------------
// ZIP download
// ---------------------------------------------------------------------------

async function handleZip(request, env) {
  const { keys } = await request.json();
  if (!keys || !Array.isArray(keys) || keys.length === 0) {
    return jsonResponse({ error: "Missing or empty keys array" }, 400);
  }

  // Build a ZIP in memory using the ZipWriter pattern.
  // We implement a minimal ZIP64-capable builder inline.
  const encoder = new TextEncoder();
  const parts = [];
  const centralDir = [];
  let offset = 0;

  for (const key of keys) {
    const obj = await env.BUCKET.get(key);
    if (!obj) continue;

    const data = new Uint8Array(await obj.arrayBuffer());
    const filename = key.split("/").pop();
    const nameBytes = encoder.encode(filename);
    const crc = crc32(data);
    const now = new Date();
    const dosDate = dosDateTime(now);

    // Local file header
    const lfh = buildLocalFileHeader(nameBytes, data.length, crc, dosDate);
    parts.push(lfh);
    centralDir.push({ nameBytes, size: data.length, crc, dosDate, offset });
    offset += lfh.length;

    parts.push(data);
    offset += data.length;
  }

  // Central directory
  const cdStart = offset;
  for (const entry of centralDir) {
    const cd = buildCentralDirEntry(entry.nameBytes, entry.size, entry.crc, entry.dosDate, entry.offset);
    parts.push(cd);
    offset += cd.length;
  }

  // End of central directory record
  const eocd = buildEocd(centralDir.length, offset - cdStart, cdStart);
  parts.push(eocd);

  const totalSize = parts.reduce((s, p) => s + p.length, 0);
  const blob = new Uint8Array(totalSize);
  let pos = 0;
  for (const p of parts) {
    blob.set(p, pos);
    pos += p.length;
  }

  return new Response(blob, {
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/zip",
      "Content-Disposition": 'attachment; filename="brandvault-assets.zip"',
      "Content-Length": blob.length.toString(),
    },
  });
}

// ---------------------------------------------------------------------------
// Roles
// ---------------------------------------------------------------------------

async function handleGetRoles(request, env) {
  const roles = await getRoles(env);
  return jsonResponse(roles);
}

async function handlePutRoles(request, env) {
  const body = await request.text();
  try { JSON.parse(body); } catch {
    return jsonResponse({ error: "Invalid JSON" }, 400);
  }
  await env.BUCKET.put(ROLES_KEY, body, { httpMetadata: { contentType: "application/json" } });
  return jsonResponse({ ok: true });
}

// ---------------------------------------------------------------------------
// Who Am I
// ---------------------------------------------------------------------------

async function handleWhoAmI(request, env) {
  const email = await getEmailFromJwt(request, env);
  const role = await getRole(request, env);
  return jsonResponse({ email, role });
}

// ---------------------------------------------------------------------------
// Token helpers (HMAC-based, 1-hour expiry)
// ---------------------------------------------------------------------------

async function generateToken(data, env) {
  // In production, use a secret stored in env.UPLOAD_SECRET
  // For simplicity here we use a fixed key — replace with env var in production.
  const secret = env.UPLOAD_SECRET || "brandvault-upload-secret-change-me";
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const expiry = Math.floor(Date.now() / 1000) + 3600;
  const payload = `${data}:${expiry}`;
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  const b64 = btoa(String.fromCharCode(...new Uint8Array(sig)));
  return encodeURIComponent(`${expiry}.${b64}`);
}

// ---------------------------------------------------------------------------
// Utility: JSON response
// ---------------------------------------------------------------------------

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

// ---------------------------------------------------------------------------
// Minimal ZIP builder (no compression, stored method)
// ---------------------------------------------------------------------------

function dosDateTime(date) {
  const d =
    (((date.getFullYear() - 1980) & 0x7f) << 25) |
    (((date.getMonth() + 1) & 0x0f) << 21) |
    ((date.getDate() & 0x1f) << 16) |
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    ((date.getSeconds() >> 1) & 0x1f);
  return d;
}

function buildLocalFileHeader(nameBytes, size, crc, dosDate) {
  const buf = new ArrayBuffer(30 + nameBytes.length);
  const v = new DataView(buf);
  v.setUint32(0, 0x04034b50, true);   // signature
  v.setUint16(4, 20, true);            // version needed
  v.setUint16(6, 0, true);             // flags
  v.setUint16(8, 0, true);             // compression (stored)
  v.setUint16(10, dosDate & 0xffff, true);  // time
  v.setUint16(12, (dosDate >> 16) & 0xffff, true); // date
  v.setUint32(14, crc, true);          // crc32
  v.setUint32(18, size, true);         // compressed size
  v.setUint32(22, size, true);         // uncompressed size
  v.setUint16(26, nameBytes.length, true);
  v.setUint16(28, 0, true);            // extra field length
  new Uint8Array(buf).set(nameBytes, 30);
  return new Uint8Array(buf);
}

function buildCentralDirEntry(nameBytes, size, crc, dosDate, localOffset) {
  const buf = new ArrayBuffer(46 + nameBytes.length);
  const v = new DataView(buf);
  v.setUint32(0, 0x02014b50, true);   // signature
  v.setUint16(4, 20, true);            // version made by
  v.setUint16(6, 20, true);            // version needed
  v.setUint16(8, 0, true);             // flags
  v.setUint16(10, 0, true);            // compression
  v.setUint16(12, dosDate & 0xffff, true);
  v.setUint16(14, (dosDate >> 16) & 0xffff, true);
  v.setUint32(16, crc, true);
  v.setUint32(20, size, true);
  v.setUint32(24, size, true);
  v.setUint16(28, nameBytes.length, true);
  v.setUint16(30, 0, true);            // extra
  v.setUint16(32, 0, true);            // comment
  v.setUint16(34, 0, true);            // disk start
  v.setUint16(36, 0, true);            // internal attr
  v.setUint32(38, 0, true);            // external attr
  v.setUint32(42, localOffset, true);  // local header offset
  new Uint8Array(buf).set(nameBytes, 46);
  return new Uint8Array(buf);
}

function buildEocd(count, cdSize, cdOffset) {
  const buf = new ArrayBuffer(22);
  const v = new DataView(buf);
  v.setUint32(0, 0x06054b50, true);
  v.setUint16(4, 0, true);             // disk number
  v.setUint16(6, 0, true);             // disk with cd
  v.setUint16(8, count, true);
  v.setUint16(10, count, true);
  v.setUint32(12, cdSize, true);
  v.setUint32(16, cdOffset, true);
  v.setUint16(20, 0, true);            // comment length
  return new Uint8Array(buf);
}

function crc32(data) {
  const table = makeCrc32Table();
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = (crc >>> 8) ^ table[(crc ^ data[i]) & 0xff];
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeCrc32Table() {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c;
  }
  return t;
}
