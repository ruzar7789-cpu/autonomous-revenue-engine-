const MAX_ENVELOPE_BYTES = 5 * 1024 * 1024;
const MAX_SNAPSHOTS = 10;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer"
    }
  });
}

function cookie(request, name) {
  for (const part of (request.headers.get("cookie") || "").split(";")) {
    const index = part.indexOf("=");
    if (index >= 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return "";
}

async function githubOwner(request) {
  const token = cookie(request, "__Host-are_session");
  if (!token || token.length > 500) return null;
  try {
    const response = await fetch("https://api.github.com/user", {
      headers: {
        Authorization: "Bearer " + token,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "autonomous-revenue-engine"
      },
      signal: AbortSignal.timeout(4000)
    });
    if (!response.ok) return null;
    const user = await response.json();
    const allowed = (process.env.GITHUB_ALLOWED_USER || "ruzar7789-cpu").toLowerCase();
    if (typeof user.login !== "string" || user.login.toLowerCase() !== allowed) return null;
    return user.login.toLowerCase();
  } catch {
    return null;
  }
}

export function isSameOriginRequest(request) {
  const site = request.headers.get("sec-fetch-site");
  const origin = request.headers.get("origin");
  // GET only reads encrypted snapshots; browsers commonly omit Origin on same-origin GET.
  if (request.method === "GET" && !origin) return !site || site === "same-origin" || site === "none";
  if (!origin) return false;
  try {
    if (new URL(origin).origin !== new URL(request.url).origin) return false;
  } catch {
    return false;
  }
  return !site || site === "same-origin";
}

export function isValidEncryptedEnvelope(value) {
  return value && typeof value === "object" &&
    value.format === "are-encrypted-transfer" &&
    value.version === 1 &&
    value.kdf === "PBKDF2-SHA-256" &&
    value.iterations === 310000 &&
    value.cipher === "AES-256-GCM" &&
    typeof value.salt === "string" &&
    typeof value.iv === "string" &&
    typeof value.ciphertext === "string" &&
    value.salt.length <= 64 && value.iv.length <= 32 &&
    value.ciphertext.length <= Math.ceil(MAX_ENVELOPE_BYTES * 4 / 3);
}

async function readBodyLimited(request) {
  if (!request.body) return { text: "" };
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    size += part.value.byteLength;
    if (size > MAX_ENVELOPE_BYTES) {
      try { await reader.cancel(); } catch { /* The request is already being rejected. */ }
      return { tooLarge: true };
    }
    chunks.push(part.value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
}

/**
 * Dependency injection keeps security and storage behavior testable without
 * requiring a live GitHub session or a real Blob store in CI.
 */
export function createSyncHandler(options = {}) {
  const authenticate = options.authenticate || githubOwner;
  const injectedStorage = options.storage || null;

  return {
    async fetch(request) {
      if (!["GET", "POST"].includes(request.method)) {
        return json({ error: "Method not allowed." }, 405);
      }
      if (!isSameOriginRequest(request)) return json({ error: "Same-origin requests only." }, 403);

      let owner = null;
      try { owner = await authenticate(request); } catch { owner = null; }
      if (!owner || typeof owner !== "string") {
        return json({ error: "Authorized GitHub sign-in required." }, 401);
      }
      // Vercel Functions receive the short-lived OIDC token in the
      // x-vercel-oidc-token request header, not necessarily in process.env.
      // @vercel/blob resolves that request-scoped token automatically when
      // BLOB_STORE_ID is present, and falls back to BLOB_READ_WRITE_TOKEN only
      // if no OIDC token is available. The static token remains a local/dev
      // fallback during migration; production can run with BLOB_STORE_ID only.
      const hasOidcStore = Boolean(process.env.BLOB_STORE_ID);
      const hasStaticCredentials = Boolean(process.env.BLOB_READ_WRITE_TOKEN);
      if (!hasOidcStore && !hasStaticCredentials) {
        return json({ error: "Private sync storage is not configured." }, 503);
      }

      let storage = injectedStorage;
      if (!storage) {
        try {
          storage = await import("@vercel/blob");
        } catch {
          return json({ error: "Private synchronization storage is unavailable." }, 503);
        }
      }

      const safeOwner = owner.toLowerCase();
      if (!/^[a-z0-9-]{1,39}$/.test(safeOwner)) {
        return json({ error: "Authorized owner identity is invalid." }, 401);
      }
      const prefix = "are-private-sync/" + safeOwner + "/snapshots/";
      try {
        if (request.method === "POST") {
          const contentLength = Number(request.headers.get("content-length") || 0);
          if (Number.isFinite(contentLength) && contentLength > MAX_ENVELOPE_BYTES) {
            return json({ error: "Encrypted snapshot is too large." }, 413);
          }
          const contentType = (request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
          if (contentType !== "application/json") {
            return json({ error: "Content-Type must be application/json." }, 415);
          }
          let body;
          try { body = await readBodyLimited(request); } catch {
            return json({ error: "Request body must be valid UTF-8." }, 400);
          }
          if (body.tooLarge) return json({ error: "Encrypted snapshot is too large." }, 413);

          let envelope;
          try { envelope = JSON.parse(body.text); } catch {
            return json({ error: "Invalid JSON envelope." }, 400);
          }
          if (!isValidEncryptedEnvelope(envelope)) {
            return json({ error: "Unsupported encrypted envelope." }, 400);
          }

          const pathname = prefix + Date.now() + "-" + crypto.randomUUID() + ".json";
          const saved = await storage.put(pathname, JSON.stringify(envelope), {
            access: "private",
            addRandomSuffix: false,
            contentType: "application/json"
          });
          const current = await storage.list({ prefix, limit: 50, access: "private" });
          const ordered = (current.blobs || []).sort((a, b) =>
            new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime()
          );
          const expired = ordered.slice(MAX_SNAPSHOTS);
          if (expired.length) {
            await storage.del(expired.map(item => item.pathname), { access: "private" });
          }
          return json({ ok: true, snapshotId: saved.pathname, savedAt: new Date().toISOString() }, 201);
        }

        const result = await storage.list({ prefix, limit: 50, access: "private" });
        const snapshots = (result.blobs || [])
          .sort((a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime())
          .slice(0, MAX_SNAPSHOTS);
        const output = [];
        for (const item of snapshots) {
          const file = await storage.get(item.pathname, { access: "private" });
          if (!file || file.statusCode !== 200 || !file.stream) continue;
          const raw = await new Response(file.stream).text();
          if (new TextEncoder().encode(raw).byteLength > MAX_ENVELOPE_BYTES) continue;
          try {
            const envelope = JSON.parse(raw);
            if (isValidEncryptedEnvelope(envelope)) {
              output.push({ snapshotId: item.pathname, uploadedAt: item.uploadedAt, envelope });
            }
          } catch {
            // Ignore malformed stored snapshots; never expose raw content.
          }
        }
        return json({ ok: true, snapshots: output });
      } catch {
        return json({ error: "Private synchronization storage is temporarily unavailable." }, 502);
      }
    }
  };
}

export default createSyncHandler();
