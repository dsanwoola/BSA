"use strict";

var fs = require("fs"), path = require("path"), vm = require("vm");

module.exports = function (check) {
  var source = fs.readFileSync(path.join(__dirname, "..", "functions", "admin-billing.js"), "utf8");
  var html = fs.readFileSync(path.join(__dirname, "..", "admin.html"), "utf8");
  var client = fs.readFileSync(path.join(__dirname, "..", "js", "admin.js"), "utf8");
  var css = fs.readFileSync(path.join(__dirname, "..", "css", "admin.css"), "utf8");
  var firebaseConfig = fs.readFileSync(path.join(__dirname, "..", "firebase.json"), "utf8");
  var worker = fs.readFileSync(path.join(__dirname, "..", "service-worker.js"), "utf8");
  var verifyClaims = null;
  var context = {
    module: { exports: {} },
    console: { error: function () {} },
    Date: Date,
    require: function (name) {
      if (name === "firebase-admin/auth") return {
        getAuth: function () { return { verifyIdToken: async function () { return verifyClaims; } }; }
      };
      if (name === "firebase-functions/v2/https") return { onRequest: function (options, handler) { return handler; } };
      if (name === "firebase-admin/firestore") {
        return {
          AggregateField: { count: function () {}, sum: function () {} },
          Timestamp: { fromDate: function (date) { return date; } },
          getFirestore: function () { throw new Error("Firestore must not be reached by rejected requests"); }
        };
      }
      throw new Error("Unexpected dependency " + name);
    }
  };
  vm.runInNewContext(source, context);
  var billing = context.module.exports;

  check("admin billing: super admins and accounts claims are accepted", billing.hasBillingAccess({ superAdmin: true }) && billing.hasBillingAccess({ role: "accounts" }) && billing.hasBillingAccess({ billingViewer: true }));
  check("admin billing: ordinary authenticated users are rejected", !billing.hasBillingAccess({ role: "user" }) && !billing.hasBillingAccess({ admin: true }));
  check("admin billing: status input is allowlisted", billing.cleanStatus("paid") === "paid" && billing.cleanStatus("ATTENTION") === "attention" && billing.cleanStatus("deleted") === "all");

  var visible = billing.serializeOrder("checkam-test-0123456789abcdef", {
    txRef: "checkam-test-0123456789abcdef", status: "paid", amount: 5000, paidAmount: 5000,
    customerEmail: "payer@example.com", fingerprint: "sensitive", tokenHash: "secret", blocks: 2,
    createdAt: { toDate: function () { return new Date("2026-10-01T12:00:00Z"); } }
  });
  check("admin billing: response exposes useful billing fields", visible.customerEmail === "payer@example.com" && visible.amount === 5000 && visible.blocks === 2 && visible.createdAt === "2026-10-01T12:00:00.000Z");
  check("admin billing: receipt secrets and fingerprints are always redacted", !("tokenHash" in visible) && !("fingerprint" in visible));
  check("admin billing UI: sign-in and overview states are both present", html.includes('id="sign-in-view"') && html.includes('id="dashboard" hidden') && html.includes('id="btn-google-sign-in"') && html.includes('id="metric-revenue"') && html.includes('id="transactions-body"'));
  check("admin billing UI: auth stays in memory and every API call bears an ID token", client.includes("inMemoryPersistence") && client.includes('Authorization: "Bearer " + token') && !client.includes("localStorage") && !client.includes("sessionStorage"));
  check("admin billing UI: mobile rows retain visible field labels", css.includes('content: attr(data-label)') && css.includes('@media (max-width: 720px)'));
  check("admin billing hosting: protected endpoint and strict page headers are configured", firebaseConfig.includes('"source": "/api/admin/billing"') && firebaseConfig.includes('"function": "adminBilling"') && firebaseConfig.includes("frame-ancestors 'none'") && firebaseConfig.includes('"value": "private, no-store, max-age=0"'));
  check("admin billing PWA: admin navigation is network-only", worker.includes('url.pathname === "/admin.html"') && worker.includes("event.respondWith(fetch(request))"));

  function response() {
    return { code: 200, body: null, headers: {}, set: function (k, v) { this.headers[k] = v; }, status: function (code) { this.code = code; return this; }, json: function (body) { this.body = body; }, send: function (body) { this.body = body; } };
  }
  function request(authHeader) {
    return { method: "GET", query: {}, get: function (name) { return name.toLowerCase() === "authorization" ? authHeader : ""; } };
  }

  return (async function () {
    var res = response();
    await billing.handler(request(""), res);
    check("admin billing: missing ID token is rejected before Firestore", res.code === 401 && res.body.error === "sign_in_required");

    verifyClaims = { role: "user" };
    res = response();
    await billing.handler(request("Bearer valid.token.value"), res);
    check("admin billing: insufficient claims return forbidden", res.code === 403 && res.body.error === "billing_access_required");
  })();
};
