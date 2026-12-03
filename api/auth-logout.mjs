function sameOrigin(request) {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    return new URL(origin).origin === new URL(request.url).origin &&
      (!request.headers.get("sec-fetch-site") || request.headers.get("sec-fetch-site") === "same-origin");
  } catch {
    return false;
  }
}

export default {
  async fetch(request) {
    if (request.method !== "POST") {
      return Response.json({ error: "Method not allowed." }, { status: 405, headers: { Allow: "POST" } });
    }
    if (!sameOrigin(request)) {
      return Response.json({ error: "Same-origin requests only." }, { status: 403 });
    }

    return Response.json({ ok: true }, {
      headers: {
        "Cache-Control": "no-store",
        "Set-Cookie": "__Host-are_session=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax"
      }
    });
  }
};
