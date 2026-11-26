"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

module.exports = async function (check) {
  let now = Date.UTC(2027, 0, 31, 14);
  let stored;
  let claims = {};
  let writes = 0;
  const ref = {
    async create(value) { stored = value; },
    async get() { return { exists: !!stored, data: () => stored }; }
  };
  const db = {
    collection: () => ({ doc: () => ref }),
    runTransaction: (work) => work({
      get: () => ref.get(),
      update: (_, value) => { writes++; stored = { ...stored, ...value }; }
    })
  };
  class TestDate extends Date { static now() { return now; } }
  const timestamp = (millis) => ({ toMillis: () => millis });
  const context = {
    exports: {}, Date: TestDate,
    require(name) {
      if (name === "firebase-functions/v2/https") return { onRequest: (_, handler) => handler };
      if (name === "firebase-admin/auth") return { getAuth: () => ({ verifyIdToken: async (_, revoked) => {
        assert.equal(revoked, true);
        return claims;
      } }) };
      if (name === "firebase-admin/firestore") return { getFirestore: () => db, Timestamp: { fromMillis: timestamp, now: () => timestamp(now) } };
      return require(name);
    }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../functions/trials.js"), "utf8"), context);
  const call = async (body, authorization) => {
    let status;
    const res = { set() {}, status(code) { status = code; return this; }, json(value) { return { status, value }; } };
    return context.exports.trialAccess({ method: "POST", is: () => true, get: () => authorization, body }, res);
  };
  const anon = await call({ action: "issue" });
  claims = { role: "accounts" };
  const accounts = await call({ action: "issue" }, "Bearer test-token");
  claims = { superAdmin: true, uid: "admin" };
  const issued = await call({ action: "issue" }, "Bearer test-token");
  check("trials: only super admins issue codes", anon.status === 401 && accounts.status === 403 &&
    issued.status === 201 && /^[A-F0-9]{8}(?:-[A-F0-9]{8}){3}$/.test(issued.value.code));
  const code = issued.value.code;
  const token = "a".repeat(64);
  const before = await call({ action: "status", code, token });
  const redeemed = await call({ action: "redeem", code: code.toLowerCase(), token });
  const expectedEnd = Date.UTC(2027, 1, 28, 14);
  check("trials: the calendar month starts at redemption, clamped at month end", before.status === 404 &&
    redeemed.status === 200 && redeemed.value.expiresAt === expectedEnd);
  now += 1000;
  const retry = await call({ action: "redeem", code, token });
  const other = await call({ action: "redeem", code, token: "b".repeat(64) });
  const restored = await call({ action: "status", code, token });
  check("trials: the same browser can restore, another cannot claim the code, and retries cannot extend access",
    retry.status === 200 && restored.value.expiresAt === expectedEnd && retry.value.expiresAt === expectedEnd &&
    other.status === 404 && writes === 1 && stored.tokenHash !== token);
  now = expectedEnd;
  const expired = await call({ action: "status", code, token });
  const reuse = await call({ action: "redeem", code, token });
  check("trials: access ends at the exact expiry and cannot be renewed with the same code",
    expired.status === 410 && reuse.status === 410 && writes === 1);
};
