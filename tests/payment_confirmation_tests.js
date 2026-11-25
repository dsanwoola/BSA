"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

module.exports = async function (check) {
  const reference = "checkam-test-0123456789abcdef";
  const order = {
    txRef: reference, status: "paid", currency: "NGN", paidAmount: 3000,
    customerEmail: "buyer@example.com", flwTransactionId: "123",
    fingerprint: "private-fingerprint", tokenHash: "private-token"
  };
  const sends = [];
  const updates = [];
  let status = 200;
  const context = {
    module: { exports: {} },
    AbortSignal,
    fetch: async (url, options) => {
      sends.push({ url, options });
      return new Response(JSON.stringify({ message_id: "mail-123" }), { status });
    },
    require(name) {
      switch (name) {
        case "firebase-functions/v2/firestore": return { onDocumentUpdated: (_, handler) => handler };
        case "firebase-functions/params": return {
          defineSecret: (name) => ({ value: () => name === "AGENTMAIL_API_KEY" ? "test-key" : "checkam@agentmail.to" })
        };
        case "firebase-admin/firestore": return { FieldValue: { serverTimestamp: () => "timestamp" } };
        case "firebase-functions": return { logger: { warn() {}, error() {} } };
        default: throw new Error("Unexpected module " + name);
      }
    }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../functions/payment-confirmation.js"), "utf8"), context);
  const handle = context.module.exports;
  const event = (beforeStatus, afterOrder, time = new Date().toISOString()) => ({
    time,
    params: { txRef: reference },
    data: {
      before: { data: () => ({ status: beforeStatus }) },
      after: { data: () => afterOrder, ref: { update: async (data) => updates.push(data) } }
    }
  });

  await handle(event("pending", { ...order, status: "pending" }));
  await handle(event("paid", order));
  await handle(event("pending", { ...order, customerEmail: "buyer,other@example.com" }));
  await handle(event("pending", order, new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()));
  check("AgentMail skips unpaid orders, later updates, malformed addresses and expired events", sends.length === 0);

  status = 503;
  const paid = event("pending", order);
  await assert.rejects(handle(paid), /temporarily rejected/);
  check("AgentMail transient failures do not record acceptance", updates.length === 0);
  status = 200;
  await handle(paid);
  const { url, options } = sends[1];
  const body = JSON.parse(options.body);
  check("AgentMail retries with the same send key and confirmation", !!options.headers["Idempotency-Key"] &&
    options.headers["Idempotency-Key"] === sends[0].options.headers["Idempotency-Key"] &&
    options.body === sends[0].options.body);
  check("AgentMail only receives recipient and confirmation details", url === "https://api.agentmail.to/v0/inboxes/checkam%40agentmail.to/messages/send" &&
    body.to.length === 1 && body.to[0] === "buyer@example.com" && body.text.includes(reference) &&
    body.text.includes("3,000.00") && !options.body.includes("private-") &&
    updates[0].paymentConfirmationMessageId === "mail-123");
};
