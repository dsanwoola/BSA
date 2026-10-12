"use strict";

/* =========================================================================
 * ADMIN BILLING — authenticated, read-only payment reporting.
 * =========================================================================
 * Firestore remains completely closed to browsers. This function verifies a
 * Firebase ID token and checks server-managed custom claims before returning
 * a deliberately small allowlist of order fields. Receipt hashes and statement
 * fingerprints never leave the backend.
 * ========================================================================= */

const { onRequest } = require("firebase-functions/v2/https");
const { getAuth } = require("firebase-admin/auth");
const { AggregateField, Timestamp, getFirestore } = require("firebase-admin/firestore");

const ORDERS = "orders";
const MAX_PAGE_SIZE = 100;
const DEFAULT_PAGE_SIZE = 40;
const ALLOWED_ORIGINS = new Set([
  "https://checkam.ng",
  "https://www.checkam.ng",
  "https://bank-statement-auditor.web.app",
  "https://bank-statement-auditor.firebaseapp.com",
  "http://localhost:8765",
  "http://127.0.0.1:8765"
]);

function db() {
  return getFirestore();
}

function setHeaders(req, res) {
  res.set("Cache-Control", "private, no-store, max-age=0");
  res.set("Pragma", "no-cache");
  res.set("X-Content-Type-Options", "nosniff");
  res.set("X-Frame-Options", "DENY");
  const origin = req.get("origin") || "";
  if (ALLOWED_ORIGINS.has(origin)) {
    res.set("Access-Control-Allow-Origin", origin);
    res.set("Vary", "Origin");
  }
  res.set("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
  res.set("Access-Control-Max-Age", "3600");
}

function hasBillingAccess(claims) {
  return !!claims && (
    claims.superAdmin === true ||
    claims.billingViewer === true ||
    claims.role === "super_admin" ||
    claims.role === "accounts"
  );
}

async function authenticate(req) {
  const header = String(req.get("authorization") || "");
  const match = /^Bearer ([A-Za-z0-9._-]+)$/.exec(header);
  if (!match) return { ok: false, status: 401, error: "sign_in_required" };
  try {
    const claims = await getAuth().verifyIdToken(match[1], true);
    if (!hasBillingAccess(claims)) {
      return { ok: false, status: 403, error: "billing_access_required" };
    }
    return { ok: true, claims };
  } catch (err) {
    return { ok: false, status: 401, error: "session_expired" };
  }
}

function dateParam(value, endOfDay) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return null;
  const suffix = endOfDay ? "T23:59:59.999Z" : "T00:00:00.000Z";
  const date = new Date(String(value) + suffix);
  return isNaN(date.getTime()) ? null : date;
}

function pageSize(value) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) return DEFAULT_PAGE_SIZE;
  return Math.min(parsed, MAX_PAGE_SIZE);
}

function cleanStatus(value) {
  const status = String(value || "all").toLowerCase();
  return ["all", "paid", "pending", "attention"].includes(status) ? status : "all";
}

function cleanSearch(value) {
  const search = String(value || "").trim().toLowerCase();
  return search.length <= 254 ? search : "";
}

function iso(value) {
  if (!value) return null;
  if (typeof value.toDate === "function") return value.toDate().toISOString();
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(value);
  return isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function visibleStatus(order) {
  if (order.status === "paid") return "paid";
  return order.lastError ? "attention" : "pending";
}

function serializeOrder(id, order) {
  return {
    txRef: String(order.txRef || id || ""),
    status: visibleStatus(order),
    amount: Number(order.amount) || 0,
    paidAmount: Number(order.paidAmount) || 0,
    currency: String(order.currency || "NGN").slice(0, 8),
    customerEmail: typeof order.customerEmail === "string" ? order.customerEmail : null,
    holderType: String(order.holderType || "unknown").slice(0, 24),
    blocks: Math.max(1, Number(order.blocks) || 1),
    periodFrom: order.periodFrom || null,
    periodTo: order.periodTo || null,
    createdAt: iso(order.createdAt),
    paidAt: iso(order.paidAt),
    flwTransactionId: order.flwTransactionId ? String(order.flwTransactionId) : null,
    flwRef: order.flwRef ? String(order.flwRef).slice(0, 120) : null,
    issue: order.lastError ? String(order.lastError).slice(0, 160) : null
  };
}

async function billingSummary(orders) {
  const thirtyDaysAgo = Timestamp.fromDate(new Date(Date.now() - 30 * 86400000));
  const paid = orders.where("status", "==", "paid");
  const [allSnap, paidSnap, pendingSnap, recentSnap] = await Promise.all([
    orders.count().get(),
    paid.aggregate({
      count: AggregateField.count(),
      revenue: AggregateField.sum("paidAmount"),
      blocks: AggregateField.sum("blocks")
    }).get(),
    orders.where("status", "==", "pending").count().get(),
    paid.where("paidAt", ">=", thirtyDaysAgo).aggregate({
      count: AggregateField.count(),
      revenue: AggregateField.sum("paidAmount")
    }).get()
  ]);
  const paidData = paidSnap.data();
  const recentData = recentSnap.data();
  return {
    totalOrders: Number(allSnap.data().count) || 0,
    paidOrders: Number(paidData.count) || 0,
    unconfirmedOrders: Number(pendingSnap.data().count) || 0,
    revenue: Number(paidData.revenue) || 0,
    paidBlocks: Number(paidData.blocks) || 0,
    last30DaysOrders: Number(recentData.count) || 0,
    last30DaysRevenue: Number(recentData.revenue) || 0,
    currency: "NGN"
  };
}

async function searchOrders(orders, search, limit) {
  if (/^checkam-[a-z0-9]+-[a-f0-9]{16}$/.test(search)) {
    const snap = await orders.doc(search).get();
    return snap.exists ? [snap] : [];
  }
  if (/^[1-9][0-9]{0,19}$/.test(search)) {
    const snap = await orders.where("flwTransactionId", "==", search).limit(limit).get();
    return snap.docs;
  }
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(search)) {
    const snap = await orders.where("customerEmail", "==", search).limit(limit).get();
    return snap.docs;
  }
  return [];
}

