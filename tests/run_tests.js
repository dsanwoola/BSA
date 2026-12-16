/* =========================================================================
 * TEST SUITE — run with:  node tests/run_tests.js
 * Verifies the parser and the audit engine against known CBN scenarios.
 * ========================================================================= */
"use strict";
var fs = require("fs");

var PARSER = require("../js/parser.js");
var ENGINE = require("../js/engine.js");
var RULES = require("../js/rules.js");
var PATTERNS = require("../js/patterns.js");
var REPORT = require("../js/report.js");
var BANKS = require("../js/bank-profiles.js");

var passed = 0, failed = 0, failures = [];
function check(name, cond, detail) {
  if (cond) { passed++; }
  else { failed++; failures.push(name + (detail ? "  [" + detail + "]" : "")); }
}
function D(y, m, d) { return new Date(y, m - 1, d); }
function T(idx, date, narration, debit, credit, balance) {
  return { index: idx, date: date, narration: narration, debit: debit || 0, credit: credit || 0, balance: balance === undefined ? null : balance };
}
function findFor(res, idx) { return res.findings.find(function (f) { return f.txnIndex === idx; }); }

/* ---------------- launch surface ---------------- */
var path = require("path");
var indexHtml = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
var appJs = fs.readFileSync(path.join(__dirname, "..", "js", "app.js"), "utf8");
check("launch: supplied CheckAm logo is the public brand", indexHtml.includes('class="brand-logo"') && indexHtml.includes('src="/assets/checkam-logo.png"') && indexHtml.includes('alt="CheckAm — Your Bank Statement May Be Leaking Money"'));
check("launch: minimalist headline is present", indexHtml.indexOf("Check your bank charges.") >= 0);
check("launch: primary CTA uses statement-first language", indexHtml.indexOf("Check my statement") >= 0);
check("launch: browser-only privacy remains explicit", indexHtml.indexOf("without uploading your file") >= 0 && indexHtml.indexOf("statement file is never uploaded or shared") >= 0);
check("launch: pricing and fake refund preview are removed", indexHtml.indexOf("Launch monetization plan") < 0 && indexHtml.indexOf("₦42,875.00") < 0);
check("launch: upload comes before account details", indexHtml.indexOf('id="step-upload"') < indexHtml.indexOf('id="audit-account"') && appJs.includes('gotoStep("step-upload");'));
check("launch: company attribution is present", indexHtml.indexOf("A product of Neighbours NG Technologies Ltd.") >= 0);
check("launch: build 101 markers stay aligned", /var APP_BUILD = 101/.test(appJs) && (indexHtml.match(/\?v=101/g) || []).length === 21 && indexHtml.indexOf("?v=94") < 0);

check("launch: live checkout is enabled", indexHtml.indexOf('data-payments-live="true"') !== -1);

check("word: UI downloads DOCX from edited preview", indexHtml.includes("Download Word (.docx)") && indexHtml.includes("js/word-export.js?v=101") && appJs.includes('window.BSA_WORD_EXPORT.toBlob($("#letter-text").value') && appJs.includes("refund_demand_letter.docx") && appJs.includes("cbn_escalation_letter.docx") && !appJs.includes("refund_demand_letter.txt") && appJs.includes("content instanceof Blob ? content"));

var manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "manifest.webmanifest"), "utf8"));
var serviceWorker = fs.readFileSync(path.join(__dirname, "..", "service-worker.js"), "utf8");
check("pwa: document links the manifest, theme colour and Apple icon", indexHtml.includes('rel="manifest" href="/manifest.webmanifest"') && indexHtml.includes('name="theme-color" content="#0b1210"') && indexHtml.includes('rel="apple-touch-icon" href="/icons/apple-touch-icon.png"'));
check("pwa: manifest has a stable standalone identity and root scope", manifest.id === "/" && manifest.start_url === "/" && manifest.scope === "/" && manifest.display === "standalone" && manifest.name.indexOf("Checkam") === 0);
check("pwa: manifest supplies 192 and 512 any-purpose and maskable icons", ["any", "maskable"].every(function (purpose) { return ["192x192", "512x512"].every(function (size) { return manifest.icons.some(function (icon) { return icon.purpose === purpose && icon.sizes === size && icon.type === "image/png"; }); }); }));
check("pwa: install control and iOS home-screen help are wired", indexHtml.includes('id="btn-install-app"') && indexHtml.includes('id="pwa-install-help"') && appJs.includes('beforeinstallprompt') && appJs.includes('Add to Home Screen') && appJs.includes('appinstalled'));
check("pwa: service worker precaches private analysis, brand and export dependencies", serviceWorker.includes('checkam-static-v101') && serviceWorker.includes('/assets/checkam-logo.png') && serviceWorker.includes('/vendor/pdf.worker.min.js') && serviceWorker.includes('/vendor/xlsx.full.min.js') && serviceWorker.includes('/vendor/docx-9.6.1.js') && serviceWorker.includes('/js/parser.js?v=101') && serviceWorker.includes('/js/complaint-tracker.js?v=101') && serviceWorker.includes('/js/app.js?v=101'));
check("pwa: service worker leaves payment and analytics APIs on the network", serviceWorker.includes('url.pathname.indexOf("/api/") === 0') && serviceWorker.indexOf('url.pathname.indexOf("/api/") === 0') < serviceWorker.indexOf('request.mode === "navigate"'));
check("pwa: navigation uses the network first with an offline app-shell fallback", serviceWorker.includes('request.mode === "navigate"') && serviceWorker.includes('return caches.match("/index.html")') && serviceWorker.includes('self.clients.claim()'));
check("pwa: service worker registration bypasses the HTTP cache", appJs.includes('updateViaCache: "none"') && appJs.includes('navigator.serviceWorker.register("/service-worker.js"'));
function pngSize(name) {
  var image = fs.readFileSync(path.join(__dirname, "..", "icons", name));
  return [image.readUInt32BE(16), image.readUInt32BE(20)];
}
check("pwa: generated icons have their declared pixel dimensions", [["icon-192.png", 192], ["icon-512.png", 512], ["icon-maskable-192.png", 192], ["icon-maskable-512.png", 512], ["apple-touch-icon.png", 180]].every(function (item) { var size = pngSize(item[0]); return size[0] === item[1] && size[1] === item[1]; }));

var CTX_SAVINGS = { accountType: "savings", holderType: "individual", salaryAccount: false };
var CTX_CURRENT = { accountType: "current", holderType: "individual", salaryAccount: false };

/* ---------------- parser: amounts ---------------- */
check("amount: comma", PARSER.parseAmount("1,234.56") === 1234.56);
check("amount: naira sign", PARSER.parseAmount("₦1,000") === 1000);
check("amount: NGN prefix", PARSER.parseAmount("NGN 2,500.00") === 2500);
check("amount: parentheses negative", PARSER.parseAmount("(500.00)") === -500);
check("amount: empty is zero", PARSER.parseAmount("") === 0);
check("amount: dash is zero", PARSER.parseAmount("-") === 0);
check("amount: garbage is null (never guessed)", PARSER.parseAmount("abc") === null);
var drAmt = PARSER.parseAmount("1500.00 DR");
check("amount: DR suffix", drAmt && drAmt.amount === 1500 && drAmt.drcr === "DR");

/* ---------------- parser: dates (day-first) ---------------- */
var dt = PARSER.parseDate("01/02/2025");
check("date: dd/mm/yyyy is day-first", dt && dt.getDate() === 1 && dt.getMonth() === 1 && dt.getFullYear() === 2025);
dt = PARSER.parseDate("2025-02-01");
check("date: ISO", dt && dt.getDate() === 1 && dt.getMonth() === 1);
dt = PARSER.parseDate("15-Mar-24");
check("date: dd-MMM-yy", dt && dt.getDate() === 15 && dt.getMonth() === 2 && dt.getFullYear() === 2024);
dt = PARSER.parseDate("01-Apr-26 89");
check("date: PremiumTrust date with trailing reference fragment", dt && dt.getDate() === 1 && dt.getMonth() === 3 && dt.getFullYear() === 2026);
dt = PARSER.parseDate("April 30, 2026");
check("date: full month name", dt && dt.getDate() === 30 && dt.getMonth() === 3 && dt.getFullYear() === 2026);
dt = PARSER.parseDate("01/May/2026");
check("date: dd/MMM/yyyy slash month", dt && dt.getDate() === 1 && dt.getMonth() === 4 && dt.getFullYear() === 2026);
dt = PARSER.parseDate("4/14/2026");
check("date: non-zero-padded M/d/yyyy Polaris style", dt && dt.getDate() === 14 && dt.getMonth() === 3 && dt.getFullYear() === 2026);
check("date: invalid is null", PARSER.parseDate("99/99/2024") === null);
check("date: 31/02 rejected", PARSER.parseDate("31/02/2024") === null);

/* ---------------- parser: CSV ---------------- */
var rows = PARSER.parseCSVText('Date,Narration,Debit,Credit,Balance\n"01/05/2025","NIP/TRF TO JOHN, DOE","10,000.00","","90,000.00"');
check("csv: quoted comma survives", rows[1][1] === "NIP/TRF TO JOHN, DOE");
var det = PARSER.detectColumns(rows);
check("csv: columns detected", det && det.map.date === 0 && det.map.narration === 1 && det.map.debit === 2 && det.map.balance === 4);
var built = PARSER.buildTransactions(rows, det.headerRow, det.map);
check("csv: txn built", built.txns.length === 1 && built.txns[0].debit === 10000);

var monieRows = [
  ["Date", "Narration", "Reference", "Debit", "Credit", "Balance"],
  ["2025-02-18T15:", "TRANSFER TO SAMPLE PERSON", "", "", "", ""],
  ["24:02", "Sample bank transfer", "REF_DEBIT_0", "15,020.00", "0.00", "16,922.50"],
  ["2025-02-18T17: 09:51", "Sample credit", "REF_CREDIT_0", "0.00", "16,000.00", "32,922.50"]
];
var monieDet = PARSER.detectColumns(monieRows);
var monieBuilt = PARSER.buildTransactions(monieRows, monieDet.headerRow, monieDet.map);
check("parser: Moniepoint split ISO datetime rejoins time-only amount row", monieBuilt.problems.length === 0 && monieBuilt.txns.length === 2 && monieBuilt.txns[0].date.getFullYear() === 2025 && monieBuilt.txns[0].date.getMonth() === 1 && monieBuilt.txns[0].date.getDate() === 18 && monieBuilt.txns[0].debit === 15020, JSON.stringify(monieBuilt.problems));

var providusRows = [
  ["TXN DATE", "VAL DATE", "REMARKS", "DEBIT", "CREDIT", "BALANCE"],
  ["01/01/2026", "01/01/2026", "Balance B/F", "", "", "1,000.00"],
  ["02/01/2026", "02/01/2026", "PDF-anchored debit value under credit column", "", "100.00", "900.00"],
  ["03/01/2026", "03/01/2026", "Normal debit column", "50.00", "", "850.00"],
  ["04/01/2026", "04/01/2026", "PDF-anchored credit value under debit column", "25.00", "", "875.00"]
];
var providusDet = PARSER.detectColumns(providusRows);
var providusBuilt = PARSER.buildTransactions(providusRows, providusDet.headerRow, providusDet.map);
check("parser: balance-proven money side repair handles misanchored PDF amounts", providusBuilt.moneySideRepairs === 2 && providusBuilt.txns[0].debit === 100 && providusBuilt.txns[0].credit === 0 && providusBuilt.txns[2].debit === 0 && providusBuilt.txns[2].credit === 25 && PARSER.integrityCheck(providusBuilt.txns).ratio === 1, JSON.stringify({repairs: providusBuilt.moneySideRepairs, txns: providusBuilt.txns, ic: PARSER.integrityCheck(providusBuilt.txns)}));

function pdfLine(y, cells) {
  var xs = [44, 126, 292, 388, 455, 510];
  return { y: y, items: cells.map(function (text, i) {
    return text ? { x: xs[i], w: String(text).length * 5, y: y, str: text } : null;
  }).filter(Boolean) };
}
var ecobankPdfLines = [[
  pdfLine(800, ["Transaction", "Description", "Value Date", "Debit", "Credit", "Balance"]),
  pdfLine(786, ["Date", "", "", "", "", ""]),
  pdfLine(760, ["01-Apr-2026", "OPENING BALANCE", "01-Apr-2026", "0.00", "0.00", "1,000.00"]),
  pdfLine(746, ["", "carried from previous statement", "", "", "", ""]),
  pdfLine(732, ["02-Apr-2026", "REFNO:SYNTH001 NIP TRANSFER", "02-Apr-2026", "100.00", "0.00", "900.00"]),
  pdfLine(718, ["", "wrapped narration stays in same transaction", "", "", "", ""]),
  pdfLine(704, ["03-Apr-2026", "REFNO:SYNTH002 NIP CREDIT", "03-Apr-2026", "0.00", "250.00", "1,150.00"]),
  pdfLine(690, ["", "another continuation line", "", "", "", ""])
]];
var ecobankRows = PARSER.pdfInternals.assemble(ecobankPdfLines);
var ecobankDet = PARSER.detectColumns(ecobankRows);
var ecobankBuilt = ecobankDet ? PARSER.buildTransactions(ecobankRows, ecobankDet.headerRow, ecobankDet.map) : { txns: [], problems: [{ issue: "no header" }] };
var ecobankIntegrity = PARSER.integrityCheck(ecobankBuilt.txns);
check("parser: Ecobank-style uniform PDF spacing splits rows by date column", ecobankBuilt.txns.length === 2 && ecobankBuilt.problems.length === 0 && ecobankIntegrity.ratio === 1, JSON.stringify({ rows: ecobankRows, det: ecobankDet, built: ecobankBuilt, integrity: ecobankIntegrity }));
check("parser: Ecobank-style PDF continuation lines merge into narration", ecobankBuilt.txns[0] && /wrapped narration/.test(ecobankBuilt.txns[0].narration), ecobankBuilt.txns[0] && ecobankBuilt.txns[0].narration);
check("parser: PDF page provenance reaches parsed transactions", ecobankBuilt.txns[0] && ecobankBuilt.txns[0].sourcePage === 1 && ecobankRows[ecobankDet.headerRow]._sourcePage === 1);

var pocketPdfLines = [[
  pdfLine(820, ["Total Deb ts: ₦ 1,500.00", "", "", "", "", ""]),
  pdfLine(806, ["Total Cred ts: ₦ 2,000.00", "", "", "", "", ""]),
  pdfLine(792, ["OPENING BALANCE: ₦ 1,000.00", "", "", "", "", ""]),
  pdfLine(778, ["CLOSING BALANCE: ₦ 1,500.00", "", "", "", "", ""]),
  pdfLine(760, ["Full Date", "Memo", "Transact on ID", "Cred t ( ₦ )", "Deb t ( ₦ )", "Balance ( ₦ )"]),
  // Pocket-style PDFs are printed newest first. The parser should reverse them
  // before balance-side repairs, then verify the chronological running balance.
  pdfLine(738, ["3 03-01-2026 09:00:00", "Newest debit", "pocket_disburse_003", "", "-500.00", "1,500.00"]),
  pdfLine(724, ["pm", "wrapped memo for newest debit", "", "", "", ""]),
  pdfLine(704, ["2 02-01-2026 09:00:00", "Middle credit", "pocket_funding_002", "2,000.00", "", "2,000.00"]),
  pdfLine(682, ["1 01-01-2026 09:00:00", "Oldest debit", "pocket_disburse_001", "", "-1,000.00", "0.00"])
]];
var pocketRows = PARSER.pdfInternals.assemble(pocketPdfLines);
var pocketDet = PARSER.detectColumns(pocketRows);
var pocketBuilt = pocketDet ? PARSER.buildTransactions(pocketRows, pocketDet.headerRow, pocketDet.map) : { txns: [], problems: [{ issue: "no header" }] };
var pocketIntegrity = PARSER.integrityCheck(pocketBuilt.txns);
var pocketMeta = pocketDet ? PARSER.extractStatementMeta(pocketRows, pocketDet.headerRow) : null;
var pocketRec = pocketMeta ? PARSER.reconcileWithMeta(pocketBuilt.txns, pocketMeta) : null;
check("parser: Pocket font-artifact headers are detected", pocketDet && pocketDet.map.date === 0 && pocketDet.map.narration === 1 && pocketDet.map.reference === 2 && pocketDet.map.credit === 3 && pocketDet.map.debit === 4 && pocketDet.map.balance === 5, JSON.stringify({ rows: pocketRows, det: pocketDet }));
check("parser: Pocket newest-first PDF is reversed before balance repairs", pocketBuilt.txns.length === 3 && pocketBuilt.problems.length === 0 && pocketBuilt.resequenced >= 1 && pocketIntegrity.ratio === 1 && pocketBuilt.txns[0].balance === 0 && pocketBuilt.txns[2].balance === 1500, JSON.stringify({ built: pocketBuilt, integrity: pocketIntegrity }));
check("parser: Pocket summary totals with dropped-i labels reconcile", pocketRec && pocketRec.allOk && pocketMeta.totalDebit === 1500 && pocketMeta.totalCredit === 2000, JSON.stringify({ meta: pocketMeta, rec: pocketRec }));

/* ---------------- classifier ---------------- */
function cls(s) { var c = PATTERNS.classify(s); return c ? c.type : null; }
check("classify: COT", cls("COT CHARGE FOR APRIL") === "cot");
check("classify: card maintenance", cls("CARD MAINT FEE Q2") === "card_maintenance");
check("classify: CAMF", cls("ACCOUNT MAINTENANCE FEE APRIL") === "camf");
check("classify: SMS", cls("SMS ALERT CHARGES 01APR-30APR") === "sms_alert");
check("classify: VAT beats fee words", cls("VAT ON NIP TRANSFER CHARGE") === "vat");
check("classify: EMTL", cls("ELECTRONIC MONEY TRANSFER LEVY") === "levy");
check("classify: stamp duty", cls("STAMP DUTY") === "levy");
check("classify: NIP fee", cls("NIP TRANSFER CHARGE") === "eft");
check("classify: USSD session fee is its own type", cls("USSD SESSION CHARGE") === "ussd_session_fee");
check("classify: USSD transfer fee stays eft", cls("USSD TRF CHARGE") === "eft");
check("classify: plain transfer is NOT a charge", cls("NIP/TRF TO JOHN DOE/GTB/REF123") === null);
check("classify: POS purchase is NOT a charge", cls("POS PURCHASE COFFEE PALACE LAGOS") === null);
check("classify: merchant named CHARGERS is NOT a charge", cls("WEB PURCHASE CHARGERS LTD") === null);
check("classify: generic fee -> unknown (review)", cls("XYZ SERVICE CHARGE") === "unknown_charge");
check("classify: ATM fee", cls("ATM WD FEE NOT-ON-US") === "atm_fee");
check("classify: ATM withdrawal is NOT a charge", cls("ATM WD IKEJA LAGOS") === null);
check("classify: dormancy", cls("DORMANCY FEE") === "account_reactivation");
check("classify: SMSALERT one-word", cls("SMSALERT TXN CHARGES") === "sms_alert");
check("classify: leading /charge| fee line", cls("/charge|FT/CIB/Goods/NEIGHBOURS NG TECH NIG LTD") === "eft");
check("classify: leading charge with GTL channel", cls("/charge|FT/GTL/LAMIDI RAS/LAMIDI RASHEED OYE") === "eft");
check("classify: fused /chargeFT variant", cls("/chargeFT/CIB/Comm Sept 14th to 27th/TITILOLA") === "eft");
check("classify: card issuance", cls("DEBIT CARD ISSUANCE FEE") === "card_issuance");
check("classify: non-clearing withdrawal slip", cls("NON CLEARING WITHDRAWAL SLIP 100 LEAVES") === "nonclearing_slip");
check("classify: credit card interest", cls("CREDIT CARD INTEREST CHARGE") === "credit_card_interest");
check("classify: premium minimum-balance forfeiture", cls("GOLD PREMIUM MINIMUM BALANCE FORFEITURE") === "premium_account_forfeiture");
check("classify: treasury bill processing", cls("TREASURY BILL PROCESSING FEE") === "treasury_bill_processing");

/* ---------------- engine: prohibited charges ---------------- */
var res = ENGINE.audit([T(0, D(2025, 5, 10), "COT CHARGE", 1200, 0)], CTX_CURRENT);
var f = findFor(res, 0);
check("COT is a violation", f.verdict === "violation" && f.excess === 1200);

res = ENGINE.audit([T(0, D(2025, 5, 10), "ACCOUNT CLOSURE FEE", 1000, 0)], CTX_CURRENT);
check("closure fee is a violation", findFor(res, 0).verdict === "violation");

/* ---------------- engine: card maintenance ---------------- */
res = ENGINE.audit([T(0, D(2025, 5, 10), "CARD MAINT FEE", 50, 0)], CTX_CURRENT);
check("card maint on CURRENT acct = violation", findFor(res, 0).verdict === "violation" && findFor(res, 0).excess === 50);

