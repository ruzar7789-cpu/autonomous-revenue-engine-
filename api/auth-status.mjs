function readCookie(request, name) {
  const raw = request.headers.get("cookie") || "";
  for (const part of raw.split(";")) {
    const index = part.indexOf("=");
    if (index >= 0 && part.slice(0, index).trim() === name) {
      return part.slice(index + 1).trim();
    }
  }
  return "";
}

export default {
  async fetch(request) {
    if (request.method !== "GET") {
      return Response.json({ error: "Method not allowed." }, { status: 405, headers: { Allow: "GET" } });
    }

    const token = readCookie(request, "__Host-are_session");
    if (!token || token.length > 500) {
      return Response.json({ authenticated: false, authorized: false }, {
        headers: { "Cache-Control": "no-store" }
      });
    }

    try {
      const response = await fetch("https://api.github.com/user", {
        headers: {
          Authorization: "Bearer " + token,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "autonomous-revenue-engine"
        },
        signal: AbortSignal.timeout(8_000)
      });
      if (!response.ok) {
        return Response.json({ authenticated: false, authorized: false }, {
          headers: { "Cache-Control": "no-store" }
        });
      }

      const user = await response.json();
      const allowedUser = (process.env.GITHUB_ALLOWED_USER || "ruzar7789-cpu").toLowerCase();
      const authorized = typeof user.login === "string" && user.login.toLowerCase() === allowedUser;
      return Response.json({
        authenticated: authorized,
        authorized,
        user: authorized ? user.login : null,
        oauthConfigured: Boolean(process.env.GITHUB_OAUTH_CLIENT_ID && process.env.GITHUB_OAUTH_CLIENT_SECRET)
      }, { headers: { "Cache-Control": "no-store" } });
    } catch {
      return Response.json({ authenticated: false, authorized: false }, {
        headers: { "Cache-Control": "no-store" }
      });
    }
  }
};
