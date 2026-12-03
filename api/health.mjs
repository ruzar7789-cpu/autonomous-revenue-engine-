export default {
  async fetch(request) {
    if (request.method !== "GET") {
      return Response.json({ error: "Method not allowed." }, {
        status: 405,
        headers: { Allow: "GET", "Cache-Control": "no-store" }
      });
    }

    const enabled = process.env.AI_AGENT_ENABLED === "true";
    const credentialReady = Boolean(process.env.AI_GATEWAY_API_KEY || process.env.VERCEL_OIDC_TOKEN);
    return Response.json({
      ok: true,
      service: "autonomous-revenue-engine-ai",
      runtime: "vercel-node-function",
      aiEnabled: enabled && credentialReady,
      configured: {
        activationFlag: enabled,
        serverCredential: credentialReady,
        model: process.env.AI_GATEWAY_MODEL || "alibaba/qwen3-coder-next"
      },
      note: enabled && credentialReady
        ? "Server-side model connection is configured."
        : "AI remains disabled until safe project access and spend controls are configured."
    }, {
      headers: {
        "Cache-Control": "no-store, max-age=0",
        "X-Content-Type-Options": "nosniff"
      }
    });
  }
};
