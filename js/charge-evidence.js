(function (root) {
  "use strict";
  const node = typeof module !== "undefined" && module.exports;
  const rules = node ? require("./rules.js") : root.CBN_RULES;
  const banks = node ? require("./bank-profiles.js") : root.CBN_BANK_PROFILES;
  const patterns = node ? require("./patterns.js") : root.CBN_PATTERNS;
  const round = rules.r2;
  const money = n => "₦" + n.toFixed(2);
  const ref = t => String(t.reference || t.ref || "").trim().toUpperCase();
  const day = t => Date.UTC(t.date.getFullYear(), t.date.getMonth(), t.date.getDate()) / 86400000;
  const validDate = t => Number.isFinite(t.date?.getTime?.());
  const reversal = t => /\b(REVERSAL|REVERSED|REFUND|REVERSE|RVSL|RVSLD|REV|REVERSED PAYMENT|REVERSED TRF)\b/.test(patterns.norm(t.narration));
  function add(map, key, row) {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(row);
  }

  function smsPeriod(t) {
    const n = patterns.norm(t.narration);
    const range = n.match(/\b(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})\s*(?:TO|-)\s*(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})\b/);
    if (range) return range[1] + " to " + range[2];
    const month = n.match(/\b(?:\d{1,2}\s*)?(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*(?:\s+\d{1,2})?(?:\s*(?:TO|-)\s*(?:\d{1,2}\s*)?(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*(?:\s+\d{1,2})?)?(?:[ ,/-]+20\d{2})?\b/);
    if (!month) return "";
    const year = t.date.getFullYear() - ("JANFEBMARAPRMAYJUNJULAUGSEPOCTNOVDEC".indexOf(month[1]) / 3 > t.date.getMonth() ? 1 : 0);
    const label = month[0].replace(/[ ,/-]+20\d{2}$/, "");
    return (/^[A-Z]+$/.test(label) ? month[1] : label) + " " + (month[0].match(/20\d{2}$/)?.[0] || year);
  }

  function sms(t, vat, profile) {
    const narration = patterns.norm(t.narration);
    const stated = narration.replace(/\b20\d\d\b/g, "").match(/\b(\d{1,5})\s*(?:SMS|MESSAGES?|ALERTS?|UNITS?)\b|\b(?:COUNT|QTY|UNITS?)\s*[:=]\s*(\d{1,5})\b/);
    const price = narration.match(/(?:@|\bAT\b)\s*(?:NGN|N|₦)?\s*(\d+(?:\.\d{1,2})?)/);
    const count = stated ? Number(stated[1] || stated[2]) : null;
    const advertised = datedTariff(profile, t.date)?.smsUnitMax?.(t.date);
    const unit = price ? Number(price[1]) : advertised ?? rules.sms.unitMax(t.date);
    const period = smsPeriod(t);
    const options = [];
    if (unit > 0) {
      for (const included of [false, true]) {
        if (included && vat) continue;
        const quantity = count || Math.round(t.debit / (unit * (included ? 1 + rules.vatRate(t.date) : 1)));
        const service = round(unit * quantity);
        const tax = included ? round(service * rules.vatRate(t.date)) : vat?.debit;
        if (quantity > 0 && Math.abs(service + (included ? tax : 0) - t.debit) < 0.011) {
          options.push({ quantity, service, tax, included });
        }
      }
    }
    const match = options.length === 1 ? options[0] : null;
    const breakdown = [
      period ? "Billing period " + period : "Billing period unspecified",
      "Messages " + (count || match?.quantity || "unknown") + (!count && match ? " (estimated)" : ""),
      "Unit cost " + (unit >= 0 ? money(unit) + (price ? " stated" : " benchmark") : "unverified"),
      "Service " + (match ? money(match.service) : vat ? money(t.debit) : "unconfirmed"),
      "VAT " + (vat ? money(vat.debit) + " separate" : match?.included ? money(match.tax) + " estimated" : "unconfirmed"),
      "Total debited " + money(round(t.debit + (vat?.debit || 0)))
    ];
    return { period, match, breakdown: breakdown.join(" · "), count, unit };
  }

  function channel(t, parent) {
    const text = patterns.norm(t.narration + " " + (parent?.narration || ""));
    if (/\b(RTGS|SWIFT|OFFSHORE|INTERNATIONAL|BULK|NEFT|BRANCH|COUNTER)\b/.test(text)) return "special route";
    if (/\bUSSD\b/.test(text)) return "USSD";
    if (/\b(APP|MOBILE|MOB)\b/.test(text)) return "mobile";
    if (/\b(CIB|INTERNET|WEB|ONLINE)\b/.test(text)) return "internet";
    if (/\bNIP\b/.test(text)) return "NIP";
    return "unspecified";
  }

  function datedTariff(bank, date) {
    if (!bank) return null;
    if (["uba", "stanbic", "standardchartered"].includes(bank.id) && date.getFullYear() < 2026) return null;
    if (bank.id === "standardchartered" && date < new Date(2026, 2, 1)) return null;
    return bank.publicBankSchedule;
  }

  function prices(amount, date, separate) {
    return banks.list().flatMap(bank => {
      const tariff = datedTariff(bank, date);
      if (!tariff?.eftFeeFor && !tariff?.eftVatInclusiveFor) return [];
      const rate = 1 + rules.vatRate(date);
      const base = tariff.eftFeeFor ? tariff.eftFeeFor(amount, date) : round(tariff.eftVatInclusiveFor(amount, date) / rate);
      return [{ id: bank.id, name: bank.name, amount: separate ? base : round(base * rate), url: bank.sourceUrl }];
    });
  }

  function linkDuty(findings, rows, reversed, evidence, ctx) {
    const byRef = new Map(), byDay = new Map(), claims = new Map(), proposals = new Map();
    for (const row of rows) {
      if (!validDate(row) || row.chargeType || reversed.has(row) || reversal(row)) continue;
      const leg = rules.levy.regime(row.date).trigger;
      const text = patterns.norm(row.narration);
      if (row[leg] < rules.levy.threshold || !row[leg] || !/\b(NIP|NEFT|RTGS|TRF|TRANSFER|FT|EFT|TFR)\b/.test(text)) continue;
      if (/\b(SALARY|PAYROLL|OWN ACCOUNT|SELF TRANSFER)\b/.test(text)) continue;
      if (ref(row).length >= 6) add(byRef, leg + ref(row), row);
      add(byDay, day(row), row);
    }
    for (const f of findings) {
      const t = f.txn;
      if (f.type !== "levy" || f.reversal || !validDate(t) || t.date < rules.coverageStart ||
          ctx.accountType === "domiciliary" || f.citation.startsWith("Statement evidence")) continue;
      const regime = rules.levy.regime(t.date);
      const count = t.debit / rules.levy.amount;
      if (!Number.isInteger(count) || count <= 0) continue;
      const exact = (byRef.get(regime.trigger + ref(t)) || []).filter(row => Math.abs(day(row) - day(t)) <= 3);
      const possible = exact.length ? exact : (byDay.get(day(t)) || []).filter(row =>
        (ref(t).length < 6 || ref(row).length < 6) && (count > 1 || Math.abs(row.index - t.index) <= 4));
      const basis = count + " × ₦50 = " + money(t.debit) + " · " + regime.trigger + "s of ₦10,000 or more";
      f.math = basis;
      if (possible.length !== count) {
        f.verdict = "review";
        f.reason = "The amount suggests " + count + " transfer(s). " + possible.length +
          " potential matches remain after checking the direction, date, reference, threshold and exemption wording. Request the bank’s transfer-by-transfer duty schedule.";
        continue;
      }
      proposals.set(f, { possible, exact: !!exact.length });
      possible.forEach(row => add(claims, row, f));
    }
    proposals.forEach(({ possible, exact }, f) => {
      if (possible.some(t => claims.get(t).length !== 1)) {
        f.verdict = "review";
        f.reason = "Multiple duty entries point to the same transfer. Request the linked references for each deduction.";
        return;
      }
      f.dutyTransfers = possible.map(evidence);
      const legacy = rules.levy.regime(f.txn.date).trigger === "debit" && /EMTL|ELECTRONIC MONEY TRANSFER LEVY/i.test(f.txn.narration);
      const established = exact && !legacy && !ctx.salaryAccount && /\b(EMTL|FGN|ELECTRONIC|TRANSFER)\b/i.test(f.txn.narration);
      if (established) { f.verdict = "compliant"; f.allowed = f.charged; }
      f.reason = (exact ? "Matched by shared reference. " : "Likely match based on date, direction and amount. ") +
        (established ? "Duty agrees with the qualifying transfer amount and count." :
          "Confirm the instrument, transfer references and any salary or same-owner exemption with the bank.");
    });
  }

  function explain(f) {
    if (f.verdict !== "review") return;
    const requests = {
      eft: "Original debit reference, transfer amount, channel and account tariff.",
      vat: "Tax invoice or the matching service fee and VAT computation.",
      levy: "Transfer references, duty schedule and any applicable exemptions.",
      sms_alert: "Itemised alert log, billing dates, unit cost and VAT invoice.",
      atm_fee: "Withdrawal reference, ATM operator, location and disclosed surcharge.",
      camf: "Monthly eligible debit turnover and agreed maintenance rate.",
      bank_draft: "Draft value, account type and payer status.",
      unknown_charge: "Service name, related transaction, tariff clause and evidence of consent.",
      suspect_transfer: "Payment instruction or beneficiary receipt and a separate fee advice."
    };
    const t = f.txn;
    f.checked = f.typeName + " · " + money(f.charged) + " · " + (ref(t) ? "reference " + ref(t) : "no reference on this row") +
      (f.related ? " · linked debit " + money(f.related.amount) : "");
    f.needed = requests[f.type] || "Request the itemised calculation and dated tariff for " + f.typeName + " quoting the date and amount above.";
  }

  const api = { reversal, sms, channel, prices, linkDuty, explain };
  if (node) module.exports = api;
  else root.CHECKAM_EVIDENCE = api;
})(typeof window !== "undefined" ? window : globalThis);
