"use strict";

const { createHash } = require("node:crypto");
const { onRequest } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const { getFirestore } = require("firebase-admin/firestore");
const { validTxRef, ownsOrder, receiptExpired, ALLOWED_ORIGINS } = require("./payments.js");
const { checkTrial } = require("./trials.js");
const kit = require("./complaint-kit.js");
const apiKey = defineSecret("AGENTMAIL_API_KEY");
const inbox = defineSecret("AGENTMAIL_INBOX_ID");
const hash = value => createHash("sha256").update(value).digest("hex");

async function entitlement(db, body) {
  const { txRef, token, fingerprint } = body;
  if (validTxRef(txRef)) {
    const order = (await db.collection("orders").doc(txRef).get()).data();
    if (order && order.status === "paid" && ownsOrder(order, token, fingerprint) && !receiptExpired(order)) return hash(txRef);
  }
  if (body.trial && (await checkTrial(db, body.trial, false))[0] === 200) return hash(body.trial.token);
  return null;
}

function buildMessage(input, bank) {
  if (input.approved !== true || input.recipient !== bank.email || input.directoryDate !== kit.checked ||
      typeof input.text !== "string" || input.text.trim().length < 20 || input.text.length > 16000 ||
      typeof input.replyTo !== "string" || input.replyTo.length > 254 ||
      !/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(input.replyTo)) return null;
  const message = { to: [bank.email], reply_to: [input.replyTo],
    subject: "Request for review of bank charges", text: input.text };
  if (input.report) {
    const report = input.report;
    if (report.bank !== bank.name || !Array.isArray(report.rows) || report.rows.length > 3000 ||
        typeof report.summary !== "string" || typeof report.period !== "string" || report.period.length > 50 ||
        report.summary.length > 500 || report.rows.some(row => !row ||
          ![row.heading, row.detail, row.basis].every(field => typeof field === "string" && field.length <= 4000))) return null;
    const pdf = kit.pdf(report);
    if (pdf.length > 4000000) return null;
    message.attachments = [{ filename: "CheckAm-audit.pdf", content_type: "application/pdf",
      content: Buffer.from(pdf, "ascii").toString("base64") }];
  }
  return message;
}

async function handle(req, res) {
  res.set("Cache-Control", "private, no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "post_required" });
  if (!ALLOWED_ORIGINS.has(req.get("origin")) || !req.is("application/json")) return res.status(403).json({ error: "invalid_request" });
  const body = req.body || {};
  if (!/^[a-f0-9]{64}$/.test(body.fingerprint || "") || typeof body.fingerprint !== "string" ||
      typeof body.bankId !== "string" || !Object.hasOwn(kit.banks, body.bankId) ||
      !/^[a-f0-9]{32}$/.test(body.requestId || "") || typeof body.requestId !== "string" ||
      req.rawBody?.length > 3500000) return res.status(400).json({ error: "invalid_request" });
  const db = getFirestore();
  const user = await entitlement(db, body);
  if (!user) return res.status(403).json({ error: "access_required" });
  const bank = kit.banks[body.bankId];
  const id = hash([user, body.fingerprint, body.bankId, body.requestId].join("|"));
  const ref = db.collection("complaintSubmissions").doc(id);
  if (body.action === "status") {
    const record = (await ref.get()).data();
    return res.json({ status: record?.status || "unknown", sentAt: record?.sentAt, recipient: record?.recipient });
  }
  const message = buildMessage(body, bank);
  if (!message || body.action !== "send") return res.status(400).json({ error: "invalid_message" });
  const now = Date.now();
  const digest = hash(JSON.stringify(message));
  const limit = db.collection("complaintLimits").doc(user);
  const prior = await db.runTransaction(async tx => {
    const previous = (await tx.get(ref)).data();
    if (previous) {
      if (previous.digest !== digest) return { status: "changed" };
      if (previous.status === "sent" || previous.status === "failed" ||
          now - previous.startedAt > 23 * 3600000 || now - previous.attemptAt < 45000) return previous;
      tx.update(ref, { attemptAt: now });
      return null;
    }
    const attempts = ((await tx.get(limit)).data()?.attempts || []).filter(time => now - time < 86400000);
    if (attempts.length >= 5 || attempts.some(time => now - time < 60000)) return { status: "limited" };
    tx.set(limit, { attempts: attempts.concat(now) });
    tx.create(ref, { status: "pending", digest, recipient: bank.email, startedAt: now, attemptAt: now });
    return null;
  });
  if (prior) {
    return res.status(prior.status === "limited" ? 429 : 200).json({
      status: prior.status, sentAt: prior.sentAt, recipient: prior.recipient });
  }
  const url = "https://api.agentmail.to/v0/inboxes/" + encodeURIComponent(inbox.value().trim()) + "/messages/send";
  const result = await fetch(url, { method: "POST", signal: AbortSignal.timeout(18000), redirect: "error",
    headers: { Authorization: "Bearer " + apiKey.value().trim(), "Content-Type": "application/json",
      "Idempotency-Key": "complaint-" + id }, body: JSON.stringify(message) });
  const response = await result.json().catch(() => null);
  if (result.ok && response?.message_id) {
    const sentAt = new Date().toISOString();
    await ref.update({ status: "sent", sentAt, messageId: response.message_id });
    return res.json({ status: "sent", sentAt, recipient: bank.email });
  }
  if (result.status >= 400 && result.status < 500 && ![408, 409].includes(result.status)) {
    await ref.update({ status: "failed" });
    return res.status(502).json({ status: "failed" });
  }
  return res.status(503).json({ status: "pending" });
}

exports.buildMessage = buildMessage;
exports.submitComplaint = onRequest({ region: "europe-west1", timeoutSeconds: 40, maxInstances: 4,
  secrets: [apiKey, inbox], cors: false }, (req, res) =>
  handle(req, res).catch(() => res.status(503).json({ status: "pending" })));
