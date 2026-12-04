import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, createVerify } from "node:crypto";
import {
  applyWorkerReplacements,
  createAppJwt,
  createWorkerHandler,
  isAllowedWorkerPath,
  isSafeCustomerPath,
  containsCredentialMaterial,
  isSameOriginWorkerRequest,
  parseWorkerPlanResponse,
  sanitizeWorkerPayload,
  validateWorkerPlan
} from "../api/worker.mjs";

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" }
});

function request(method, body, headers = {}) {
  return new Request("https://revenue.test/api/worker", {
    method,
    headers: {
      Origin: "https://revenue.test",
      Cookie: "__Host-are_session=test-session",
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...headers
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
}

test("worker permits originless same-origin GET but requires Origin for POST", () => {
  const originlessGet = new Request("https://revenue.test/api/worker", {
    method: "GET",
    headers: { "Sec-Fetch-Site": "same-origin" }
  });
  assert.equal(isSameOriginWorkerRequest(originlessGet), true);

  const unsafeGet = new Request("https://revenue.test/api/worker", {
    method: "GET",
    headers: { "Sec-Fetch-Site": "cross-site" }
  });
  assert.equal(isSameOriginWorkerRequest(unsafeGet), false);

  const originlessPost = new Request("https://revenue.test/api/worker", {
    method: "POST",
    headers: { "Sec-Fetch-Site": "same-origin" },
    body: "{}"
  });
  assert.equal(isSameOriginWorkerRequest(originlessPost), false);

  const crossOriginPost = new Request("https://revenue.test/api/worker", {
    method: "POST",
    headers: { Origin: "https://evil.example", "Sec-Fetch-Site": "cross-site" },
    body: "{}"
  });
  assert.equal(isSameOriginWorkerRequest(crossOriginPost), false);
});

test("worker path allowlist is strict and rejects traversal and protected files", () => {
  assert.equal(isAllowedWorkerPath("scripts/opportunity_hunter.py"), true);
  assert.equal(isAllowedWorkerPath("tests/test_agent_api.mjs"), true);
  assert.equal(isAllowedWorkerPath("api/auth-callback.mjs"), false);
  assert.equal(isAllowedWorkerPath(".github/workflows/ci.yml"), false);
  assert.equal(isAllowedWorkerPath("../README.md"), false);
  assert.equal(isAllowedWorkerPath("/README.md"), false);
  assert.equal(isSafeCustomerPath("src/components/Worker.tsx"), true);
  assert.equal(isSafeCustomerPath(".github/workflows/ci.yml"), false);
  assert.equal(isSafeCustomerPath("src/.env"), false);
  assert.equal(isSafeCustomerPath("src/secrets/api.ts"), false);
  assert.equal(isSafeCustomerPath("package.json"), false);
  assert.equal(isSafeCustomerPath("../src/app.ts"), false);
  assert.equal(isSafeCustomerPath("src\\\\app.ts"), false);
  assert.equal(containsCredentialMaterial("-----BEGIN PRIVATE KEY-----\\nsecret\\n-----END PRIVATE KEY-----"), true);
  assert.equal(containsCredentialMaterial('const token = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";'), true);
  assert.equal(containsCredentialMaterial("export function getAccessToken() { return undefined; }"), false);
});

test("worker payload requires a bounded task and only allowlisted paths", () => {
  const valid = sanitizeWorkerPayload({
    task: "Add a regression test for duplicate scanner candidates.",
    paths: ["scripts/opportunity_hunter.py", "tests/test_opportunity_hunter.py"]
  });
  assert.equal(valid.paths.length, 2);
  assert.throws(() => sanitizeWorkerPayload({
    task: "Short task",
    paths: ["README.md"]
  }), /at least 20 characters/);
  assert.throws(() => sanitizeWorkerPayload({
    task: "Improve the repository safely.",
    paths: ["api/auth-callback.mjs"]
  }), /allowlist/);
  assert.throws(() => sanitizeWorkerPayload({
    task: "Update the dashboard copy safely.",
    paths: ["index.html"]
  }), /Select both/);
});

test("replacement engine requires a unique exact anchor and bounded edits", () => {
  assert.equal(
    applyWorkerReplacements("alpha\nold block\nomega", [
      { oldText: "old block", newText: "new block" }
    ]),
    "alpha\nnew block\nomega"
  );
  assert.throws(() => applyWorkerReplacements("same same", [
    { oldText: "same", newText: "changed" }
  ]), /missing or ambiguous/);
  assert.throws(() => applyWorkerReplacements("source", [
    { oldText: "not present", newText: "replacement" }
  ]), /missing or ambiguous/);
});

test("AI plan cannot escape the selected paths or change one side of the mirrored dashboard", () => {
  const files = new Map([
    ["README.md", "old documentation"],
    ["tests/test_agent_api.mjs", "old test"]
  ]);
  assert.throws(() => validateWorkerPlan({
    summary: "Add a test",
    changes: [{ path: "api/auth-callback.mjs", replacements: [{ oldText: "x", newText: "y" }] }]
  }, ["README.md"], files), /outside the selected allowlist/);

  const mirrored = new Map([
    ["index.html", "<html>same</html>"],
    ["public/index.html", "<html>same</html>"]
  ]);
  assert.throws(() => validateWorkerPlan({
    summary: "Change dashboard safely",
    changes: [{ path: "public/index.html", replacements: [{ oldText: "same", newText: "changed" }] }]
  }, ["index.html", "public/index.html"], mirrored), /index.html and public\/index.html differ/);
});

test("worker derives a neutral summary when the AI summary is missing or too short", () => {
  const files = new Map([["README.md", "old documentation"]]);
  const planWithoutSummary = validateWorkerPlan({
    changes: [{
      path: "README.md",
      replacements: [{ oldText: "old documentation", newText: "updated documentation" }]
    }],
    tests: ["documentation review"]
  }, ["README.md"], files);

  assert.equal(planWithoutSummary.summary, "Update README.md");
  assert.equal(planWithoutSummary.changes[0].content, "updated documentation");

  const planWithShortSummary = validateWorkerPlan({
    summary: "OK",
    changes: [{
      path: "README.md",
      replacements: [{ oldText: "old documentation", newText: "revised documentation" }]
    }]
  }, ["README.md"], files);

  assert.equal(planWithShortSummary.summary, "Update README.md");
});

test("worker parses direct JSON, fenced JSON, prose-wrapped JSON, and text content blocks", () => {
  const plan = {
    summary: "Harden scanner candidate validation",
    changes: [{
      path: "README.md",
      replacements: [{ oldText: "old note", newText: "new note" }]
    }],
    tests: ["node --test tests/*.mjs"]
  };
  const encoded = JSON.stringify(plan);

  assert.deepEqual(parseWorkerPlanResponse({
    choices: [{ message: { content: encoded } }]
  }), plan);

  const planWithoutSummary = {
    changes: [{
      path: "README.md",
      replacements: [{ oldText: "old note", newText: "new note" }]
    }]
  };
  assert.deepEqual(parseWorkerPlanResponse({
    choices: [{ message: { content: JSON.stringify(planWithoutSummary) } }]
  }), planWithoutSummary);
  assert.deepEqual(parseWorkerPlanResponse({
    choices: [{ message: { content: "Plan prepared:\n```json\n" + encoded + "\n```\nDone." } }]
  }), plan);
  assert.deepEqual(parseWorkerPlanResponse({
    choices: [{ message: { content: [
      { type: "text", text: "Here is the requested result:" },
      { type: "text", text: "\n```json\n" + encoded + "\n```" }
    ] } }]
  }), plan);
  assert.deepEqual(parseWorkerPlanResponse({
    choices: [{ message: { parsed: plan, content: null } }]
  }), plan);
});

test("worker labels a prose-only model response as invalid JSON", () => {
  assert.throws(
    () => parseWorkerPlanResponse({
      choices: [{ message: { content: "I reviewed the repository and recommend improving validation." } }]
    }),
    error => error.code === "AI_INVALID_JSON"
  );
});

test("GitHub App JWT uses RS256 and a short installation-token lifetime", () => {
  const now = 1_800_000_000_000;
  const jwt = createAppJwt("12345", privateKey, now);
  const [headerPart, payloadPart, signaturePart] = jwt.split(".");
  const header = JSON.parse(Buffer.from(headerPart, "base64url").toString("utf8"));
  const payload = JSON.parse(Buffer.from(payloadPart, "base64url").toString("utf8"));
  const verifier = createVerify("RSA-SHA256");
  verifier.update(headerPart + "." + payloadPart);
  verifier.end();
  assert.equal(header.alg, "RS256");
  assert.equal(payload.iss, "12345");
  assert.equal(payload.iat, Math.floor(now / 1000) - 60);
  assert.equal(payload.exp - payload.iat, 8 * 60 + 60);
  assert.equal(verifier.verify(publicKey, signaturePart, "base64url"), true);
});

test("worker GET status is authenticated and reports missing GitHub App setup", async () => {
  const handler = createWorkerHandler({
    env: { AI_AGENT_ENABLED: "true", GITHUB_ALLOWED_USER: "ruzar7789-cpu" },
    authenticate: async () => "ruzar7789-cpu",
    fetcher: async () => { throw new Error("No network should be used for status."); }
  });
  const result = await handler.fetch(request("GET"));
  const body = await result.json();
  assert.equal(result.status, 200);
  assert.equal(body.configured, false);
  assert.equal(body.enabled, false);
  assert.equal(body.spendControlAcknowledged, false);
  assert.equal(body.repository, "ruzar7789-cpu/autonomous-revenue-engine-");
  assert.equal(body.allowedPaths.includes(".github/workflows/ci.yml"), false);
});

test("worker refuses paid coding work until spend-control acknowledgement is present", async () => {
  const handler = createWorkerHandler({
    env: { AI_AGENT_ENABLED: "true", AI_GATEWAY_API_KEY: "test-gateway-token", GITHUB_ALLOWED_USER: "ruzar7789-cpu" },
    authenticate: async () => "ruzar7789-cpu",
    fetcher: async () => { throw new Error("No network should be used before spend acknowledgement."); }
  });
  const result = await handler.fetch(request("POST", {
    task: "Implement a small, approved source-code change safely.",
    paths: ["README.md"]
  }));
  const body = await result.json();
  assert.equal(result.status, 503);
  assert.equal(body.code, "AI_SPEND_CONTROL_REQUIRED");
});

test("worker rejects non-JSON POST bodies before any GitHub or AI network request", async () => {
  const handler = createWorkerHandler({
    env: { AI_AGENT_ENABLED: "true", AI_SPEND_CONTROL_ACKNOWLEDGED: "true", GITHUB_ALLOWED_USER: "ruzar7789-cpu" },
    authenticate: async () => "ruzar7789-cpu",
    fetcher: async () => { throw new Error("No network should be used."); }
  });
  const result = await handler.fetch(new Request("https://revenue.test/api/worker", {
    method: "POST",
    headers: {
      Origin: "https://revenue.test",
      Cookie: "__Host-are_session=test-session",
      "Content-Type": "text/plain"
    },
    body: "{}"
  }));
  assert.equal(result.status, 415);
});

test("worker refuses cross-origin, unauthenticated, and unconfigured writes", async () => {
  const env = { AI_AGENT_ENABLED: "true", AI_SPEND_CONTROL_ACKNOWLEDGED: "true", GITHUB_ALLOWED_USER: "ruzar7789-cpu" };
  const handler = createWorkerHandler({
    env,
    authenticate: async () => "ruzar7789-cpu",
    fetcher: async () => { throw new Error("No network expected."); }
  });
  const crossOrigin = await handler.fetch(request("POST", {
    task: "Add a regression test safely to the scanner.",
    paths: ["README.md"]
  }, { Origin: "https://evil.example" }));
  assert.equal(crossOrigin.status, 403);

  const unauthenticated = createWorkerHandler({
    env,
    authenticate: async () => null,
    fetcher: async () => { throw new Error("No network expected."); }
  });
  const denied = await unauthenticated.fetch(request("GET"));
  assert.equal(denied.status, 401);

  const notConfigured = await handler.fetch(request("POST", {
    task: "Add a regression test safely to the scanner.",
    paths: ["README.md"]
  }));
  assert.equal(notConfigured.status, 503);
  assert.equal((await notConfigured.json()).code, "GITHUB_APP_NOT_CONFIGURED");
});

test("configured worker opens a draft PR and never merges it", async () => {
  const env = {
    AI_AGENT_ENABLED: "true",
    AI_SPEND_CONTROL_ACKNOWLEDGED: "true",
    AI_GATEWAY_API_KEY: "test-gateway-token",
    GITHUB_ALLOWED_USER: "ruzar7789-cpu",
    GITHUB_APP_ID: "12345",
    GITHUB_APP_PRIVATE_KEY: privateKey,
    GITHUB_APP_INSTALLATION_ID: "456",
    GITHUB_WORKSPACE_REPOSITORY: "ruzar7789-cpu/autonomous-revenue-engine-"
  };
  const source = "# Autonomous Revenue Engine\n\nOld execution note.\n";
  const calls = [];
  let gatewayCalls = 0;
  const fetcher = async (url, options = {}) => {
    calls.push({ url: String(url), method: options.method || "GET", headers: options.headers || {} });
    if (String(url).endsWith("/app/installations/456")) return Response.json({ app_id: 12345, account: { login: "ruzar7789-cpu" } });
    if (String(url).endsWith("/app/installations/456/access_tokens")) return Response.json({ token: "ghs_test_installation_token" }, { status: 201 });
    if (String(url).endsWith("/installation/repositories?per_page=100")) return Response.json({ repositories: [{ full_name: "ruzar7789-cpu/autonomous-revenue-engine-" }] });
    if (String(url) === "https://api.github.com/repos/ruzar7789-cpu/autonomous-revenue-engine-") return Response.json({ full_name: "ruzar7789-cpu/autonomous-revenue-engine-", archived: false, disabled: false });
    if (String(url).endsWith("/git/ref/heads/main")) {
      return Response.json({ object: { sha: "a".repeat(40) } });
    }
    if (String(url).includes("/contents/README.md?ref=main")) {
      return Response.json({
        type: "file",
        sha: "b".repeat(40),
        content: Buffer.from(source, "utf8").toString("base64")
      });
    }
    if (String(url) === "https://ai-gateway.vercel.sh/v1/chat/completions") {
      gatewayCalls += 1;
      const plan = {
        summary: "Improve worker setup documentation",
        changes: [{
          path: "README.md",
          replacements: [{ oldText: "Old execution note.", newText: "Draft PR execution note." }]
        }],
        tests: ["node --test tests/*.mjs"]
      };
      if (gatewayCalls === 1) {
        return Response.json({
          choices: [{ message: { content: "I will prepare a small implementation plan for the requested files." } }],
          usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 }
        });
      }
      const retryRequest = JSON.parse(options.body);
      assert.equal(retryRequest.response_format.type, "json_object");
      assert.match(retryRequest.messages[1].content, /FORMAT REPAIR/);
      return Response.json({
        choices: [{ message: { content: "Result:\n```json\n" + JSON.stringify(plan) + "\n```" } }],
        usage: { prompt_tokens: 200, completion_tokens: 50, total_tokens: 250 }
      });
    }
    if (String(url).endsWith("/git/refs") && options.method === "POST") {
      return Response.json({ ref: "refs/heads/agent/worker-test" }, { status: 201 });
    }
    if (String(url).endsWith("/contents/README.md") && options.method === "PUT") {
      const saved = JSON.parse(options.body);
      assert.equal(saved.branch.startsWith("agent/"), true);
      assert.equal(Buffer.from(saved.content, "base64").toString("utf8"), "# Autonomous Revenue Engine\n\nDraft PR execution note.\n");
      return Response.json({ content: { sha: "c".repeat(40) }, commit: { sha: "d".repeat(40) } });
    }
    if (String(url).endsWith("/pulls") && options.method === "POST") {
      const pull = JSON.parse(options.body);
      assert.equal(pull.draft, true);
      assert.equal(pull.base, "main");
      return Response.json({ html_url: "https://github.com/ruzar7789-cpu/autonomous-revenue-engine-/pull/99", draft: true }, { status: 201 });
    }
    throw new Error("Unexpected worker request: " + url);
  };
  const handler = createWorkerHandler({
    env,
    fetcher,
    authenticate: async () => "ruzar7789-cpu",
    now: () => 1_900_000_000_000
  });
  const result = await handler.fetch(request("POST", {
    task: "Update the README wording about the worker execution boundary.",
    paths: ["README.md"]
  }));
  const body = await result.json();
  assert.equal(result.status, 201);
  assert.equal(body.ok, true);
  assert.equal(body.draft, true);
  assert.equal(body.repairAttempted, true);
  assert.equal(body.usage.total_tokens, 370);
  assert.equal(gatewayCalls, 2);
  assert.equal(body.pullRequest, "https://github.com/ruzar7789-cpu/autonomous-revenue-engine-/pull/99");
  assert.equal(body.changedPaths.includes("README.md"), true);
  assert.equal(calls.some(call => call.method === "PUT" && call.url.endsWith("/contents/README.md")), true);
  assert.equal(calls.some(call => call.method === "POST" && call.url.endsWith("/pulls")), true);
  assert.equal(calls.some(call => call.url.includes("/merge")), false);
});


test("worker fails closed when the one JSON repair attempt is still prose", async () => {
  const env = {
    AI_AGENT_ENABLED: "true",
    AI_SPEND_CONTROL_ACKNOWLEDGED: "true",
    AI_GATEWAY_API_KEY: "test-gateway-token",
    GITHUB_ALLOWED_USER: "ruzar7789-cpu",
    GITHUB_APP_ID: "12345",
    GITHUB_APP_PRIVATE_KEY: privateKey,
    GITHUB_APP_INSTALLATION_ID: "456",
    GITHUB_WORKSPACE_REPOSITORY: "ruzar7789-cpu/autonomous-revenue-engine-"
  };
  const calls = [];
  let gatewayCalls = 0;
  const fetcher = async (url, options = {}) => {
    const target = String(url);
    calls.push({ url: target, method: options.method || "GET" });
    if (target.endsWith("/app/installations/456")) return Response.json({ app_id: 12345, account: { login: "ruzar7789-cpu" } });
    if (target.endsWith("/app/installations/456/access_tokens")) return Response.json({ token: "ghs_test_installation_token" }, { status: 201 });
    if (target.endsWith("/installation/repositories?per_page=100")) return Response.json({ repositories: [{ full_name: "ruzar7789-cpu/autonomous-revenue-engine-" }] });
    if (target === "https://api.github.com/repos/ruzar7789-cpu/autonomous-revenue-engine-") return Response.json({ full_name: "ruzar7789-cpu/autonomous-revenue-engine-", archived: false, disabled: false });
    if (target.endsWith("/git/ref/heads/main")) {
      return Response.json({ object: { sha: "a".repeat(40) } });
    }
    if (target.includes("/contents/README.md?ref=main")) {
      return Response.json({
        type: "file",
        sha: "b".repeat(40),
        content: Buffer.from("# Example\n", "utf8").toString("base64")
      });
    }
    if (target === "https://ai-gateway.vercel.sh/v1/chat/completions") {
      gatewayCalls += 1;
      return Response.json({
        choices: [{ message: { content: "I reviewed the code and recommend a cleanup." } }],
        usage: { total_tokens: 80 }
      });
    }
    throw new Error("Unexpected request; no write operation is expected: " + target);
  };
  const handler = createWorkerHandler({
    env,
    fetcher,
    authenticate: async () => "ruzar7789-cpu",
    now: () => 1_900_000_700_000
  });

  const response = await handler.fetch(request("POST", {
    task: "Review the README execution boundary and propose a precise clarification.",
    paths: ["README.md"]
  }));
  const body = await response.json();

  assert.equal(response.status, 502);
  assert.equal(body.code, "AI_INVALID_JSON");
  assert.equal(body.cleanup, "not_needed");
  assert.equal(body.branch, null);
  assert.equal(gatewayCalls, 2);
  assert.equal(calls.some(call => call.url.endsWith("/git/refs") && call.method === "POST"), false);
  assert.equal(calls.some(call => call.url.endsWith("/contents/README.md") && call.method === "PUT"), false);
  assert.equal(calls.some(call => call.url.endsWith("/pulls") && call.method === "POST"), false);
});

test("customer worker validates the exact installation, repository and explicit approval", async () => {
  const env = {
    AI_AGENT_ENABLED: "true", AI_SPEND_CONTROL_ACKNOWLEDGED: "true", AI_GATEWAY_API_KEY: "test-gateway-token", GITHUB_ALLOWED_USER: "ruzar7789-cpu",
    GITHUB_APP_ID: "12345", GITHUB_APP_PRIVATE_KEY: privateKey, GITHUB_APP_INSTALLATION_ID: "456",
    GITHUB_WORKSPACE_REPOSITORY: "ruzar7789-cpu/autonomous-revenue-engine-"
  };
  let networkCalls = 0;
  const fetcher = async (url, options = {}) => {
    networkCalls += 1;
    const target = String(url);
    if (target.endsWith("/repos/customer-org/client-app/installation")) return Response.json({ id: 789, app_id: 12345, account: { login: "customer-org" } });
    if (target.endsWith("/app/installations/789/access_tokens")) return Response.json({ token: "ghs_customer_scoped_token" }, { status: 201 });
    if (target.endsWith("/installation/repositories?per_page=100")) return Response.json({ repositories: [{ full_name: "customer-org/client-app" }] });
    if (target === "https://api.github.com/repos/customer-org/client-app") return Response.json({ full_name: "customer-org/client-app", archived: false, disabled: false });
    if (target.endsWith("/git/ref/heads/main")) return Response.json({ object: { sha: "a".repeat(40) } });
    if (target.includes("/contents/src/app.ts?ref=main")) return Response.json({ type: "file", sha: "b".repeat(40), content: Buffer.from("export const value = 'old';\\n").toString("base64") });
    if (target === "https://ai-gateway.vercel.sh/v1/chat/completions") return Response.json({
      choices: [{ message: { content: JSON.stringify({ summary: "Update customer app source safely", changes: [{ path: "src/app.ts", replacements: [{ oldText: "old", newText: "new" }] }], tests: ["Customer CI"] }) } }],
      usage: { total_tokens: 120 }
    });
    if (target.endsWith("/git/refs") && options.method === "POST") return Response.json({ ref: "refs/heads/agent/customer-test" }, { status: 201 });
    if (target.endsWith("/contents/src/app.ts") && options.method === "PUT") return Response.json({ content: { sha: "c".repeat(40) } });
    if (target.endsWith("/pulls") && options.method === "POST") {
      const pr = JSON.parse(options.body);
      assert.equal(pr.base, "main");
      assert.equal(pr.maintainer_can_modify, false);
      assert.match(pr.body, /customer-org\/client-app/);
      return Response.json({ html_url: "https://github.com/customer-org/client-app/pull/12", draft: true }, { status: 201 });
    }
    throw new Error("Unexpected customer worker request: " + target);
  };
  const handler = createWorkerHandler({ env, fetcher, authenticate: async () => "ruzar7789-cpu", now: () => 1_900_001_000_000 });
  const denied = await handler.fetch(request("POST", {
    task: "Update one customer source file with an approved change.", workspace: "customer",
    customerRepository: "customer-org/client-app", customerBaseBranch: "main", customerApprovalRef: "ORDER-2026-1234", customerScope: "Update the exported value in the selected customer TypeScript source file.",
    customerActionsAcknowledged: false, paths: ["src/app.ts"]
  }));
  assert.equal(denied.status, 400);
  assert.equal(networkCalls, 0);
  const placeholderApproval = await handler.fetch(request("POST", {
    task: "Update one customer source file with an approved change.", workspace: "customer",
    customerRepository: "customer-org/client-app", customerBaseBranch: "main",
    customerApprovalRef: "pending", customerScope: "Update the exported value in the selected customer TypeScript source file.",
    customerActionsAcknowledged: true, paths: ["src/app.ts"]
  }));
  assert.equal(placeholderApproval.status, 400);
  assert.equal(networkCalls, 0);
  const approved = await handler.fetch(request("POST", {
    task: "Update one customer source file with an approved change.", workspace: "customer",
    customerRepository: "customer-org/client-app", customerBaseBranch: "main", customerApprovalRef: "ORDER-2026-1234", customerScope: "Update the exported value in the selected customer TypeScript source file.",
    customerActionsAcknowledged: true, paths: ["src/app.ts"]
  }));
  assert.equal(approved.status, 201);
  const result = await approved.json();
  assert.equal(result.workspace, "customer");
  assert.equal(result.repository, "customer-org/client-app");
  assert.equal(result.draft, true);
});
