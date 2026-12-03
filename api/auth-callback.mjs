import { timingSafeEqual } from "node:crypto";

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

function sameSecret(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  try {
    return timingSafeEqual(Buffer.from(a), Buffer.from(b));
  } catch {
    return false;
  }
}

function redirect(request, result, cookie) {
  const url = new URL("https://autonomous-revenue-engine-beta.vercel.app/");
  url.searchParams.set("auth", result);
  const headers = new Headers({
    Location: url.toString(),
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer"
  });
  headers.append("Set-Cookie", "__Host-are_oauth_state=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax");
  if (cookie) headers.append("Set-Cookie", cookie);
  return new Response(null, { status: 302, headers });
}

export default {
  async fetch(request) {
    if (request.method !== "GET") {
      return Response.json({ error: "Method not allowed." }, { status: 405, headers: { Allow: "GET" } });
    }

    const url = new URL(request.url);
    const stateCookie = readCookie(request, "__Host-are_oauth_state");
    const stateQuery = url.searchParams.get("state") || "";
    if (!sameSecret(stateCookie, stateQuery)) return redirect(request, "invalid-state");

    if (url.searchParams.has("error")) return redirect(request, "cancelled");

    const code = url.searchParams.get("code") || "";
    const clientId = process.env.GITHUB_OAUTH_CLIENT_ID;
    const clientSecret = process.env.GITHUB_OAUTH_CLIENT_SECRET;
    if (!code || code.length > 2000 || !clientId || !clientSecret) {
      return redirect(request, "configuration-error");
    }

    try {
      const callback = "https://autonomous-revenue-engine-beta.vercel.app/api/auth-callback";
      const tokenResponse = await fetch("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "User-Agent": "autonomous-revenue-engine"
        },
        body: JSON.stringify({
          client_id: clientId,
          client_secret: clientSecret,
          code,
          redirect_uri: callback
        }),
        signal: AbortSignal.timeout(10_000)
      });
      if (!tokenResponse.ok) return redirect(request, "token-exchange-failed");

      const tokenData = await tokenResponse.json();
      const accessToken = tokenData.access_token;
      if (typeof accessToken !== "string" || accessToken.length < 20 || accessToken.length > 500) {
        return redirect(request, "token-exchange-failed");
      }

      const userResponse = await fetch("https://api.github.com/user", {
        headers: {
          Authorization: "Bearer " + accessToken,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "autonomous-revenue-engine"
        },
        signal: AbortSignal.timeout(8_000)
      });
      if (!userResponse.ok) return redirect(request, "identity-check-failed");

      const user = await userResponse.json();
      const allowedUser = (process.env.GITHUB_ALLOWED_USER || "ruzar7789-cpu").toLowerCase();
      if (typeof user.login !== "string" || user.login.toLowerCase() !== allowedUser) {
        return redirect(request, "not-authorized");
      }

      // GitHub access token remains in an HttpOnly Secure cookie, never in JS or localStorage.
      const sessionCookie = "__Host-are_session=" + accessToken +
        "; Path=/; Max-Age=604800; HttpOnly; Secure; SameSite=Lax";
      return redirect(request, "success", sessionCookie);
    } catch {
      return redirect(request, "callback-failed");
    }
  }
};
