"use strict";

const { onDocumentUpdated } = require("firebase-functions/v2/firestore");
const { defineSecret } = require("firebase-functions/params");
const { FieldValue } = require("firebase-admin/firestore");
const { logger } = require("firebase-functions");

const apiKey = defineSecret("AGENTMAIL_API_KEY");
const inboxId = defineSecret("AGENTMAIL_INBOX_ID");
// Stop before AgentMail's 24-hour send deduplication expires.
const maxEventAgeMs = 23 * 60 * 60 * 1000;
const amountFormat = new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN" });

async function sendPaymentConfirmation(event) {
  if (!event.data) return;
  const { before, after } = event.data;
  const order = after.data();
  if (before.data().status !== "pending" || order.status !== "paid") return;

  const reference = event.params.txRef;
  const email = order.customerEmail;
  const amount = order.paidAmount;
  if (!/^checkam-[a-z0-9]+-[a-f0-9]{16}$/.test(reference) || order.txRef !== reference ||
      !order.flwTransactionId || order.currency !== "NGN" || !Number.isFinite(amount) || amount <= 0 ||
      typeof email !== "string" || email.length > 254 || !/^[^\s@,;<>()[\]"\\]+@[^\s@,;<>()[\]"\\]+\.[^\s@,;<>()[\]"\\]+$/.test(email)) return;

  const eventTime = Date.parse(event.time);
  if (!Number.isFinite(eventTime) || Date.now() - eventTime >= maxEventAgeMs) {
    logger.warn("Payment confirmation email expired", { reference });
    return;
  }

  const sender = inboxId.value().trim();
  const key = apiKey.value().trim();
  if (!sender || !key) throw new Error("AgentMail sender is not configured");
  const url = `https://api.agentmail.to/v0/inboxes/${encodeURIComponent(sender)}/messages/send`;
  const response = await fetch(url, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      "Idempotency-Key": `checkam-payment-confirmation-${reference}`
    },
    body: JSON.stringify({
      to: [email],
      subject: "CheckAm audit payment confirmed",
      text: [
        "Your payment for a CheckAm bank statement audit report is confirmed.",
        "",
        `Amount paid: ${amountFormat.format(amount)}`,
        `CheckAm payment reference: ${reference}`,
        "",
        "Return to https://checkam.ng/ on the same browser and device you used for the audit. If you saved your report there, select View paid reports to reopen it."
      ].join("\n")
    })
  }).catch(() => { throw new Error("AgentMail request could not be completed"); });

  if (!response.ok) {
    const status = response.status;
    if (response.body) await response.body.cancel().catch(() => {});
    if (status === 408 || status === 409 || status === 429 || status >= 500) {
      throw new Error(`AgentMail temporarily rejected the payment confirmation (${status})`);
    }
    logger.error("AgentMail rejected the payment confirmation", { reference, status });
    return;
  }

  const result = await response.json().catch(() => null);
  if (!result || typeof result.message_id !== "string" || !result.message_id) {
    throw new Error("AgentMail did not return a payment confirmation message ID");
  }
  await after.ref.update({
    paymentConfirmationMessageId: result.message_id,
    paymentConfirmationAcceptedAt: FieldValue.serverTimestamp()
  });
}

module.exports = onDocumentUpdated({
  document: "orders/{txRef}",
  region: "europe-west2",
  secrets: [apiKey, inboxId],
  retry: true,
  timeoutSeconds: 30
}, sendPaymentConfirmation);
