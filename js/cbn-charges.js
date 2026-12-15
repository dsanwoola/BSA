/* Source register and machine-readable banking charge limits. */
(function (global) {
  "use strict";

  var publications = Object.freeze({
    guide2020: Object.freeze({
      title: "CBN Guide to Charges 2020",
      reference: "FPR/DIR/GEN/CIR/07/042",
      effectiveFrom: "2020-01-01",
      url: "https://www.cbn.gov.ng/Out/2022/CCD/Guide%20to%20Charges%20by%20Banks%20Other%20Financial%20and%20Non-Financial%20Institutions%20eff%20Jan%201%202020.pdf"
    }),
    guideDraft2026: Object.freeze({
      title: "CBN April 2026 Exposure Draft",
      reference: "FPR/DIR/PUB/CIR/001/015",
      publishedOn: "2026-04-21",
      status: "draft",
      url: "https://www.cbn.gov.ng/Out/2026/CCD/Signed%20Guide%20to%20Charges%20April%202026.pdf"
    }),
    atm2025: Object.freeze({
      title: "CBN Review of ATM Transaction Fees",
      reference: "FPR/DIR/GEN/CIR/001/002, revising §10.7",
      effectiveFrom: "2025-03-01",
      url: "https://www.cbn.gov.ng/Out/2025/FPRD/ATM%20FEE%20CIRCULAR.pdf"
    }),
    cash2024: Object.freeze({
      title: "CBN Processing Fees on Cash Deposits",
      reference: "BSD/DIR/PUB/LAB/017/007",
      effectiveFrom: "2024-05-06",
      url: "https://www.cbn.gov.ng/Out/2024/CCD/PROCESSING%20FEES%20ON%20CASH%20DEPOSITS-%20MAY%202024.pdf"
    }),
    atmOperations2026: Object.freeze({
      title: "CBN ATM Operations Guidelines",
      reference: "PSP/DIR/PUB/CIR/001/003",
      effectiveFrom: "2026-03-13",
      url: "https://www.cbn.gov.ng/Out/2026/CCD/ATM%20Guidelines.pdf"
    }),
    cash2026: Object.freeze({
      title: "CBN Revised Cash-Related Policies",
      reference: "FPRD/DIR/PUB/CIR/001/011",
      effectiveFrom: "2026-01-01",
      url: "https://www.cbn.gov.ng/Out/2025/CCD/CIRCULAR%20ON%20REVISED%20CASH-RELATED%20POLICIES.pdf"
    }),
    tax2026: Object.freeze({
      title: "Nigeria Tax Act 2025",
      reference: "Act No. 7 of 2025",
      effectiveFrom: "2026-01-01",
      url: "https://nass.gov.ng/documents/download/11249"
    })
  });

  // Draft comparisons have their own data and cannot be selected by activeOn.
  var draft = Object.freeze({
    publication: publications.guideDraft2026,
    eft: Object.freeze({ clause: "7.2.1–7.2.2", page: 18, intraBank: 0,
      tiers: Object.freeze([[5000, 0], [50000, 10], [Infinity, 50]].map(Object.freeze)) }),
    cardMaintenance: Object.freeze({ clause: "8.2.2", page: 19, max: 0 }),
    camf: Object.freeze({ clause: "3.1 and Guidance Notes 2.1", page: 11,
      perMille: Object.freeze({ 2026: 0.5, 2027: 0 }) })
  });
  var records = {
    eft: ["guide2020", "10.2", { tiers: [[5000, 10], [50000, 25], [Infinity, 50]] }],
    camf: ["guide2020", "3.1 and glossary", { perMille: 1, accounts: ["current"] }],
    card_maintenance: ["guide2020", "10.4.2", { max: 50, accounts: ["savings"], unit: "quarter" }],
    card_issuance: ["guide2020", "10.5.1–10.5.3 and 10.6.1–10.6.3", { max: 1000 }],
    atm_legacy: ["guide2020", "10.7", { era: "pre2025", before: "2025-03-01", onUs: 0, notOnUsFee: 35, freeNotOnUsPerMonth: 3 }],
    atm: ["atm2025", "", { era: "post2025", onUs: 0, onSitePer20k: 100, offSiteMaxPer20k: 600, chunk: 20000 }],
    atm_operations: ["atmOperations2026", "1 and 7(d)", { basis: "disclosure" }],
    hardware_token: ["guide2020", "10.1.1 and 10.1.3", { max: 2500, vat: true }],
    bills_payment: ["guide2020", "10.1.4", { max: 500, vat: true, perUnit: "beneficiary" }],
    rtgs: ["guide2020", "10.3", { max: 950, vat: true }],
    standing_order: ["guide2020", "9.6", { max: 50, vat: true, perUnit: "transaction" }],
    stopped_cheque: ["guide2020", "9.9", { max: 500, vat: true, perUnit: "order" }],
    counter_cheque: ["guide2020", "11.16.2", { max: 50, vat: true, perUnit: "leaflet" }],
    statement_request: ["guide2020", "11.4", { max: 20, vat: true, perUnit: "page" }],
    bulk_payment: ["guide2020", "10.9", { max: 15, vat: true, perUnit: "beneficiary" }],
    cashback_purchase: ["guide2020", "10.14", { max: 100, vat: true, perUnit: "₦20,000" }],
    cheque_book: ["guide2020", "11.16.1", { basis: "cost_recovery" }],
    bank_draft: ["guide2020", "9.1", { current: 300, savings: 500, nonCustomerBase: 500, nonCustomerRate: 0.001 }],
    sms_alert: ["guide2020", "10.10.1", { basis: "cost_recovery" }],
    email_alert: ["guide2020", "10.10.2", { max: 0 }],
    pin_reset: ["guide2020", "10.11–10.12", { max: 0 }],
    account_closure: ["guide2020", "11.2", { max: 0 }],
    account_reactivation: ["guide2020", "11.1", { max: 0 }],
    letter_of_discharge: ["guide2020", "11.8", { max: 0 }],
    draft_repurchase: ["guide2020", "9.2", { max: 0 }],
    cash_deposit_suspension: ["cash2024", "", { max: 0, through: "2024-09-30" }],
    excess_cash_deposit: ["cash2026", "1", { max: 0 }],
    electronic_stamp_duty: ["tax2026", "184(i) and duty schedule item 48", { amount: 50, threshold: 10000 }],
    excess_cash_withdrawal: ["cash2026", "2, 5 and 10", {
      individual: { threshold: 500000, rate: 0.03 },
      business: { threshold: 5000000, rate: 0.05 }
    }]
  };

  function citation(id) {
    var row = records[id];
    var source = publications[row[0]];
    return source.title + " (" + source.reference + (row[1] ? ", §" + row[1] : "") +
      ", effective " + source.effectiveFrom + ")";
  }

  var entries = {};
  Object.keys(records).forEach(function (id) {
    var row = records[id];
    entries[id] = Object.freeze(Object.assign({}, row[2], {
      publication: row[0], effectiveFrom: publications[row[0]].effectiveFrom, citation: citation(id),
      clause: row[1], url: publications[row[0]].url
    }));
  });
  function activeOn(date, ids) {
    if (!(date instanceof Date) || !Number.isFinite(date.getTime())) return null;
    var day = String(date.getFullYear()).padStart(4, "0") + "-" +
      String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0");
    return ids.map(function (id) { return entries[id]; }).filter(function (rule) {
      return rule && day >= rule.effectiveFrom && (!rule.before || day < rule.before) && (!rule.through || day <= rule.through);
    }).sort(function (a, b) { return b.effectiveFrom.localeCompare(a.effectiveFrom); })[0] || null;
  }

  var api = Object.freeze({ publications: publications, entries: Object.freeze(entries), activeOn: activeOn, draft: draft });
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else global.CBN_CHARGES = api;
})(typeof window !== "undefined" ? window : globalThis);
