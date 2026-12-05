import test from "node:test";
import assert from "node:assert/strict";

import sync, {
  createSyncHandler,
  isSameOriginRequest,
  isValidEncryptedEnvelope
} from "../api/sync.mjs";

const origin = "https://example.vercel.app";
const envelope = {
  format: "are-encrypted-transfer",
  version: 1,
  kdf: "PBKDF2-SHA-256",
  iterations: 310000,
  cipher: "AES-256-GCM",
  salt: "AAAAAAAAAAAAAAAAAAAAAA==",
  iv: "AAAAAAAAAAAAAAAA",
  ciphertext: "AQIDBA=="
};

function request(method = "GET", headers = {}, body) {
  return new Request(origin + "/api/sync", { method, headers, body });
}

function withBlobToken(fn) {
  const previous = process.env.BLOB_READ_WRITE_TOKEN;
  process.env.BLOB_READ_WRITE_TOKEN = "test-only-blob-token";
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      if (previous === undefined) delete process.env.BLOB_READ_WRITE_TOKEN;
      else process.env.BLOB_READ_WRITE_TOKEN = previous;
    });
}

test("sync origin policy permits same-origin POST and originless same-origin GET only", () => {
  assert.equal(isSameOriginRequest(request("POST", {
    origin,
    "sec-fetch-site": "same-origin"
  })), true);
  assert.equal(isSameOriginRequest(request("GET", {
    "sec-fetch-site": "same-origin"
  })), true);
  assert.equal(isSameOriginRequest(request("GET", {
    "sec-fetch-site": "none"
  })), true);
  assert.equal(isSameOriginRequest(request("POST", {
    "sec-fetch-site": "same-origin"
  })), false);
  assert.equal(isSameOriginRequest(request("GET", {
    origin: "https://attacker.example",
    "sec-fetch-site": "cross-site"
  })), false);
  assert.equal(isSameOriginRequest(request("POST", {
    origin: "https://attacker.example",
    "sec-fetch-site": "cross-site"
  })), false);
});

test("sync rejects unsupported methods and cross-origin requests before authentication", async () => {
  let authenticationCalls = 0;
  const handler = createSyncHandler({
    authenticate: async () => { authenticationCalls++; return "ruzar7789-cpu"; },
    storage: {}
  });
  assert.equal((await handler.fetch(request("PUT"))).status, 405);
  assert.equal((await handler.fetch(request("POST", {
    origin: "https://attacker.example",
    "sec-fetch-site": "cross-site"
  }))).status, 403);
  assert.equal(authenticationCalls, 0);
});

test("sync requires an authorized GitHub owner session", async () => {
  await withBlobToken(async () => {
    let storageCalls = 0;
    const handler = createSyncHandler({
      authenticate: async () => null,
      storage: { list: async () => { storageCalls++; return { blobs: [] }; } }
    });
    const response = await handler.fetch(request("GET"));
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: "Authorized GitHub sign-in required." });
    assert.equal(storageCalls, 0);
  });
});

test("sync fails closed when private Blob storage is not configured", async () => {
  const previous = {
    token: process.env.BLOB_READ_WRITE_TOKEN,
    storeId: process.env.BLOB_STORE_ID,
    oidcToken: process.env.VERCEL_OIDC_TOKEN
  };
  delete process.env.BLOB_READ_WRITE_TOKEN;
  delete process.env.BLOB_STORE_ID;
  delete process.env.VERCEL_OIDC_TOKEN;
  try {
    const handler = createSyncHandler({
      authenticate: async () => "ruzar7789-cpu",
      storage: {}
    });
    assert.equal((await handler.fetch(request("GET"))).status, 503);
  } finally {
    if (previous.token === undefined) delete process.env.BLOB_READ_WRITE_TOKEN;
    else process.env.BLOB_READ_WRITE_TOKEN = previous.token;
    if (previous.storeId === undefined) delete process.env.BLOB_STORE_ID;
    else process.env.BLOB_STORE_ID = previous.storeId;
    if (previous.oidcToken === undefined) delete process.env.VERCEL_OIDC_TOKEN;
    else process.env.VERCEL_OIDC_TOKEN = previous.oidcToken;
  }
});

