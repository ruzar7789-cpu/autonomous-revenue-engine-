import test from "node:test";
import assert from "node:assert/strict";

import agent, { sanitizePayload, isSameOriginRequest } from "../api/agent.mjs";
import health from "../api/health.mjs";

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
