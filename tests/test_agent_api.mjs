import test from "node:test";
import assert from "node:assert/strict";

import agent, { sanitizePayload, isSameOriginRequest, fetchGitHubIssue } from "../api/agent.mjs";
import health from "../api/health.mjs";
import authStart from "../api/auth-start.mjs";
import authStatus from "../api/auth-status.mjs";
import authCallback from "../api/auth-callback.mjs";
import authLogout from "../api/auth-logout.mjs";

test("payload accepts a supported agent and language", () => {
  const result = sanitizePayload({
    agent: "sales",
    language: "de",
    task: "Prepare a proposal for a small website redesign.",
    context: {
      name: "Website redesign",
      amount: 450,
      currency: "EUR",
      ignoredSecret: "must not pass through"
    }
  });

  assert.equal(result.agent, "sales");
  assert.equal(result.language, "de");
  assert.equal(result.context.name, "Website redesign");
  assert.equal(result.context.amount, 450);
  assert.equal("ignoredSecret" in result.context, false);
});

test("payload accepts a bounded scanner candidate list and strips unsafe URLs", () => {
  const result = sanitizePayload({
    agent: "orchestrator",
    language: "cs",
    task: "Vyhodnoť nalezené kandidáty a další bezpečný krok.",
    context: {
      scannerCandidates: [
        {
          title: "Example bounty",
          repository: "octo/sample",
          url: "https://github.com/octo/sample/issues/12",
          advertised_cash_reward: "$150",
          status: "unverified_manual_review_required",
          score: 7,
          comments: 3,
          updated_at: "2026-12-04T06:00:00Z",
          verification_note: "Canonical original issue is closed.",
          canonical_sources: [
            {
              url: "https://github.com/original/project/issues/42",
              type: "issue",
              title: "Original bounty",
              state: "closed",
              merged: false,
              closed_at: "2026-11-17T23:40:12Z"
            },
            {
              url: "https://evil.example/issue/1",
              type: "issue",
              title: "Unsafe",
              state: "open"
            }
          ]
        },
        { title: "Unsafe URL", url: "https://evil.example/issue/1" }
      ]
    }
  });
  assert.equal(result.context.scannerCandidates.length, 2);
  assert.equal(result.context.scannerCandidates[0].url, "https://github.com/octo/sample/issues/12");
  assert.equal(result.context.scannerCandidates[0].score, 7);
  assert.equal(result.context.scannerCandidates[0].canonical_sources.length, 1);
  assert.equal(result.context.scannerCandidates[0].canonical_sources[0].state, "closed");
  assert.equal(result.context.scannerCandidates[0].verification_note, "Canonical original issue is closed.");
  assert.equal(result.context.scannerCandidates[1].url, "");
  assert.equal(sanitizePayload({
    agent: "orchestrator", language: "cs", task: "Zkontroluj seznam kandidátů.",
    context: { scannerCandidates: Array.from({ length: 8 }, (_, i) => ({ title: "Candidate " + i })) }
  }).context.scannerCandidates.length, 5);
});

test("payload rejects unknown agent, language, and short task", () => {
  assert.throws(() => sanitizePayload({ agent: "admin", language: "cs", task: "do it now please" }));
  assert.throws(() => sanitizePayload({ agent: "sales", language: "xx", task: "prepare a proposal" }));
  assert.throws(() => sanitizePayload({ agent: "sales", language: "cs", task: "short" }));
});

test("payload truncates oversized context strings", () => {
  const result = sanitizePayload({
    agent: "qa",
    language: "cs",
    task: "Prepare a test plan for the supplied requirements.",
    context: { description: "x".repeat(3000) }
  });
  assert.equal(result.context.description.length, 1600);
});

test("same-origin browser requests pass and cross-origin requests fail", () => {
  const valid = new Request("https://example.vercel.app/api/agent", {
    method: "POST",
    headers: {
      origin: "https://example.vercel.app",
      "sec-fetch-site": "same-origin"
    }
  });
  const invalid = new Request("https://example.vercel.app/api/agent", {
    method: "POST",
    headers: {
      origin: "https://attacker.example",
      "sec-fetch-site": "cross-site"
    }
  });

  assert.equal(isSameOriginRequest(valid), true);
  assert.equal(isSameOriginRequest(invalid), false);
});

