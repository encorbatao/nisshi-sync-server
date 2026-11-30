const { test } = require("node:test");
const assert = require("node:assert/strict");
const { startApp, post } = require("./helpers.js");

const ID = "maplinkaccount000001";
const SECRET = "secret-secret-secret";
const CODE = "test-enrollment-secret";

async function token(app) {
  const r = await post(app.baseUrl, "/api/enroll", { accountId: ID, accountSecret: SECRET, enrollmentCode: CODE });
  assert.equal(r.status, 200);
  return r.json.token;
}

// A stand-in for the internet: url -> Location (a redirect) or a status code.
function fakeFetch(routes) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push(url);
    assert.equal(init.redirect, "manual", "never let fetch follow on its own");
    const to = routes[url];
    if (to instanceof Error) throw to;
    if (typeof to === "string") return new Response(null, { status: 302, headers: { Location: to } });
    return new Response("page", { status: to ?? 404 });
  };
  fn.calls = calls;
  return fn;
}

const APPLE_SHORT = "https://maps.apple/p/U8rE9v8n8iVZjr";
const APPLE_PLACE = "https://maps.apple.com/place?coordinate=41.4036,2.1744&name=Sagrada%20Fam%C3%ADlia";
const APPLE_END = "https://maps.apple.com/unsupported";

test("needs a session", async () => {
  const fetch = fakeFetch({});
  const app = await startApp({ fetch });
  try {
    const r = await post(app.baseUrl, "/api/maplink", { url: APPLE_SHORT });
    assert.equal(r.status, 401);
    assert.equal(fetch.calls.length, 0);
  } finally { await app.close(); }
});

test("follows the redirects across map hosts and returns every URL passed through", async () => {
  const fetch = fakeFetch({ [APPLE_SHORT]: APPLE_PLACE, [APPLE_PLACE]: APPLE_END, [APPLE_END]: 200 });
  const app = await startApp({ fetch });
  try {
    const r = await post(app.baseUrl, "/api/maplink", { url: APPLE_SHORT }, await token(app));
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { urls: [APPLE_PLACE, APPLE_END] });
  } finally { await app.close(); }
});

test("a relative Location resolves against the hop it came from", async () => {
  const fetch = fakeFetch({ [APPLE_SHORT]: "/place?coordinate=1,2", "https://maps.apple/place?coordinate=1,2": 200 });
  const app = await startApp({ fetch });
  try {
    const r = await post(app.baseUrl, "/api/maplink", { url: APPLE_SHORT }, await token(app));
    assert.deepEqual(r.json, { urls: ["https://maps.apple/place?coordinate=1,2"] });
  } finally { await app.close(); }
});

test("reports a redirect off the map hosts without contacting it", async () => {
  const google = "https://www.google.com/maps/place/X/@48.8525,2.3471,17z";
  const fetch = fakeFetch({ "https://maps.app.goo.gl/abc": google, "https://goo.gl/xyz": "http://127.0.0.1:4100/api/health" });
  const app = await startApp({ fetch });
  try {
    const t = await token(app);
    let r = await post(app.baseUrl, "/api/maplink", { url: "https://maps.app.goo.gl/abc" }, t);
    assert.deepEqual(r.json, { urls: [google] });
    r = await post(app.baseUrl, "/api/maplink", { url: "https://goo.gl/xyz" }, t);
    assert.deepEqual(r.json, { urls: ["http://127.0.0.1:4100/api/health"] });
    assert.deepEqual(fetch.calls, ["https://maps.app.goo.gl/abc", "https://goo.gl/xyz"]);
  } finally { await app.close(); }
});

test("stops after a bounded number of hops", async () => {
  const loop = { "https://maps.apple/p/a": "https://maps.apple/p/b", "https://maps.apple/p/b": "https://maps.apple/p/a" };
  const fetch = fakeFetch(loop);
  const app = await startApp({ fetch });
  try {
    const r = await post(app.baseUrl, "/api/maplink", { url: "https://maps.apple/p/a" }, await token(app));
    assert.equal(r.status, 200);
    assert.equal(fetch.calls.length, 5);
    assert.equal(r.json.urls.length, 5);
  } finally { await app.close(); }
});

test("only a short map link is accepted, and nothing is fetched otherwise", async () => {
  const fetch = fakeFetch({});
  const app = await startApp({ fetch });
  try {
    const t = await token(app);
    for (const url of [undefined, 42, "", "not a url", "http://maps.apple/p/x", "https://maps.apple:8443/p/x",
      "https://user@maps.apple/p/x", "https://maps.apple.com/place?coordinate=1,2", "https://evil.example/p/x",
      "https://maps.apple.evil.example/p/x", "https://maps.apple/" + "x".repeat(2100)]) {
      const r = await post(app.baseUrl, "/api/maplink", { url }, t);
      assert.equal(r.status, 400, String(url));
    }
    assert.equal(fetch.calls.length, 0);
  } finally { await app.close(); }
});

test("an unreachable link is a 502; a failure later keeps what was found", async () => {
  const fetch = fakeFetch({ [APPLE_SHORT]: new TypeError("fetch failed"),
    "https://maps.apple/p/two": APPLE_PLACE, [APPLE_PLACE]: new TypeError("fetch failed") });
  const app = await startApp({ fetch });
  try {
    const t = await token(app);
    let r = await post(app.baseUrl, "/api/maplink", { url: APPLE_SHORT }, t);
    assert.equal(r.status, 502);
    r = await post(app.baseUrl, "/api/maplink", { url: "https://maps.apple/p/two" }, t);
    assert.deepEqual(r.json, { urls: [APPLE_PLACE] });
  } finally { await app.close(); }
});

test("a link that doesn't redirect returns no URLs", async () => {
  const fetch = fakeFetch({ [APPLE_SHORT]: 404 });
  const app = await startApp({ fetch });
  try {
    const r = await post(app.baseUrl, "/api/maplink", { url: APPLE_SHORT }, await token(app));
    assert.deepEqual(r.json, { urls: [] });
  } finally { await app.close(); }
});