res = ENGINE.audit([T(0, D(2025, 5, 10), "CARD MAINT FEE", 53.75, 0)], CTX_SAVINGS);
check("card maint ₦53.75 on savings = compliant (VAT-inclusive)", findFor(res, 0).verdict === "compliant");

res = ENGINE.audit([T(0, D(2025, 5, 10), "CARD MAINT FEE", 100, 0)], CTX_SAVINGS);
f = findFor(res, 0);
check("card maint ₦100 on savings = violation", f.verdict === "violation" && Math.abs(f.excess - 46.25) < 0.02, "excess=" + f.excess);

res = ENGINE.audit([
  T(0, D(2025, 4, 5), "CARD MAINT FEE", 50, 0),
  T(1, D(2025, 6, 20), "CARD MAINT FEE", 50, 0)
], CTX_SAVINGS);
var dupAgg = res.aggregates.find(function (a) { return a.id.indexOf("cardq") === 0; });
check("same-quarter card fees without card and billing period evidence go to review", dupAgg && dupAgg.verdict === "review" && dupAgg.excess === 0);

res = ENGINE.audit([
  T(0, D(2025, 3, 5), "CARD MAINT FEE", 50, 0),
  T(1, D(2025, 4, 20), "CARD MAINT FEE", 50, 0)
], CTX_SAVINGS);
check("card maint in different quarters = no duplicate flag",
  !res.aggregates.some(function (a) { return a.id.indexOf("cardq") === 0 && a.verdict === "violation"; }));

/* ---------------- Two-year audit and billing ---------------- */
var price24 = require("../js/pricing.js");
check("24 months: full calendar period uses four blocks and one extra day is out of scope",
  !price24.exceedsStatementLimit("2024-01-01", "2025-12-31") &&
  price24.exceedsStatementLimit("2024-01-01", "2026-01-01") &&
  price24.quote({ holderType: "business", from: "2024-01-01", to: "2025-12-31" }).amount === 20000);
check("24 months: end-of-month and leap-day boundaries agree with block pricing",
  price24.blocksForPeriod("2024-02-29", "2026-02-28") === 4 &&
  !price24.exceedsStatementLimit("2024-02-29", "2026-02-28") &&
  price24.exceedsStatementLimit("2024-02-29", "2026-03-01"));
var longRows = [];
for (var mo = 0; mo < 24; mo++) {
  var y = 2024 + Math.floor(mo / 12), m = mo % 12 + 1;
  for (var slot = 0; slot < 90; slot++) {
    longRows.push(T(longRows.length, D(y, m, 2 + slot % 25), "POS PURCHASE VENDOR", 500, 0));
  }
  longRows.push(T(longRows.length, D(y, m, 27), "SMS ALERT CHARGE", 6, 0));
}
longRows.push(T(longRows.length, D(2025, 12, 29), "DEBIT CARD ISSUANCE FEE", 1500, 0));
for (var j = 0; j < 2; j++) {
  longRows.push(Object.assign(T(longRows.length, D(2025, 12, 30), "NIP TRANSFER CHARGE", 10, 0), { reference: "FEE123456" }));
}
var longAudit = ENGINE.audit(longRows, { accountType: "savings", holderType: "individual",
  statementFrom: D(2024, 1, 1), statementTo: D(2025, 12, 31) });
check("24 months: audit includes every row, the opening and closing months, and the last-month overcharge",
  longAudit.summary.txnCount === longRows.length && longAudit.summary.refundDue === 425 &&
  longAudit.summary.coveragePeriod.from.getTime() === D(2024, 1, 1).getTime() &&
  longAudit.summary.coveragePeriod.to.getTime() === D(2025, 12, 31).getTime());
check("24 months: recurring charges and same-reference duplicates are review evidence only",
  longAudit.aggregates.some(a => a.id.startsWith("recurring-") && a.txns.length === 24 && a.excess === 0) &&
  longAudit.aggregates.some(a => a.id.startsWith("repeat-ref-") && a.txns.length === 2 && a.excess === 0));

/* ---------------- Official CBN register and rule dates ---------------- */
check("CBN §10.2: 2026 draft does not change the approved transfer bands",
  [5000, 5000.01, 50000, 50000.01].map(x => RULES.eftFeeFor(x, D(2026, 6, 10))).join(",") === "10,25,25,50");
res = ENGINE.audit([
  T(0, D(2026, 6, 10), "NIP/TRF TO VENDOR LTD", 20000, 0),
  T(1, D(2026, 6, 10), "NIP TRANSFER CHARGE", 28, 0)
], CTX_SAVINGS);
check("CBN transfer cap works without a bank tariff", findFor(res, 1).verdict === "violation" &&
  findFor(res, 1).allowed === 26.88 && findFor(res, 1).citation.includes("§10.2"));
check("CBN draft compares the proposed interbank fee without changing the operative verdict",
  findFor(res, 1).draft.cap === 10 && findFor(res, 1).draft.clause === "7.2.1–7.2.2" &&
  REPORT.renderFindings(res, "all").includes("Above proposed cap") && res.summary.refundDue === 1.12);

var feeDay = D(2026, 6, 10);
var nextDay = D(2026, 6, 11);
var withRef = (t, reference) => Object.assign(t, { reference });
var transferRows = [
  withRef(T(0, feeDay, "NIP/TRF TO SMALL VENDOR", 4000, 0), "FT-111111"),
  withRef(T(1, feeDay, "NIP/TRF TO LARGE VENDOR", 100000, 0), "FT-222222"),
  withRef(T(2, nextDay, "NIP TRANSFER CHARGE", 25, 0), "ft-111111")
];
res = ENGINE.audit(transferRows, CTX_CURRENT);
check("transfer matching: shared reference finds the smaller next-day transfer among other transfers",
  findFor(res, 2).related.amount === 4000 && findFor(res, 2).allowed === 10.75 && findFor(res, 2).draft.cap === 0);
transferRows[2].date = feeDay;
transferRows[2].reference = "FT-333333";
res = ENGINE.audit(transferRows, CTX_CURRENT);
check("transfer matching: conflicting reference does not inherit an unrelated tier on a re-audit",
  findFor(res, 2).verdict === "review" && !findFor(res, 2).related && !findFor(res, 2).draft);

var reversible = [
  withRef(T(0, feeDay, "ACCOUNT CLOSURE FEE", 100, 0), "FEE-111111"),
  withRef(T(1, nextDay, "FEE REVERSAL", 0, 100), "FEE-111111")
];
res = ENGINE.audit(reversible, CTX_CURRENT);
check("reversals: a unique matching credit removes the estimated overcharge", res.summary.refundDue === 0 && findFor(res, 0).reversal.amount === 100);
reversible.push(withRef(T(2, nextDay, "ACCOUNT CLOSURE FEE", 100, 0), "FEE-111111"));
res = ENGINE.audit(reversible, CTX_CURRENT);
check("duplicates: adjacent-date repeated debit with one ambiguous reversal stays in review",
  res.summary.refundDue === 0 && findFor(res, 0).verdict === "review" && res.aggregates.some(a => a.kind === "possible_duplicate"));
var duplicateScore = REPORT.statementHealth(res, { duplicateRowsMerged: 10 }).categories.find(c => c.key === "duplicates");
var scanOnlyScore = REPORT.statementHealth({ findings: [], aggregates: [] }, { duplicateRowsMerged: 10 }).categories.find(c => c.key === "duplicates");
check("health: statement extraction cleanup does not inflate duplicate deduction risk", duplicateScore.score < 100 && scanOnlyScore.score === 100);

res = ENGINE.audit([T(0, D(2026, 5, 2), "CARD MAINT FEE", 53.75, 0)], CTX_SAVINGS);
check("CBN §10.4.2: the savings-card cap still applies after the draft date", findFor(res, 0).verdict === "compliant");
check("CBN draft proposes a zero naira card maintenance fee", findFor(res, 0).draft.cap === 0 && res.summary.refundDue === 0);
res = ENGINE.audit([T(0, D(2026, 6, 10), "DEBIT CARD ISSUANCE FEE", 1612.50, 0)], CTX_SAVINGS);
check("CBN §10.6: issuance above ₦1,000 plus VAT is flagged", findFor(res, 0).excess === 537.50);
check("CBN §3.1: verified CAMF remains ₦1 per mille", RULES.camf.perMilleFor(D(2026, 5, 1)) === 1);
res = ENGINE.audit([
  T(0, D(2026, 6, 1), "POS PURCHASE SHOPRITE", 60000, 0),
  T(1, D(2026, 6, 15), "NIP/TRF TO VENDOR LTD", 40000, 0),
  T(2, D(2026, 6, 30), "ACCOUNT MAINTENANCE FEE JUNE", 107.50, 0),
  T(3, D(2026, 6, 30), "POS PURCHASE FILLING STATION", 1, 0)
], CTX_CURRENT);
check("CBN CAMF: June 2026 is audited at the verified cap", res.aggregates.some(a => a.id === "camf-2026-06" && a.verdict === "compliant"));
check("CBN draft compares CAMF at ₦0.50 per mille for a complete June 2026", res.aggregates.some(a => a.id === "camf-2026-06" && a.draft.cap === 50));
res = ENGINE.audit([
  T(0, D(2025, 12, 31), "CASH DEPOSIT PROCESSING FEE", 100, 0),
  T(1, D(2026, 1, 1), "CASH DEPOSIT PROCESSING FEE", 100, 0),
  T(2, D(2026, 1, 1), "CASH HANDLING FEE", 100, 0),
  T(3, D(2026, 1, 2), "CASH WITHDRAWAL PROCESSING FEE", 100, 0)
], CTX_CURRENT);
check("CBN cash circular: deposit removal uses the effective date and requires a clear deposit narration",
  findFor(res, 0).verdict === "review" && findFor(res, 1).excess === 100 &&
  findFor(res, 1).citation.includes("FPRD/DIR/PUB/CIR/001/011") && findFor(res, 2).verdict === "review" &&
  findFor(res, 3).verdict === "review");
check("CBN report links to official publications", REPORT.reportMeta(res, CTX_CURRENT).includes(RULES.publications.guide2020.url));

// USSD session fees
res = ENGINE.audit([T(0, D(2025, 3, 10), "USSD SESSION CHARGE", 6.98, 0)], CTX_SAVINGS);
check("ussd: single session fee before EUB = compliant", findFor(res, 0).verdict === "compliant");
res = ENGINE.audit([T(0, D(2026, 6, 10), "USSD SESSION CHARGE", 6.98, 0)], CTX_SAVINGS);
check("ussd: session fee after EUB rollout = review (bank should not debit)", findFor(res, 0).verdict === "review");

/* ---------------- engine: CAMF ---------------- */
res = ENGINE.audit([T(0, D(2025, 5, 31), "ACCOUNT MAINTENANCE FEE", 200, 0)], CTX_SAVINGS);
check("CAMF on savings = violation, full refund", findFor(res, 0).verdict === "violation" && findFor(res, 0).excess === 200);

// full May 2025 coverage; turnover 100,000 -> cap ₦100 ex-VAT; charged ₦150 (no separate VAT -> ex-VAT 139.53)
res = ENGINE.audit([
  T(0, D(2025, 5, 1), "POS PURCHASE SHOPRITE", 60000, 0),
  T(1, D(2025, 5, 15), "NIP/TRF TO VENDOR LTD", 40000, 0),
  T(2, D(2025, 5, 31), "ACCOUNT MAINTENANCE FEE MAY", 150, 0),
  T(3, D(2025, 5, 31), "POS PURCHASE FILLING STATION", 1, 0)
], CTX_CURRENT);
var camfAgg = res.aggregates.find(function (a) { return a.id.indexOf("camf") === 0; });
check("CAMF recompute flags overcharge", camfAgg && camfAgg.verdict === "violation", camfAgg && camfAgg.detail);
check("CAMF overcharge amount ≈ ₦39.53", camfAgg && Math.abs(camfAgg.excess - 39.53) < 0.05, camfAgg && "excess=" + camfAgg.excess);

// compliant CAMF: turnover 100,001 -> cap 100; charged 100 ex-VAT equivalent 107.50 bundled
res = ENGINE.audit([
  T(0, D(2025, 5, 1), "POS PURCHASE SHOPRITE", 100001, 0),
  T(1, D(2025, 5, 31), "ACCOUNT MAINTENANCE FEE MAY", 107.5, 0)
], CTX_CURRENT);
camfAgg = res.aggregates.find(function (a) { return a.id.indexOf("camf") === 0; });
check("CAMF within cap = compliant", camfAgg && camfAgg.verdict === "compliant", camfAgg && camfAgg.detail);

// incomplete month -> advisory, never a verdict
res = ENGINE.audit([
  T(0, D(2025, 5, 10), "POS PURCHASE", 50000, 0),
  T(1, D(2025, 5, 31), "ACCOUNT MAINTENANCE FEE MAY", 500, 0)
], CTX_CURRENT);
camfAgg = res.aggregates.find(function (a) { return a.id.indexOf("camf") === 0; });
check("CAMF with partial month = advisory (no guessing)", camfAgg && camfAgg.verdict === "advisory");

res = ENGINE.audit([
  T(0, D(2025, 5, 1), "FT OWN ACCOUNT TRANSFER TO MY SAVINGS", 100000, 0),
  T(1, D(2025, 5, 15), "POS PURCHASE", 1, 0),
  T(2, D(2025, 5, 31), "ACCOUNT MAINTENANCE FEE MAY", 50, 0)
], CTX_CURRENT);
camfAgg = res.aggregates.find(function (a) { return a.id.indexOf("camf") === 0; });
check("CAMF excludes same-bank own-account transfers from debit turnover", camfAgg && camfAgg.verdict === "violation" && camfAgg.excess > 46, camfAgg && camfAgg.detail);

/* ---------------- engine: EFT fees ---------------- */
res = ENGINE.audit([
  T(0, D(2025, 5, 10), "NIP/TRF TO MAMA PUT KITCHEN", 3000, 0),
  T(1, D(2025, 5, 10), "NIP TRANSFER CHARGE", 26.88, 0)
], CTX_SAVINGS);
f = findFor(res, 1);
check("₦26.88 fee on ₦3,000 transfer = violation", f.verdict === "violation", f.verdict + " " + f.math);
check("EFT excess ≈ ₦16.13", Math.abs(f.excess - 16.13) < 0.02, "excess=" + f.excess);

res = ENGINE.audit([
  T(0, D(2025, 5, 10), "NIP/TRF TO VENDOR LTD", 30000, 0),
  T(1, D(2025, 5, 10), "NIP TRANSFER CHARGE", 26.88, 0)
], CTX_SAVINGS);
check("₦26.88 fee on ₦30,000 transfer = compliant", findFor(res, 1).verdict === "compliant");

res = ENGINE.audit([
  T(0, D(2025, 5, 10), "FT OWN ACCOUNT TRANSFER TO MY SAVINGS", 30000, 0),
  T(1, D(2025, 5, 10), "TRANSFER CHARGE", 25, 0)
], CTX_SAVINGS);
f = findFor(res, 1);
check("EFT: same-bank own-account transfer fee is refundable", f && f.verdict === "violation" && f.allowed === 0 && f.excess === 25, f && JSON.stringify(f));

res = ENGINE.audit([
  T(0, D(2025, 5, 10), "NIP/TRF TO DEEN SANWOOLA GTBANK OWN ACCOUNT", 30000, 0),
  T(1, D(2025, 5, 10), "NIP TRANSFER CHARGE", 26.88, 0)
], CTX_SAVINGS);
check("EFT: other-bank own-account transfer can still carry normal transfer fee", findFor(res, 1).verdict === "compliant", JSON.stringify(findFor(res, 1)));

res = ENGINE.audit([T(0, D(2025, 5, 10), "NIP TRANSFER CHARGE", 53.75, 0)], CTX_SAVINGS);
check("unlinked fee at absolute ceiling requires review", findFor(res, 0).verdict === "review");

res = ENGINE.audit([T(0, D(2025, 5, 10), "NIP TRANSFER CHARGE", 80, 0)], CTX_SAVINGS);
check("unlinked ₦80 transfer fee requires evidence before estimating a refund", findFor(res, 0).verdict === "review" && res.summary.refundDue === 0);

// Bank-aware overlay: a bank tariff cannot override a stricter CBN date-aware cap.
res = ENGINE.audit([
  T(0, D(2026, 6, 10), "NIP/TRF TO SMALL VENDOR", 3000, 0),
  T(1, D(2026, 6, 10), "NIP TRANSFER CHARGE", 10.75, 0)
], { accountType: "savings", holderType: "individual", bankId: "sterling" });
f = findFor(res, 1);
check("bank-aware: Sterling comparison agrees with the official small-transfer cap", f && f.verdict === "compliant" && f.bankProfile && f.bankProfile.id === "sterling", f && JSON.stringify({ verdict: f.verdict, allowed: f.allowed, reason: f.reason }));

res = ENGINE.audit([T(0, D(2025, 5, 10), "DEBIT CARD ISSUANCE FEE", 1200, 0)], { accountType: "savings", holderType: "individual", bankId: "stanbic" });
f = findFor(res, 0);
check("bank-aware: Stanbic lower published card issuance cap is enforced", f && f.verdict === "violation" && Math.abs(f.allowed - 1075) < 0.02 && f.bankProfile.id === "stanbic", f && JSON.stringify(f));

/* ---------------- engine: VAT pairing ---------------- */
res = ENGINE.audit([
  T(0, D(2025, 5, 10), "NIP/TRF TO VENDOR LTD", 30000, 0),
  T(1, D(2025, 5, 10), "NIP TRANSFER CHARGE", 25, 0),
  T(2, D(2025, 5, 10), "VAT ON NIP TRANSFER CHARGE", 1.88, 0)
], CTX_SAVINGS);
check("VAT at 7.5% of fee = compliant", findFor(res, 2).verdict === "compliant");
check("fee with separate VAT judged ex-VAT", findFor(res, 1).verdict === "compliant");