test("AI endpoint is disabled by default and makes no upstream call", async () => {
  const previous = process.env.AI_AGENT_ENABLED;
  delete process.env.AI_AGENT_ENABLED;
  try {
    const request = new Request("https://example.vercel.app/api/agent", {
      method: "POST",
      headers: {
        origin: "https://example.vercel.app",
        "sec-fetch-site": "same-origin",
        "content-type": "application/json"
      },
      body: JSON.stringify({
        agent: "orchestrator",
        language: "cs",
        task: "Vyhodnoť další krok pro tento případ.",
        context: {}
      })
    });
    const response = await agent.fetch(request);
    const body = await response.json();

    assert.equal(response.status, 503);
    assert.equal(body.code, "AI_AGENT_DISABLED");
  } finally {
    if (previous === undefined) delete process.env.AI_AGENT_ENABLED;
    else process.env.AI_AGENT_ENABLED = previous;
  }
});

test("AI endpoint requires explicit spend-control acknowledgement before authentication or upstream calls", async () => {
  const previousEnabled = process.env.AI_AGENT_ENABLED;
  const previousAck = process.env.AI_SPEND_CONTROL_ACKNOWLEDGED;
  process.env.AI_AGENT_ENABLED = "true";
  delete process.env.AI_SPEND_CONTROL_ACKNOWLEDGED;
  try {
    const response = await agent.fetch(new Request("https://example.vercel.app/api/agent", {
      method: "POST",
      headers: {
        origin: "https://example.vercel.app",
        "sec-fetch-site": "same-origin",
        "content-type": "application/json"
      },
      body: JSON.stringify({
        agent: "orchestrator",
        language: "cs",
        task: "Vyhodnoť další krok pro tento případ.",
        context: {}
      })
    }));
    const body = await response.json();
    assert.equal(response.status, 503);
    assert.equal(body.code, "AI_SPEND_CONTROL_REQUIRED");
  } finally {
    if (previousEnabled === undefined) delete process.env.AI_AGENT_ENABLED;
    else process.env.AI_AGENT_ENABLED = previousEnabled;
    if (previousAck === undefined) delete process.env.AI_SPEND_CONTROL_ACKNOWLEDGED;
    else process.env.AI_SPEND_CONTROL_ACKNOWLEDGED = previousAck;
  }
});

test("health endpoint exposes status only, never credential values", async () => {
  const previousEnabled = process.env.AI_AGENT_ENABLED;
  const previousKey = process.env.AI_GATEWAY_API_KEY;
  delete process.env.AI_AGENT_ENABLED;
  delete process.env.AI_GATEWAY_API_KEY;
  try {
    const response = await health.fetch(new Request("https://example.vercel.app/api/health"));
    const body = await response.json();
    const serialized = JSON.stringify(body);

    assert.equal(response.status, 200);
    assert.equal(body.aiEnabled, false);
    assert.equal(serialized.includes("VERCEL_OIDC_TOKEN"), false);
    assert.equal(serialized.includes("AI_GATEWAY_API_KEY"), false);
  } finally {
    if (previousEnabled === undefined) delete process.env.AI_AGENT_ENABLED;
    else process.env.AI_AGENT_ENABLED = previousEnabled;
    if (previousKey === undefined) delete process.env.AI_GATEWAY_API_KEY;
    else process.env.AI_GATEWAY_API_KEY = previousKey;
  }
});


test("GitHub OAuth start fails closed when credentials are absent", async () => {
  const previous = process.env.GITHUB_OAUTH_CLIENT_ID;
  delete process.env.GITHUB_OAUTH_CLIENT_ID;
  try {
    const response = await authStart.fetch(new Request("https://example.vercel.app/api/auth-start"));
    const body = await response.json();
    assert.equal(response.status, 503);
    assert.equal(body.code, "GITHUB_OAUTH_NOT_CONFIGURED");
  } finally {
    if (previous === undefined) delete process.env.GITHUB_OAUTH_CLIENT_ID;
    else process.env.GITHUB_OAUTH_CLIENT_ID = previous;
  }
});