async function listOrders(orders, query) {
  const limit = pageSize(query.limit);
  const status = cleanStatus(query.status);
  const search = cleanSearch(query.search);
  if (search) {
    const docs = await searchOrders(orders, search, limit);
    return { docs, nextCursor: null };
  }

  let ref = orders.orderBy("createdAt", "desc");
  if (status !== "all") ref = ref.where("status", "==", status === "paid" ? "paid" : "pending");
  const from = dateParam(query.from, false);
  const to = dateParam(query.to, true);
  if (from) ref = ref.where("createdAt", ">=", Timestamp.fromDate(from));
  if (to) ref = ref.where("createdAt", "<=", Timestamp.fromDate(to));

  if (query.cursor && /^checkam-[a-z0-9]+-[a-f0-9]{16}$/.test(String(query.cursor))) {
    const cursor = await orders.doc(String(query.cursor)).get();
    if (cursor.exists) ref = ref.startAfter(cursor);
  }

  // Attention/pending are derived from lastError. Scan a wider bounded page so
  // the response remains useful without exposing an unbounded collection read.
  const scanLimit = status === "attention" || status === "pending" ? Math.min(limit * 4, 400) : limit;
  const snap = await ref.limit(scanLimit + 1).get();
  let docs = snap.docs;
  const hasMore = docs.length > scanLimit;
  if (hasMore) docs = docs.slice(0, scanLimit);
  const lastScanned = docs.length ? docs[docs.length - 1] : null;
  if (status === "attention") docs = docs.filter((doc) => !!doc.data().lastError);
  if (status === "pending") docs = docs.filter((doc) => !doc.data().lastError);
  docs = docs.slice(0, limit);
  const lastReturned = docs.length ? docs[docs.length - 1] : null;
  const nextCursor = docs.length === limit && lastReturned
    ? lastReturned.id
    : (hasMore && lastScanned ? lastScanned.id : null);
  return { docs, nextCursor };
}

async function handler(req, res) {
  setHeaders(req, res);
  if (req.method === "OPTIONS") { res.status(204).send(""); return; }
  if (req.method !== "GET") { res.status(405).json({ ok: false, error: "method_not_allowed" }); return; }
  if (req.get("origin") && !ALLOWED_ORIGINS.has(req.get("origin"))) {
    res.status(403).json({ ok: false, error: "origin_not_allowed" }); return;
  }

  const auth = await authenticate(req);
  if (!auth.ok) { res.status(auth.status).json({ ok: false, error: auth.error }); return; }

  try {
    const orders = db().collection(ORDERS);
    const [summary, page] = await Promise.all([
      req.query && req.query.summary === "0" ? Promise.resolve(null) : billingSummary(orders),
      listOrders(orders, req.query || {})
    ]);
    res.status(200).json({
      ok: true,
      viewer: { email: auth.claims.email || null, role: auth.claims.role || "accounts" },
      summary,
      transactions: page.docs.map((doc) => serializeOrder(doc.id, doc.data())),
      nextCursor: page.nextCursor,
      generatedAt: new Date().toISOString()
    });
  } catch (err) {
    console.error("admin billing read failed");
    res.status(503).json({ ok: false, error: "billing_data_unavailable" });
  }
}

const adminBilling = onRequest({ region: "us-central1", cors: false }, handler);

module.exports = {
  adminBilling,
  handler,
  hasBillingAccess,
  cleanStatus,
  serializeOrder,
  visibleStatus,
  ALLOWED_ORIGINS
};
