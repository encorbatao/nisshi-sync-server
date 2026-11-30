const test = require("node:test");
const assert = require("node:assert");
const { startApp, post } = require("./helpers.js");

const ID = "a".repeat(22), SECRET = "b".repeat(43);
const enroll = (app) => post(app.baseUrl, "/api/enroll", { accountId: ID, accountSecret: SECRET, enrollmentCode: "test-enrollment-secret" });

// Clients sign in on every sync, so successful sign-ins must not use up the limit
// that exists to stop guessing; only failed attempts count.

test("successful sign-ins never hit the limit", async () => {
  const app = await startApp({ disableRateLimit: false });
  try {
    assert.equal((await enroll(app)).status, 200);
    for (let i = 0; i < 60; i++) {
      const r = await post(app.baseUrl, "/api/login", { accountId: ID, accountSecret: SECRET });
      assert.equal(r.status, 200, `login ${i + 1}`);
    }
  } finally { await app.close(); }
});

test("failed sign-ins are still limited: 429 after 20 wrong secrets", async () => {
  const app = await startApp({ disableRateLimit: false });
  try {
    await enroll(app);
    const wrong = { accountId: ID, accountSecret: "c".repeat(43) };
    for (let i = 0; i < 20; i++) assert.equal((await post(app.baseUrl, "/api/login", wrong)).status, 401, `fail ${i + 1}`);
    assert.equal((await post(app.baseUrl, "/api/login", wrong)).status, 429);
    // once guessing is blocked, even the right secret waits
    assert.equal((await post(app.baseUrl, "/api/login", { accountId: ID, accountSecret: SECRET })).status, 429);
  } finally { await app.close(); }
});

test("a wrong enrollment code is limited the same way; a good enroll is free", async () => {
  const app = await startApp({ disableRateLimit: false });
  try {
    for (let i = 0; i < 25; i++) assert.equal((await enroll(app)).status, 200, `enroll ${i + 1}`); // idempotent re-enroll
    const bad = { accountId: ID, accountSecret: SECRET, enrollmentCode: "nope" };
    for (let i = 0; i < 20; i++) assert.equal((await post(app.baseUrl, "/api/enroll", bad)).status, 403, `bad ${i + 1}`);
    assert.equal((await post(app.baseUrl, "/api/enroll", bad)).status, 429);
  } finally { await app.close(); }
});
