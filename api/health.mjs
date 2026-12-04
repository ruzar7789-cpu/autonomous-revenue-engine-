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
    const spendControlAcknowledged = process.env.AI_SPEND_CONTROL_ACKNOWLEDGED === "true";
    const aiEnabled = enabled && credentialReady && oauthConfigured && spendControlAcknowledged;
    return Response.json({
      ok: true,
      service: "autonomous-revenue-engine-ai",
      runtime: "vercel-node-function",
      aiEnabled,
      configured: {
        activationFlag: enabled,
        serverCredential: credentialReady,
        githubOAuth: oauthConfigured,
        spendControlAcknowledged,
        model: process.env.AI_GATEWAY_MODEL || "alibaba/qwen3-coder-next"
      },
      note: aiEnabled
        ? "AI is enabled by server configuration and an operator spend-control acknowledgement. This endpoint does not independently verify the Vercel AI Gateway project budget."
        : "AI remains disabled until GitHub owner sign-in, server credentials, activation, and explicit spend-control acknowledgement are configured."
    }, {
      headers: {
        "Cache-Control": "no-store, max-age=0",
        "X-Content-Type-Options": "nosniff"
      }
    });
  }
};