test("sync accepts a connected Blob store for request-scoped OIDC without static or env token", async () => {
  const previous = {
    token: process.env.BLOB_READ_WRITE_TOKEN,
    storeId: process.env.BLOB_STORE_ID,
    oidcToken: process.env.VERCEL_OIDC_TOKEN
  };
  delete process.env.BLOB_READ_WRITE_TOKEN;
  process.env.BLOB_STORE_ID = "store_test_oidc";
  delete process.env.VERCEL_OIDC_TOKEN;
  try {
    const handler = createSyncHandler({
      authenticate: async (req) => {
        assert.equal(req.headers.get("x-vercel-oidc-token"), "test-only-request-scoped-oidc-token");
        return "ruzar7789-cpu";
      },
      storage: { list: async () => ({ blobs: [] }) }
    });
    const response = await handler.fetch(request("GET", {
      "x-vercel-oidc-token": "test-only-request-scoped-oidc-token"
    }));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, snapshots: [] });
  } finally {
    if (previous.token === undefined) delete process.env.BLOB_READ_WRITE_TOKEN;
    else process.env.BLOB_READ_WRITE_TOKEN = previous.token;
    if (previous.storeId === undefined) delete process.env.BLOB_STORE_ID;
    else process.env.BLOB_STORE_ID = previous.storeId;
    if (previous.oidcToken === undefined) delete process.env.VERCEL_OIDC_TOKEN;
    else process.env.VERCEL_OIDC_TOKEN = previous.oidcToken;
  }
});

test("encrypted envelope validation rejects unsupported formats and malformed fields", () => {
  assert.equal(isValidEncryptedEnvelope(envelope), true);
  assert.equal(isValidEncryptedEnvelope(null), null);
  assert.equal(isValidEncryptedEnvelope({ ...envelope, iterations: 1000 }), false);
  assert.equal(isValidEncryptedEnvelope({ ...envelope, cipher: "AES-128-CBC" }), false);
  assert.equal(isValidEncryptedEnvelope({ ...envelope, ciphertext: "x".repeat(7 * 1024 * 1024) }), false);
});

test("sync rejects non-JSON, malformed JSON, and invalid encrypted payloads", async () => {
  await withBlobToken(async () => {
    const handler = createSyncHandler({
      authenticate: async () => "ruzar7789-cpu",
      storage: {}
    });
    const baseHeaders = { origin, "sec-fetch-site": "same-origin" };
    assert.equal((await handler.fetch(request("POST", {
      ...baseHeaders,
      "content-type": "text/plain"
    }, "not json"))).status, 415);
    assert.equal((await handler.fetch(request("POST", {
      ...baseHeaders,
      "content-type": "application/json"
    }, "{"))).status, 400);
    assert.equal((await handler.fetch(request("POST", {
      ...baseHeaders,
      "content-type": "application/json"
    }, JSON.stringify({ ...envelope, version: 99 })))).status, 400);
  });
});

test("sync enforces the request size limit before parsing the envelope", async () => {
  await withBlobToken(async () => {
    const handler = createSyncHandler({
      authenticate: async () => "ruzar7789-cpu",
      storage: {}
    });
    const response = await handler.fetch(request("POST", {
      origin,
      "sec-fetch-site": "same-origin",
      "content-type": "application/json",
      "content-length": String(5 * 1024 * 1024 + 1)
    }, "{}"));
    assert.equal(response.status, 413);
  });
});

test("sync uploads only a validated encrypted envelope and keeps private storage", async () => {
  await withBlobToken(async () => {
    let uploaded = null;
    let uploadOptions = null;
    let deleted = [];
    const storage = {
      put: async (pathname, body, options) => {
        uploaded = { pathname, body };
        uploadOptions = options;
        return { pathname };
      },
      list: async () => ({ blobs: [{ pathname: uploaded.pathname, uploadedAt: new Date().toISOString() }] }),
      del: async (paths, options) => { deleted = paths; assert.equal(options.access, "private"); }
    };
    const handler = createSyncHandler({
      authenticate: async () => "ruzar7789-cpu",
      storage
    });
    const response = await handler.fetch(request("POST", {
      origin,
      "sec-fetch-site": "same-origin",
      "content-type": "application/json"
    }, JSON.stringify(envelope)));
    const body = await response.json();
    assert.equal(response.status, 201);
    assert.equal(body.ok, true);
    assert.match(body.snapshotId, /^are-private-sync\/ruzar7789-cpu\/snapshots\//);
    assert.deepEqual(JSON.parse(uploaded.body), envelope);
    assert.equal(uploadOptions.access, "private");
    assert.equal(uploadOptions.addRandomSuffix, false);
    assert.deepEqual(deleted, []);
  });
});

test("sync returns only validated encrypted snapshots from private storage", async () => {
  await withBlobToken(async () => {
    const stored = JSON.stringify(envelope);
    const storage = {
      list: async () => ({
        blobs: [{ pathname: "are-private-sync/ruzar7789-cpu/snapshots/1.json", uploadedAt: "2026-12-03T00:00:00.000Z" }]
      }),
      get: async () => ({ statusCode: 200, stream: new Blob([stored]).stream() })
    };
    const handler = createSyncHandler({
      authenticate: async () => "ruzar7789-cpu",
      storage
    });
    const response = await handler.fetch(request("GET"));
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.ok, true);
    assert.equal(body.snapshots.length, 1);
    assert.deepEqual(body.snapshots[0].envelope, envelope);
  });
});

test("default sync export does not authenticate or access storage on an anonymous request", async () => {
  const response = await sync.fetch(request("GET"));
  assert.equal(response.status, 401);
});