var smeTxns = [
  T(0, D(2025, 5, 1), "CUSTOMER PAYMENT", 0, 150000),
  T(1, D(2025, 5, 2), "NIP/TRF TO SUPPLIER", 80000, 0),
  T(2, D(2025, 5, 2), "NIP TRANSFER CHARGE", 80, 0),
  T(3, D(2025, 5, 3), "SMS ALERT CHARGE", 7.34, 0)
];
var smeAudit = ENGINE.audit(smeTxns.map(function (t, i) { return { index: i, date: t.date, narration: t.narration, debit: t.debit, credit: t.credit }; }), CTX_CURRENT);
var sme = REPORT.smeDashboard(smeTxns, smeAudit);
var smeHtml = REPORT.renderSmeDashboard(smeTxns, smeAudit);
check("SME dashboard calculates cashflow and charge leakage", sme.totalIn === 150000 && sme.totalOut === 80087.34 && sme.netCashflow === 69912.66 && sme.bankCharges === 87.34 && sme.refundDue > 0 && sme.reviewAmount > 0, JSON.stringify(sme));
check("SME dashboard renders owner/accountant summary", smeHtml.indexOf("SME finance dashboard") !== -1 && smeHtml.indexOf("Owner summary") !== -1 && smeHtml.indexOf("Accountant checks") !== -1);
var smeLockedHtml = REPORT.renderSmeDashboard(smeTxns, smeAudit, { premiumUnlocked: false });
var smeUnlockedHtml = REPORT.renderSmeDashboard(smeTxns, smeAudit, { premiumUnlocked: true });
var smeMonthly = REPORT.monthlySmeReport(smeTxns, smeAudit, CTX_CURRENT, { fileName: "demo.csv" });
var smeWhatsapp = REPORT.whatsappSmeSummary(smeTxns, smeAudit);
check("SME Premium locks report exports before access", smeLockedHtml.indexOf("PREMIUM") !== -1 && smeLockedHtml.indexOf("Unlock SME Premium") !== -1 && smeLockedHtml.indexOf('btn-sme-monthly-report\" type=\"button\" disabled') !== -1);
check("SME Premium unlock renders monthly report actions", smeUnlockedHtml.indexOf("Download monthly SME report") !== -1 && smeUnlockedHtml.indexOf("disabled") === -1);
check("SME Premium monthly report exports owner/accountant content", smeMonthly.indexOf("SME MONTHLY FINANCE REPORT — PREMIUM") !== -1 && smeMonthly.indexOf("OWNER DASHBOARD") !== -1 && smeMonthly.indexOf("ACCOUNTANT CHECKS") !== -1 && smeMonthly.indexOf("Refund/recovery due") !== -1);
check("SME Premium WhatsApp summary is concise", smeWhatsapp.indexOf("SME Finance Summary") === 0 && smeWhatsapp.indexOf("Net cashflow") !== -1 && smeWhatsapp.indexOf("Refund/recovery due") !== -1);
var reconTxns = [
  { index: 0, date: D(2025, 5, 1), narration: "CUSTOMER PAYMENT ACME", debit: 0, credit: 100000, balance: 120000 },
  { index: 1, date: D(2025, 5, 2), narration: "SUPPLIER PAYMENT VENDOR LTD", debit: 25000, credit: 0, balance: 95000 },
  { index: 2, date: D(2025, 5, 3), narration: "ATM WITHDRAWAL", debit: 10000, credit: 0, balance: 85000 },
  { index: 3, date: D(2025, 5, 4), narration: "NIP TRANSFER CHARGE", debit: 25, credit: 0, balance: 84975 }
];
var reconAudit = ENGINE.audit(reconTxns.map(function (t) { return { index: t.index, date: t.date, narration: t.narration, debit: t.debit, credit: t.credit, balance: t.balance }; }), CTX_CURRENT);
var recon = REPORT.smeReconciliation(reconTxns, reconAudit);
var reconHtml = REPORT.renderSmeReconciliation(reconTxns, reconAudit, { premiumUnlocked: true });
var reconReport = REPORT.monthlySmeReport(reconTxns, reconAudit, CTX_CURRENT, { fileName: "recon.csv" });
check("SME Phase 2 reconciliation matches opening to closing", recon.status === "reconciled" && recon.openingBalance === 20000 && recon.expectedClosing === 84975 && recon.closingBalance === 84975 && recon.variance === 0, JSON.stringify(recon));
check("SME Phase 2 reconciliation buckets movement", recon.buckets.income.amount === 100000 && recon.buckets.supplier.amount === 25000 && recon.buckets.cash.amount === 10000 && recon.buckets.charges.amount === 25, JSON.stringify(recon.buckets));
check("SME Phase 2 reconciliation renders premium panel", reconHtml.indexOf("Phase 2: SME reconciliation") !== -1 && reconHtml.indexOf("PREMIUM PHASE 2") !== -1 && reconHtml.indexOf("Customer/income credits") !== -1);
check("SME Premium monthly report includes Phase 2 reconciliation", reconReport.indexOf("PHASE 2 RECONCILIATION") !== -1 && reconReport.indexOf("Expected closing") !== -1 && reconReport.indexOf("Customer/income credits") !== -1);
var intel = REPORT.smeCashflowIntelligence(reconTxns, reconAudit);
var intelHtml = REPORT.renderSmeCashflowIntelligence(reconTxns, reconAudit, { premiumUnlocked: true });
var intelReport = REPORT.monthlySmeReport(reconTxns, reconAudit, CTX_CURRENT, { fileName: "intel.csv" });
check("SME Phase 3 cashflow intelligence scores and concentrations", intel.healthScore > 0 && intel.daysCovered === 4 && intel.avgDailyIn === 25000 && intel.avgDailyOut === 8756.25 && intel.netDaily === 16243.75 && intel.incomeConcentration === 100, JSON.stringify(intel));
check("SME Phase 3 cashflow intelligence identifies top parties", intel.topIncome[0].name.indexOf("ACME") !== -1 && intel.topExpenses[0].name.indexOf("SUPPLIER") !== -1 && intel.actions.length >= 1, JSON.stringify(intel));
check("SME Phase 3 renders premium owner playbook", intelHtml.indexOf("Phase 3: SME cashflow intelligence") !== -1 && intelHtml.indexOf("PREMIUM PHASE 3") !== -1 && intelHtml.indexOf("Owner action plan") !== -1);
check("SME Premium monthly report includes Phase 3 intelligence", intelReport.indexOf("PHASE 3 CASHFLOW INTELLIGENCE") !== -1 && intelReport.indexOf("Health score") !== -1 && intelReport.indexOf("Action plan") !== -1);
var funding = REPORT.smeFundingReadiness(reconTxns, reconAudit);
var fundingHtml = REPORT.renderSmeFundingReadiness(reconTxns, reconAudit, { premiumUnlocked: true });
var fundingReport = REPORT.monthlySmeReport(reconTxns, reconAudit, CTX_CURRENT, { fileName: "funding.csv" });
check("SME Phase 4 funding readiness computes facility capacity", funding.readinessScore > 0 && funding.monthlyTurnover === 750000 && funding.monthlyNetCashflow === 487312.5 && funding.maxMonthlyRepayment === 170559.38 && funding.suggestedFacilityHigh > 0, JSON.stringify(funding));
check("SME Phase 4 funding readiness flags concentration and documents", funding.riskFlags.indexOf("single customer/source concentration") !== -1 && funding.documentChecklist.indexOf("3-6 months bank statements") !== -1 && funding.lenderStory.length > 20, JSON.stringify(funding));
check("SME Phase 4 renders premium lender readiness", fundingHtml.indexOf("Phase 4: SME funding readiness") !== -1 && fundingHtml.indexOf("PREMIUM PHASE 4") !== -1 && fundingHtml.indexOf("Document checklist") !== -1);
check("SME Premium monthly report includes Phase 4 funding readiness", fundingReport.indexOf("PHASE 4 FUNDING READINESS") !== -1 && fundingReport.indexOf("Suggested working-capital facility range") !== -1 && fundingReport.indexOf("Lender story") !== -1);

res = ENGINE.audit([T(0, D(2025, 5, 10), "VAT CHARGE", 500, 0)], CTX_SAVINGS);
check("orphan VAT = review (no guessing)", findFor(res, 0).verdict === "review");

/* ---------------- engine: levy (EMTL / stamp duty) ---------------- */
res = ENGINE.audit([
  T(0, D(2025, 5, 10), "NIP/TRF FROM EMPLOYER LTD", 0, 250000),
  T(1, D(2025, 5, 10), "EMTL", 50, 0)
], CTX_SAVINGS);
check("matching EMTL rate is advisory until the linked transaction is confirmed", findFor(res, 1).verdict === "advisory");

res = ENGINE.audit([
  T(0, D(2025, 5, 10), "NIP/TRF FROM CLIENT A", 0, 20000),
  T(1, D(2025, 5, 10), "EMTL", 50, 0),
  T(2, D(2025, 5, 12), "EMTL", 50, 0),
  T(3, D(2025, 5, 20), "EMTL", 50, 0)
], CTX_SAVINGS);
var levyAgg = res.aggregates.find(function (a) { return a.id.indexOf("levy") === 0; });
check("levy count mismatch requires transaction evidence before claiming refund",
  levyAgg && levyAgg.verdict === "review" && levyAgg.excess === 0, levyAgg && levyAgg.detail);

res = ENGINE.audit([T(0, D(2025, 5, 10), "EMTL", 53.75, 0)], CTX_SAVINGS);
check("levy with VAT added = violation (no VAT on EMTL)", findFor(res, 0).verdict === "violation");

res = ENGINE.audit([
  T(0, D(2025, 5, 10), "NIP/TRF FROM EMPLOYER", 0, 500000),
  T(1, D(2025, 5, 10), "EMTL", 50, 0)
], { accountType: "savings", holderType: "individual", salaryAccount: true });
check("salary account alone does not prove the fee is exempt", findFor(res, 1).verdict === "review");

// 2026 regime: trigger is outgoing transfers
res = ENGINE.audit([
  T(0, D(2026, 2, 10), "NIP/TRF TO LANDLORD", 300000, 0),
  T(1, D(2026, 2, 10), "STAMP DUTY", 50, 0)
], CTX_SAVINGS);
check("generic 2026 stamp duty needs the specific transfer identified", findFor(res, 1).verdict === "review");

/* ---------------- engine: SMS ---------------- */
res = ENGINE.audit([T(0, D(2024, 6, 10), "SMS ALERT CHARGE", 4, 0)], CTX_SAVINGS);
check("₦4 SMS in 2024 requires cost evidence", findFor(res, 0).verdict === "advisory");
res = ENGINE.audit([T(0, D(2025, 5, 10), "SMS ALERT CHARGE", 6, 0)], CTX_SAVINGS);
check("₦6 SMS in 2025 requires cost evidence", findFor(res, 0).verdict === "advisory");
res = ENGINE.audit([T(0, D(2025, 5, 31), "SMS ALERT CHARGES APRIL", 168, 0)], CTX_SAVINGS);
check("₦168 bulk SMS (28×₦6) = advisory with count", findFor(res, 0).verdict === "advisory" && /28/.test(findFor(res, 0).reason));
res = ENGINE.audit([T(0, D(2025, 5, 31), "SMS ALERT CHARGE", 7.34, 0)], CTX_SAVINGS);
check("odd SMS amount = review", findFor(res, 0).verdict === "review");

/* ---------------- engine: ATM ---------------- */
// pre-2025: 5 withdrawals, 3 fees, full month -> only 2 chargeable -> 1 extra
res = ENGINE.audit([
  T(0, D(2024, 6, 1), "POS PURCHASE OPENER", 100, 0),
  T(1, D(2024, 6, 3), "ATM WD ZENITH IKEJA", 10000, 0),
  T(2, D(2024, 6, 3), "ATM WD FEE", 35, 0),
  T(3, D(2024, 6, 10), "ATM WD UBA SURULERE", 10000, 0),
  T(4, D(2024, 6, 10), "ATM WD FEE", 35, 0),
  T(5, D(2024, 6, 20), "ATM WD ACCESS YABA", 10000, 0),
  T(6, D(2024, 6, 20), "ATM WD FEE", 35, 0),
  T(7, D(2024, 6, 25), "ATM WD GTB VI", 5000, 0),
  T(8, D(2024, 6, 26), "ATM WD FCMB IKOYI", 5000, 0),
  T(9, D(2024, 6, 30), "POS PURCHASE CLOSER", 100, 0)
], CTX_SAVINGS);
var atmAgg = res.aggregates.find(function (a) { return a.id.indexOf("atm3") === 0; });
check("pre-2025 ATM monthly count needs review if the fee links are unknown",
  atmAgg && atmAgg.verdict === "review" && atmAgg.excess === 0, atmAgg && atmAgg.detail);

res = ENGINE.audit([T(0, D(2024, 6, 3), "ATM WD FEE DOMESTIC NOT-ON-US", 100, 0)], CTX_SAVINGS);
check("pre-2025 ATM fee above ₦35 = violation", findFor(res, 0).verdict === "violation");

// post-2025
res = ENGINE.audit([T(0, D(2025, 5, 3), "ATM WD FEE", 107.5, 0)], CTX_SAVINGS);
check("post-2025 ATM fee with no operator or location goes to review", findFor(res, 0).verdict === "review");
res = ENGINE.audit([T(0, D(2025, 5, 3), "ATM WD FEE", 700, 0)], CTX_SAVINGS);
check("post-2025 ₦700 unlinked = review (could be multi-block)", findFor(res, 0).verdict === "review");
res = ENGINE.audit([
  { ...T(0, D(2025, 5, 3), "ATM WD DOMESTIC", 40000, 0), reference: "ATM12345" },
  { ...T(1, D(2025, 5, 3), "ATM WD FEE NOT-ON-US", 215, 0), reference: "ATM12345" }
], CTX_SAVINGS);
check("referenced ₦40k ATM withdrawal uses two fee bands", findFor(res, 1).verdict === "advisory" && findFor(res, 1).allowed === 1290);
res = ENGINE.audit([
  { ...T(0, D(2025, 5, 3), "ATM WD DOMESTIC", 20000, 0), reference: "ATM23456" },
  { ...T(1, D(2025, 5, 3), "ATM WD FEE NOT-ON-US", 1500, 0), reference: "ATM23456" }
], CTX_SAVINGS);
f = findFor(res, 1);
check("post-2025 ₦1,500 on ₦20k withdrawal = violation", f.verdict === "violation" && Math.abs(f.excess - 855) < 0.02, f && "excess=" + f.excess);

check("ATM rate switches on the amendment date", RULES.atm.regime(D(2025, 2, 28)).notOnUsFee === 35 &&
  RULES.atm.regime(D(2025, 3, 1)).onSitePer20k === 100 &&
  RULES.atm.regime(D(2019, 12, 31)) === null);
res = ENGINE.audit([T(0, D(2025, 3, 1), "INTERNATIONAL ATM WD FEE", 1500, 0)], CTX_SAVINGS);
check("international ATM fees do not use a domestic ceiling", findFor(res, 0).verdict === "review");
res = ENGINE.audit([T(0, D(2026, 3, 13), "ATM WD FEE DOMESTIC OWN BANK", 100, 0)], CTX_SAVINGS);
check("2026 ATM guidance sends a rate conflict to review", findFor(res, 0).verdict === "review" &&
  findFor(res, 0).citation.includes("PSP/DIR/PUB/CIR/001/003"));
res = ENGINE.audit([T(0, D(2025, 3, 1), "BULK PAYMENT CHARGE", 56, 0)], CTX_CURRENT);
check("per-beneficiary fees need a count before an excess is flagged", findFor(res, 0)?.verdict === "review");

/* ------- customer payments with "commission/charge" wording ------- */
// real case: account holder pays commissions to agents; narrations contain
// fee words. The bank's actual fee (26.88) mirrors the parent's narration.
res = ENGINE.audit([
  T(0, D(2025, 3, 12), "/charge|FT/CIB/COMMISSION For kiosk space /YEMI FATIMAH OSH", 26.88, 0),
  T(1, D(2025, 3, 12), "FT/CIB/COMMISSION For kiosk space /YEMI FATIMAH OSHIMODI", 13000, 0)
], CTX_CURRENT);
check("twin: customer payment auto-cleared, no violation",
  res.summary.refundDue === 0 && !res.findings.some(function (x) { return x.txnIndex === 1; }),
  "refund=" + res.summary.refundDue + " findings=" + JSON.stringify(res.findings.map(function (x) { return [x.txnIndex, x.verdict]; })));
f = findFor(res, 0);
check("twin: the 26.88 fee line itself is compliant (tier of ₦13,000 parent)", f && f.verdict === "compliant", f && f.verdict + " " + f.math);

// fee line AFTER the parent works the same
res = ENGINE.audit([
  T(0, D(2025, 3, 12), "FT/CIB/COMMISSION For kiosk space /YEMI FATIMAH OSHIMODI", 13000, 0),
  T(1, D(2025, 3, 12), "/charge|FT/CIB/COMMISSION For kiosk space /YEMI FATIMAH OSH", 26.88, 0)
], CTX_CURRENT);
check("twin: order-independent (fee after parent)",
  res.summary.refundDue === 0 && findFor(res, 1) && findFor(res, 1).verdict === "compliant");

// a lone large "commission" debit -> review, never a violation
res = ENGINE.audit([T(0, D(2025, 3, 12), "FT/UTO/COMMISSION PAYMENT TO AGENTS MARCH", 50000, 0)], CTX_CURRENT);
f = findFor(res, 0);
check("suspect: lone large commission debit = review, not violation",
  f && f.verdict === "review" && res.summary.refundDue === 0, f && f.verdict);

// a real fee overcharge with a mirrored parent is still caught exactly
res = ENGINE.audit([
  T(0, D(2025, 3, 12), "FT/CIB/For kiosk space /YEMI FATIMAH OSHIMODI", 3000, 0),
  T(1, D(2025, 3, 12), "/charge|FT/CIB/For kiosk space /YEMI FATIMAH OSH", 80, 0)
], CTX_CURRENT);
f = findFor(res, 1);
check("twin: ₦80 fee on mirrored ₦3,000 parent = violation at the ₦10 tier",
  f && f.verdict === "violation" && Math.abs(f.excess - 69.25) < 0.02, f && f.verdict + " excess=" + f.excess);

// genuine standard fees are untouched by the refinement
res = ENGINE.audit([
  T(0, D(2025, 5, 10), "NIP/TRF TO MAMA ADE FOODS", 3000, 0),
  T(1, D(2025, 5, 10), "NIP TRANSFER CHARGE", 26.88, 0)
], CTX_SAVINGS);
check("twin: standard fee-tier violations still caught", findFor(res, 1).verdict === "violation");

/* ---------------- engine: honest defaults ---------------- */
res = ENGINE.audit([T(0, D(2025, 5, 10), "XYZ SERVICE CHARGE", 5000, 0)], CTX_SAVINGS);
check("unknown charge = review, never guessed", findFor(res, 0).verdict === "review");

res = ENGINE.audit([T(0, D(2019, 5, 10), "NIP TRANSFER CHARGE", 52.5, 0)], CTX_SAVINGS);
check("pre-2020 txn = review (outside rule coverage)", findFor(res, 0).verdict === "review");

/* ---------------- engine: overrides ---------------- */
res = ENGINE.audit([T(0, D(2025, 5, 10), "MYSTERY DEBIT 001", 75, 0)],
  { accountType: "savings", holderType: "individual", overrides: { 0: "cot" } });
check("manual reclassification works", findFor(res, 0) && findFor(res, 0).verdict === "violation");

res = ENGINE.audit([T(0, D(2025, 5, 10), "XYZ SERVICE CHARGE", 75, 0)],
  { accountType: "savings", holderType: "individual", overrides: { 0: "ignore" } });
check("manual 'not a charge' works", res.findings.length === 0);

/* ---------------- uploaded CBN guide: additional charge caps ---------------- */
res = ENGINE.audit([T(0, D(2025, 5, 10), "CHEQUE BOOK 50 LEAVES", 1612.50, 0)], CTX_CURRENT);
check("CBN guide: cheque book fee requires evidence of actual cost", findFor(res, 0).verdict === "advisory");
res = ENGINE.audit([T(0, D(2025, 5, 10), "CHEQUE BOOK 50 LEAVES", 2000, 0)], CTX_CURRENT);
check("CBN guide: cheque book fee requires evidence of actual cost", findFor(res, 0).verdict === "advisory");
res = ENGINE.audit([T(0, D(2025, 5, 10), "NON CLEARING WITHDRAWAL SLIP 100 LEAVES", 3150, 0)], CTX_CURRENT);
check("CBN guide: non-clearing slip requires manual review", findFor(res, 0).verdict === "review");
res = ENGINE.audit([T(0, D(2025, 5, 10), "BANK DRAFT FEE", 322.50, 0)], CTX_CURRENT);
check("CBN guide: current-account customer draft cap ₦300+VAT compliant", findFor(res, 0).verdict === "compliant");
res = ENGINE.audit([T(0, D(2025, 5, 10), "BANK DRAFT FEE", 600, 0)], CTX_CURRENT);
check("CBN guide: current-account customer draft over cap violation", findFor(res, 0).verdict === "violation");
res = ENGINE.audit([T(0, D(2025, 5, 10), "CREDIT CARD INTEREST CHARGE", 2500, 0)], CTX_CURRENT);
check("CBN guide: credit-card interest recognized as advisory", findFor(res, 0).verdict === "advisory");
res = ENGINE.audit([T(0, D(2025, 5, 10), "TREASURY BILL PROCESSING FEE", 150, 0)], CTX_CURRENT);
check("CBN guide: treasury bill processing recognized as advisory", findFor(res, 0).verdict === "advisory");

/* ---------------- integrity check ---------------- */
var good = [
  T(0, D(2025, 5, 1), "OPENING", 0, 1000, 1000),
  T(1, D(2025, 5, 2), "POS PURCHASE", 200, 0, 800),
  T(2, D(2025, 5, 3), "NIP/TRF FROM A", 0, 500, 1300)
];
var ic = PARSER.integrityCheck(good);
check("integrity: clean statement scores 100%", ic.ratio === 1);
var bad = [
  T(0, D(2025, 5, 1), "OPENING", 0, 1000, 1000),
  T(1, D(2025, 5, 2), "POS PURCHASE", 200, 0, 999),
  T(2, D(2025, 5, 3), "NIP/TRF FROM A", 0, 500, 123)
];
check("integrity: bad mapping detected", PARSER.integrityCheck(bad).ratio === 0);

var gapTxns = [
  T(0, D(2025, 5, 1), "FIRST", 0, 1000, 1000),
  T(1, D(2025, 5, 2), "GAP AFTER THIS", 100, 0, 800),
  T(2, D(2025, 5, 3), "CHAIN RESUMES", 50, 0, 750)
];
gapTxns[0].sourceRow = 20; gapTxns[0].sourcePage = 3;
gapTxns[1].sourceRow = 21; gapTxns[1].sourcePage = 4;
gapTxns[2].sourceRow = 22; gapTxns[2].sourcePage = 4;
var gapRec = PARSER.reconcileWithMeta(gapTxns, { totalDebit: 50, totalCredit: 1000, debitCount: 1, creditCount: 1 });
var located = PARSER.locateDifferences(gapTxns, [{ row: 23, page: 4, issue: "Unreadable amount", data: "" }], gapRec);
check("difference locator: balance break identifies page boundary and missing net debit", located.balanceGaps.length === 1 && located.balanceGaps[0].pageBoundary && located.balanceGaps[0].neededSide === "debit" && located.balanceGaps[0].netAmount === 100 && located.balanceGaps[0].before.page === 3 && located.balanceGaps[0].after.page === 4, JSON.stringify(located));
check("difference locator: resumed balance chain is marked as a focused candidate", located.balanceGaps[0].nextRowsContinue === true);
check("difference locator: excluded row retains its PDF page", located.excludedRows[0].page === 4 && located.excludedRows[0].row === 23);
check("difference locator: checksum says whether parsed or statement side is higher", located.summaryDifferences.some(function (item) { return item.label === "Total debits" && item.higherSide === "parsed" && item.difference === 100; }));
var correlatedGapTxns = [
  T(0, D(2025, 5, 1), "FIRST", 0, 1000, 1000),
  T(1, D(2025, 5, 2), "OVERSTATED DEBIT", 100, 0, 1000),
  T(2, D(2025, 5, 3), "CHAIN RESUMES", 50, 0, 950)
];
var correlatedRec = PARSER.reconcileWithMeta(correlatedGapTxns, { totalDebit: 50, totalCredit: 1000 });
var correlated = PARSER.locateDifferences(correlatedGapTxns, [], correlatedRec);
check("difference locator: matching balance gap and summary delta identifies the stronger side", correlated.balanceGaps[0].neededSide === "credit" && correlated.balanceGaps[0].summaryMatch && /extra or misread debit/.test(correlated.balanceGaps[0].summaryMatch.interpretation), JSON.stringify(correlated));
check("difference locator: clean input reports no differences", PARSER.locateDifferences(good, [], null).hasDifferences === false);

