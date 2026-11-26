"use strict";

const { createHash, randomBytes } = require("node:crypto");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore, Timestamp } = require("firebase-admin/firestore");
const { onRequest } = require("firebase-functions/v2/https");

function hash(value) {
  return createHash("sha256").update(value).digest("hex");
}

function oneMonthLater(now) {
  const end = new Date(now);
  const day = end.getUTCDate();
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + 1);
  const lastDay = new Date(end);
  lastDay.setUTCMonth(end.getUTCMonth() + 1, 0);
  end.setUTCDate(Math.min(day, lastDay.getUTCDate()));
  return end.getTime();
}

async function issueCode(req, db) {
  const bearer = /^Bearer ([A-Za-z0-9._-]+)$/.exec(req.get("authorization") || "");
  if (!bearer) return [401, { error: "sign_in_required" }];
  const claims = await getAuth().verifyIdToken(bearer[1], true).catch(() => null);
  if (!claims) return [401, { error: "sign_in_required" }];
  if (claims.superAdmin !== true && claims.role !== "super_admin") {
    return [403, { error: "super_admin_required" }];
  }
  const code = randomBytes(16).toString("hex").toUpperCase().match(/.{8}/g).join("-");
  await db.collection("trialCodes").doc(hash(code.replace(/-/g, ""))).create({
    createdAt: Timestamp.now(),
    issuedBy: claims.uid
  });
  return [201, { code }];
}

async function checkTrial(db, input, redeem) {
  const code = typeof input.code === "string" && input.code.length <= 40
    ? input.code.trim().replace(/-/g, "").toUpperCase() : "";
  const token = input.token;
  if (!/^[A-F0-9]{32}$/.test(code) || typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) {
    return [400, { error: "invalid_code" }];
  }
  const ref = db.collection("trialCodes").doc(hash(code));
  const tokenHash = hash(token);
  const now = Date.now();
  const result = await (redeem ? db.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists || snapshot.data().tokenHash) return snapshot.data();
    const grant = {
      tokenHash,
      redeemedAt: Timestamp.fromMillis(now),
      expiresAt: Timestamp.fromMillis(oneMonthLater(now))
    };
    tx.update(ref, grant);
    return grant;
  }) : ref.get().then((snapshot) => snapshot.data()));
  if (!result || result.tokenHash !== tokenHash) {
    return [404, { error: "invalid_code" }];
  }
  const expiresAt = result.expiresAt.toMillis();
  if (expiresAt <= Date.now()) return [410, { error: "trial_expired" }];
  return [200, { expiresAt, serverTime: Date.now() }];
}

async function handler(req, res) {
  res.set("Cache-Control", "private, no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "method_not_allowed" });
  if (!req.is("application/json")) return res.status(415).json({ error: "json_required" });
  const input = req.body || {};
  if (!["issue", "redeem", "status"].includes(input.action)) {
    return res.status(400).json({ error: "invalid_action" });
  }
  try {
    const db = getFirestore();
    const [status, body] = input.action === "issue"
      ? await issueCode(req, db)
      : await checkTrial(db, input, input.action === "redeem");
    return res.status(status).json(body);
  } catch {
    console.error("Trial access request failed", input.action);
    return res.status(503).json({ error: "trial_unavailable" });
  }
}

exports.trialAccess = onRequest({
  region: "europe-west1", cors: false, maxInstances: 5, timeoutSeconds: 15
}, handler);
exports.oneMonthLater = oneMonthLater;
exports.checkTrial = checkTrial;