test("auth status returns unauthenticated when no HttpOnly session cookie exists", async () => {
  const response = await authStatus.fetch(new Request("https://example.vercel.app/api/auth-status"));
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.authenticated, false);
  assert.equal(body.authorized, false);
});

test("OAuth callback rejects a missing or mismatched state before exchanging a token", async () => {
  const response = await authCallback.fetch(new Request("https://example.vercel.app/api/auth-callback?code=not-a-real-code&state=wrong"));
  assert.equal(response.status, 302);
  assert.match(response.headers.get("location"), /auth=invalid-state/);
});

test("logout clears the HttpOnly session cookie only for same-origin requests", async () => {
  const response = await authLogout.fetch(new Request("https://example.vercel.app/api/auth-logout", {
    method: "POST",
    headers: {
      origin: "https://example.vercel.app",
      "sec-fetch-site": "same-origin"
    }
  }));
  assert.equal(response.status, 200);
  assert.match(response.headers.get("set-cookie"), /__Host-are_session=; Path=\/; Max-Age=0; HttpOnly; Secure; SameSite=Lax/);
});

test("AI endpoint requires an authenticated GitHub owner session", async () => {
  const previousEnabled = process.env.AI_AGENT_ENABLED;
  const previousKey = process.env.AI_GATEWAY_API_KEY;
  const previousAck = process.env.AI_SPEND_CONTROL_ACKNOWLEDGED;
  process.env.AI_AGENT_ENABLED = "true";
  process.env.AI_SPEND_CONTROL_ACKNOWLEDGED = "true";
  process.env.AI_GATEWAY_API_KEY = "test-only-not-a-real-key";
  try {
    const response = await agent.fetch(new Request("https://example.vercel.app/api/agent", {
      method: "POST",
      headers: {
        origin: "https://example.vercel.app",
        "sec-fetch-site": "same-origin",
        "content-type": "application/json"
      },
      body: JSON.stringify({
        agent: "orchestrator",
        language: "cs",
        task: "Vyhodnoť další krok pro tento případ.",
        context: {}
      })
    }));
    const body = await response.json();
    assert.equal(response.status, 401);
    assert.equal(body.code, "AUTH_REQUIRED");
  } finally {
    if (previousEnabled === undefined) delete process.env.AI_AGENT_ENABLED;
    else process.env.AI_AGENT_ENABLED = previousEnabled;
    if (previousKey === undefined) delete process.env.AI_GATEWAY_API_KEY;
    else process.env.AI_GATEWAY_API_KEY = previousKey;
    if (previousAck === undefined) delete process.env.AI_SPEND_CONTROL_ACKNOWLEDGED;
    else process.env.AI_SPEND_CONTROL_ACKNOWLEDGED = previousAck;
  }
});