/* ---------------- summary totals ---------------- */
res = ENGINE.audit([
  T(0, D(2025, 5, 10), "COT CHARGE", 1000, 0),
  T(1, D(2025, 5, 11), "SMS ALERT CHARGE", 6, 0)
], CTX_CURRENT);
check("summary refund equals violation excess", res.summary.refundDue === 1000);
check("summary counts", res.summary.counts.violation === 1 && res.summary.counts.advisory === 1);

/* ---------------- hero section, metadata mining & checksum ---------------- */
var heroRows = [
  ["ZENITH BANK PLC", "", "", "", "", "", ""],
  ["STATEMENT OF ACCOUNT", "", "", "", "", "", ""],
  ["Account Name:", "ADEWALE MUSA", "", "", "", "", ""],
  ["Account No:", "1234567890", "Account Type:", "SAVINGS ACCOUNT", "", "", ""],
  ["Statement Period:", "01/05/2025 - 31/05/2025", "", "", "", "", ""],
  ["Opening Balance:", "100,000.00", "Closing Balance:", "99,894.00", "", "", ""],
  ["Total Debit:", "106.00", "Total Credit:", "0.00", "", "", ""],
  ["Date", "Reference", "Value Date", "Debit", "Credit", "Balance", "Remarks"],
  ["05/05/2025", "REF001", "05/05/2025", "100.00", "", "99,900.00", "ATM WD FEE"],
  ["31/05/2025", "REF002", "31/05/2025", "6.00", "", "99,894.00", "SMS ALERT CHARGE"]
];
var hdet = PARSER.detectColumns(heroRows);
check("hero: header row found below the hero section", hdet && hdet.headerRow === 7, hdet && "row=" + hdet.headerRow);
check("hero: all 7 roles mapped in the bank's arrangement",
  hdet && hdet.map.date === 0 && hdet.map.reference === 1 && hdet.map.valueDate === 2 &&
  hdet.map.debit === 3 && hdet.map.credit === 4 && hdet.map.balance === 5 && hdet.map.narration === 6);

var hmeta = PARSER.extractStatementMeta(heroRows, hdet.headerRow);
check("hero: opening balance mined", hmeta && hmeta.openingBalance === 100000);
check("hero: closing balance mined", hmeta && hmeta.closingBalance === 99894);
check("hero: totals mined", hmeta && hmeta.totalDebit === 106 && hmeta.totalCredit === 0);
check("hero: account number mined", hmeta && hmeta.accountNumber === "1234567890");
check("hero: account name mined", hmeta && hmeta.accountName === "ADEWALE MUSA");
check("hero: account type detected as savings", hmeta && hmeta.accountType === "savings");
check("hero: statement period mined", hmeta && hmeta.periodFrom && hmeta.periodFrom.getDate() === 1 &&
  hmeta.periodFrom.getMonth() === 4 && hmeta.periodTo.getDate() === 31);

var globusLikeRows = [
  ["Summary Statement for,", "2025-01-01 to 2025-12-31", "Account Number", "1000000000"],
  ["SAMPLE BUSINESS LIMITED", "Opening Balance"],
  ["Account Name"],
  ["LIMITED"],
  ["Total Withdrawals", "46,440,475.54"],
  ["Total Lodgement", "46,465,685.38"],
  ["Closing Balance", "25,209.84"],
  ["Post Date", "Value Date", "Description", "Debit", "Credit", "Balance"],
  ["1 01/1/2025", "01/1/2025", "Opening Balance", "--", "0.00", "0.00"],
  ["2 16-01-2025", "16-01-2025", "Opening credit", "--", "50,000.00", "50,000.00"]
];
var globusLikeDet = PARSER.detectColumns(globusLikeRows);
var globusLikeMeta = PARSER.extractStatementMeta(globusLikeRows, globusLikeDet.headerRow);
check("meta/globus: opening label beside statement date range does not steal date fragments as balance", globusLikeMeta && globusLikeMeta.openingBalance === null && globusLikeMeta.closingBalance === 25209.84 && globusLikeMeta.totalDebit === 46440475.54 && globusLikeMeta.totalCredit === 46465685.38, JSON.stringify(globusLikeMeta));

var hbuilt = PARSER.buildTransactions(heroRows, hdet.headerRow, hdet.map);
check("hero: txns built with reference merged into narration", hbuilt.txns.length === 2 && /REF001/.test(hbuilt.txns[0].narration));

var hrec = PARSER.reconcileWithMeta(hbuilt.txns, hmeta);
check("hero: checksum passes on a complete parse", hrec && hrec.allOk,
  hrec && hrec.checks.filter(function (c) { return !c.ok; }).map(function (c) { return c.label + ": " + c.detail; }).join("; "));
var hrec2 = PARSER.reconcileWithMeta(hbuilt.txns.slice(0, 1), hmeta);
check("hero: checksum catches a missing row", hrec2 && hrec2.anyFail);

var stackedSummaryRows = [
  ["Account Statement"],
  ["Total Credit", "Total Debit"],
  ["Account Number", "691,100.98", "533,530.15"],
  ["Credit Count", "Debit Count"],
  ["Account Type", "2", "2"],
  ["Opening Balance", "Closing Balance"],
  ["₦ 124.05", "₦ 157,694.98"],
  ["Date", "Reference Number", "Transaction Details", "Credit( ₦ )", "Debit( ₦ )", "Balance( ₦ )"],
  ["01-Apr- 2026", "S84515082", "WTax.Pd", "", "0.10", "124.05"],
  ["01-Apr- 2026", "S84515082", "Int.Pd", "0.98", "", "125.03"],
  ["30-Apr- 2026", "S30127267", "Wallet credit", "691,100.00", "", "691,225.03"],
  ["30-Apr- 2026", "S30127268", "Wallet debit", "", "533,530.05", "157,694.98"]
];
var stackedDet = PARSER.detectColumns(stackedSummaryRows);
var stackedMeta = PARSER.extractStatementMeta(stackedSummaryRows, stackedDet.headerRow);
check("meta: stacked PalmPay-style totals ignore leading value-row labels", stackedMeta && stackedMeta.totalCredit === 691100.98 && stackedMeta.totalDebit === 533530.15 && stackedMeta.creditCount === 2 && stackedMeta.debitCount === 2, JSON.stringify(stackedMeta));
var stackedBuilt = PARSER.buildTransactions(stackedSummaryRows, stackedDet.headerRow, stackedDet.map);
var stackedRec = PARSER.reconcileWithMeta(stackedBuilt.txns, stackedMeta);
check("meta: stacked PalmPay-style boundary mismatch is classified separately", stackedRec && stackedRec.summaryBoundaryOnly === true, JSON.stringify(stackedRec));

var premiumRows = [
  ["Transaction Details", "Account Details"],
  ["Total Credit : 10,000.00", "Customer Name : SAMPLE CUSTOMER"],
  ["Total Debit :", "87,000.00", "Acccount Number : 0111603118"],
  ["Closing Balance : 4.70", "Acccount Type : I"],
  ["Account Statement Generated from Wednesday, April 1, 2026 to Thursday, April 30, 2026"],
  ["TRANSACTION REFERENCE"],
  ["DATE", "TRANSACTION DETAILS", "VALUE DATE", "DEBIT ()", "CREDIT ()", "BALANCE ()"],
  ["01-Apr-26 89", "Transfer out", "01-Apr-26", "10,000.00", "", "67,004.70"],
  ["10-Apr-26 20", "Transfer in", "11-Apr-26", "", "10,000.00", "77,004.70"]
];
var premiumDet = PARSER.detectColumns(premiumRows);
var premiumBuilt = PARSER.buildTransactions(premiumRows, premiumDet.headerRow, premiumDet.map);
var premiumMeta = PARSER.extractStatementMeta(premiumRows, premiumDet.headerRow);
check("premium: trailing reference date fragment stays in 2026", premiumBuilt.txns.length === 2 && premiumBuilt.txns[0].date.getFullYear() === 2026 && premiumBuilt.txns[0].date.getMonth() === 3, JSON.stringify(premiumBuilt.txns));
check("premium: misspelled Acccount Number and long-form period mined", premiumMeta && premiumMeta.accountNumber === "0111603118" && premiumMeta.periodFrom && premiumMeta.periodFrom.getDate() === 1 && premiumMeta.periodTo && premiumMeta.periodTo.getDate() === 30, JSON.stringify(premiumMeta));

var kudaRows = [
  ["Opening Balance", "Closing Balance"],
  ["LAGOS"],
  ["₦1,000.00"],
  ["₦900.00"],
  ["Summary"],
  ["Money In", "Money Out"],
  ["₦0.00", "₦100.00"],
  ["Date/Time", "Money In", "Money Out", "Description", "Balance"],
  ["01/01/26", "", "outward", "stamp duty on electronic", ""],
  ["10:00:00", "", "₦50.00 transfer", "funds transfer - 2003845475", "₦950.00"],
  ["01/01/26 10:01:00", "", "outward ₦50.00 transfer", "stamp duty on electronic funds transfer - 2003845475", "₦900.00"]
];
var kudaDet = PARSER.detectColumns(kudaRows);
var kudaBuilt = PARSER.buildTransactions(kudaRows, kudaDet.headerRow, kudaDet.map);
var kudaMeta = PARSER.extractStatementMeta(kudaRows, kudaDet.headerRow);
var kudaRec = PARSER.reconcileWithMeta(kudaBuilt.txns, kudaMeta);
check("kuda: mixed naira amount cells and split date/time rows parse", kudaBuilt.txns.length === 2 && kudaBuilt.problems.length === 0 && kudaBuilt.txns[0].debit === 50 && kudaBuilt.txns[0].date.getFullYear() === 2026, JSON.stringify(kudaBuilt));
check("kuda: summary Money In/Out and split balances reconcile", kudaMeta && kudaMeta.openingBalance === 1000 && kudaMeta.closingBalance === 900 && kudaMeta.totalDebit === 100 && kudaRec && kudaRec.allOk, JSON.stringify({ meta: kudaMeta, rec: kudaRec }));

var hres = ENGINE.audit(hbuilt.txns.map(function (t, i) {
  return { index: i, date: t.date, narration: t.narration, debit: t.debit, credit: t.credit };
}), CTX_SAVINGS);
check("hero: ATM fee still classified with merged reference", hres.findings.some(function (x) { return x.type === "atm_fee"; }));

// completely different labels, different order
var alt = PARSER.detectColumns([
  ["Money In", "Money Out", "Txn Date", "Running Balance", "Remarks"],
  ["", "500.00", "10/05/2025", "1,000.00", "POS PURCHASE"]
]);
check("hero: alternative labels in any order", alt && alt.map.credit === 0 && alt.map.debit === 1 &&
  alt.map.date === 2 && alt.map.balance === 3 && alt.map.narration === 4);

// the statement's declared period widens month coverage for cross-checks
res = ENGINE.audit([
  T(0, D(2025, 5, 10), "POS PURCHASE", 50000, 0),
  T(1, D(2025, 5, 20), "ACCOUNT MAINTENANCE FEE MAY", 500, 0)
], { accountType: "current", holderType: "individual", statementFrom: D(2025, 5, 1), statementTo: D(2025, 5, 31) });
camfAgg = res.aggregates.find(function (a) { return a.id.indexOf("camf") === 0; });
check("hero period: CAMF cross-check runs on a hero-covered month", camfAgg && camfAgg.verdict === "violation", camfAgg && camfAgg.verdict);

/* quorum rule: ≥5 recognised labels in one row = the transaction header */
var quorumRows = [
  ["ACME BANK PLC", "", "", "", "", ""],
  ["Account Statement for CHIOMA OBI", "", "", "", "", ""],
  // header uses an unknown word for the narration column — quorum still catches it
  ["Posted Date", "Reference", "Story", "Credit", "Debit", "Balance"],
  ["05/05/2025", "REF77", "ATM WD FEE", "", "100.00", "9,900.00"]
];
var qdet = PARSER.detectColumns(quorumRows);
check("quorum: header found via 5-label rule despite unknown narration label",
  qdet && qdet.headerRow === 2, qdet && "row=" + qdet.headerRow);
check("quorum: found header marked incomplete (narration unassigned)",
  qdet && qdet.complete === false && qdet.map.narration === undefined);
check("quorum: 'Posted Date' recognised as the date column", qdet && qdet.map.date === 0);
check("quorum: labels counted", qdet && qdet.labels >= 5);

// the user's exact field list, all in one row
var userList = PARSER.detectColumns([
  ["Value Date", "Reference", "Remarks", "Credit", "Debit", "Balance", "Posted Date", "Description", "Trans Date"],
  ["05/05/2025", "R1", "SMS ALERT CHARGE", "", "6.00", "994.00", "05/05/2025", "alert", "05/05/2025"]
]);
check("quorum: full field list maps completely", userList && userList.complete === true &&
  userList.map.valueDate === 0 && userList.map.reference === 1 && userList.map.narration === 2 &&
  userList.map.credit === 3 && userList.map.debit === 4 && userList.map.balance === 5);

// a transaction row can never reach the quorum
var dataRowOnly = PARSER.detectColumns([
  ["Bank of Test", "", "", "", ""],
  ["05/05/2025", "REF001", "POS PURCHASE MALL", "DR", "500.00"]
]);
check("quorum: transaction rows never qualify as headers", dataRowOnly === null);

// user manually picks the header row -> roles re-derived for that exact row
var atDet = PARSER.detectColumnsAt(heroRows, 7);
check("hero: detectColumnsAt re-derives roles for a user-picked row",
  atDet && atDet.headerRow === 7 && atDet.map.date === 0 && atDet.map.debit === 3 && atDet.map.narration === 6);
check("hero: detectColumnsAt on a hero row yields no usable mapping",
  PARSER.detectColumnsAt(heroRows, 2).map.date === undefined);
check("hero: detectColumnsAt out of range is null", PARSER.detectColumnsAt(heroRows, 99) === null);

// B/F opening row in the table itself
var bfRows = [
  ["Date", "Narration", "Debit", "Credit", "Balance"],
  ["01/05/2025", "BALANCE B/F", "", "", "5,000.00"],
  ["02/05/2025", "POS PURCHASE", "1,000.00", "", "4,000.00"]
];
var bfDet = PARSER.detectColumns(bfRows);
var bfBuilt = PARSER.buildTransactions(bfRows, bfDet.headerRow, bfDet.map);
check("hero: 'Balance B/F' table row captured as opening balance", bfBuilt.openingBalance === 5000 && bfBuilt.txns.length === 1);

/* ---------------- PDF header-anchored column extraction ---------------- */
function pit(x, w, str, y) { return { x: x, w: w, y: y, str: str }; }
var PDF = PARSER.pdfInternals;

var sterlingPage = [
  { y: 760, items: [pit(45, 90, "101,912.69", 760)] },
  { y: 746, items: [pit(45, 100, "Opening balance:", 746), pit(310, 105, "Total Credit (0):", 746), pit(420, 45, "0.00", 746), pit(470, 25, "NGN", 746)] },
  { y: 732, items: [pit(45, 90, "101,712.69", 732)] },
  { y: 718, items: [pit(45, 100, "Closing balance:", 718)] },
  { y: 704, items: [pit(310, 95, "Total Debit (1):", 704), pit(410, 55, "200.00", 704), pit(470, 25, "NGN", 704)] },
  { y: 664, items: [pit(155, 105, "Reference/Session", 664), pit(401, 20, "Money", 664), pit(441, 20, "Money", 664)] },
  { y: 658, items: [pit(45, 50, "Trans Date", 658), pit(100, 52, "Value Date", 658), pit(234, 40, "Channel", 658), pit(274, 52, "Narration", 658), pit(480, 46, "Balance", 658)] },
  { y: 652, items: [pit(155, 14, "ID", 652), pit(401, 12, "In", 652), pit(441, 18, "Out", 652)] },
  { y: 632, items: [pit(45, 60, "01/May/2026", 632), pit(100, 60, "04/May/2026", 632), pit(156, 70, "2886931494/0000012", 632), pit(235, 8, "-", 632), pit(274, 130, "Airtime purchase", 632), pit(432, 8, "-", 632), pit(444, 36, "200.00", 632), pit(500, 54, "101,712.69", 632)] }
];
var sterlingRows = PDF.assemble([sterlingPage]);
var sterlingDet = PARSER.detectColumns(sterlingRows);
var sterlingBuilt = sterlingDet && PARSER.buildTransactions(sterlingRows, sterlingDet.headerRow, sterlingDet.map);
var sterlingMeta = sterlingDet && PARSER.extractStatementMeta(sterlingRows, sterlingDet.headerRow);
var sterlingRec = sterlingBuilt && PARSER.reconcileWithMeta(sterlingBuilt.txns, sterlingMeta);
check("pdf/sterling: three-line Reference/Session Money In/Out header maps combined narration and leaves Reference blank", sterlingDet && sterlingDet.map.date === 0 && sterlingDet.map.valueDate === 1 && sterlingDet.map.narration === 2 && sterlingDet.map.reference === undefined && sterlingDet.map.credit === 3 && sterlingDet.map.debit === 4 && sterlingDet.map.balance === 5 && sterlingRows[sterlingDet.headerRow][2] === "Reference / Session Channel Narration", JSON.stringify(sterlingRows[sterlingDet && sterlingDet.headerRow]));
check("pdf/sterling: slash month dates and merged narration/reference parse", sterlingBuilt && sterlingBuilt.txns.length === 1 && sterlingBuilt.txns[0].date.getMonth() === 4 && sterlingBuilt.txns[0].debit === 200 && /Airtime purchase/.test(sterlingBuilt.txns[0].narration), JSON.stringify(sterlingBuilt && sterlingBuilt.problems));
check("pdf/sterling: above-label opening and counted totals reconcile", sterlingRec && sterlingRec.allOk, sterlingRec && JSON.stringify(sterlingRec.checks));

var zenithPage = [
  { y: 596, items: [pit(52, 24, "DATE", 596), pit(111, 70, "DESCRIPTION", 596), pit(265, 30, "DEBIT", 596), pit(339, 34, "CREDIT", 596), pit(413, 54, "VALUE DATE", 596), pit(473, 45, "BALANCE", 596)] },
  { y: 586, items: [pit(111, 80, "Opening Balance", 586), pit(321, 25, "0.00", 586), pit(396, 25, "0.00", 586), pit(508, 55, "1,000.00", 586)] },
  { y: 576, items: [pit(52, 55, "11/01/2026", 576), pit(111, 80, "FGN STAMP DUTY", 576), pit(318, 35, "50.00", 576), pit(396, 72, "0.00 11/01/2026", 576), pit(508, 55, "950.00", 576)] },
  { y: 566, items: [pit(52, 55, "12/01/2026", 566), pit(111, 85, "TRANSFER INFLOW", 566), pit(321, 25, "0.00", 566), pit(374, 88, "200.00 12/01/2026", 566), pit(508, 55, "1,150.00", 566)] },
  { y: 556, items: [pit(234, 40, "TOTALS", 556), pit(292, 45, "-50.00", 556), pit(365, 55, "1,200.00", 556)] },
  { y: 546, items: [pit(147, 130, "TOTAL (CLEARED + UNCLEARED)", 546), pit(292, 45, "-50.00", 546), pit(365, 55, "1,200.00", 546), pit(516, 55, "1,150.00", 546)] }
];
var zenithRows = PDF.assemble([zenithPage]);
var zenithDet = PARSER.detectColumns(zenithRows);
var zenithBuilt = zenithDet && PARSER.buildTransactions(zenithRows, zenithDet.headerRow, zenithDet.map);
var zenithMeta = zenithDet && PARSER.extractStatementMeta(zenithRows, zenithDet.headerRow);
var zenithRec = zenithBuilt && PARSER.reconcileWithMeta(zenithBuilt.txns, zenithMeta);
check("pdf/zenith: compact Debit/Credit header with fused value-date cells is normalized", zenithRows[zenithDet.headerRow + 2][2] === "50.00" && zenithRows[zenithDet.headerRow + 2][3] === "0.00" && zenithRows[zenithDet.headerRow + 3][2] === "0.00" && zenithRows[zenithDet.headerRow + 3][3] === "200.00", JSON.stringify(zenithRows));
check("pdf/zenith: transactions parse without balance-proven side repairs", zenithBuilt && zenithBuilt.txns.length === 2 && zenithBuilt.moneySideRepairs === 0 && zenithBuilt.txns[0].debit === 50 && zenithBuilt.txns[1].credit === 200, JSON.stringify(zenithBuilt));
check("pdf/zenith: opening and totals metadata reconcile with credit total including opening balance", zenithMeta && zenithMeta.openingBalance === 1000 && zenithMeta.totalDebit === 50 && zenithMeta.totalCredit === 200 && zenithRec && zenithRec.allOk, JSON.stringify({ meta: zenithMeta, rec: zenithRec }));

