export default {
  async fetch(request) {
    if (request.method !== "GET") {
      return Response.json({ error: "Method not allowed." }, {
        status: 405,
        headers: { Allow: "GET", "Cache-Control": "no-store" }
      });
    }

    const enabled = process.env.AI_AGENT_ENABLED === "true";
    const credentialReady = Boolean(process.env.AI_GATEWAY_API_KEY || request.headers.get("x-vercel-oidc-token") || process.env.VERCEL_OIDC_TOKEN);
    const oauthConfigured = Boolean(process.env.GITHUB_OAUTH_CLIENT_ID && process.env.GITHUB_OAUTH_CLIENT_SECRET);
    const aiEnabled = enabled && credentialReady && oauthConfigured;
    return Response.json({
      ok: true,
      service: "autonomous-revenue-engine-ai",
      runtime: "vercel-node-function",
      aiEnabled,
      configured: {
        activationFlag: enabled,
        serverCredential: credentialReady,
        githubOAuth: oauthConfigured,
        model: process.env.AI_GATEWAY_MODEL || "alibaba/qwen3-coder-next"
      },
      note: aiEnabled
        ? "Server-side model connection is configured; GitHub sign-in is required per user session."
        : "AI remains disabled until GitHub owner sign-in, server credentials, activation, and spend controls are configured."
    }, {
      headers: {
        "Cache-Control": "no-store, max-age=0",
        "X-Content-Type-Options": "nosniff"
      }
    });
  }
};
