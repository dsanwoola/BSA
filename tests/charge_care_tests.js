"use strict";
const fs = require("node:fs");
const vm = require("node:vm");
const engine = require("../js/engine.js");
const report = require("../js/report.js");
const parser = require("../js/parser.js");
const care = require("../js/bank-care.js");
const kit = require("../js/complaint-kit.js");

module.exports = async function (check) {
  const context = { accountType: "current", holderType: "business", bankId: "uba", product: "SME Current" };
  function row(index, narration, debit, credit = 0, reference = "REF123456") {
    return { index, narration, debit, credit, date: new Date(2026, 6, 14), reference };
  }
  const rows = [
    row(0, "NIP TRF TO VENDOR", 20000),
    row(1, "COMM ON NIP", 25),
    row(2, "VAT ON COMM", 1.88),
    row(3, "FGN STAMP DUTY", 50)
  ];
  let audit = engine.audit(rows, context);
  const duty = audit.findings.find(f => f.type === "levy");
  check("duty schedule shows the linked outgoing transfer and charge arithmetic",
    duty.verdict === "compliant" && duty.dutyTransfers[0].amount === 20000 && duty.math.includes("1 × ₦50"));
  check("bank comparison provides product, channel and tariff source",
    audit.findings[0].account === "SME Current" && audit.findings[0].channel === "NIP" &&
    report.renderFindings(audit, "all").includes("Compare bank fees"));
  const reversed = engine.audit(rows.concat([
    row(4, "RVSL NIP", 0, 20000), row(5, "REV COMMISSION", 0, 25), row(6, "VAT REFUND", 0, 1.88)
  ]), context);
  check("reversal groups original debit, commission and VAT with their own credits",
    reversed.reversedTransactions[0].components.every(c => c.credit.amount === c.amount) &&
    reversed.reversedTransactions[0].components.length === 2 && !reversed.findings[2].dutyTransfers);
  const sms = engine.audit([row(0, "SMS ALERT JUNE 2026 10 SMS @ 6", 60), row(1, "VAT", 4.5),
    row(2, "SMS ALERT JUNE 2026", 120, 0, "SMS234567")], context);
  check("SMS repeated period remains review even for different billed amounts", sms.findings[0].verdict === "review" &&
    sms.findings[2].reason.includes("2 SMS debits") && sms.findings[0].math.includes("VAT ₦4.50 separate"));
  const mismatch = parser.locateDifferences([{ ...row(0, "SERVICE CHARGE", 100), sourceRow: 10, sourcePage: 5, balance: 1000 }], [],
    { checks: [{ ok: false, label: "Total debits", expected: 500, actual: 600, difference: 100 }] });
  check("summary difference identifies candidate PDF row", mismatch.summaryDifferences[0].candidates[0].row === 10);
  const partial = [{ ...row(0, "Opening payment", 1), balance: 1000 },
    { ...row(1, "Debit without balance", 125), balance: null }, { ...row(2, "Transfer", 25), balance: 850 }];
  check("balance checks include transactions between printed balances",
    parser.integrityCheck(partial).ratio === 1 && !parser.locateDifferences(partial).balanceGaps.length);
  check("foreign currency product prevents domestic price comparison",
    engine.audit(rows, { ...context, product: "USD Business Account" }).findings[0].verdict === "review");
  const unresolved = engine.audit([row(0, "UNKNOWN PRODUCT FEE", 90)], context);
  check("unresolved charges include evidence and a bank information request",
    unresolved.findings[0].checked && unresolved.findings[0].needed && care.letter(unresolved, "UBA").includes("explain"));
  const schedule = care.schedule(unresolved, "UBA");
  const pdf = kit.pdf(schedule);
  check("downloadable PDF has an audit schedule and valid cross-reference offset",
    pdf.startsWith("%PDF-1.4") && pdf.includes("UNKNOWN PRODUCT FEE") && pdf.slice(Number(pdf.match(/startxref\n(\d+)/)[1])).startsWith("xref"));
  const docs = new Map(), sent = [];
  const db = {
    collection: name => ({ doc: id => ({ key: name + "/" + id,
      get: async () => ({ data: () => docs.get(name + "/" + id) }),
      update: async patch => Object.assign(docs.get(name + "/" + id), patch) }) }),
    runTransaction: async fn => fn({
      get: async ref => ({ data: () => docs.get(ref.key) }),
      create: (ref, data) => docs.set(ref.key, data),
      set: (ref, data) => docs.set(ref.key, data),
      update: (ref, patch) => Object.assign(docs.get(ref.key), patch)
    })
  };
  const sandbox = {
    exports: {}, Buffer, AbortSignal,
    require: name => {
      if (name === "./payments.js") return { ALLOWED_ORIGINS: new Set(["https://checkam.ng"]), validTxRef: () => false };
      if (name === "./trials.js") return { checkTrial: async (_, input) => [input.valid ? 200 : 403] };
      if (name === "./complaint-kit.js") return kit;
      if (name === "firebase-admin/firestore") return { getFirestore: () => db };
      if (name === "firebase-functions/params") return { defineSecret: () => ({ value: () => "test" }) };
      if (name === "firebase-functions/v2/https") return { onRequest: (_, handler) => handler };
      return require(name);
    },
    fetch: async (_, options) => { sent.push(JSON.parse(options.body)); return { ok: true, json: async () => ({ message_id: "example" }) }; }
  };
  vm.runInNewContext(fs.readFileSync(require.resolve("../functions/complaints.js"), "utf8"), sandbox);
  const payload = { fingerprint: "a".repeat(64), bankId: "uba", trial: { valid: true, token: "c".repeat(64) }, requestId: "b".repeat(32),
    action: "send", approved: true, directoryDate: kit.checked, recipient: kit.banks.uba.email,
    replyTo: "customer@example.org", text: care.letter(unresolved, "UBA"), report: schedule };
  async function submit(patch) {
    const res = { set() {}, status(code) { this.code = code; return this; }, json(value) { this.body = value; } };
    await sandbox.exports.submitComplaint({ method: "POST", get: () => "https://checkam.ng", is: () => true,
      body: { ...payload, ...patch } }, res);
    return res;
  }
  check("submission requires a valid entitlement and explicit approval",
    (await submit({ trial: {} })).code === 403 && (await submit({ approved: false })).code === 400);
  check("submission rejects arbitrary recipients", (await submit({ recipient: "other@example.org" })).code === 400 && !sent.length);
  const result = await submit({});
  await submit({});
  check("approved submission sends the reviewed PDF exactly once and records provider acceptance",
    result.body.status === "sent" && sent.length === 1 && sent[0].to[0] === kit.banks.uba.email &&
    Buffer.from(sent[0].attachments[0].content, "base64").toString("ascii") === pdf &&
    (await submit({ action: "status" })).body.status === "sent");
};