var polarisPage = [
  { y: 510, items: [pit(45, 75, "O p e n i n g B a l a n c e :", 510), pit(45, 75, "O p e n i n g B a l a n c e :", 510), pit(150, 34, "100.00", 510), pit(150, 34, "100.00", 510)] },
  { y: 496, items: [pit(45, 70, "C l o s i n g B a l a n c e :", 496), pit(45, 70, "C l o s i n g B a l a n c e :", 496), pit(150, 34, "140.00", 496), pit(150, 34, "140.00", 496)] },
  { y: 482, items: [pit(45, 55, "T o t a l C r e d i t :", 482), pit(45, 55, "T o t a l C r e d i t :", 482), pit(150, 28, "50.00", 482), pit(150, 28, "50.00", 482)] },
  { y: 468, items: [pit(45, 50, "T o t a l D e b i t :", 468), pit(45, 50, "T o t a l D e b i t :", 468), pit(150, 28, "10.00", 468), pit(150, 28, "10.00", 468)] },
  { y: 428, items: [pit(54, 32, "T r a n s .", 428), pit(54, 32, "T r a n s .", 428), pit(381, 57, "W i t h d r a w a l", 428), pit(381, 57, "W i t h d r a w a l", 428), pit(446, 40, "D e p o s i t", 428), pit(446, 40, "D e p o s i t", 428)] },
  { y: 422, items: [pit(112, 65, "R e f . N u m b e r", 422), pit(112, 65, "R e f . N u m b e r", 422), pit(214, 101, "T r a n s a c t i o n D e t a i l s", 422), pit(215, 101, "T r a n s a c t i o n D e t a i l s", 422), pit(506, 38, "B a l a n c e", 422), pit(506, 38, "B a l a n c e", 422)] },
  { y: 416, items: [pit(54, 22, "D a t e", 416), pit(54, 22, "D a t e", 416), pit(381, 21, "(D R )", 416), pit(381, 21, "(D R )", 416), pit(446, 20, "(C R )", 416), pit(446, 20, "(C R )", 416)] },
  { y: 398, items: [pit(214, 90, "M OBBN KG : TEST", 398)] },
  { y: 386, items: [pit(54, 45, "4/14/2026", 386), pit(112, 40, "REF001", 386), pit(214, 80, "TRANSFER OUT", 386), pit(381, 25, "-10.00", 386), pit(506, 28, "90.00", 386)] },
  { y: 368, items: [pit(54, 45, "4/15/2026", 368), pit(112, 40, "REF002", 368), pit(214, 70, "TRANSFER IN", 368), pit(446, 25, "50.00", 368), pit(506, 30, "140.00", 368)] }
];
var polarisRows = PDF.assemble([polarisPage]);
var polarisDet = PARSER.detectColumns(polarisRows);
var polarisBuilt = polarisDet && PARSER.buildTransactions(polarisRows, polarisDet.headerRow, polarisDet.map);
var polarisMeta = polarisDet && PARSER.extractStatementMeta(polarisRows, polarisDet.headerRow);
var polarisRec = polarisBuilt && PARSER.reconcileWithMeta(polarisBuilt.txns, polarisMeta);
check("pdf/polaris: spaced duplicate header labels are detected", polarisDet && polarisDet.map.date === 0 && polarisDet.map.reference === 1 && polarisDet.map.narration === 2 && polarisDet.map.debit === 3 && polarisDet.map.credit === 4 && polarisDet.map.balance === 5, JSON.stringify(polarisRows[polarisDet && polarisDet.headerRow]));
check("pdf/polaris: M/d/yyyy rows parse and compact spaced summary reconciles", polarisBuilt && polarisBuilt.txns.length === 2 && polarisBuilt.problems.length === 0 && polarisMeta && polarisMeta.openingBalance === 100 && polarisMeta.totalCredit === 50 && polarisRec && polarisRec.allOk, JSON.stringify({ built: polarisBuilt, meta: polarisMeta, rec: polarisRec }));

var gtCorpHeaderPage = [
  { y: 600, items: [pit(383, 34, "Remarks", 600), pit(401, 80, "OPENING CREDIT", 600)] },
  { y: 504, items: [pit(383, 72, "Originating Branch", 504), pit(401, 70, "001 BRANCH", 504)] },
  { y: 422, items: [pit(383, 31, "Balance", 422), pit(401, 35, "1,100.00", 422)] },
  { y: 342, items: [pit(383, 28, "Credits", 342), pit(401, 35, "100.00", 342)] },
  { y: 262, items: [pit(383, 24, "Debits", 262)] },
  { y: 182, items: [pit(383, 39, "Reference", 182), pit(401, 45, "REF001", 182)] },
  { y: 118, items: [pit(383, 43, "Value. Date", 118), pit(401, 52, "01-Jan-2025", 118)] },
  { y: 54, items: [pit(383, 44, "Trans. Date", 54), pit(401, 52, "01-Jan-2025", 54)] }
];
var gtCorpContinuationPage = [
  { y: 600, items: [pit(52, 90, "TRANSFER OUT", 600), pit(94, 85, "TRANSFER IN", 600)] },
  { y: 504, items: [pit(52, 70, "001 BRANCH", 504), pit(94, 70, "001 BRANCH", 504)] },
  { y: 422, items: [pit(52, 35, "900.00", 422), pit(94, 35, "950.00", 422)] },
  { y: 342, items: [pit(94, 30, "50.00", 342)] },
  { y: 262, items: [pit(52, 30, "200.00", 262)] },
  { y: 182, items: [pit(52, 45, "REF002", 182), pit(94, 45, "REF003", 182)] },
  { y: 118, items: [pit(52, 52, "02-Jan-2025", 118), pit(94, 52, "03-Jan-2025", 118)] },
  { y: 54, items: [pit(52, 52, "02-Jan-2025", 54), pit(94, 52, "03-Jan-2025", 54)] }
];
var gtCorpRows = PDF.assemble([gtCorpHeaderPage, gtCorpContinuationPage]);
var gtCorpDet = PARSER.detectColumns(gtCorpRows);
var gtCorpBuilt = gtCorpDet && PARSER.buildTransactions(gtCorpRows, gtCorpDet.headerRow, gtCorpDet.map);
var gtCorpIntegrity = gtCorpBuilt && PARSER.integrityCheck(gtCorpBuilt.txns);
check("pdf/gtbank-corporate: transposed statement headers are reconstructed", gtCorpDet && gtCorpDet.map.date === 0 && gtCorpDet.map.valueDate === 1 && gtCorpDet.map.reference === 2 && gtCorpDet.map.debit === 3 && gtCorpDet.map.credit === 4 && gtCorpDet.map.balance === 5 && gtCorpDet.map.narration === 7, JSON.stringify(gtCorpRows));
check("pdf/gtbank-corporate: continuation pages without header labels parse", gtCorpBuilt && gtCorpBuilt.txns.length === 3 && gtCorpBuilt.problems.length === 0 && gtCorpIntegrity && gtCorpIntegrity.ratio === 1, JSON.stringify({ built: gtCorpBuilt, integrity: gtCorpIntegrity }));

// page modeled on a real statement: two-line header ("Trans"/"Date",
// "Value"/"Date"), an EMPTY Debit cell, and Remarks wrapping to a 2nd line
var pdfPage = [
  { y: 760, items: [pit(40, 120, "FIDELITY BANK PLC", 760)] },
  { y: 740, items: [pit(40, 110, "Opening Balance:", 740), pit(170, 60, "42,019.90", 740)] },
  { y: 700, items: [pit(40, 28, "Trans", 700), pit(150, 55, "Reference", 700), pit(300, 30, "Value", 700), pit(380, 28, "Debit", 700), pit(470, 32, "Credit", 700), pit(560, 42, "Balance", 700), pit(650, 45, "Remarks", 700)] },
  { y: 686, items: [pit(40, 25, "Date", 686), pit(300, 25, "Date", 686)] },
  { y: 660, items: [pit(40, 55, "02-Jan-2026", 660), pit(150, 120, "'00000726010211384170NIP", 660), pit(300, 55, "02-Jan-2026", 660), pit(455, 55, "725,000.00", 660), pit(545, 57, "767,019.90", 660), pit(650, 130, "TRANSFER BETWEEN CUSTOMERS", 660)] },
  { y: 646, items: [pit(650, 110, "COB TRF FROM GHANAMANT", 646)] },
  { y: 620, items: [pit(40, 55, "03-Jan-2026", 620), pit(150, 45, "REF9921", 620), pit(300, 55, "03-Jan-2026", 620), pit(370, 50, "50.00", 620), pit(548, 55, "766,969.90", 620), pit(650, 70, "STAMP DUTY", 620)] }
];
var prows = PDF.assemble([pdfPage]);
check("pdf: hero line kept above the table", prows[0][0] === "FIDELITY BANK PLC");
check("pdf: two-line header merged ('Trans'+'Date')",
  prows[2] && prows[2][0] === "Trans Date" && prows[2][2] === "Value Date" && prows[2][6] === "Remarks",
  JSON.stringify(prows[2]));
var dataRow = prows[3];
check("pdf: empty Debit stays empty — credit lands under Credit",
  dataRow && dataRow[3] === "" && dataRow[4] === "725,000.00", JSON.stringify(dataRow));
check("pdf: balance and remarks in their own columns",
  dataRow && dataRow[5] === "767,019.90" && /TRANSFER BETWEEN/.test(dataRow[6]));
check("pdf: wrapped remarks merged into the same logical row",
  dataRow && /TRANSFER BETWEEN CUSTOMERS COB TRF FROM GHANAMANT/.test(dataRow[6]), dataRow && dataRow[6]);
check("pdf: debit row keeps 50.00 under Debit", prows[4] && prows[4][3] === "50.00" && prows[4][4] === "");

// the assembled rows flow through the normal pipeline end-to-end
var pdet = PARSER.detectColumns(prows);
check("pdf: detectColumns finds the merged header", pdet && prows[pdet.headerRow][0] === "Trans Date");
var pbuilt = PARSER.buildTransactions(prows, pdet.headerRow, pdet.map);
check("pdf: 2 txns built; credit txn correct", pbuilt.txns.length === 2 &&
  pbuilt.txns[0].credit === 725000 && pbuilt.txns[0].debit === 0);
check("pdf: continuation merged into narration", /COB TRF FROM GHANAMANT/.test(pbuilt.txns[0].narration));
check("pdf: stamp duty row parsed as debit", pbuilt.txns[1].debit === 50 && /STAMP DUTY/.test(pbuilt.txns[1].narration));
var pmeta = PARSER.extractStatementMeta(prows, pdet.headerRow);
check("pdf: hero opening balance mined", pmeta && pmeta.openingBalance === 42019.9);

// repeated header on page 2 refreshes anchors but is not duplicated
var page2 = [
  { y: 700, items: pdfPage[2].items }, { y: 686, items: pdfPage[3].items },
  { y: 660, items: [pit(40, 55, "04-Jan-2026", 660), pit(150, 45, "REF9930", 660), pit(300, 55, "04-Jan-2026", 660), pit(370, 50, "53.75", 660), pit(548, 55, "766,916.15", 660), pit(650, 95, "NIP TRANSFER CHARGE", 660)] }
];
var prows2 = PDF.assemble([pdfPage, page2]);
check("pdf: page-2 header not duplicated as data",
  prows2.filter(function (r) { return r[0] === "Trans Date"; }).length === 1);
check("pdf: page-2 data row still column-aligned",
  prows2[prows2.length - 1][3] === "53.75" && /NIP TRANSFER/.test(prows2[prows2.length - 1][6]));

/* -------- wrapped dates, date-once-per-day rows, footer totals -------- */
var wrapPage = [
  { y: 760, items: [pit(40, 120, "FIDELITY BANK PLC", 760)] },
  { y: 700, items: [pit(40, 28, "Trans", 700), pit(150, 55, "Reference", 700), pit(300, 30, "Value", 700), pit(380, 28, "Debit", 700), pit(470, 32, "Credit", 700), pit(560, 42, "Balance", 700), pit(650, 45, "Remarks", 700)] },
  { y: 686, items: [pit(40, 25, "Date", 686), pit(300, 25, "Date", 686)] },
  // the date itself wraps to a second line ("02-Jan-" / "2026"), remarks wrap over 3 lines
  { y: 660, items: [pit(40, 40, "02-Jan-", 660), pit(150, 120, "'00000726010211384170NIP", 660), pit(300, 40, "02-Jan-", 660), pit(455, 55, "725,000.00", 660), pit(545, 57, "767,019.90", 660), pit(650, 100, "TRANSFER BETWEEN", 660)] },
  { y: 648, items: [pit(40, 28, "2026", 648), pit(300, 28, "2026", 648), pit(650, 80, "CUSTOMERS", 648)] },
  { y: 636, items: [pit(650, 120, "COB TRF FROM GHANAMANT", 636)] },
  // a row whose date is omitted (printed once per day): must inherit 02-Jan
  { y: 610, items: [pit(380, 40, "50.00", 610), pit(548, 57, "766,969.90", 610), pit(650, 70, "STAMP DUTY", 610)] },
  // footer totals must NOT become transactions
  { y: 580, items: [pit(40, 80, "Total Debit:", 580), pit(380, 50, "50.00", 580), pit(470, 80, "Total Credit:", 580), pit(560, 70, "725,000.00", 580)] }
];
var wrows = PDF.assemble([wrapPage]);
var wdet = PARSER.detectColumns(wrows);
check("wrap: header still detected", wdet && wrows[wdet.headerRow][0] === "Trans Date");
var wbuilt = PARSER.buildTransactions(wrows, wdet.headerRow, wdet.map);
check("wrap: both transactions read", wbuilt.txns.length === 2,
  "got " + wbuilt.txns.length + " txns: " + JSON.stringify(wbuilt.txns.map(function (t) { return t.narration.slice(0, 30); })));
check("wrap: two-line date parsed as 02 Jan 2026",
  wbuilt.txns[0] && wbuilt.txns[0].date.getFullYear() === 2026 && wbuilt.txns[0].date.getMonth() === 0 && wbuilt.txns[0].date.getDate() === 2);
check("wrap: credit in the right column despite empty debit",
  wbuilt.txns[0] && wbuilt.txns[0].credit === 725000 && wbuilt.txns[0].debit === 0);
check("wrap: three remark lines merged",
  wbuilt.txns[0] && /TRANSFER BETWEEN CUSTOMERS COB TRF FROM GHANAMANT/.test(wbuilt.txns[0].narration));
check("wrap: dateless amount row inherits the day's date",
  wbuilt.txns[1] && wbuilt.txns[1].date.getDate() === 2 && wbuilt.txns[1].debit === 50 && /STAMP DUTY/.test(wbuilt.txns[1].narration));
check("wrap: footer totals row not audited as a transaction",
  !wbuilt.txns.some(function (t) { return /TOTAL/i.test(t.narration); }));
check("wrap: no rows reported as problems", wbuilt.problems.length === 0, JSON.stringify(wbuilt.problems));
var wmeta = PARSER.extractStatementMeta(wrows, wdet.headerRow);
check("wrap: footer totals still mined for the checksum", wmeta && wmeta.totalDebit === 50 && wmeta.totalCredit === 725000);
var wrec = PARSER.reconcileWithMeta(wbuilt.txns, wmeta);
check("wrap: checksum reconciles", wrec && wrec.allOk,
  wrec && wrec.checks.filter(function (c) { return !c.ok; }).map(function (c) { return c.label; }).join(", "));

/* ---- wide description column: trailing words must not spill into Debit ---- */
// modeled on a real corporate statement (S/n | Post Date | Value Date |
// Description | Debit | Credit | Balance) where long wrapped descriptions
// run far right toward the Debit label, and empty amounts are "--"
var widePage = [
  { y: 700, items: [pit(41, 12, "S/n", 700), pit(110, 45, "Post Date", 700), pit(224, 50, "Value Date", 700), pit(338, 55, "Description", 700), pit(757, 25, "Debit", 700), pit(871, 28, "Credit", 700), pit(985, 38, "Balance", 700)] },
  // single-line row, "--" debit
  { y: 660, items: [pit(46, 6, "2", 660), pit(111, 48, "16-01-2025", 660), pit(225, 48, "16-01-2025", 660), pit(339, 160, "MOB/UTO/NEIGHBOURS_NG_/loan/28", 660), pit(758, 10, "--", 660), pit(872, 42, "50,000.00", 660), pit(986, 42, "50,000.00", 660)] },
  // wrapped row: desc line 1 ends with a word deep into the page ("MARIAM"
  // at x≈560, past the label midpoint) + centred main line + desc line 2
  { y: 620, items: [pit(339, 195, "FT/OPAY/MARIAM ADEOLA W/Transfer from", 620), pit(540, 38, "MARIAM", 620)] },
  { y: 610, items: [pit(46, 6, "7", 610), pit(111, 48, "20-01-2025", 610), pit(225, 48, "18-01-2025", 610), pit(758, 10, "--", 610), pit(872, 38, "7,800.00", 610), pit(986, 42, "79,500.00", 610)] },
  { y: 600, items: [pit(339, 22, "ADE", 600)] },
  // straggler word even further right (x=580, center beyond old midpoint)
  { y: 560, items: [pit(339, 180, "FT/OPAY/RIHATOP BUSINES/Transfer from", 560), pit(580, 55, "RIHATOP BU", 560)] },
  { y: 550, items: [pit(46, 6, "9", 550), pit(111, 48, "20-01-2025", 550), pit(225, 48, "18-01-2025", 550), pit(758, 10, "--", 550), pit(872, 38, "9,550.00", 550), pit(986, 42, "95,550.00", 550)] }
];
var wirows = PDF.assemble([widePage]);
var widet = PARSER.detectColumns(wirows);
var wibuilt = PARSER.buildTransactions(wirows, widet.headerRow, widet.map);
check("wide: all 3 rows read, none excluded", wibuilt.txns.length === 3 && wibuilt.problems.length === 0,
  "txns=" + wibuilt.txns.length + " problems=" + JSON.stringify(wibuilt.problems));
check("wide: '--' debit reads as zero", wibuilt.txns[0].debit === 0 && wibuilt.txns[0].credit === 50000);
check("wide: trailing word stays in narration, amount intact",
  wibuilt.txns[1] && /MARIAM\b.*ADE/.test(wibuilt.txns[1].narration) && wibuilt.txns[1].credit === 7800 && wibuilt.txns[1].debit === 0,
  wibuilt.txns[1] && wibuilt.txns[1].narration + " | dr=" + wibuilt.txns[1].debit);
check("wide: far-right straggler still narration",
  wibuilt.txns[2] && /RIHATOP BU/.test(wibuilt.txns[2].narration) && wibuilt.txns[2].credit === 9550,
  wibuilt.txns[2] && wibuilt.txns[2].narration);

/* ---- vertically-centred rows (Fidelity-style) with hyphen-less dates ---- */
// each transaction is a tall block: remarks start at the top, the date and
// amounts sit on MIDDLE lines, and the PDF font drops the hyphen glyphs so
// dates read "02Jan" / "2026". Rows are separated by larger vertical gaps.
var centeredPage = [
  { y: 760, items: [pit(40, 120, "FIDELITY BANK PLC", 760)] },
  { y: 700, items: [pit(40, 28, "Trans", 700), pit(150, 55, "Reference", 700), pit(300, 30, "Value", 700), pit(380, 28, "Debit", 700), pit(470, 32, "Credit", 700), pit(560, 42, "Balance", 700), pit(650, 45, "Remarks", 700)] },
  { y: 686, items: [pit(40, 25, "Date", 686), pit(300, 25, "Date", 686)] },
  // txn 1 — a 4-line centred block
  { y: 660, items: [pit(650, 100, "TRANSFER BETWEEN", 660)] },
  { y: 648, items: [pit(40, 28, "02Jan", 648), pit(150, 120, "'00000726010211384170NIP", 648), pit(300, 28, "02Jan", 648), pit(650, 80, "CUSTOMERS", 648)] },
  { y: 636, items: [pit(455, 55, "725,000.00", 636), pit(545, 57, "767,019.90", 636), pit(650, 60, "COB TRF", 636)] },
  { y: 624, items: [pit(40, 28, "2026", 624), pit(300, 28, "2026", 624), pit(650, 110, "FROM GHANAMANT", 624)] },
  // txn 2 — a 3-line centred block after a BIGGER gap
  { y: 598, items: [pit(40, 28, "03Jan", 598), pit(650, 50, "STAMP", 598)] },
  { y: 586, items: [pit(380, 40, "50.00", 586), pit(548, 57, "766,969.90", 586), pit(650, 40, "DUTY", 586)] },
  { y: 574, items: [pit(40, 28, "2026", 574)] }
];
var crows = PDF.assemble([centeredPage]);
var cdet = PARSER.detectColumns(crows);
var cbuilt = PARSER.buildTransactions(crows, cdet.headerRow, cdet.map);
check("centred: exactly 2 transactions read", cbuilt.txns.length === 2,
  "got " + cbuilt.txns.length + ": " + JSON.stringify(crows.slice(cdet.headerRow + 1)));
