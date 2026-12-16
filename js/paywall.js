/* =========================================================================
 * PAYWALL — the refund figure is free; the report that proves it is paid.
 * =========================================================================
 * What stays free:  the integrity verdict, the summary cards, and a
 *                   breakdown of *what kinds* of problems were found.
 * What is paid:     every per-charge detail — dates, narrations, the
 *                   arithmetic, the CBN citation — plus the transaction
 *                   ledger, the demand letter, CSV export and print.
 *
 * Locked content is never written into the page. It is not rendered and
 * then hidden; the HTML does not exist until the server has confirmed the
 * payment. Hiding it with CSS would put the whole report one DevTools
 * click away from being free.
 *
 * Honest limit: the audit runs on the reader's own machine, because their
 * statement never leaves it. So a determined developer can still reach the
 * findings by calling the engine directly from the console. Closing that
 * hole entirely would mean uploading statements to a server, which is the
 * one thing this product promises never to do. The gate is built to stop
 * casual sharing and to make paying the easy path — not to defeat someone
 * who is willing to reverse-engineer it.
 * ========================================================================= */

(function (global) {
  "use strict";

  var STORE_KEY = "checkam-receipts-v1";
  var API = {
    quote: "/api/pay/quote",
    verify: "/api/pay/verify",
    status: "/api/pay/status"
  };

  /* Resolved lazily so this file works both in the browser, where the other
   * modules arrive as globals, and under Node in the test suite. */
  function PRICING() {
    return global.CBN_PRICING || (typeof require === "function" ? require("./pricing.js") : null);
  }
  function REPORT() {
    return global.CBN_REPORT || (typeof require === "function" ? require("./report.js") : null);
  }

  /* current unlock state, keyed by statement fingerprint */
  var unlocked = {};
  var onUnlockCallback = null;
  var mountVersion = 0;

  // Operational rollout gate: do not accept money during backend/webhook setup.
  function paymentsLive() {
    return typeof document !== "undefined" && document.documentElement &&
      document.documentElement.getAttribute("data-payments-live") === "true";
  }

  function esc(s) { return REPORT() ? REPORT().esc(s) : String(s == null ? "" : s); }
  function fmtN(n) { return REPORT() ? REPORT().fmtN(n) : String(n); }

  function track(name, meta) {
    var A = global.BSA_ANALYTICS;
    if (A && A.track) { try { A.track(name, meta || {}); } catch (e) { /* analytics must never break the gate */ } }
  }

  /* ---------------- receipt storage ---------------- */

  function readReceipts() {
    try { return JSON.parse(localStorage.getItem(STORE_KEY) || "{}") || {}; }
    catch (e) { return {}; }
  }

  function saveReceipt(fp, receipt) {
    var all = readReceipts();
    all[fp] = receipt;
    localStorage.setItem(STORE_KEY, JSON.stringify(all));
    if (!readReceipts()[fp] || readReceipts()[fp].token !== receipt.token) {
      throw new Error("Allow browser storage before paying so your receipt can be restored.");
    }
  }

  /* Send only a SHA-256 digest. Audit settings and parser row positions do
   * not define the purchased statement. Duplicate rows retain multiplicity. */
  function fingerprint(txns) {
    if (!Array.isArray(txns) || !txns.length || !global.crypto || !global.crypto.subtle) {
      return Promise.reject(new Error("A secure connection is required to identify this statement."));
    }
    function clean(value) {
      return String(value == null ? "" : value).normalize("NFKC").trim().replace(/\s+/g, " ").toUpperCase();
    }
    function cents(value) { return Number.isFinite(value) ? Math.round(value * 100) : null; }
    var ledger = txns.map(function (t) {
      var d = t.date;
      var day = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
      return JSON.stringify([day, cents(t.debit), cents(t.credit), cents(t.balance), clean(t.reference), clean(t.narration)]);
    }).sort();
    return sha256(JSON.stringify(["checkam-ledger-v2", ledger]));
  }

  function sha256(value) {
    return global.crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))
      .then(function (buf) {
        return Array.from(new Uint8Array(buf), function (b) { return b.toString(16).padStart(2, "0"); }).join("");
      });
  }

  function legacyReceiptKey(audit) {
    if (!Object.keys(readReceipts()).length) return Promise.resolve(null);
    var s = audit.summary, p = s.period;
    function iso(date) { return date ? new Date(date).toISOString().slice(0, 10) : "?"; }
    return sha256([iso(p.from), iso(p.to), s.txnCount || 0].join("|")).then(function (key) {
      return readReceipts()[key] ? key : null;
    });
  }

  /* ---------------- server calls ---------------- */

  function post(url, body) {
    return fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || {})
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        return { status: r.status, body: j };
      });
    });
  }

  /** Ask the server whether a stored receipt still unlocks this statement. */
  function checkReceipt(fp) {
    var rec = readReceipts()[fp];
    if (!rec || !rec.txRef || !rec.token) return Promise.resolve({ paid: false, reason: "missing" });
    var payload = { txRef: rec.txRef, token: rec.token, fingerprint: fp };
    return post(API.status, payload)
      .then(function (r) {
        if (r.status === 200 && r.body && !r.body.paid && rec.transactionId) {
          payload.transactionId = rec.transactionId;
          return post(API.verify, payload);
        }
        return r;
      })
      .then(function (r) {
        var ok = r.status === 200 && r.body && r.body.paid === true;
        if (ok) { unlocked[fp] = true; track("unlock_restored", {}); }
        var reason = r.body && r.body.error;
        if (!reason) reason = r.status === 200 ? "pending" : "unavailable";
        return { paid: ok, reason: reason };
      })
      .catch(function () { return { paid: false, reason: "unavailable" }; });
  }

  function restore(fp) {
    return checkReceipt(fp).then(function (result) { return result.paid; });
  }

  function restoreAccess(fp, onUnlock, version) {
    var btn = document.getElementById("btn-restore-access");
    var payBtn = document.getElementById("btn-unlock-report");
    var status = document.getElementById("restore-status");
    if (!btn || !status || btn.disabled || (payBtn && payBtn.disabled && paymentsLive())) return;
    var wasPayDisabled = payBtn && payBtn.disabled;
    btn.disabled = true;
    btn.textContent = "Checking payment…";
    if (payBtn) payBtn.disabled = true;
    status.hidden = false;
    status.textContent = "Checking saved receipt…";

    return checkReceipt(fp).then(function (result) {
      // A result from an older report must not update the newly opened one.
      if (version !== mountVersion) return;
      btn.disabled = false;
      btn.textContent = "Already paid? Restore access";
      if (payBtn) payBtn.disabled = wasPayDisabled;
      if (result.paid) {
        status.textContent = "Access restored. No payment needed.";
        if (onUnlock) onUnlock();
        return;
      }
      if (result.reason === "missing") {
        status.textContent = "No saved receipt for this statement. Use the original browser and statement file. If you were charged, do not pay again; keep your Flutterwave receipt for support.";
      } else if (result.reason === "receipt_expired") {
        status.textContent = "Your saved access has expired. Keep your Flutterwave receipt and contact support before paying again.";
      } else if (["invalid_token", "invalid_receipt", "different_statement", "unknown_order"].indexOf(result.reason) !== -1) {
        status.textContent = "This receipt could not restore this statement. Check the original file and browser. Do not pay again if charged; keep your Flutterwave receipt for support.";
      } else if (result.reason === "pending") {
        status.textContent = "Payment is not confirmed yet. Try restoring again shortly. If you were charged, do not pay again.";
      } else {
        status.textContent = "Could not confirm payment. Check your connection and try restoring again. Do not pay again if charged.";
      }
    });
  }

  function isUnlocked(fp) { return !!unlocked[fp]; }

  var trialExpiresAt = 0;
  var trialDeadline = 0;
  var trialMonotonicDeadline = 0;
  var trialTimer;
  var trialRequest = Promise.resolve();

  function trialActive() {
    return trialExpiresAt > 0 && Date.now() < trialDeadline && performance.now() < trialMonotonicDeadline;
  }

  function scheduleTrialEnd(onChange) {
    trialTimer = setTimeout(function () {
      if (trialActive()) scheduleTrialEnd(onChange);
      else showTrial(0, 0, 0, onChange);
    }, Math.min(trialDeadline - Date.now(), trialMonotonicDeadline - performance.now(), 2147483647));
  }

  function trialEndLabel() {
    return new Intl.DateTimeFormat("en-NG", {
      dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos"
    }).format(trialExpiresAt);
  }

  function trialMessage(message) {
    document.querySelectorAll("[data-trial-status]").forEach(function (node) {
      node.textContent = message;
    });
  }

  function showTrial(expiresAt, serverTime, startedAt, onChange) {
    clearTimeout(trialTimer);
    trialExpiresAt = expiresAt;
    trialDeadline = expiresAt ? startedAt + expiresAt - serverTime : 0;
    trialMonotonicDeadline = performance.now() + (trialDeadline - Date.now());
    if (trialActive()) {
      trialMessage("Trial active until " + trialEndLabel() + " (WAT).");
      scheduleTrialEnd(onChange);
    }
    onChange();
    if (!trialActive()) trialMessage("Trial ended. You can pay to unlock a report.");
  }

  function checkTrial(action, code, onChange) {
    var run = trialRequest.then(async function () {
      var token;
      try {
        token = localStorage.getItem("checkam.trial.browser");
        if (action === "status") code = localStorage.getItem("checkam.trial.code");
        if (action === "redeem" && !token) {
          token = Array.from(global.crypto.getRandomValues(new Uint8Array(32)), function (byte) {
            return byte.toString(16).padStart(2, "0");
          }).join("");
          localStorage.setItem("checkam.trial.browser", token);
          if (localStorage.getItem("checkam.trial.browser") !== token) throw new Error("Storage unavailable");
        }
      } catch {
        if (action === "redeem") trialMessage("Allow this browser to save site data and try again.");
        return;
      }
      if (!code || !token) return;
      var startedAt = Date.now();
      var result;
      try {
        result = await post("/api/trial", { action: action, code: code, token: token });
      } catch {
        trialMessage("Connect to the internet and try again.");
        return;
      }
      if (result.status === 200 && Number.isFinite(result.body.expiresAt) && Number.isFinite(result.body.serverTime)) {
        if (action === "redeem") {
          try {
            localStorage.setItem("checkam.trial.code", code);
          } catch {
            trialMessage("Could not save access. Allow site storage and retry this code.");
            return;
          }
        }
        showTrial(result.body.expiresAt, result.body.serverTime, startedAt, onChange);
      } else if ((result.status === 410 && !trialActive()) ||
        (action === "status" && (result.status === 404 || result.status === 410))) {
        showTrial(0, 0, 0, onChange);
      } else if (action === "redeem") {
        trialMessage(result.status === 400 || result.status === 404 || result.status === 410
          ? "This code is invalid, already used, or expired." : "Could not check the code. Try again.");
      }
    });
    trialRequest = run.catch(function () {});
    return run;
  }

  function bindTrialForm(form, onChange) {
    if (!form) return;
    var input = form.querySelector("input");
    var button = form.querySelector("button");
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      button.disabled = true;
      checkTrial("redeem", input.value.trim(), onChange).finally(function () {
        button.disabled = false;
        if (trialActive()) input.value = "";
      });
    });
  }

  /* ---------------- teaser: what was found, not what it says ---------------- */

  /** Group findings by charge type so the reader sees the shape of the
   *  problem — "3 excess maintenance fees" — without the evidence. */
  function summariseLocked(audit) {
    var groups = {};
    (audit.findings || []).forEach(function (f) {
      if (f.verdict !== "violation" && f.verdict !== "review") return;
      var key = f.verdict + "|" + (f.typeName || "Other charge");
      if (!groups[key]) groups[key] = { verdict: f.verdict, name: f.typeName || "Other charge", count: 0, excess: 0 };
      groups[key].count++;
      groups[key].excess += Number(f.excess) || 0;
    });
    (audit.aggregates || []).forEach(function (a) {
      if (a.verdict !== "violation" && a.verdict !== "review") return;
      var key = a.verdict + "|" + (a.title || "Cross-check");
      if (!groups[key]) groups[key] = { verdict: a.verdict, name: a.title || "Cross-check", count: 0, excess: 0 };
      groups[key].count++;
      groups[key].excess += Number(a.excess) || 0;
    });
    return Object.keys(groups)
      .map(function (k) { return groups[k]; })
      .sort(function (a, b) { return b.excess - a.excess; });
  }

  function renderTeaser(audit) {
    var items = summariseLocked(audit);
    if (!items.length) {
      return '<p class="muted">No violations or review items were found in this statement, so there is nothing locked here.</p>';
    }
    var rows = items.map(function (g) {
      var icon = g.verdict === "violation" ? "!" : "?";
      var cls = g.verdict === "violation" ? "v-violation" : "v-review";
      return '<li class="lock-row">' +
        '<span class="badge ' + cls + '">' + icon + "</span>" +
        '<span class="lock-name">' + esc(g.name) + "</span>" +
        '<span class="lock-count">' + g.count + (g.count === 1 ? " charge" : " charges") + "</span>" +
        '<span class="lock-amt">' + (g.excess > 0 ? fmtN(g.excess) : "—") + "</span>" +
        "</li>";
    }).join("");
    var example = (audit.findings || []).find(function (f) { return f.verdict === "violation"; }) ||
      (audit.findings || []).find(function (f) { return f.verdict === "review"; });
    var evidence = example ? '<div class="charge-example"><strong>Example finding · ' + esc(example.typeName) +
      '</strong><p>' + fmtN(example.charged) + ' charged' +
      (example.allowed != null ? ' · ' + fmtN(example.allowed) + ' allowed' : ' · Needs review') +
      '</p><p class="muted">' + esc(example.citation) + '</p></div>' : '';
    return evidence + '<ul class="lock-list">' + rows + "</ul>" +
      '<p class="muted lock-foot">Each line above unlocks into the individual charges behind it — the date, the narration on your statement, the arithmetic that proves the excess, and the CBN provision it breaches.</p>';
  }

  /* ---------------- the paywall panel ---------------- */

  function renderPanel(audit, ctx, quote) {
    var s = audit.summary || {};
    var proven = s.refundDue || 0;
    var review = s.underReview || 0;
    var period = s.coveragePeriod || s.period || {};
    var periodLabel = (period.from && period.to)
      ? REPORT().fmtDate(period.from) + " – " + REPORT().fmtDate(period.to)
      : "period not detected";

    var priceLine = quote
      ? PRICING().formatNaira(quote.amount)
      : PRICING().formatNaira(PRICING().quote({ holderType: ctx.holderType, from: period.from, to: period.to }).amount);

    var q = quote || PRICING().quote({ holderType: ctx.holderType, from: period.from, to: period.to });
    var blockLine = q.blocks === 1
      ? "1 × 6-month block"
      : q.blocks + " × 6-month blocks (" + PRICING().formatNaira(q.unitAmount) + " each)";
    var whoLine = q.holderType === "individual" ? "Individual statement" : "Business statement";

    return '<section class="paywall no-print" aria-labelledby="paywall-title">' +
      '<div class="paywall-head">' +
        '<span class="eyebrow">Full report locked</span>' +
        '<h3 id="paywall-title">Unlock full report</h3>' +
        '<details class="info-disclosure"><summary>Why unlock?</summary>' +
        '<p>' + (proven > 0
          ? "Checkam estimated " + fmtN(proven) + " in overcharges under the applicable rules" +
            (review > 0 ? ", and a further " + fmtN(review) + " that needs review" : "") + "."
          : "The audit is ready." ) +
          " The full report shows charge details, calculations and applicable rules.</p></details>" +
      "</div>" +

      '<details class="paywall-preview info-disclosure"><summary>View charge preview</summary>' +
        renderTeaser(audit) +
      "</details>" +
      '<div class="paywall-grid">' +
        '<div class="paywall-buy">' +
          '<div class="paywall-price">' + esc(priceLine) + "</div>" +
          '<div class="paywall-terms">' +
            "<div>" + esc(whoLine) + "</div>" +
            "<div>" + esc(periodLabel) + "</div>" +
            "<div>" + esc(blockLine) + "</div>" +
          "</div>" +
          '<button class="btn btn-ghost paywall-cta" id="btn-restore-access" type="button" aria-describedby="restore-status">Already paid? Restore access</button>' +
          '<p class="paywall-restore-status" id="restore-status" role="status" aria-live="polite" hidden></p>' +
          '<details class="info-disclosure"><summary>Use a trial code</summary>' +
          '<form id="report-trial-form"><label for="report-trial-code">Trial code</label>' +
          '<input id="report-trial-code" maxlength="40" required autocomplete="off" spellcheck="false">' +
          '<button class="btn btn-ghost paywall-cta" type="submit">Redeem code</button>' +
          '<p data-trial-status role="status"></p></form></details>' +
          '<details class="info-disclosure"><summary>Restore help</summary><p class="paywall-note">After payment, Checkam saves the audit findings in this browser and adds Restore paid reports to the opening screen. If that local copy is unavailable, re-scan the original statement and use this receipt check. Another device or cleared browser data cannot restore the local copy yet.</p></details>' +
          '<label for="payment-email">Receipt email</label>' +
          '<input id="payment-email" type="email" autocomplete="email" required placeholder="you@example.com">' +
          '<button class="btn btn-primary paywall-cta" id="btn-unlock-report" type="button"' + (paymentsLive() ? "" : " disabled") + '>Unlock full report — ' + esc(priceLine) + "</button>" +
          (paymentsLive() ? "" : '<p class="paywall-note" role="status">Payments are being activated. Please check back shortly; no payment will be taken.</p>') +
          '<details class="info-disclosure"><summary>Payment &amp; privacy</summary><p class="paywall-note">One payment unlocks this statement. Paid securely through Flutterwave — card, bank transfer or USSD.</p>' +
          '<p class="paywall-note privacy-note">Your statement file is never uploaded. After payment, the audit findings are saved only in this browser so you can reopen them without rescanning; the original file and full transaction ledger are not saved. Checkam keeps the receipt email, holder type, date range and statement fingerprint with the payment record for support and accounts reporting; Flutterwave receives your email and payment details. Keep this browser’s site data to retain the report and receipt.</p></details>' +
          '<p class="paywall-error" id="paywall-error" role="alert" hidden></p>' +
        "</div>" +
        '<details class="paywall-get info-disclosure"><summary>What’s included</summary>' +

          "<ul>" +
            "<li>Every flagged charge with its date, narration and amount</li>" +
            "<li>The arithmetic proving each excess, and the CBN provision breached</li>" +
            "<li>The full transaction ledger, with reclassification</li>" +
            "<li>A refund demand letter addressed to your bank</li>" +
            "<li>CSV export and printable PDF of the whole report</li>" +
          "</ul>" +
        "</details>" +

      "</div>" +
      "</section>";
  }

  /* ---------------- checkout ----------------
   * Flutterwave's checkout script is third-party code with full DOM access,
   * so it is not loaded with the page. It is fetched only when someone
   * chooses to pay — by which point the statement has already been parsed —
   * and never on the parsing or upload screens. */

  var FLW_SCRIPT = "https://checkout.flutterwave.com/v3.js";
  var flwLoading = null;

  function loadFlutterwave() {
    if (typeof global.FlutterwaveCheckout === "function") return Promise.resolve();
    if (flwLoading) return flwLoading;
    flwLoading = new Promise(function (resolve, reject) {
      var el = document.createElement("script");
      el.src = FLW_SCRIPT;
      el.async = true;
      el.onload = function () {
        if (typeof global.FlutterwaveCheckout === "function") resolve();
        else reject(new Error("The payment window could not start. Please try again."));
      };
      el.onerror = function () {
        flwLoading = null;
        reject(new Error("The payment window could not load. Check your connection, or disable any ad-blocker for this page."));
      };
      document.head.appendChild(el);
    });
    return flwLoading;
  }


  function showError(msg) {
    var el = document.getElementById("paywall-error");
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
  }

  function startCheckout(audit, ctx, fp) {
    if (!paymentsLive()) { showError("Payments are being activated. Please check back shortly."); return; }
    var btn = document.getElementById("btn-unlock-report");
    var receipt = readReceipts()[fp];
    // A retry must confirm the existing payment, never start another charge.
    if (receipt && receipt.transactionId) {
      confirmPayment(receipt.txRef, receipt.transactionId, audit, ctx, fp);
      return;
    }
    var emailInput = document.getElementById("payment-email");
    if (!emailInput || !emailInput.checkValidity()) {
      if (emailInput) emailInput.reportValidity();
      return;
    }
    var email = emailInput.value.trim();
    var period = (audit.summary && (audit.summary.coveragePeriod || audit.summary.period)) || {};
    var errEl = document.getElementById("paywall-error");
    if (errEl) errEl.hidden = true;
    if (btn) { btn.disabled = true; btn.textContent = "Preparing secure checkout…"; }

    track("pay_quote_requested", { holderType: ctx.holderType });

    restore(fp).then(function (paid) {
      if (paid) {
        if (onUnlockCallback) onUnlockCallback();
        return null;
      }
      // Reopening a cancelled checkout reuses the same order and receipt.
      if (receipt && receipt.quote && receipt.token) {
        return { status: 200, body: receipt.quote };
      }
      return post(API.quote, {
        holderType: ctx.holderType,
        from: PRICING().dateKey(period.from),
        to: PRICING().dateKey(period.to),
        fingerprint: fp,
        email: email
      });
    }).then(function (r) {
      if (!r) return;
      if (r.status !== 200 || !r.body || !r.body.ok) {
        var reason = r.body && r.body.error === "payments_unconfigured"
          ? "Payments are not switched on yet. Please try again shortly."
          : r.body && r.body.error === "period_too_long"
            ? "Choose a statement covering up to 24 months."
            : "Could not start checkout. Please check your connection and try again.";
        throw new Error(reason);
      }
      if (!receipt || !receipt.quote) {
        receipt = { txRef: r.body.txRef, token: r.body.token, quote: r.body, at: Date.now() };
        // Refuse to open checkout if recovery cannot be saved first.
        saveReceipt(fp, receipt);
      }

      return loadFlutterwave().then(function () {
      track("pay_checkout_opened", { amount: r.body.amount, blocks: r.body.blocks, holderType: r.body.holderType });

      global.FlutterwaveCheckout({
        public_key: r.body.publicKey,
        tx_ref: r.body.txRef,
        amount: r.body.amount,
        currency: r.body.currency,
        payment_options: "card,banktransfer,ussd",
        customer: { email: email },
        customizations: {
          title: "Checkam",
          description: "Full bank charge audit report — " + r.body.description
        },
        callback: function (payment) {
          confirmPayment(r.body.txRef, payment && payment.transaction_id, audit, ctx, fp);
        },
        onclose: function () {
          track("pay_checkout_closed", {});
          restore(fp).then(function (paid) {
            if (paid && onUnlockCallback) onUnlockCallback();
            else if (btn) { btn.disabled = false; btn.textContent = "Continue / check payment"; }
          });
        }
      });
      });
    }).catch(function (err) {
      showError(err.message || "Something went wrong starting checkout.");
      track("pay_failed", { stage: "quote" });
      if (btn) { btn.disabled = false; btn.textContent = "Try again"; }
    });
  }

  function confirmPayment(txRef, transactionId, audit, ctx, fp) {
    var btn = document.getElementById("btn-unlock-report");
    var receipt = readReceipts()[fp];
    if (!receipt || receipt.txRef !== txRef || !receipt.token) {
      showError("Your payment receipt is missing. Do not pay again; contact support with your Flutterwave receipt.");
      return;
    }
    receipt.transactionId = transactionId;
    try { saveReceipt(fp, receipt); } catch (err) { showError("Keep this tab open until payment is confirmed; browser storage is unavailable."); }
    if (btn) { btn.disabled = true; btn.textContent = "Confirming payment…"; }

    post(API.verify, { txRef: txRef, transactionId: transactionId, token: receipt.token, fingerprint: fp })
      .then(function (r) {
        if (r.status === 200 && r.body && r.body.paid) {
          unlocked[fp] = true;
          track("pay_succeeded", { txRef: txRef });
          if (onUnlockCallback) onUnlockCallback();
          return;
        }
        throw new Error("Payment is not confirmed yet. Use Retry confirmation or reload and re-audit this statement. Do not pay again if you were charged.");
      })
      .catch(function (err) {
        showError(err.message || "Payment confirmation failed.");
        track("pay_failed", { stage: "verify" });
        if (btn) { btn.disabled = false; btn.textContent = "Retry confirmation"; }
      });
  }

  /* ---------------- public API ---------------- */

  var PAYWALL = {
    complaintAccess: function (fp) {
      if (isUnlocked(fp)) {
        var receipt = readReceipts()[fp];
        if (receipt) return { txRef: receipt.txRef, token: receipt.token };
      }
      if (trialActive()) return { trial: { code: localStorage.getItem("checkam.trial.code"), token: localStorage.getItem("checkam.trial.browser") } };
      throw new Error("Restore your report to continue.");
    },
    fingerprint: fingerprint,
    legacyReceiptKey: legacyReceiptKey,
    isUnlocked: isUnlocked,
    trialActive: trialActive,
    trialEndLabel: trialEndLabel,
    bindTrialForm: bindTrialForm,
    refreshTrial: function (onChange) { return checkTrial("status", null, onChange); },
    restore: restore,
    renderPanel: renderPanel,
    renderTeaser: renderTeaser,
    summariseLocked: summariseLocked,

    /** Called by the app once the results view is built. */
    mount: function (mountEl, audit, ctx, fp, onUnlock, onTrialChange) {
      var version = ++mountVersion;
      onUnlockCallback = onUnlock;
      var receipt = readReceipts()[fp];
      mountEl.innerHTML = renderPanel(audit, ctx, receipt && receipt.quote);
      var btn = document.getElementById("btn-unlock-report");
      if (btn) {
        if (!fp) btn.disabled = true;
        btn.addEventListener("click", function () { startCheckout(audit, ctx, fp); });
      }
      var restoreBtn = document.getElementById("btn-restore-access");
      if (restoreBtn && !fp) restoreBtn.disabled = true;
      if (restoreBtn) restoreBtn.addEventListener("click", function () { restoreAccess(fp, onUnlock, version); });
      bindTrialForm(document.getElementById("report-trial-form"), onTrialChange || onUnlock);
      track("paywall_shown", {
        holderType: ctx.holderType,
        refundDue: (audit.summary && audit.summary.refundDue) || 0
      });
    },

    /** Test seam: let the suite drive unlock state without a real payment. */
    _setUnlocked: function (fp, value) { unlocked[fp] = !!value; }
  };

  if (typeof module !== "undefined" && module.exports) module.exports = PAYWALL;
  else global.CBN_PAYWALL = PAYWALL;

})(typeof window !== "undefined" ? window : globalThis);
