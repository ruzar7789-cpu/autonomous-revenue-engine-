import { randomBytes } from "node:crypto";

export default {
  async fetch(request) {
    if (request.method !== "GET") {
      return Response.json({ error: "Method not allowed." }, { status: 405, headers: { Allow: "GET" } });
    }

    const clientId = process.env.GITHUB_OAUTH_CLIENT_ID;
    if (!clientId) {
      return Response.json({
        error: "GitHub OAuth is not configured in Vercel Environment Variables.",
        code: "GITHUB_OAUTH_NOT_CONFIGURED"
      }, { status: 503, headers: { "Cache-Control": "no-store" } });
    }

    const state = randomBytes(32).toString("hex");
    const callback = "https://autonomous-revenue-engine-beta.vercel.app/api/auth-callback";
    const authorize = new URL("https://github.com/login/oauth/authorize");
    authorize.searchParams.set("client_id", clientId);
    authorize.searchParams.set("redirect_uri", callback);
    authorize.searchParams.set("scope", "read:user");
    authorize.searchParams.set("state", state);
    authorize.searchParams.set("allow_signup", "false");

    return new Response(null, {
      status: 302,
      headers: {
        Location: authorize.toString(),
        "Cache-Control": "no-store",
        "Set-Cookie": "__Host-are_oauth_state=" + state + "; Path=/; Max-Age=600; HttpOnly; Secure; SameSite=Lax"
      }
    });
  }
};