check("centred: hyphen-less wrapped date parsed (02Jan/2026)",
  cbuilt.txns[0] && cbuilt.txns[0].date.getDate() === 2 && cbuilt.txns[0].date.getMonth() === 0 && cbuilt.txns[0].date.getFullYear() === 2026);
check("centred: credit on the middle line lands in its row",
  cbuilt.txns[0] && cbuilt.txns[0].credit === 725000 && cbuilt.txns[0].debit === 0);
check("centred: top remarks line stays with ITS OWN transaction (no off-by-one)",
  cbuilt.txns[0] && /^TRANSFER BETWEEN CUSTOMERS COB TRF FROM GHANAMANT/.test(cbuilt.txns[0].narration), cbuilt.txns[0] && cbuilt.txns[0].narration);
check("centred: second block parsed (03 Jan, ₦50 debit)",
  cbuilt.txns[1] && cbuilt.txns[1].date.getDate() === 3 && cbuilt.txns[1].debit === 50 && /STAMP DUTY/.test(cbuilt.txns[1].narration));
check("centred: no rows lost as problems", cbuilt.problems.length === 0, JSON.stringify(cbuilt.problems));

// date formats seen on Nigerian statements
check("date: wrapped dd-MMM- yyyy", PARSER.parseDate("02-Jan- 2026") && PARSER.parseDate("02-Jan- 2026").getDate() === 2);
check("date: time with AM/PM stripped", PARSER.parseDate("02-Jan-2026 06:45:51 PM") !== null);
check("date: dotted time stripped", PARSER.parseDate("02/01/2026 06.45.51") !== null);
check("date: spaced slashes rejoined", PARSER.parseDate("02/ 01/2026") !== null);
var hyphenless = PARSER.parseDate("02Jan 2026");
check("date: hyphen-less '02Jan 2026'", hyphenless && hyphenless.getDate() === 2 && hyphenless.getMonth() === 0 && hyphenless.getFullYear() === 2026);
check("date: compact '02Jan2026'", PARSER.parseDate("02Jan2026") !== null);
check("date: '15Sep 25' two-digit year", PARSER.parseDate("15Sep 25") !== null && PARSER.parseDate("15Sep 25").getFullYear() === 2025);
check("date: plain text still rejected", PARSER.parseDate("Total Debit") === null);

/* -------- dual-date statements: Value Date as fallback -------- */
var dualRows = [
  ["Trans Date", "Value Date", "Narration", "Debit", "Credit", "Balance"],
  ["16/01/2025", "16/01/2025", "POS PURCHASE A", "1,000.00", "", "9,000.00"],
  ["**INVALID**", "17/01/2025", "POS PURCHASE B", "500.00", "", "8,500.00"],   // junk trans date -> value date used
  ["18-Jan-2025 REF9912", "", "POS PURCHASE C", "300.00", "", "8,200.00"],     // noisy cell -> date token salvaged
  ["junk", "junk", "POS PURCHASE D", "200.00", "", "8,000.00"]                 // both unreadable -> excluded, reported
];
var ddet = PARSER.detectColumns(dualRows);
check("dual-date: both date columns detected", ddet && ddet.map.date === 0 && ddet.map.valueDate === 1);
var dbuilt = PARSER.buildTransactions(dualRows, ddet.headerRow, ddet.map);
check("dual-date: 3 of 4 rows readable", dbuilt.txns.length === 3, "got " + dbuilt.txns.length);
check("dual-date: junk trans date falls back to value date",
  dbuilt.txns[1] && dbuilt.txns[1].date.getDate() === 17 && dbuilt.txns[1].debit === 500);
check("dual-date: date token salvaged from noisy cell",
  dbuilt.txns[2] && dbuilt.txns[2].date.getDate() === 18 && dbuilt.txns[2].date.getMonth() === 0);
check("dual-date: row with no readable date is excluded AND reported",
  dbuilt.problems.length === 1 && /POS PURCHASE D/.test(dbuilt.problems[0].data));
check("dual-date: balance chain intact for readable rows",
  PARSER.integrityCheck(dbuilt.txns).matched === 2);
check("dual-date: token salvage never invents dates", PARSER.parseDate("REF 4TH FLOOR 123") === null);

/* ------- page-break duplicates, date fragments, count checksums ------- */
// banks' PDF generators re-render a row that straddles a page boundary,
// sometimes fusing the page footer into the narration and splitting the date
var dupRows = [
  ["Date", "Reference", "Value Date", "Debit", "Credit", "Balance", "Remarks"],
  ["02Jan 2026", "'REF1", "02Jan 2026", "", "725,000.00", "767,019.90", "TRANSFER IN"],
  // partial render at page bottom (footer fused in) + full re-render on next page
  ["06Jan 2026", "'REF2", "06Jan 2026", "1,500,000.00", "", "2,050,607.73", "GTWORLD FROM Page: 5 of 26 SANWOOLA TO"],
  ["06Jan 2026", "'REF2", "06Jan 2026", "1,500,000.00", "", "2,050,607.73", "GTWORLD FROM SANWOOLA DEEN O. TO BABARINDE SAMSON OLADELE"],
  // date split at a page break: year-only tail with amounts
  ["2026", "'GTW", "2026", "1.88", "", "2,050,605.85", "VAT CHARGES"],
  // day-month head missing its year
  ["07-Jan-", "'GTW", "07-Jan-", "25.00", "", "2,050,580.85", "Commission on NIP Transfer CHARGES"]
];
var ddet = PARSER.detectColumns(dupRows);
var dbuilt = PARSER.buildTransactions(dupRows, ddet.headerRow, ddet.map);
check("dedupe: page-break duplicate removed", dbuilt.txns.length === 4 && dbuilt.duplicates === 1,
  "txns=" + dbuilt.txns.length + " dups=" + dbuilt.duplicates);
check("dedupe: cleaner (longer) narration kept and footer stripped",
  /BABARINDE/.test(dbuilt.txns[1].narration) && !/Page: 5 of 26/.test(dbuilt.txns[1].narration),
  dbuilt.txns[1].narration);
check("dedupe: year-tail fragment recovered with previous row's date",
  dbuilt.txns[2].date.getDate() === 6 && dbuilt.txns[2].debit === 1.88);
check("dedupe: day-month head completed with previous row's year",
  dbuilt.txns[3].date.getDate() === 7 && dbuilt.txns[3].date.getFullYear() === 2026 && dbuilt.txns[3].debit === 25);
check("dedupe: no rows excluded", dbuilt.problems.length === 0, JSON.stringify(dbuilt.problems));

// GROUP re-render: a Commission+VAT pair duplicated together (copies are
// NOT adjacent) and re-rendered in SWAPPED order — both provable by chain
var groupRows = [
  ["Date", "Narration", "Debit", "Credit", "Balance"],
  ["02/01/2026", "POS PURCHASE OPENER", "100.00", "", "405,895.52"],
  // true order: Comm(25) then VAT(1.88) — page prints VAT first…
  ["02/01/2026", "VAT CHARGES", "1.88", "", "405,868.64"],
  ["02/01/2026", "Commission on NIP Transfer CHARGES", "25.00", "", "405,870.52"],
  // …then re-renders the SAME pair on the next page
  ["02/01/2026", "Commission on NIP Transfer CHARGES", "25.00", "", "405,870.52"],
  ["02/01/2026", "VAT CHARGES", "1.88", "", "405,868.64"],
  ["02/01/2026", "POS PURCHASE CLOSER", "868.64", "", "405,000.00"]
];
var gDet = PARSER.detectColumns(groupRows);
var gBuilt = PARSER.buildTransactions(groupRows, gDet.headerRow, gDet.map);
check("chain-repair: group duplicates removed and order fixed",
  gBuilt.txns.length === 4, "txns=" + gBuilt.txns.length + " " + JSON.stringify(gBuilt.txns.map(function(t){ return [t.debit, t.balance]; })));
var gIc = PARSER.integrityCheck(gBuilt.txns);
check("chain-repair: balance chain fully reconciles after repair", gIc.ratio === 1,
  "ratio=" + gIc.ratio + " " + JSON.stringify(gBuilt.txns.map(function(t){ return [t.debit, t.balance]; })));
check("chain-repair: repaired rows in true order (25 before 1.88)",
  gBuilt.txns[1].debit === 25 && gBuilt.txns[2].debit === 1.88);

// a legitimate buy-refund-buy pattern (same amounts, same balance twice)
// keeps the chain intact and must NOT be touched
var legitRows = [
  ["Date", "Narration", "Debit", "Credit", "Balance"],
  ["02/01/2026", "POS PURCHASE STORE A", "100.00", "", "900.00"],
  ["02/01/2026", "REFUND STORE A", "", "100.00", "1,000.00"],
  ["02/01/2026", "POS PURCHASE STORE A", "100.00", "", "900.00"]
];
var lDet = PARSER.detectColumns(legitRows);
var lBuilt = PARSER.buildTransactions(legitRows, lDet.headerRow, lDet.map);
check("chain-repair: legitimate repeat purchases untouched", lBuilt.txns.length === 3 && lBuilt.duplicates === 0);

// OPay/OWealth pattern: the payment is PRINTED before the funding row that
// arithmetically precedes it — forward swap must fix it without deleting
var opayRows = [
  ["Trans. Time", "Value Date", "Description", "Debit", "Credit", "Balance After"],
  ["02 Jun 2026 10:58:25", "02 Jun 2026", "Transfer from AINA | Providus", "--", "10,000.00", "10,000.00"],
  ["02 Jun 2026 10:59:26", "02 Jun 2026", "Auto-save to OWealth Balance", "10,000.00", "--", "0.00"],
  // printed: payment first (bal 0), then the OWealth withdrawal that funded it
  ["02 Jun 2026 10:59:30", "02 Jun 2026", "Transfer to GEORGE NZE | OPay | 8068319140", "3,700.00", "--", "0.00"],
  ["02 Jun 2026 10:59:30", "02 Jun 2026", "OWealth Withdrawal(Transaction Payment)", "--", "3,700.00", "3,700.00"],
  // a second swapped pair right behind the first
  ["02 Jun 2026 14:23:52", "02 Jun 2026", "Transfer to LUKMON GANIYU | OPay | 8096379115", "5,000.00", "--", "0.00"],
  ["02 Jun 2026 14:23:52", "02 Jun 2026", "OWealth Withdrawal(Transaction Payment)", "--", "5,000.00", "5,000.00"]
];
var oDet = PARSER.detectColumns(opayRows);
check("opay: 'Trans. Time' maps as the date column, Value Date separate",
  oDet && oDet.map.date === 0 && oDet.map.valueDate === 1 && oDet.map.balance === 5,
  oDet && JSON.stringify(oDet.map));
var oBuilt = PARSER.buildTransactions(opayRows, oDet.headerRow, oDet.map);
check("opay: all rows kept, nothing falsely merged", oBuilt.txns.length === 6 && oBuilt.duplicates === 0,
  "txns=" + oBuilt.txns.length + " dups=" + oBuilt.duplicates);
check("opay: swapped funding pairs re-sequenced", oBuilt.resequenced === 2, "swaps=" + oBuilt.resequenced);
check("opay: balance chain fully reconciles", PARSER.integrityCheck(oBuilt.txns).ratio === 1,
  JSON.stringify(oBuilt.txns.map(function (t) { return [t.debit, t.credit, t.balance]; })));

var opayPdfPage = [
  { y: 464, items: [pit(379, 45, "Balance After", 464), pit(409, 5, "(", 464)] },
  { y: 458, items: [pit(71, 55, "Trans. Time", 458), pit(132, 48, "Value Date", 458), pit(179, 70, "Description", 458), pit(302, 36, "Debit", 458), pit(340, 38, "Credit", 458), pit(421, 42, "Channel", 458), pit(478, 88, "Transaction Reference", 458)] },
  { y: 452, items: [pit(379, 14, "₦)", 452)] },
  { y: 432, items: [pit(71, 92, "01 May 2026 11:13:06", 432), pit(132, 58, "01 May 2026", 432), pit(179, 124, "OWealth Withdrawal(Transaction Payment)", 432), pit(302, 10, "--", 432), pit(340, 42, "2,000.00", 432), pit(379, 60, "2,000.00", 432), pit(421, 35, "Mobile", 432), pit(478, 70, "REF001", 432)] },
  { y: 410, items: [pit(71, 92, "01 May 2026 11:13:01", 410), pit(132, 58, "01 May 2026", 410), pit(179, 70, "Transfer out", 410), pit(302, 42, "2,000.00", 410), pit(340, 10, "--", 410), pit(379, 30, "0.00", 410), pit(421, 35, "Mobile", 410), pit(478, 70, "REF002", 410)] },
  { y: 390, items: [pit(71, 88, "Savings Account", 390), pit(224, 75, "Period: 01 May 2026", 390)] },
  { y: 370, items: [pit(71, 92, "02 May 2026 09:00:00", 370), pit(132, 58, "02 May 2026", 370), pit(179, 70, "Savings leg", 370), pit(302, 42, "1,000.00", 370), pit(379, 30, "0.00", 370)] }
];
var opayPdfRows = PDF.assemble([opayPdfPage]);
var opayPdfDet = PARSER.detectColumns(opayPdfRows);
var opayPdfBuilt = opayPdfDet && PARSER.buildTransactions(opayPdfRows, opayPdfDet.headerRow, opayPdfDet.map);
check("opay/pdf: split Balance After header is reconstructed", opayPdfDet && opayPdfDet.map.balance === 5 && opayPdfRows[opayPdfDet.headerRow][5] === "Balance After", JSON.stringify(opayPdfRows));
check("opay/pdf: balance cells with trailing channel text parse", opayPdfBuilt && PARSER.integrityCheck(opayPdfBuilt.txns).ratio === 1, JSON.stringify(opayPdfBuilt && opayPdfBuilt.txns));
check("opay/pdf: a following Savings Account section is not mixed into the Wallet checksum", opayPdfBuilt && opayPdfBuilt.txns.length === 2, JSON.stringify(opayPdfBuilt && opayPdfBuilt.txns));

// recurring identical payments with colliding balances are NEVER deduped
// (different references keep their narrations distinct)
var recurRows = [
  ["Date", "Narration", "Debit", "Credit", "Balance"],
  ["02/06/2026", "Transfer to GEORGE NZE | ref 26060201010095873365", "3,700.00", "", "0.00"],
  ["02/06/2026", "OWealth Withdrawal AAA", "", "3,700.00", "3,700.00"],
  ["02/06/2026", "Transfer to GEORGE NZE | ref 26060299999999999999", "3,700.00", "", "0.00"],
  ["02/06/2026", "OWealth Withdrawal BBB", "", "3,700.00", "3,700.00"]
];
var rDet = PARSER.detectColumns(recurRows);
var rBuilt = PARSER.buildTransactions(recurRows, rDet.headerRow, rDet.map);
check("opay: repeat same-payee payments survive", rBuilt.txns.length === 4 && rBuilt.duplicates === 0,
  "txns=" + rBuilt.txns.length + " dups=" + rBuilt.duplicates);

// identical consecutive txns WITHOUT a balance column are never deduped
var noBalRows = [
  ["Date", "Narration", "Debit", "Credit"],
  ["02/01/2026", "SMS ALERT CHARGE", "6.00", ""],
  ["02/01/2026", "SMS ALERT CHARGE", "6.00", ""]
];
var nbDet = PARSER.detectColumns(noBalRows);
var nbBuilt = PARSER.buildTransactions(noBalRows, nbDet.headerRow, nbDet.map);
check("dedupe: without balance evidence nothing is removed", nbBuilt.txns.length === 2 && nbBuilt.duplicates === 0);

// debit/credit count checksums
var cntMeta = PARSER.extractStatementMeta([
  ["Debit Count:", "3", "Credit Count:", "1"],
  ["Total Debit:", "1,500,026.88", "Total Credit:", "725,000.00"]
], null);
check("counts: debit/credit counts mined", cntMeta && cntMeta.debitCount === 3 && cntMeta.creditCount === 1);
var cntRec = PARSER.reconcileWithMeta(dbuilt.txns, cntMeta);
check("counts: count checksum passes on deduped txns",
  cntRec && cntRec.checks.some(function (c) { return /Number of debit/.test(c.label) && c.ok; }) &&
  cntRec.checks.some(function (c) { return /Number of credit/.test(c.label) && c.ok; }),
  cntRec && JSON.stringify(cntRec.checks));

/* ---------------- ragged CSV repair ---------------- */
var raggedRows = [
  ["Date", "Narration", "Debit", "Credit", "Balance"],
  ["01/05/2025", "NIP/TRF TO ADE", " SONS LTD", "100.00", "", "900.00"], // unquoted comma split the narration
  ["02/05/2025", "SMS ALERT CHARGE", "6.00", "", "894.00"]
];
var rdet = PARSER.detectColumns(raggedRows);
var rbuilt = PARSER.buildTransactions(raggedRows, rdet.headerRow, rdet.map);
check("ragged: overflow cells re-joined into narration",
  rbuilt.txns.length === 2 && /NIP\/TRF TO ADE,\s*SONS LTD/.test(rbuilt.txns[0].narration), rbuilt.txns[0] && rbuilt.txns[0].narration);
check("ragged: shifted amounts land back in the right columns",
  rbuilt.txns[0].debit === 100 && rbuilt.txns[0].balance === 900);
check("ragged: normal rows untouched", rbuilt.txns[1].debit === 6);




/* ---------------- Wema/ALAT PDF-style wrapped date/reference cells ---------------- */
var wemaPdfPage = [
  { y: 398, items: [pit(65, 41, "R e f e r e n c e", 398)] },
  { y: 392, items: [pit(21, 18, "Date", 392), pit(136, 75, "Transaction Details", 392), pit(431, 27, "Credit(", 392), pit(458, 5, "₦", 392), pit(463, 3, ")", 392), pit(482, 24, "Debit(", 392), pit(506, 5, "₦", 392), pit(511, 3, ")", 392), pit(531, 35, "Balance(", 392), pit(566, 5, "₦", 392), pit(571, 3, ")", 392)] },
  { y: 386, items: [pit(65, 31, "Number", 386)] },
  { y: 364, items: [pit(19, 29, "05-Jan-", 364)] },
  { y: 358, items: [pit(64, 26, "M122871", 358), pit(134, 157, "SMS Alert Charges for NOV 25 to DEC 24, 2025", 358), pit(481, 19, "66.00", 358), pit(529, 16, "85.31", 358)] },
  { y: 352, items: [pit(19, 17, "2026", 352)] },
  { y: 328, items: [pit(19, 29, "09-Jan-", 328)] },
  { y: 322, items: [pit(64, 42, "S42709800", 322), pit(134, 155, "NIP TRANSFER FROM CUSTOMER", 322), pit(431, 52, "140,000.00", 322), pit(529, 46, "140,085.31", 322)] },
  { y: 316, items: [pit(19, 17, "2026", 316)] }
];
var wemaPdfRows = PDF.assemble([wemaPdfPage]);
var wemaPdfDet = PARSER.detectColumns(wemaPdfRows);
check("pdf/wema: stacked Reference Number is added as its own column", wemaPdfDet && wemaPdfDet.map.reference === 1 && wemaPdfRows[wemaPdfDet.headerRow][1] === "Reference Number", JSON.stringify(wemaPdfRows));
check("pdf/wema: date and reference separated in assembled rows", wemaPdfRows[wemaPdfDet.headerRow + 1][0] === "05-Jan- 2026" && wemaPdfRows[wemaPdfDet.headerRow + 1][1] === "M122871", JSON.stringify(wemaPdfRows[wemaPdfDet.headerRow + 1]));
var wemaBuilt = PARSER.buildTransactions(wemaPdfRows, wemaPdfDet.headerRow, wemaPdfDet.map);
check("wema: separated date/reference rows become transactions", wemaBuilt.txns.length === 2 && wemaBuilt.problems.length === 0, JSON.stringify(wemaBuilt.problems));
check("wema: reference kept out of date and included in narration", wemaBuilt.txns[0].date.getFullYear() === 2026 && /M122871/.test(wemaBuilt.txns[0].narration));
check("wema: first debit and second credit parsed", wemaBuilt.txns[0].debit === 66 && wemaBuilt.txns[1].credit === 140000);
check("wema: balance integrity passes", PARSER.integrityCheck(wemaBuilt.txns).ratio === 1);

