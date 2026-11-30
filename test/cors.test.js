const test = require("node:test");
const assert = require("node:assert");
const { startApp } = require("./helpers.js");

const WEB = "https://web.nisshi.app";

const preflight = (baseUrl, origin, path = "/api/login", method = "POST") =>
  fetch(baseUrl + path, {
    method: "OPTIONS",
    headers: {
      Origin: origin,
      "Access-Control-Request-Method": method,
      "Access-Control-Request-Headers": "content-type,authorization",
    },
  });

test("no CORS headers at all unless an origin is configured", async () => {
  const app = await startApp();
  try {
    const res = await preflight(app.baseUrl, WEB);
    assert.equal(res.headers.get("access-control-allow-origin"), null);
    const plain = await fetch(app.baseUrl + "/api/health", { headers: { Origin: WEB } });
    assert.equal(plain.headers.get("access-control-allow-origin"), null);
  } finally { await app.close(); }
});

test("preflight from an allowed origin: 204 with exactly the needed permissions", async () => {
  const app = await startApp({ corsOrigins: [WEB] });
  try {
    for (const [path, method] of [["/api/login", "POST"], ["/api/enroll", "POST"], ["/api/sync", "GET"], ["/api/sync", "POST"], ["/api/sync/purge", "POST"], ["/api/account", "DELETE"]]) {
      const res = await preflight(app.baseUrl, WEB, path, method);
      assert.equal(res.status, 204, `${method} ${path}`);
      assert.equal(res.headers.get("access-control-allow-origin"), WEB);
      assert.equal(res.headers.get("vary").toLowerCase().includes("origin"), true);
      assert.match(res.headers.get("access-control-allow-headers"), /authorization/i);
      assert.match(res.headers.get("access-control-allow-headers"), /content-type/i);
      assert.equal(res.headers.get("access-control-allow-methods"), "GET, POST, DELETE, OPTIONS");
      assert.equal(res.headers.get("access-control-allow-credentials"), null);
    }
  } finally { await app.close(); }
});

test("real responses from an allowed origin carry the allow-origin header, errors included", async () => {
  const app = await startApp({ corsOrigins: [WEB] });
  try {
    const ok = await fetch(app.baseUrl + "/api/health", { headers: { Origin: WEB } });
    assert.equal(ok.headers.get("access-control-allow-origin"), WEB);
    const bad = await fetch(app.baseUrl + "/api/login", {
      method: "POST", headers: { Origin: WEB, "Content-Type": "application/json" },
      body: JSON.stringify({ accountId: "x".repeat(22), accountSecret: "y".repeat(43) }),
    });
    assert.equal(bad.status, 401);
    assert.equal(bad.headers.get("access-control-allow-origin"), WEB);
  } finally { await app.close(); }
});

test("other origins get nothing: not a similar host, not http, not a subdomain, not null", async () => {
  const app = await startApp({ corsOrigins: [WEB] });
  try {
    for (const origin of ["https://evil.example", "http://web.nisshi.app", "https://web.nisshi.app.evil.example", "https://x.web.nisshi.app", "https://nisshi.app", "null"]) {
      const res = await preflight(app.baseUrl, origin);
      assert.equal(res.headers.get("access-control-allow-origin"), null, origin);
      assert.notEqual(res.status, 204, origin);
      const real = await fetch(app.baseUrl + "/api/health", { headers: { Origin: origin } });
      assert.equal(real.headers.get("access-control-allow-origin"), null, origin);
    }
  } finally { await app.close(); }
});

test("requests without an Origin header (the iOS app) are unaffected", async () => {
  const app = await startApp({ corsOrigins: [WEB] });
  try {
    const res = await fetch(app.baseUrl + "/api/health");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("access-control-allow-origin"), null);
  } finally { await app.close(); }
});