test("health detects the per-request Vercel OIDC header without exposing it", async () => {
  const keys = ["AI_AGENT_ENABLED", "AI_SPEND_CONTROL_ACKNOWLEDGED", "AI_GATEWAY_API_KEY", "VERCEL_OIDC_TOKEN", "GITHUB_OAUTH_CLIENT_ID", "GITHUB_OAUTH_CLIENT_SECRET"];
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  process.env.AI_AGENT_ENABLED = "true";
  process.env.AI_SPEND_CONTROL_ACKNOWLEDGED = "true";
  process.env.GITHUB_OAUTH_CLIENT_ID = "test-client-id";
  process.env.GITHUB_OAUTH_CLIENT_SECRET = "test-client-secret";
  delete process.env.AI_GATEWAY_API_KEY;
  delete process.env.VERCEL_OIDC_TOKEN;
  try {
    const response = await health.fetch(new Request("https://example.vercel.app/api/health", {
      headers: { "x-vercel-oidc-token": "test-oidc-token-never-return-this" }
    }));
    const body = await response.json();
    const serialized = JSON.stringify(body);

    assert.equal(body.aiEnabled, true);
    assert.equal(body.configured.serverCredential, true);
    assert.equal(serialized.includes("test-oidc-token"), false);
    assert.equal(serialized.includes("test-client-secret"), false);
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
});

test("read-only GitHub issue tool validates owner, repository, and issue number", async () => {
  let requestedUrl = "";
  const result = await fetchGitHubIssue(
    { owner: "octo-user", repo: "sample-repo", issue_number: 42 },
    async (url) => {
      requestedUrl = url;
      return new Response(JSON.stringify({
        title: "Fix validation bug",
        html_url: "https://github.com/octo-user/sample-repo/issues/42",
        state: "open",
        created_at: "2026-12-01T10:00:00Z",
        updated_at: "2026-12-02T10:00:00Z",
        closed_at: null,
        comments: 2,
        locked: false,
        assignees: [],
        labels: [{ name: "bounty" }],
        body: "A read-only test issue."
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
  );

  assert.equal(requestedUrl, "https://api.github.com/repos/octo-user/sample-repo/issues/42");
  assert.equal(result.found, true);
  assert.equal(result.state, "open");
  assert.equal(result.title, "Fix validation bug");
  assert.equal(result.body, "A read-only test issue.");
});

test("read-only GitHub issue tool follows canonical linked issue and pull request references", async () => {
  const requested = [];
  const result = await fetchGitHubIssue(
    { owner: "mirror", repo: "bounty-board", issue_number: 4 },
    async (url) => {
      requested.push(url);
      if (url === "https://api.github.com/repos/mirror/bounty-board/issues/4") {
        return new Response(JSON.stringify({
          title: "Copied bounty listing",
          html_url: "https://github.com/mirror/bounty-board/issues/4",
          state: "open",
          created_at: "2026-12-01T10:00:00Z",
          updated_at: "2026-12-02T10:00:00Z",
          closed_at: null,
          comments: 2,
          locked: false,
          assignees: [],
          labels: [{ name: "bounty" }],
          body: "Original: https://github.com/original/project/issues/42\nRelated: https://github.com/original/project/pull/99\nIgnore: https://evil.example/issue/1"
        }), { status: 200 });
      }
      if (url === "https://api.github.com/repos/original/project/issues/42") {
        return new Response(JSON.stringify({
          title: "Original bounty",
          html_url: "https://github.com/original/project/issues/42",
          state: "closed",
          closed_at: "2026-11-17T23:40:12Z",
          updated_at: "2026-11-17T23:40:12Z",
          assignees: [],
          labels: [{ name: "bounty" }]
        }), { status: 200 });
      }
      if (url === "https://api.github.com/repos/original/project/pulls/99") {
        return new Response(JSON.stringify({
          title: "Attempted implementation",
          html_url: "https://github.com/original/project/pull/99",
          state: "closed",
          merged: false,
          closed_at: "2026-12-01T06:03:49Z",
          merged_at: null,
          updated_at: "2026-12-01T06:03:49Z",
          assignees: [],
          labels: []
        }), { status: 200 });
      }
      throw new Error("Unexpected URL: " + url);
    }
  );

  assert.equal(result.found, true);
  assert.equal(result.linkedGitHubReferences.length, 2);
  assert.deepEqual(requested.sort(), [
    "https://api.github.com/repos/mirror/bounty-board/issues/4",
    "https://api.github.com/repos/original/project/issues/42",
    "https://api.github.com/repos/original/project/pulls/99"
  ].sort());
  const originalIssue = result.linkedGitHubReferences.find(ref => ref.type === "issue");
  const relatedPr = result.linkedGitHubReferences.find(ref => ref.type === "pull_request");
  assert.equal(originalIssue.state, "closed");
  assert.equal(relatedPr.state, "closed");
  assert.equal(relatedPr.merged, false);
  assert.equal(requested.some(url => url.includes("evil.example")), false);
});

test("read-only GitHub issue tool rejects an invalid repository without network access", async () => {
  let wasCalled = false;
  const result = await fetchGitHubIssue(
    { owner: "../attacker", repo: "sample", issue_number: 1 },
    async () => {
      wasCalled = true;
      return new Response("{}", { status: 200 });
    }
  );

  assert.equal(result.found, false);
  assert.equal(wasCalled, false);
});

test("read-only GitHub issue tool classifies missing issues", async () => {
  const result = await fetchGitHubIssue(
    { owner: "octo-user", repo: "sample-repo", issue_number: 999 },
    async () => new Response("{}", { status: 404 })
  );
  assert.equal(result.found, false);
  assert.match(result.error, /not found/i);
});


test("agent performs only a bounded read-only GitHub lookup before its final answer", async () => {
  const keys = ["AI_AGENT_ENABLED", "AI_SPEND_CONTROL_ACKNOWLEDGED", "AI_GATEWAY_API_KEY", "GITHUB_ALLOWED_USER"];
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  const originalFetch = globalThis.fetch;
  let gatewayCalls = 0;
  let issueRead = false;

  process.env.AI_AGENT_ENABLED = "true";
  process.env.AI_SPEND_CONTROL_ACKNOWLEDGED = "true";
  process.env.AI_GATEWAY_API_KEY = "test-only-not-a-real-key";
  process.env.GITHUB_ALLOWED_USER = "ruzar7789-cpu";

  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    if (url === "https://api.github.com/user") {
      return new Response(JSON.stringify({ login: "ruzar7789-cpu" }), { status: 200 });
    }
    if (url === "https://api.github.com/repos/octo/demo/issues/7") {
      issueRead = true;
      return new Response(JSON.stringify({
        title: "Example bounty issue",
        html_url: "https://github.com/octo/demo/issues/7",
        state: "open",
        created_at: "2026-12-01T10:00:00Z",
        updated_at: "2026-12-02T10:00:00Z",
        closed_at: null,
        comments: 1,
        locked: false,
        assignees: [],
        labels: [{ name: "bounty" }],
        body: "A sample issue body."
      }), { status: 200 });
    }
    if (url === "https://ai-gateway.vercel.sh/v1/chat/completions") {
      gatewayCalls += 1;
      const body = JSON.parse(init.body);
      if (gatewayCalls === 1) {
        assert.equal(body.tools[0].function.name, "get_github_issue");
        return new Response(JSON.stringify({
          choices: [{
            message: {
              role: "assistant",
              content: null,
              tool_calls: [{
                id: "call_1",
                type: "function",
                function: {
                  name: "get_github_issue",
                  arguments: JSON.stringify({ owner: "octo", repo: "demo", issue_number: 7 })
                }
              }]
            }
          }],
          usage: { prompt_tokens: 120, completion_tokens: 12 }
        }), { status: 200 });
      }
      assert.equal(body.messages.some(message => message.role === "tool"), true);
      return new Response(JSON.stringify({
        choices: [{ message: { role: "assistant", content: "The issue is currently open and unassigned in the supplied test data." } }],
        usage: { prompt_tokens: 80, completion_tokens: 24 }
      }), { status: 200 });
    }
    throw new Error("Unexpected outbound URL in test: " + url);
  };

  try {
    const response = await agent.fetch(new Request("https://example.vercel.app/api/agent", {
      method: "POST",
      headers: {
        origin: "https://example.vercel.app",
        "sec-fetch-site": "same-origin",
        "content-type": "application/json",
        cookie: "__Host-are_session=mock-github-session-token"
      },
      body: JSON.stringify({
        agent: "qualification",
        language: "en",
        task: "Verify the current status of this GitHub bounty issue and list remaining checks.",
        context: { sourceUrl: "https://github.com/octo/demo/issues/7" }
      })
    }));

    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.ok, true);
    assert.equal(body.output, "The issue is currently open and unassigned in the supplied test data.");
    assert.equal(body.readOnlyToolCalls, 1);
    assert.equal(body.usage.totalTokens, 236);
    assert.equal(gatewayCalls, 2);
    assert.equal(issueRead, true);
  } finally {
    globalThis.fetch = originalFetch;
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
});