/* ---------------- PDF header detection: FCMB-style mixed header line ---------------- */
function pdfItem(x, text) { return { x: x, w: Math.max(10, text.length * 5), y: 550, str: text }; }
var fcmbHeader = PARSER.pdfInternals.tryHeader({ y: 550, items: [
  pdfItem(10, "PRIVATE"), pdfItem(50, "AND"), pdfItem(78, "CONFIDENTIAL"),
  pdfItem(130, "Date"), pdfItem(185, "Reference"), pdfItem(245, "Descrip"),
  pdfItem(420, "ValueDate"), pdfItem(475, "Deposit"), pdfItem(535, "Withdrawal"), pdfItem(610, "Balance")
] }, null);
check("pdf header: FCMB line with non-table text still qualifies", PARSER.pdfInternals.qualifies(fcmbHeader));
check("pdf header: FCMB labels produce required role map", fcmbHeader.map.date === 0 && fcmbHeader.map.narration === 2 && fcmbHeader.map.credit === 4 && fcmbHeader.map.debit === 5 && fcmbHeader.map.balance === 6);
var fcmbRows = [
  ["6/12/26, 4:48 PM"],
  ["ACCOUNT STATEMENT", "SUMMARY DETAILS"],
  ["Date", "Reference", "Descrip", "ValueDate", "Deposit", "Withdrawal", "Balance"],
  ["02-Mar-2025", "1731204979/S9", "TRANSFER FROM CUSTOMER", "01-Mar-2025", "4,600.00", "", "4,633.01 Cr"],
  ["02-Mar-2025", "QR/Q22991972320", "AIRTIME PURCHASE", "01-Mar-2025", "", "750.00", "3,883.01 Cr"]
];
var fcmbDet = PARSER.detectColumns(fcmbRows);
check("detectColumns: FCMB Descrip/ValueDate header row detected", fcmbDet && fcmbDet.headerRow === 2 && fcmbDet.complete);

/* ---------------- anonymized parser diagnostics ---------------- */
var sensitiveRows = [
  ["Date", "Narration", "Debit", "Credit", "Balance"],
  ["01/05/2025", "TRANSFER TO DEEN SANWOOLA 0123456789", "10,000.00", "", "90,000.00"],
  ["02/05/2025", "SMS ALERT CHARGE", "6.00", "", "89,994.00"]
];
var sd = PARSER.detectColumns(sensitiveRows);
var sb = PARSER.buildTransactions(sensitiveRows, sd.headerRow, sd.map);
var sic = PARSER.integrityCheck(sb.txns);
var sdiag = PARSER.anonymizedLayoutDiagnostic(sensitiveRows, sd.headerRow, sd.map, sb, sic, null, { source: "csv", fileName: "customer_statement.csv" });
var sjson = JSON.stringify(sdiag);
check("diagnostic: exported", !!sdiag && sdiag.parse.transactionCount === 2);
check("diagnostic: keeps header labels", sdiag.table.headerLabels.indexOf("Narration") !== -1);
check("diagnostic: excludes raw narration/name", sjson.indexOf("DEEN SANWOOLA") === -1 && sjson.indexOf("TRANSFER TO") === -1);
check("diagnostic: sanitizes unrecognized header labels", PARSER.anonymizedLayoutDiagnostic([["DEEN SANWOOLA", "Narration"], ["abc", "x"]], 0, {}, {}, null, null, {}).table.headerLabels[0].indexOf("DEEN") === -1);
check("diagnostic: excludes account number", sjson.indexOf("0123456789") === -1);
check("diagnostic: excludes transaction amounts and balances", sjson.indexOf("10,000") === -1 && sjson.indexOf("90000") === -1 && sjson.indexOf("89,994") === -1);



/* ---------------- static beta-launch checks ---------------- */
/* Normalize CRLF so multiline indexOf checks behave the same on a Windows
 * checkout (core.autocrlf) as on Linux. */
function readSrc(rel) { return fs.readFileSync(__dirname + rel, "utf8").replace(/\r\n/g, "\n"); }
var indexHtml = readSrc("/../index.html");
var appJs = readSrc("/../js/app.js");
var appCss = readSrc("/../css/app.css");
var reportJs = readSrc("/../js/report.js");
var betaGuide = readSrc("/../BETA_TESTING.md");
check("static: minimalist Checkam launch appears in app", indexHtml.indexOf("Check your bank charges") !== -1 && indexHtml.indexOf("Check my statement") !== -1 && indexHtml.indexOf("Try a sample") !== -1 && indexHtml.indexOf("without uploading your file") !== -1 && indexHtml.indexOf("Launch monetization plan") === -1 && indexHtml.indexOf("₦42,875.00") === -1 && appCss.indexOf(".launch-hero") !== -1);
check("static: BETA_TESTING documents privacy-safe diagnostics", betaGuide.indexOf("anonymized parser diagnostic") !== -1 && betaGuide.indexOf("must not contain names") !== -1);
check("static: APP_BUILD and cache bust agree on 101", appJs.indexOf("APP_BUILD = 101") !== -1 && (indexHtml.match(/v=101/g) || []).length >= 8 && indexHtml.indexOf("v=94") === -1);
check("static: mobile uses compact progress and hides duplicate intro guidance", indexHtml.indexOf('id="mobile-step-count"') !== -1 && indexHtml.indexOf('id="mobile-step-fill"') !== -1 && appCss.indexOf(".mobile-step-summary { display: grid;") !== -1 && appCss.indexOf("#step-context .panel > h2") !== -1 && appCss.indexOf("#launch-guide {\n    display: none;") !== -1);
check("static: mobile layout safeguards are present", appCss.indexOf("mobile-first polish") !== -1 && appCss.indexOf("Swipe sideways to see all columns") !== -1 && appCss.indexOf(".chips { display: grid; grid-template-columns: 1fr;") !== -1 && appCss.indexOf("input, select, textarea { font-size: 16px;") !== -1);
check("static: old SME premium surfaces stay disabled", indexHtml.indexOf('id="sme-dashboard-root"') === -1 && appJs.indexOf("bsa-premium-sme") === -1 && appJs.indexOf("btn-premium-unlock") === -1);
check("static: global back button is wired across later steps", indexHtml.indexOf('id="btn-global-back"') !== -1 && indexHtml.indexOf('id="btn-results-back"') !== -1 && appJs.indexOf("function goBack()") !== -1 && appJs.indexOf("PREV_STEP") !== -1);
check("static: light/dark theme toggle is wired and persisted", indexHtml.indexOf('id="theme-toggle"') !== -1 && indexHtml.indexOf('bsa-theme') !== -1 && appCss.indexOf(':root[data-theme="light"]') !== -1 && appJs.indexOf("function wireTheme()") !== -1 && appJs.indexOf('localStorage.setItem("bsa-theme"') !== -1);
check("static: Access-style preview columns have explicit role widths", appCss.indexOf("table-layout: fixed") !== -1 && appJs.indexOf("previewColWidth") !== -1 && appJs.indexOf("previewTableWidth") !== -1 && appJs.indexOf("<colgroup>") !== -1);
check("static: Access preview date/narration spacing is compact", appCss.indexOf("col.w-date { width: 96px") !== -1 && appCss.indexOf("col.w-value-date { width: 96px") !== -1 && appCss.indexOf("col.w-narration { width: 320px") !== -1);
check("static: mapping preview money columns wrap instead of overlapping", appCss.indexOf("col.w-money { width: 160px") !== -1 && appCss.indexOf(".map-table .c-num") !== -1 && appCss.indexOf("white-space: normal; overflow-wrap: anywhere") !== -1 && appJs.indexOf("return 160") !== -1);
check("static: final audit table reserves wider money columns", appCss.indexOf("min-width: 1080px") !== -1 && appCss.indexOf("col.txn-col-money { width: 170px") !== -1 && appCss.indexOf("txn-table-wrap") !== -1);
check("static: encrypted PDF password modal is present", indexHtml.indexOf('id="pdf-password-modal"') !== -1 && indexHtml.indexOf('id="pdf-password-input"') !== -1 && indexHtml.indexOf('id="btn-pdf-password-unlock"') !== -1);
check("static: encrypted PDF retry path is wired", appJs.indexOf("err.pdfPasswordRequired") !== -1 && appJs.indexOf("askPdfPassword") !== -1 && appJs.indexOf("pdfPassword: password") !== -1);
check("static: PDF passwords stay local", indexHtml.indexOf("not uploaded, stored, logged, or sent anywhere") !== -1);
check("report: amounts under review are described as charges to verify", REPORT.renderSummary(smeAudit).includes("individual charges to verify"));
check("static: monetization remains report-level, not landing-page clutter", indexHtml.indexOf("Launch monetization plan") === -1 && indexHtml.indexOf("Recovery Pack") === -1 && indexHtml.indexOf("monetization-panel") !== -1 && reportJs.indexOf("renderMonetizationPanel") !== -1 && reportJs.indexOf("The statement itself stays in this browser") !== -1);
var analyticsJs = readSrc("/../js/analytics.js");
var firebaseJson = readSrc("/../firebase.json");
var hostingIgnores = JSON.parse(firebaseJson).hosting.ignore;
var hostingHeaders = JSON.parse(firebaseJson).hosting.headers;
check("hosting: exclude hidden directory descendants", hostingIgnores.indexOf("**/.*/**") !== -1 && [".git/**", ".claude/**", ".agents/**", ".github/**", ".firebase/**"].every(function(pattern) { return hostingIgnores.indexOf(pattern) !== -1; }));
check("hosting: exclude backend source and deployment logs", ["functions/**", "firestore.rules", "package.json", "package-lock.json", "*-debug.log"].every(function(pattern) { return hostingIgnores.indexOf(pattern) !== -1; }));
check("hosting: app shell, service worker and manifest are revalidated instead of cached as immutable", hostingHeaders.some(function (rule) { return rule.source === "/" && /no-cache/.test(rule.headers[0].value) && /no-store/.test(rule.headers[0].value); }) && hostingHeaders.some(function (rule) { return rule.source === "/service-worker.js" && /no-cache/.test(rule.headers[0].value); }) && hostingHeaders.some(function (rule) { return rule.source === "/manifest.webmanifest" && /no-cache/.test(rule.headers[0].value); }) && !hostingHeaders.some(function (rule) { return rule.source === "**/*.@(js|css)"; }));
var functionsIndex = readSrc("/../functions/index.js");
check("analytics: client is loaded and cache-busted", indexHtml.indexOf('js/analytics.js?v=101') !== -1 && analyticsJs.indexOf('BSA_ANALYTICS') !== -1 && analyticsJs.indexOf('/api/analytics') !== -1);
check("analytics: backend route is configured", firebaseJson.indexOf('"source": "/api/analytics"') !== -1 && firebaseJson.indexOf('"function": "analytics"') !== -1 && firebaseJson.indexOf('"source": "functions"') !== -1);
check("analytics: backend uses aggregate counters only", functionsIndex.indexOf('analytics_daily') !== -1 && functionsIndex.indexOf('FieldValue.increment') !== -1 && functionsIndex.indexOf('raw statement') === -1 && functionsIndex.indexOf('narration') === -1);
check("analytics: key journey events are instrumented", appJs.indexOf('"app_load"') !== -1 && appJs.indexOf('"file_selected"') !== -1 && appJs.indexOf('"file_read_success"') !== -1 && appJs.indexOf('"audit_completed"') !== -1 && appJs.indexOf('"recovery_pack_request"') !== -1);
check("analytics: sensitive statement fields are not sent", analyticsJs.indexOf('Never sends statement contents') !== -1 && analyticsJs.indexOf('cleanMeta') !== -1 && appJs.indexOf('ANALYTICS.track("audit_completed"') !== -1 && appJs.indexOf('ANALYTICS.track("file_read_success", { fileType') !== -1 && appJs.indexOf('ANALYTICS.track("file_read_success", { fileName') === -1 && appJs.indexOf('ANALYTICS.track("audit_completed", { narration') === -1 && appJs.indexOf('ANALYTICS.track("audit_completed", { balance') === -1);
check("bank profiles: deeper crawl promoted core missing banks", BANKS.get("standardchartered").confidence === "strong-current" && BANKS.get("fidelity").confidence === "partial-current" && BANKS.get("fcmb").publicBankSchedule.businessCamfFreeTurnover === 40000000 && BANKS.get("wema").publicBankSchedule.cardIssuanceVatInclusiveMax === 1075 && BANKS.get("providus").publicBankSchedule.cardMaintenanceVatInclusiveMax === 53.75 && BANKS.get("keystone").publicBankSchedule.growBizClassicSmeMonthlyMaintenanceMax === 1700);
check("bank profiles: Standard Chartered zero-fee overlays beat baseline", BANKS.get("standardchartered").publicBankSchedule.eftFeeFor(100000) === 0 && BANKS.get("standardchartered").publicBankSchedule.smsUnitMax() === 0);
check("bank profiles: non-interest aliases include Jaiz/TAJ/Lotus/Alternative", !!BANKS.detect("TAJBank customer statement") && BANKS.detect("Lotus Bank statement").id === "noninterest" && BANKS.detect("The Alternative Bank").id === "noninterest");
var accessMetaRows = [
  ["Account Name:", "SAMPLE BUSINESS"],
  ["Product Name:", "MPOWER BIZ"],
  ["Currency:", "NGN"],
  ["Opening Balance: 131,073.05"],
  ["Closing Balance:", "130,990.80"],
  ["Post Date", "Value Date", "Narration", "Ref/Cheque No.", "Debits", "Credits", "Balance"]
];
var accessMeta = PARSER.extractStatementMeta(accessMetaRows, 5);
check("meta: Access currency stays NGN, not neighboring balance label", accessMeta && accessMeta.currency === "NGN" && accessMeta.openingBalance === 131073.05 && accessMeta.closingBalance === 130990.8, JSON.stringify(accessMeta));
var fcmbMetaRows = [
  ["Date", "Reference", "Description", "ValueDate", "Deposit", "Withdrawal", "Balance"],
  ["Opening Balance:", "", "", "", "", "", "33.01 Cr"],
  ["02-Mar-2025", "1731204979/S9 7721782", "Sample narration", "01-Mar-2025", "4,600.00", "", "4,633.01 Cr"]
];
var fcmbMeta = PARSER.extractStatementMeta(fcmbMetaRows, 0);
check("meta: FCMB opening balance can be in far-right balance column", fcmbMeta && fcmbMeta.openingBalance === 33.01, JSON.stringify(fcmbMeta));

/* ============== REAL-STATEMENT FIXTURES (the training set) ==============
 * Every real bank statement we have debugged is captured as a fixture
 * (text items + coordinates, extracted once via pdf.js in the browser).
 * Each must parse to a 100% balance chain with every statement checksum
 * passing — so a fix for one bank can never silently break another. */
var fs = require("fs"), path = require("path");
var fixDir = path.join(__dirname, "..", "reference", "fixtures");
if (fs.existsSync(fixDir)) {
  fs.readdirSync(fixDir).filter(function (f) { return /\.json$/.test(f); }).forEach(function (fname) {
    var fix = JSON.parse(fs.readFileSync(path.join(fixDir, fname), "utf8"));
    var rows = PDF.assemble(fix.pages);
    var det = PARSER.detectColumns(rows);
    check("fixture " + fname + ": table header found", !!det);
    if (!det) return;
    var built = PARSER.buildTransactions(rows, det.headerRow, det.map);
    var ic = PARSER.integrityCheck(built.txns);
    var meta = PARSER.extractStatementMeta(rows, det.headerRow);
    if (meta && meta.openingBalance === null && built.openingBalance !== null) meta.openingBalance = built.openingBalance;
    var rec = PARSER.reconcileWithMeta(built.txns, meta);
    check("fixture " + fname + ": no unreadable rows", built.problems.length === 0,
      built.problems.length + " problems, e.g. " + JSON.stringify(built.problems[0] || ""));
    check("fixture " + fname + ": balance chain 100%", ic.checked > 0 && ic.ratio === 1,
      "ratio=" + (ic.ratio === null ? "n/a" : Math.round(ic.ratio * 1000) / 10 + "%") + " (" + ic.matched + "/" + ic.checked + ")");
    check("fixture " + fname + ": every statement checksum passes", rec && rec.allOk,
      rec ? rec.checks.filter(function (c) { return !c.ok; }).map(function (c) { return c.label + " — " + c.detail; }).join("; ") : "no checksums");
    if (fix.expect && fix.expect.txns) {
      check("fixture " + fname + ": expected transaction count (" + fix.expect.txns + ")",
        built.txns.length === fix.expect.txns, "got " + built.txns.length);
    }
  });
}

/* =========================================================================
 * PRICING & PAYWALL
 * ========================================================================= */
var PRICING = require("../js/pricing.js");
var PAYWALL = require("../js/paywall.js");

function q(holder, from, to) { return PRICING.quote({ holderType: holder, from: from, to: to }); }

/* --- the two prices the owner set --- */
check("pricing: individual, 6-month statement costs N3,000",
  q("individual", D(2026, 1, 1), D(2026, 6, 30)).amount === 3000);
check("pricing: business, 6-month statement costs N5,000",
  q("business", D(2026, 1, 1), D(2026, 6, 30)).amount === 5000);
check("pricing: a 6-month statement is a single block",
  q("individual", D(2026, 1, 1), D(2026, 6, 30)).blocks === 1);

/* --- blocks scale past six months --- */
check("pricing: individual 12-month statement is 2 blocks = N6,000",
  q("individual", D(2026, 1, 1), D(2026, 12, 31)).amount === 6000);
check("pricing: business 12-month statement is 2 blocks = N10,000",
  q("business", D(2026, 1, 1), D(2026, 12, 31)).amount === 10000);
check("pricing: business 18-month statement is 3 blocks = N15,000",
  q("business", D(2025, 7, 1), D(2026, 12, 31)).blocks === 3 &&
  q("business", D(2025, 7, 1), D(2026, 12, 31)).amount === 15000);

/* --- the calendar-month trap: 5 Jan - 1 Jul touches seven calendar months
 *     but is under six months long, and must bill as one block --- */
check("pricing: 5 Jan - 1 Jul bills as one block, not two",
  q("individual", D(2026, 1, 5), D(2026, 7, 1)).blocks === 1);
check("pricing: July to December is one block despite covering 184 days",
  q("individual", D(2026, 7, 1), D(2026, 12, 31)).amount === 3000);
check("pricing: day after six calendar months starts the next block",
  q("business", D(2026, 1, 1), D(2026, 7, 1)).amount === 10000);
check("pricing: arbitrary start dates use elapsed months, not month names",
  q("individual", "2026-01-05", "2026-07-04").blocks === 1 &&
  q("individual", "2026-01-05", "2026-07-05").blocks === 2);
check("pricing: leap-year six months remains one block",
  q("business", "2024-01-01", "2024-06-30").blocks === 1);
check("pricing: short target month includes its last date",
  q("individual", "2025-08-31", "2026-02-28").blocks === 1 &&
  q("individual", "2025-08-31", "2026-03-01").blocks === 2);
check("pricing: leap-day month end does not spill into another block",
  q("individual", "2023-08-31", "2024-02-29").blocks === 1 &&
  q("individual", "2023-08-31", "2024-03-01").blocks === 2);
check("pricing: every six calendar months adds one base price",
  [1, 2, 3, 4, 5].every(function (blocks) {
    var end = new Date(2026, blocks * 6, 0);
    return q("individual", D(2026, 1, 1), end).amount === blocks * 3000 &&
      q("business", D(2026, 1, 1), end).amount === blocks * 5000;
  }));
check("pricing: all six-month windows within a year cost one block",
  Array.from({length:12}, function (_, m) { return m; }).every(function (m) {
    return q("individual", new Date(2026, m, 1), new Date(2026, m + 6, 0)).blocks === 1;
  }));
check("pricing: browser civil dates survive transport to server",
  PRICING.dateKey(D(2026, 7, 1)) === "2026-07-01" &&
  q("individual", PRICING.dateKey(D(2026, 7, 1)), PRICING.dateKey(D(2026, 12, 31))).amount === 3000);
check("pricing: invalid calendar dates use the existing minimum-price fallback",
  q("individual", "2026-02-30", "2026-12-31").periodKnown === false);

/* --- boundaries and bad input --- */
check("pricing: government accounts price as business",
  q("government", D(2026, 1, 1), D(2026, 6, 30)).amount === 5000);
check("pricing: an unknown holder type falls back to individual",
  q("unknown-type", D(2026, 1, 1), D(2026, 6, 30)).amount === 3000);
check("pricing: a missing period bills the cheapest single block",
  q("individual", null, null).amount === 3000 && q("individual", null, null).blocks === 1);
check("pricing: reversed dates are not free",
  q("individual", D(2026, 6, 30), D(2026, 1, 1)).amount === 3000);
check("pricing: a single-day statement still costs one block",
  q("individual", D(2026, 3, 3), D(2026, 3, 3)).days === 1);
check("pricing: quotes are always whole naira",
  [q("individual", D(2026, 1, 1), D(2027, 5, 5)), q("business", D(2026, 1, 1), D(2029, 1, 1))]
    .every(function (x) { return Number.isInteger(x.amount) && x.amount > 0; }));
check("pricing: currency is NGN", q("individual", null, null).currency === "NGN");

