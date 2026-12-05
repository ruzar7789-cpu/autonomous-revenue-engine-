import { createSign } from "node:crypto";

const OWNER = "ruzar7789-cpu";
const REPOSITORY = "ruzar7789-cpu/autonomous-revenue-engine-";
const REPORT_BRANCH = "automation/opportunity-hunter-report";
const API = "https://api.github.com";

function json(data, status = 200) {
  return Response.json(data, { status, headers: {
    "Cache-Control": "no-store, max-age=0",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer"
  }});
}

function cookie(request, name) {
  for (const part of (request.headers.get("cookie") || "").split(";")) {
    const index = part.indexOf("=");
    if (index >= 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return "";
}

function sameOrigin(request) {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try { return new URL(origin).origin === new URL(request.url).origin &&
    (!request.headers.get("sec-fetch-site") || request.headers.get("sec-fetch-site") === "same-origin"); }
  catch { return false; }
}

async function authorizedOwner(request) {
  const token = cookie(request, "__Host-are_session");
  if (!token || token.length > 500) return false;
  const response = await fetch(API + "/user", { headers: {
    Authorization: "Bearer " + token,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "autonomous-revenue-engine"
  }, signal: AbortSignal.timeout(7000) });
  if (!response.ok) return false;
  const user = await response.json();
  return typeof user.login === "string" &&
    user.login.toLowerCase() === (process.env.GITHUB_ALLOWED_USER || OWNER).toLowerCase();
}

function appJwt() {
  const appId = String(process.env.GITHUB_APP_ID || "").trim();
  const pem = String(process.env.GITHUB_APP_PRIVATE_KEY || "").replace(/\\n/g, "\n").trim();
  if (!/^\d+$/.test(appId) || !pem.includes("PRIVATE KEY") ||
      !/^\d+$/.test(String(process.env.GITHUB_APP_INSTALLATION_ID || ""))) {
    throw new Error("GitHub App credentials or installation ID are not configured.");
  }
  const now = Math.floor(Date.now() / 1000);
  const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = encode({ alg: "RS256", typ: "JWT" }) + "." +
    encode({ iat: now - 60, exp: now + 8 * 60, iss: appId });
  const signer = createSign("RSA-SHA256");
  signer.update(unsigned); signer.end();
  return unsigned + "." + signer.sign(pem).toString("base64url");
}

async function installationToken() {
  const jwt = appJwt();
  const id = process.env.GITHUB_APP_INSTALLATION_ID;
  const response = await fetch(API + "/app/installations/" + id + "/access_tokens", {
    method: "POST",
    headers: { Authorization: "Bearer " + jwt, Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "autonomous-revenue-engine" },
    signal: AbortSignal.timeout(8000)
  });
  if (!response.ok) throw new Error("GitHub App could not issue an installation token (HTTP " + response.status + ").");
  const data = await response.json();
  if (typeof data.token !== "string") throw new Error("GitHub App returned no installation token.");
  return data.token;
}

async function github(path, token, options = {}) {
  const response = await fetch(API + path, { ...options, headers: {
    Authorization: "Bearer " + token, Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "autonomous-revenue-engine",
    ...(options.body ? { "Content-Type": "application/json" } : {})
  }, signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error("GitHub API request failed (HTTP " + response.status + ").");
  if (response.status === 204) return null;
  return response.json();
}

async function readReport(token) {
  const path = "/repos/" + REPOSITORY + "/contents/public/opportunities.json?ref=";
  for (const ref of [REPORT_BRANCH, "main"]) {
    try {
      const file = await github(path + encodeURIComponent(ref), token);
      if (typeof file.content !== "string") throw new Error("Report content is unavailable.");
      const report = JSON.parse(Buffer.from(file.content.replace(/\s/g, ""), "base64").toString("utf8"));
      if (!report || !Array.isArray(report.opportunities)) throw new Error("Report format is invalid.");
      return { ...report, report_branch: ref };
    } catch (error) {
      if (ref === "main") throw error;
    }
  }
  throw new Error("Opportunity report is unavailable.");
}

export default {
  async fetch(request) {
    if (request.method !== "GET" && request.method !== "POST") {
      return json({ error: "Method not allowed." }, 405);
    }
    try {
      if (request.method === "POST") {
        if (!sameOrigin(request)) return json({ error: "Cross-origin request rejected." }, 403);
        if (!await authorizedOwner(request)) return json({ error: "GitHub owner sign-in is required." }, 401);
      }
      const token = await installationToken();
      if (request.method === "POST") {
        await github("/repos/" + REPOSITORY + "/dispatches", token, {
          method: "POST", body: { event_type: "opportunity_scan_requested", client_payload: { requested_at: new Date().toISOString() } }
        });
        return json({ ok: true, status: "dispatched", message: "Opportunity scan has been queued in GitHub Actions." }, 202);
      }
      const report = await readReport(token);
      return json({ ok: true, ...report });
    } catch (error) {
      return json({ error: error?.message || "Opportunity scanner request failed." }, 502);
    }
  }
};
