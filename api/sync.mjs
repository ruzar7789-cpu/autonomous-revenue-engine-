import { get, list, put, del } from "@vercel/blob";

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

function sameOrigin(request) {
  const site = request.headers.get("sec-fetch-site");
  const origin = request.headers.get("origin");
  // GET only reads encrypted snapshots; browsers commonly omit Origin on same-origin GET.
  if (request.method === "GET" && !origin) return !site || site === "same-origin" || site === "none";
  if (!origin) return false;
  try {
    if (new URL(origin).origin !== new URL(request.url).origin) return false;
  } catch { return false; }
  return !site || site === "same-origin";
}

function validEnvelope(value) {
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

export default {
  async fetch(request) {
    if (!["GET", "POST"].includes(request.method)) {
      return json({ error: "Method not allowed." }, 405);
    }
    if (!sameOrigin(request)) return json({ error: "Same-origin requests only." }, 403);
    const owner = await githubOwner(request);
    if (!owner) return json({ error: "Authorized GitHub sign-in required." }, 401);
    if (!process.env.BLOB_READ_WRITE_TOKEN) {
      return json({ error: "Private sync storage is not configured." }, 503);
    }

    const prefix = "are-private-sync/" + owner + "/snapshots/";
    try {
      if (request.method === "POST") {
        const length = Number(request.headers.get("content-length") || 0);
        if (length > MAX_ENVELOPE_BYTES) return json({ error: "Encrypted snapshot is too large." }, 413);
        const raw = await request.text();
        if (new TextEncoder().encode(raw).byteLength > MAX_ENVELOPE_BYTES) {
          return json({ error: "Encrypted snapshot is too large." }, 413);
        }
        let envelope;
        try { envelope = JSON.parse(raw); } catch { return json({ error: "Invalid JSON envelope." }, 400); }
        if (!validEnvelope(envelope)) return json({ error: "Unsupported encrypted envelope." }, 400);

        const pathname = prefix + Date.now() + "-" + crypto.randomUUID() + ".json";
        const saved = await put(pathname, JSON.stringify(envelope), {
          access: "private",
          addRandomSuffix: false,
          contentType: "application/json"
        });
        const current = await list({ prefix, limit: 50, access: "private" });
        const ordered = (current.blobs || []).sort((a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime());
        const expired = ordered.slice(MAX_SNAPSHOTS);
        if (expired.length) await del(expired.map(item => item.pathname), { access: "private" });
        return json({ ok: true, snapshotId: saved.pathname, savedAt: new Date().toISOString() }, 201);
      }

      const result = await list({ prefix, limit: 50, access: "private" });
      const snapshots = (result.blobs || [])
        .sort((a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime())
        .slice(0, MAX_SNAPSHOTS);
      const output = [];
      for (const item of snapshots) {
        const file = await get(item.pathname, { access: "private" });
        if (!file || file.statusCode !== 200) continue;
        const raw = await new Response(file.stream).text();
        if (raw.length <= MAX_ENVELOPE_BYTES) {
          try {
            const envelope = JSON.parse(raw);
            if (validEnvelope(envelope)) {
              output.push({ snapshotId: item.pathname, uploadedAt: item.uploadedAt, envelope });
            }
          } catch { /* Ignore malformed stored snapshots; never expose raw content. */ }
        }
      }
      return json({ ok: true, snapshots: output });
    } catch {
      return json({ error: "Private synchronization storage is temporarily unavailable." }, 502);
    }
  }
};