/* --- client and server must price identically --- */
var pricingClient = fs.readFileSync(path.join(__dirname, "..", "js", "pricing.js"), "utf8");
var pricingServer = fs.readFileSync(path.join(__dirname, "..", "functions", "pricing.js"), "utf8");
check("pricing: js/pricing.js and functions/pricing.js have not drifted",
  pricingClient === pricingServer,
  "the shared pricing file differs between client and server");

/* --- the gate itself --- */
var payCtx = { accountType: "current", holderType: "individual", salaryAccount: false };
var payTxns = [
  T(0, D(2026, 1, 5), "SMS ALERT CHARGE", 100, 0, 9900),
  T(1, D(2026, 2, 5), "ACCOUNT MAINTENANCE FEE", 5000, 0, 4900),
  T(2, D(2026, 3, 5), "NIP TRANSFER FEE", 100, 0, 4800)
];
var payAudit = ENGINE.audit(payTxns, payCtx);

check("paywall: the teaser names charge types without exposing narrations",
  (function () {
    var html = PAYWALL.renderTeaser(payAudit);
    return html.indexOf("SMS ALERT CHARGE") < 0 &&
           html.indexOf("ACCOUNT MAINTENANCE FEE") < 0 &&
           html.indexOf("NIP TRANSFER FEE") < 0;
  })(),
  "a raw statement narration leaked into the locked teaser");

check("paywall: the teaser shows one example and hides full calculations",
  (function () {
    var html = PAYWALL.renderTeaser(payAudit);
    var leaked = (payAudit.findings || []).some(function (f) { return f.math && html.includes(f.math); });
    return !leaked && (html.match(/class="charge-example"/g) || []).length === 1;
  })(),
  "the locked teaser should show one example without the full calculations");

check("paywall: locked state is the default for an unseen statement",
  PAYWALL.isUnlocked("never-seen-fingerprint") === false);

check("paywall: unlocking is scoped to one statement fingerprint",
  (function () {
    PAYWALL._setUnlocked("fp-one", true);
    return PAYWALL.isUnlocked("fp-one") === true && PAYWALL.isUnlocked("fp-two") === false;
  })());

check("paywall: the panel states the price and the billing period",
  (function () {
    var html = PAYWALL.renderPanel(payAudit, payCtx, null);
    return html.indexOf("3,000") >= 0 && html.indexOf("6-month block") >= 0;
  })());

check("paywall: a business statement is quoted at N5,000 in the panel",
  PAYWALL.renderPanel(payAudit, { holderType: "business" }, null).indexOf("5,000") >= 0);

/* --- app wiring: the locked report must not be rendered at all --- */
check("paywall: app blanks the findings list while locked",
  appJs.indexOf("function applyGate") >= 0 &&
  /if \(locked\) \{[\s\S]*?\$\("#findings-list"\)\.innerHTML = "";/.test(appJs),
  "applyGate must blank the findings list while locked");
check("paywall: app resolves an existing receipt before unlocking",
  appJs.indexOf("resolveUnlock") >= 0 && appJs.indexOf("PAYWALL.restore") >= 0);
check("paywall: index.html loads pricing and paywall before the app",
  indexHtml.indexOf("js/pricing.js") < indexHtml.indexOf("js/app.js") &&
  indexHtml.indexOf("js/paywall.js") < indexHtml.indexOf("js/app.js"));
check("paywall: the Flutterwave script is not loaded with the page",
  indexHtml.indexOf("checkout.flutterwave.com") < 0,
  "third-party checkout JS must be lazy-loaded, not present while parsing statements");
check("paywall: the Flutterwave script is lazy-loaded on demand",
  fs.readFileSync(path.join(__dirname, "..", "js", "paywall.js"), "utf8")
    .indexOf("https://checkout.flutterwave.com/v3.js") >= 0);

/* --- server: no secret may ever be committed --- */
var payServer = fs.readFileSync(path.join(__dirname, "..", "functions", "payments.js"), "utf8");
var fnIndex = fs.readFileSync(path.join(__dirname, "..", "functions", "index.js"), "utf8");
check("payments: no Flutterwave key literal is hard-coded",
  !/FLWSECK[-_]/.test(payServer) && !/FLWPUBK[-_]/.test(payServer),
  "a Flutterwave key literal is present in functions/payments.js");
check("payments: secrets are declared through Secret Manager",
  payServer.indexOf("defineSecret(\"FLW_SECRET_KEY\")") >= 0 &&
  payServer.indexOf("defineSecret(\"FLW_WEBHOOK_HASH\")") >= 0);
check("payments: the amount is computed server-side, never taken from the client",
  payServer.indexOf("PRICING.quote(") >= 0 && !/body\.amount/.test(payServer),
  "server must not read an amount from the request body");
check("payments: verification checks status, tx_ref, currency and amount",
  /status: data\.status === "successful"/.test(payServer) &&
  /txRef: data\.tx_ref === order\.txRef/.test(payServer) &&
  /currency: data\.currency === order\.currency/.test(payServer) &&
  /amount: Number\(data\.amount\) >= Number\(order\.amount\)/.test(payServer));
check("payments: the webhook rejects a bad verif-hash",
  payServer.indexOf("req.get(\"verif-hash\")") >= 0 && payServer.indexOf("safeEqual(sent, expected)") >= 0);
check("payments: unlock tokens are stored hashed",
  payServer.indexOf("tokenHash: hashToken(token)") >= 0);
check("payments: an unlock is bound to the statement it was bought for",
  payServer.indexOf("different_statement") >= 0);
check("payments: checkam.ng is an allowed origin on both endpoints",
  payServer.indexOf("\"https://checkam.ng\"") >= 0 && fnIndex.indexOf("\"https://checkam.ng\"") >= 0);

/* Exercise handlers and browser recovery without credentials or live charges. */
async function paymentFlowTests() {
  var vm = require("vm");
  var crypto = require("crypto");
  var records = new Map();
  var txQueue = Promise.resolve();
  function doc(id) {
    return {
      id: id,
      get: async function () { var data = records.get(id); return { exists: !!data, data: function () { return data && Object.assign({}, data); } }; },
      set: async function (data, options) { records.set(id, Object.assign({}, options && options.merge ? records.get(id) : {}, data)); }
    };
  }
  var db = {
    collection: function () { return { doc: doc }; },
    runTransaction: function (fn) {
      var result = txQueue.then(function () {
        return fn({ get: function (ref) { return ref.get(); }, set: function (ref, data, opts) { return ref.set(data, opts); } });
      });
      txQueue = result.catch(function () {});
      return result;
    }
  };
  var verifiedData, verifyFailure = false, verifyCalls = 0;
  var deliveries = [], deliveryStatus = 200, deliveryFailure = false;
  var serverContext = {
    module: { exports: {} }, Buffer: Buffer, AbortSignal: AbortSignal, console: { error: function () {} },
    require: function (name) {
      if (name === "crypto") return crypto;
      if (name === "firebase-functions/v2/https") return { onRequest: function (opts, handler) { return handler; } };
      if (name === "firebase-functions/params") return { defineSecret: function (name) { return { value: function () { return name === "FLW_WEBHOOK_HASH" ? "test-webhook-hash" : "test-credential"; } }; } };
      if (name === "firebase-admin/firestore") return {
        FieldValue: { serverTimestamp: function () { return { toMillis: function () { return Date.now(); } }; } },
        getFirestore: function () { return db; }
      };
      if (name === "./pricing.js") return require("../functions/pricing.js");
      throw new Error("Unexpected module " + name);
    },
    fetch: async function (url, options) {
      if (url === "https://europe-west1-foodcard-ng-dev.cloudfunctions.net/handleFlutterwaveWebhook") {
        deliveries.push({ url: url, options: options });
        if (deliveryFailure) throw new Error("delivery unavailable");
        return { status: deliveryStatus };
      }
      verifyCalls++;
      if (verifyFailure) throw new Error("upstream unavailable");
      return { ok: true, json: async function () { return { data: verifiedData }; } };
    }
  };
  vm.runInNewContext(payServer, serverContext);
  var api = serverContext.module.exports;
  async function call(handler, body, headers, rawBody) {
    var response = { code: 200, body: null, set: function () {}, status: function (code) { this.code = code; return this; }, json: function (value) { this.body = value; }, send: function (value) { this.body = value; } };
    await handler({ method: "POST", body: body || {}, rawBody: rawBody, get: function (name) { return (headers || {})[name]; } }, response);
    return response;
  }
  var fp = "a".repeat(64);
  var calendarQuote = (await call(api.payQuote, { holderType: "individual", fingerprint: fp, email: "customer@example.com", from: "2026-07-01", to: "2026-12-31" })).body;
  var longQuote = await call(api.payQuote, { holderType: "individual", fingerprint: fp, email: "customer@example.com", from: "2024-01-01", to: "2025-12-31" });
  var tooLong = await call(api.payQuote, { holderType: "individual", fingerprint: fp, email: "customer@example.com", from: "2024-01-01", to: "2026-01-01" });
  check("payment flow: 24-month quote uses four blocks and rejects a fifth", longQuote.body.amount === 12000 &&
    longQuote.body.blocks === 4 && tooLong.code === 400 && tooLong.body.error === "period_too_long");
  check("payment flow: server charges one block for July through December", calendarQuote.amount === 3000 && calendarQuote.blocks === 1);
  calendarQuote = (await call(api.payQuote, { holderType: "business", fingerprint: fp, email: "customer@example.com", from: "2026-01-01", to: "2027-01-01" })).body;
  check("payment flow: server charges three blocks after twelve calendar months", calendarQuote.amount === 15000 && calendarQuote.blocks === 3);
  var quote = (await call(api.payQuote, { holderType: "individual", fingerprint: fp, email: "Customer@Example.com" })).body;
  var receipt = { txRef: quote.txRef, token: quote.token, fingerprint: fp };
  var stored = records.get(quote.txRef);
  check("payment flow: quote stores normalised receipt email and only a token hash", quote.amount === 3000 && quote.token.length === 64 && stored.customerEmail === "customer@example.com" && !stored.token && stored.tokenHash === crypto.createHash("sha256").update(quote.token).digest("hex"));
  check("payment flow: pending receipt cannot unlock", (await call(api.payStatus, receipt)).body.paid === false);
  check("payment flow: invalid fingerprint refused", (await call(api.payQuote, { fingerprint: "bad" })).code === 400);
  check("payment flow: foreign origin refused", (await call(api.payQuote, { fingerprint: fp }, { origin: "https://unrelated.example" })).code === 403);
  var invalid = Object.assign({}, receipt, { token: "b".repeat(64), transactionId: 123 });
  check("payment flow: reference alone cannot retrieve a paid receipt", (await call(api.payVerify, invalid)).code === 403 && verifyCalls === 0);
  verifiedData = { status: "successful", tx_ref: quote.txRef, currency: "NGN", amount: 2999 };
  check("payment flow: underpayment stays locked", (await call(api.payVerify, Object.assign({}, receipt, { transactionId: 123 }))).code === 402 && records.get(quote.txRef).status === "pending");
  verifiedData.amount = 3000;
  await Promise.all([api.fulfil(quote.txRef, 123, "test"), api.fulfil(quote.txRef, 123, "test")]);
  stored = records.get(quote.txRef);
  check("payment flow: concurrent confirmations preserve original receipt", stored.status === "paid" && !stored.token && stored.tokenHash === crypto.createHash("sha256").update(quote.token).digest("hex"));
  check("payment flow: webhook-paid receipt restores without browser callback", (await call(api.payStatus, receipt)).body.paid === true);
  check("payment flow: receipt cannot unlock a different statement", (await call(api.payStatus, Object.assign({}, receipt, { fingerprint: "c".repeat(64) }))).code === 403);
  var again = await call(api.payVerify, Object.assign({}, receipt, { transactionId: 123 }));
  check("payment flow: duplicate verification is idempotent and reveals no token", again.body.paid && !again.body.token);
  stored.paidAt = { toMillis: function () { return Date.now() - 401 * 86400000; } };
  records.set(quote.txRef, stored);
  check("payment flow: verification cannot bypass receipt expiry", (await call(api.payVerify, Object.assign({}, receipt, { transactionId: 123 }))).body.error === "receipt_expired" && (await call(api.payStatus, receipt)).body.error === "receipt_expired");
  var second = (await call(api.payQuote, { fingerprint: fp, email: "customer@example.com" })).body;
  verifyFailure = true;
  var event = { event: "charge.completed", data: { status: "successful", tx_ref: second.txRef, id: 124 } };
  check("payment flow: bad webhook hash is rejected", (await call(api.flwWebhook, event, { "verif-hash": "wrong" })).code === 401);
  check("payment flow: temporary webhook verification failure requests retry", (await call(api.flwWebhook, event, { "verif-hash": "test-webhook-hash" })).code === 503);
  verifyFailure = false;

  var foodcardBody = { event: "charge.completed", data: { tx_ref: "foodcard-payment", status: "successful", id: 999 } };
  var rawBody = Buffer.from(JSON.stringify(foodcardBody, null, 2));
  var routingHeaders = { "verif-hash": "test-webhook-hash", "flutterwave-signature": "test-signature" };
  check("payment router: invalid hash never reaches FoodCard", (await call(api.flwRouter, foodcardBody, {}, rawBody)).code === 401 && deliveries.length === 0);
  var routed = await call(api.flwRouter, foodcardBody, routingHeaders, rawBody);
  check("payment router: FoodCard gets original bytes and authentication", routed.code === 200 && deliveries.length === 1 && deliveries[0].options.body.equals(rawBody) && deliveries[0].options.headers["verif-hash"] === routingHeaders["verif-hash"] && deliveries[0].options.headers["flutterwave-signature"] === routingHeaders["flutterwave-signature"]);
  deliveryStatus = 500;
  check("payment router: downstream failure requests retry", (await call(api.flwRouter, foodcardBody, routingHeaders, rawBody)).code === 503);
  deliveryStatus = 302;
  check("payment router: redirects never forward merchant secrets elsewhere", (await call(api.flwRouter, foodcardBody, routingHeaders, rawBody)).code === 503 && deliveries[deliveries.length - 1].options.redirect === "manual");
  deliveryFailure = true;
  check("payment router: network failures request retry", (await call(api.flwRouter, foodcardBody, routingHeaders, rawBody)).code === 503);
  deliveryFailure = false; deliveryStatus = 200;
  check("payment router: missing raw body fails without re-encoding", (await call(api.flwRouter, foodcardBody, routingHeaders)).code === 503);
  var deliveryCount = deliveries.length;
  verifiedData = { status: "successful", tx_ref: second.txRef, currency: "NGN", amount: 3000 };
  check("payment router: Checkam events are fulfilled locally, not sent to FoodCard", (await call(api.flwRouter, event, routingHeaders, Buffer.from(JSON.stringify(event)))).code === 200 && deliveries.length === deliveryCount && records.get(second.txRef).status === "paid");

  // Browser tests use the actual handlers above and a minimal DOM/storage.
  var storage = {}, checkout, click, quoteCalls = 0, unlockCount = 0, failBrowserVerify = false;
  var errorEl = { hidden: true, textContent: "" };
  var button = { disabled: false, textContent: "", addEventListener: function (name, fn) { click = fn; } };
  var emailInput = { value: "customer@example.com", checkValidity: function () { return true; }, reportValidity: function () {} };
  var browserContext = {
    console: console, require: require, CBN_REPORT: REPORT, CBN_PRICING: require("../js/pricing.js"),
    localStorage: { getItem: function (key) { return storage[key] || null; }, setItem: function (key, value) { storage[key] = value; } },
    document: { documentElement: { getAttribute: function () { return "true"; } }, getElementById: function (id) {
      return { "btn-unlock-report": button, "payment-email": emailInput, "paywall-error": errorEl }[id] || null;
    } },
    FlutterwaveCheckout: function (options) { checkout = options; },
    fetch: async function (url, options) {
      if (url === "/api/pay/quote") quoteCalls++;
      if (url === "/api/pay/verify" && failBrowserVerify) throw new Error("offline");
      var handler = url === "/api/pay/quote" ? api.payQuote : url === "/api/pay/verify" ? api.payVerify : api.payStatus;
      var response = await call(handler, JSON.parse(options.body));
      return { status: response.code, json: async function () { return response.body; } };
    }
  };
  function loadPaywall() {
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "js", "paywall.js"), "utf8"), browserContext);
    var wall = browserContext.CBN_PAYWALL;
    wall.mount({ innerHTML: "" }, payAudit, payCtx, fp, function () { unlockCount++; });
    return wall;
  }
  async function settle() { await new Promise(function (resolve) { setImmediate(resolve); }); }
  var wall = loadPaywall();
  browserContext.document.documentElement.getAttribute = function () { return "false"; };
  click(); await settle();
  check("payment browser: rollout gate prevents checkout before activation", checkout === undefined && quoteCalls === 0);
  browserContext.document.documentElement.getAttribute = function () { return "true"; };
  click(); await settle();
  var saved = JSON.parse(storage["checkam-receipts-v1"])[fp];
  check("payment browser: receipt saved before checkout, customer email supplied", !!checkout && saved.token && saved.txRef === checkout.tx_ref && checkout.customer.email === emailInput.value);
  var firstRef = checkout.tx_ref;
  checkout.onclose(); await settle(); click(); await settle();
  check("payment browser: cancelled checkout reuses the same order", checkout.tx_ref === firstRef && quoteCalls === 1);
  failBrowserVerify = true;
  checkout.callback({ transaction_id: 125 }); await settle();
  saved = JSON.parse(storage["checkam-receipts-v1"])[fp];
  check("payment browser: failed verification saves transaction for retry", saved.transactionId === 125 && !wall.isUnlocked(fp));
  failBrowserVerify = false;
  verifiedData = { status: "successful", tx_ref: firstRef, currency: "NGN", amount: 3000 };
  click(); await settle();
  check("payment browser: retry confirms payment without another quote", wall.isUnlocked(fp) && quoteCalls === 1 && unlockCount === 1);
  wall = loadPaywall();
  check("payment browser: reload restores paid receipt", await wall.restore(fp));
  // A different statement must never display the previous statement's quote.
  wall.mount({ innerHTML: "" }, payAudit, { holderType: "business" }, "d".repeat(64), function () {});
  storage = {};
  browserContext.localStorage.setItem = function () { throw new Error("storage blocked"); };
  checkout = null;
  click(); await settle();
  check("payment browser: blocked storage prevents taking payment", checkout === null && !button.disabled);
}

paymentFlowTests().then(async function () {
  await require("./charge_care_tests.js")(check);
  var exports = { exports: {} };
  var store = {};
  require("node:vm").runInNewContext(readSrc("/../js/paywall.js"), {
    module: exports, TextEncoder: TextEncoder, crypto: require("node:crypto").webcrypto,
    localStorage: { getItem: () => JSON.stringify(store) }
  });
  var receiptApi = exports.exports;
  var ledger = [T(0, D(2026, 5, 1), "NIP to Vendor", 3200, 0), T(1, D(2026, 5, 2), "BANK FEE", 10, 0)];
  var fingerprint = await receiptApi.fingerprint(ledger);
  var unrelated = await receiptApi.fingerprint([ledger[0], { ...ledger[1], debit: 20 }]);
  var normalised = await receiptApi.fingerprint([{ ...ledger[1], narration: " bank   fee ", chargeType: "eft" }, ledger[0]]);
  check("receipts: equal periods and row counts cannot identify different ledgers", /^[0-9a-f]{64}$/.test(fingerprint) && fingerprint !== unrelated);
  check("receipts: parser row order, spacing and fee classification do not change identity", fingerprint === normalised);
  var summary = { period: { from: ledger[0].date, to: ledger[1].date }, txnCount: 2 };
  var oldBasis = [summary.period.from.toISOString().slice(0, 10), summary.period.to.toISOString().slice(0, 10), 2].join("|");
  var oldKey = require("node:crypto").createHash("sha256").update(oldBasis).digest("hex");
  store[oldKey] = { txRef: "earlier-order", token: "receipt" };
  check("receipts: older keys can link to the saved copy without unlocking a newly scanned ledger",
    await receiptApi.legacyReceiptKey({ summary }) === oldKey && !receiptApi.isUnlocked(fingerprint));
  require("./mobile_ui_tests.js")(check);
  require("./mobile_report_tests.js")(check);
  require("./bank_picker_tests.js")(check);
  require("./paid_reports_tests.js")(check);
  require("./complaint_tracker_tests.js")(check);
  return require("./file_chooser_tests.js")(check);
}).then(function () {
  return require("./restore_access_tests.js")(check);
}).then(function () {
  return require("./word_export_tests.js")(check);
}).then(function () {
  return require("./admin_billing_tests.js")(check);
}).then(function () {
  return require("./payment_confirmation_tests.js")(check);
}).then(function () {
  return require("./trial_tests.js")(check);
}).catch(function (error) {
  check("payment flow tests completed", false, error.stack);
}).then(function () {
/* ---------------- report ---------------- */
console.log("==========================================");
console.log("  PASSED: " + passed + "   FAILED: " + failed);
console.log("==========================================");
if (failed) {
  failures.forEach(function (f) { console.log("  ✗ " + f); });
  process.exit(1);
}
});
