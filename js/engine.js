/* =========================================================================
 * AUDIT ENGINE
 * -------------------------------------------------------------------------
 * Deterministic, date-aware evaluation of every detected bank charge
 * against the CBN rules knowledge base (rules.js).
 *
 * Verdicts:
 *   violation  – provably above the CBN cap, or a charge that must be free.
 *                Carries a refund amount and the supporting arithmetic.
 *   compliant  – provably within the cap in force on that date.
 *   review     – the auditor cannot decide from the statement alone.
 *                IT NEVER GUESSES: unrecognized or ambiguous charges land
 *                here with an explanation of what to check.
 *   advisory   – recognized charge whose cap is "cost recovery" or
 *                depends on a count (pages, SMS, beneficiaries) the
 *                statement does not reveal.
 *
 * False-positive policy: a VIOLATION is only declared when the charge
 * exceeds the cap under the MOST GENEROUS lawful interpretation
 * (VAT-inclusive reading, all credits counted
 * as levy-eligible, same-name exclusions ignored). Anything softer is
 * review/advisory. This is what makes the report safe to send to a bank.
 * ========================================================================= */

(function (global) {
  "use strict";

  var RULES = (typeof module !== "undefined" && module.exports)
    ? require("./rules.js") : global.CBN_RULES;
  var PATTERNS = (typeof module !== "undefined" && module.exports)
    ? require("./patterns.js") : global.CBN_PATTERNS;
  var BANKS = (typeof module !== "undefined" && module.exports)
    ? require("./bank-profiles.js") : global.CBN_BANK_PROFILES;

  var EVIDENCE = typeof module !== "undefined" && module.exports ? require("./charge-evidence.js") : global.CHECKAM_EVIDENCE;
  var r2 = RULES.r2;
  var TOL = 0.015; // one-and-a-half kobo arithmetic tolerance

  /* ---------------- small helpers ---------------- */

  function monthKey(dt) { return dt.getFullYear() + "-" + String(dt.getMonth() + 1).padStart(2, "0"); }
  function quarterKey(dt) { return dt.getFullYear() + "-Q" + (Math.floor(dt.getMonth() / 3) + 1); }
  function fmtN(n) {
    return "₦" + Number(n).toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function sameDay(a, b) {
    return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  }
  function daysBetween(a, b) { return Math.abs(a - b) / 86400000; }
  function civilDay(date) { return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000; }

  /** Is the calendar month (y, m0) fully inside [minD, maxD]? */
  function monthFullyCovered(minD, maxD, y, m0) {
    var first = new Date(y, m0, 1);
    var last = new Date(y, m0 + 1, 0);
    return minD <= first && maxD >= last;
  }

  /** Allowed ceiling for a fee with an ex-VAT cap:
   *  if the bank charged VAT on a separate line, the fee line itself must
   *  respect the ex-VAT cap; if not, give it the benefit of a bundled-VAT
   *  reading. */
  function capWithVat(cap, txn, rate) {
    return txn.hasSeparateVat ? cap : r2(cap * (1 + rate));
  }

  function profileFor(ctx) { return BANKS ? BANKS.get((ctx && ctx.bankId) || "other") : null; }

  function bankSourceText(profile) {
    if (!profile || profile.id === "other") return "";
    return " Bank source checked: " + profile.name + " — " + profile.sourceLabel + (profile.sourceUrl ? " (" + profile.sourceUrl + ")" : "") + ".";
  }

  function bankNoteFor(profile, type) {
    if (!profile || profile.id === "other") return "";
    var sched = profile.publicBankSchedule || {};
    var bits = [];
    if (type === "eft" && (sched.eftFeeFor || sched.eftVatInclusiveFor)) bits.push("bank publishes transfer-fee bands; BSA shows them alongside the official CBN ceiling");
    if (type === "sms_alert" && sched.smsUnitMax) bits.push("bank publishes SMS alert unit cost");
    if ((type === "card_issuance" || type === "card_maintenance") && (sched.cardIssuanceMax || sched.cardIssuanceVatInclusiveMax || sched.cardMaintenanceMax)) bits.push("bank publishes card-charge figures");
    if (type === "atm_fee" && (sched.atmOnsitePer20k || sched.atmOnsiteVatInclusivePer20k || sched.atmOffsitePer20k || sched.atmOffsiteVatInclusivePer20k)) bits.push("bank publishes ATM fee figures");
    if ((type === "cheque_book" || type === "stopped_cheque" || type === "returned_unfunded") && (sched.chequeBook50Max || sched.chequeBook100Max || sched.stoppedChequeMax || sched.returnedUnfunded)) bits.push("bank publishes cheque/returned-item figures");
    return bits.length ? " Bank comparison: " + bits.join("; ") + "." : "";
  }

  function mkFinding(txn, verdict, allowed, reason, citation, math) {
    var excess = 0;
    if (verdict === "violation") {
      excess = allowed === 0 ? txn.debit : r2(Math.max(0, txn.debit - allowed));
    }
    return {
      txnIndex: txn.index, txn: txn, type: txn.chargeType,
      typeName: RULES.typeNames[txn.chargeType] || txn.chargeType,
      verdict: verdict,
      allowed: allowed, charged: txn.debit, excess: excess,
      reason: reason, citation: citation, math: math || ""
    };
  }

  function withBankContext(f, profile) {
    if (!f || !profile || profile.id === "other") return f;
    f.bankProfile = { id: profile.id, name: profile.name, confidence: profile.confidence, sourceLabel: profile.sourceLabel, sourceUrl: profile.sourceUrl };
    var note = bankNoteFor(profile, f.type);
    if (note && f.reason.indexOf("Bank comparison:") === -1) f.reason += note;
    var src = bankSourceText(profile);
    if (src && f.citation.indexOf(profile.sourceLabel) === -1) f.citation += src;
    return f;
  }

  /* =====================================================================
   * MAIN ENTRY
   * txns: [{ index, date: Date, narration, debit, credit }]
   * ctx:  { accountType: 'savings'|'current'|'domiciliary',
   *         holderType: 'individual'|'business'|'government',
   *         salaryAccount: bool,
   *         overrides: { txnIndex: chargeType|'ignore' } }
   * ===================================================================== */
  function audit(txns, ctx) {
    ctx = ctx || {};
    var overrides = ctx.overrides || {};
    var holderClass = ctx.holderType === "individual" ? "individual" : "business";
    var bankProfile = profileFor(ctx);

    /* ---- 1. classify ---- */
    txns.forEach(function (t) {
      t.chargeType = null; t.hasSeparateVat = false; t.vatLinkIndex = null;
      t.vatParent = null; t._feeParent = null; t.autoCleared = false;
      var ov = overrides[t.index];
      if (ov !== undefined) {
        t.chargeType = (ov === "ignore") ? null : ov;
        t.overridden = true;
        return;
      }
      t.overridden = false;
      if (t.debit > 0) {
        var c = PATTERNS.classify(t.narration);
        if (c) t.chargeType = c.type;
      }
    });

    /* ---- 1.5 disambiguate customer payments from bank fees ----
     * Customer-initiated transfers often contain words like "commission"
     * or "charge" (e.g. commissions the account holder pays its agents).
     * Vocabulary alone must never create a violation. */
    refineChargeClassification(txns);

    var minDate = null, maxDate = null;
    txns.forEach(function (t) {
      if (Number.isFinite(t.date?.getTime?.())) {
        if (!minDate || t.date < minDate) minDate = t.date;
        if (!maxDate || t.date > maxDate) maxDate = t.date;
      }
      // precompute context markers once — the linkage helpers below would
      // otherwise re-run these regexes millions of times on big statements
      if (t.debit > 0 && !t.chargeType) {
        var n = PATTERNS.norm(t.narration);
        t._isTransferDebit = PATTERNS.CONTEXT.transferDebit.test(n);
        t._isAtmWd = PATTERNS.CONTEXT.atmWithdrawal.test(n);
      } else {
        t._isTransferDebit = false; t._isAtmWd = false;
      }
    });

    /* ---- 2. pair VAT lines with their parent fee ---- */
    var charges = txns.filter(function (t) { return t.chargeType && t.debit > 0; });
    var feesByDay = new Map(), transfersByDay = new Map(), transfersByReference = new Map(), atmsByReference = new Map();
    var creditsByReference = new Map(), vatByFee = new Map();
    function addTo(index, key, row) {
      if (!index.has(key)) index.set(key, []);
      index.get(key).push(row);
    }
    txns.forEach(function (t) {
      if (!Number.isFinite(t.date?.getTime?.())) return;
      var day = civilDay(t.date);
      if (t.chargeType && t.chargeType !== "vat" && t.debit > 0) addTo(feesByDay, day, t);
      var ref = statementReference(t);
      if (t._isTransferDebit || t.autoCleared) {
        addTo(transfersByDay, day, t);
        if (ref.length >= 6) addTo(transfersByReference, ref, t);
      }
      if (t._isAtmWd && ref.length >= 6) addTo(atmsByReference, ref, t);
      if (t.credit > 0 && ref.length >= 6 && EVIDENCE.reversal(t)) {
        addTo(creditsByReference, ref, t);
      }
    });
    var transferMatches = new Map(), transferUse = new Map(), reversals = new Map(), reversalUse = new Map();
    var ambiguousReversals = new Set();
    txns.forEach(function (t) {
      if (!(t.debit > 0) || !Number.isFinite(t.date?.getTime?.())) return;
      var ref = statementReference(t);
      if (t.chargeType === "unknown_charge" && !t.overridden && ref.length >= 6 &&
          /\b(COMM|COMMISSION|TRF CHG)\b/.test(PATTERNS.norm(t.narration)) && isFeeLikeAmount(t.debit, t.date)) {
        var inferred = matchTransfer(t, transfersByDay, transfersByReference);
        if (inferred && inferred.method === "shared reference") t.chargeType = "eft";
      }
      if (t.chargeType === "eft") {
        var match = matchTransfer(t, transfersByDay, transfersByReference);
        if (match) { transferMatches.set(t, match); addTo(transferUse, match.parent, t); }
      }
      var credits = (creditsByReference.get(ref) || []).filter(function (credit) {
        var delta = civilDay(credit.date) - civilDay(t.date);
        return delta >= 0 && delta <= 30 && Math.round(credit.credit * 100) === Math.round(t.debit * 100);
      });
      if (credits.length > 1) ambiguousReversals.add(t);
      credits.forEach(function (credit) { addTo(reversalUse, credit, t); });
      if (credits.length === 1) reversals.set(t, credits[0]);
    });
    reversals.forEach(function (credit, charge) {
      if (reversalUse.get(credit).length !== 1) {
        reversals.delete(charge);
        ambiguousReversals.add(charge);
      }
    });
    charges.filter(function (t) { return t.chargeType === "vat"; }).forEach(function (v) {
      if (!Number.isFinite(v.date?.getTime?.())) return;
      var rate = RULES.vatRate(v.date);
      var day = civilDay(v.date);
      var ref = statementReference(v);
      var nearby = [-1, 0, 1].flatMap(function (offset) { return feesByDay.get(day + offset) || []; });
      var candidates = nearby.filter(function (f) {
        var feeRef = statementReference(f);
        if (f.hasSeparateVat || Math.abs(r2(f.debit * rate) - v.debit) > 0.06) return false;
        if (ref.length >= 6 && feeRef.length >= 6) return ref === feeRef;
        return day === civilDay(f.date) && Math.abs(f.index - v.index) === 1;
      });
      var exact = candidates.filter(function (f) { return ref.length >= 6 && ref === statementReference(f); });
      if (exact.length) candidates = exact;
      var best = candidates.length === 1 ? candidates[0] : null;
      if (best) { vatByFee.set(best, v); best.hasSeparateVat = true; v.vatLinkIndex = best.index; v.vatParent = best; }
    });

    /* ---- 3. evaluate each charge ---- */
    var findings = [], smsPeriods = new Map();
    charges.forEach(function (t) {
      if (!Number.isFinite(t.date?.getTime?.()) || t.date < RULES.coverageStart) {
        findings.push(mkFinding(t, "review", null,
          "The transaction date is missing, invalid, or earlier than the verified CBN register. Confirm the date and applicable regulation.",
          "CBN Guide to Charges 2020 — effective date"));
        return;
      }
      var match = transferMatches.get(t);
      var rivals = match ? transferUse.get(match.parent).filter(function (fee) { return !reversals.has(fee); }) : [];
      var exactRivals = rivals.filter(function (fee) { return transferMatches.get(fee).method === "shared reference"; });
      if (rivals.length > 1 && !(exactRivals.length === 1 && exactRivals[0] === t)) match = null;
      var credit = reversals.get(t);
      var finding = credit
        ? mkFinding(t, "advisory", null, "A reversal credit matches this fee by reference and amount. The fee has been excluded from the overcharge estimate.", "Statement evidence")
        : evaluate(t, ctx, holderClass, bankProfile, match, atmsByReference, vatByFee.get(t));
      if (ambiguousReversals.has(t) || (!credit && t.vatParent && reversals.has(t.vatParent))) {
        finding = mkFinding(t, "review", null,
          "A related reversal appears on the statement. Confirm which amount the bank credited before disputing this fee.", "Statement evidence");
      }
      if (match && reversals.has(match.parent) && !credit) {
        finding = mkFinding(t, "review", null, "The transfer was reversed. Its commission has no corresponding credit. Request the fee reversal advice.", RULES.eftCitationFor(t.date));
      }
      if (match) {
        finding.channel = EVIDENCE.channel(t, match.parent);
        finding.account = ctx.product || ctx.accountType;
        if (finding.channel !== "special route" && ctx.accountType !== "domiciliary" && finding.citation !== "Account product verification") {
          finding.comparison = EVIDENCE.prices(match.parent.debit, t.date, t.hasSeparateVat);
          var hasPrice = finding.comparison.some(function (row) { return row.id === bankProfile?.id; });
          finding.tariffCheck = (hasPrice ? "Public transfer tariff available. " : "No matching published bank price on file. ") +
            "Confirm any negotiated rates or waivers for " + (ctx.product || ctx.accountType || "this account") + " with the bank.";
        }
      }
      if (finding.billingPeriod && !credit) addTo(smsPeriods, finding.billingPeriod, finding);
      if (credit) finding.reversal = transactionEvidence(credit);
      if (match) finding.related = transactionEvidence(match.parent);
      var proposed = draftForFinding(t, ctx, match);
      if (proposed && !credit && finding.channel !== "special route" && finding.citation !== "Account product verification") finding.draft = proposed;
      findings.push(withBankContext(finding, bankProfile));
    });

    EVIDENCE.linkDuty(findings, txns, reversals, transactionEvidence, ctx);
    smsPeriods.forEach(function (items, period) {
      if (items.length < 2) return;
      items.forEach(function (item) {
        item.verdict = "review";
        item.reason = items.length + " SMS debits cite " + period + ". They may cover different batches. Compare the message logs for overlapping alerts.";
      });
    });
    findings.forEach(EVIDENCE.explain);
    var reversedTransactions = [];
    var feesByTransfer = new Map();
    transferMatches.forEach(function (match, fee) { addTo(feesByTransfer, match.parent, fee); });
    reversals.forEach(function (credit, original) {
      if (original.chargeType) return;
      var components = [];
      (feesByTransfer.get(original) || []).forEach(function (fee) {
        [fee, vatByFee.get(fee)].filter(Boolean).forEach(function (row) {
          var refund = reversals.get(row);
          components.push({ type: row.chargeType, amount: row.debit, credit: refund ? transactionEvidence(refund) : null });
        });
      });
      reversedTransactions.push({ original: transactionEvidence(original), credit: transactionEvidence(credit), components: components });
    });

    /* ---- 4. aggregate cross-checks ---- */
    /* Month coverage: trust the statement's own declared period (mined from
     * its hero/summary section) when it is wider than the transaction dates —
     * a quiet first week must not disqualify a fully-covered month. */
    var covFrom = (ctx.statementFrom instanceof Date && !isNaN(ctx.statementFrom) && ctx.statementFrom < minDate) ? ctx.statementFrom : minDate;
    var covTo = (ctx.statementTo instanceof Date && !isNaN(ctx.statementTo) && ctx.statementTo > maxDate) ? ctx.statementTo : maxDate;
    var aggregates = [];
    var reversedCredits = new Set(reversals.values());
    var netTxns = reversals.size ? txns.filter(function (t) { return !reversals.has(t) && !reversedCredits.has(t); }) : txns;
    aggCamf(netTxns, findings, ctx, covFrom, covTo, aggregates);
    aggLevy(netTxns, findings, ctx, aggregates);
    aggAtmFreeRule(netTxns, findings, covFrom, covTo, aggregates);
    aggCardMaintQuarter(netTxns, findings, ctx, aggregates);
    aggRepeatedCharges(charges.filter(function (t) { return !reversals.has(t); }), transferMatches, aggregates);
    var ambiguousIndices = new Set(Array.from(ambiguousReversals, function (t) { return t.index; }));
    aggregates.forEach(function (item) {
      if (item.verdict !== "violation" || !(item.txns || []).some(function (id) { return ambiguousIndices.has(id); })) return;
      item.verdict = "review";
      item.excess = 0;
      item.title = "Check related reversals";
      item.detail = "One or more charges in this calculation may have been credited. Confirm the reversal before using this cross-check to estimate an overcharge.";
    });

    /* ---- 5. summary ---- */
    var sum = { violation: 0, compliant: 0, review: 0, advisory: 0 };
    var refund = 0, chargesTotal = 0, reviewTotal = 0;
    findings.forEach(function (f) {
      sum[f.verdict] = (sum[f.verdict] || 0) + 1;
      chargesTotal = r2(chargesTotal + f.charged);
      if (f.verdict === "violation") refund = r2(refund + f.excess);
      if (f.verdict === "review") reviewTotal = r2(reviewTotal + f.charged);
    });
    aggregates.forEach(function (a) {
      if (a.verdict === "violation") refund = r2(refund + a.excess);
    });

    return {
      rulesVersion: RULES.metadata.version,
      reversedTransactions: reversedTransactions,
      findings: findings,
      aggregates: aggregates,
      summary: {
        counts: sum,
        totalCharges: chargesTotal,
        refundDue: refund,
        underReview: reviewTotal,
        period: { from: minDate, to: maxDate },
        coveragePeriod: { from: covFrom, to: covTo },
        txnCount: txns.length,
        chargeCount: charges.length
      },
      bankProfile: bankProfile ? { id: bankProfile.id, name: bankProfile.name, confidence: bankProfile.confidence, sourceLabel: bankProfile.sourceLabel, sourceUrl: bankProfile.sourceUrl, notes: bankProfile.notes || [] } : null
    };
  }

  /* =====================================================================
   * PER-CHARGE EVALUATORS
   * ===================================================================== */
  function evaluate(t, ctx, holderClass, bankProfile, transferMatch, atmsByReference, vat) {
    var rate = RULES.vatRate(t.date);

    switch (t.chargeType) {

      /* ---------- must-be-free charges ---------- */
      case "cot": case "account_closure": case "account_reactivation":
      case "pin_reset": case "email_alert": case "bvn_charge":
      case "otc_cheque_deposit_own": case "letter_of_discharge":
      case "draft_repurchase": {
        var rule = RULES.mustBeFree[t.chargeType];
        return mkFinding(t, "violation", 0,
          rule.name + " is prohibited — the CBN says this service must be FREE. The full amount is refundable.",
          rule.citation,
          "Permitted charge: ₦0.00 • Charged: " + fmtN(t.debit) + " • Refund due: " + fmtN(t.debit));
      }

      /* ---------- VAT lines ---------- */
      case "vat": {
        if (t.vatParent) {
          var expected = r2(t.vatParent.debit * rate);
          if (t.debit <= expected + TOL) {
            return mkFinding(t, "compliant", expected,
              "VAT correctly computed at " + (rate * 100) + "% of the " + fmtN(t.vatParent.debit) + " fee on the same day.",
              "Finance Act 2019 — VAT " + (rate * 100) + "%",
              fmtN(t.vatParent.debit) + " × " + (rate * 100) + "% = " + fmtN(expected));
          }
          return mkFinding(t, "violation", expected,
            "VAT charged is more than " + (rate * 100) + "% of the linked fee.",
            "Finance Act 2019 — VAT " + (rate * 100) + "%",
            "Expected " + fmtN(t.vatParent.debit) + " × " + (rate * 100) + "% = " + fmtN(expected) + " • Charged: " + fmtN(t.debit));
        }
        return mkFinding(t, "review", null,
          "This VAT debit could not be matched to any bank fee within 1 day at " + (rate * 100) + "%. VAT may only be charged ON a fee — standalone VAT debits should be queried with the bank.",
          "Finance Act 2019 — VAT is chargeable on fees, not on its own");
      }

      /* ---------- levy (EMTL / stamp duty) ---------- */
      case "levy": {
        var regime = RULES.levy.regime(t.date);
        if (ctx.salaryAccount || !/\bEMTL\b|ELECTRONIC MONEY TRANSFER LEVY|ELECTRONIC TRANSFER STAMP DUTY/.test(PATTERNS.norm(t.narration))) {
          return mkFinding(t, "review", null,
            "Confirm which transfer this duty relates to. An account used for salary can also have taxable transfers, and a generic stamp duty narration may refer to another instrument.",
            regime.citation);
        }
        if (regime.trigger === "debit" && /\bEMTL\b|ELECTRONIC MONEY TRANSFER LEVY/.test(PATTERNS.norm(t.narration))) {
          return mkFinding(t, "review", null,
            "This line uses older levy wording. Confirm the transfer date and instrument before applying the current stamp duty rule.", regime.citation);
        }
        var units = Math.round(t.debit / RULES.levy.amount);
        if (units >= 1 && Math.abs(t.debit - units * RULES.levy.amount) <= TOL) {
          var note = units === 1
            ? "The line matches the ₦50 rate. Confirm the related transfer and any exemption."
            : "This looks like a batched levy for " + units + " transfers (" + units + " × ₦50). Compare this count with the transactions and any exemptions.";
          return mkFinding(t, "advisory", null, note, regime.citation,
            units + " × ₦50 = " + fmtN(units * 50) + ". No VAT applies to this levy.");
        }
        if (t.debit < RULES.levy.amount) return mkFinding(t, "review", null,
          "This amount is below the usual flat duty. Confirm what the bank charged it for.", regime.citation);
        var allowedLevy = Math.max(1, Math.floor(t.debit / RULES.levy.amount)) * RULES.levy.amount;
        return mkFinding(t, "violation", allowedLevy,
          "The " + regime.name + " is a FLAT ₦50 per qualifying transfer — never a percentage, and VAT does not apply to it. " + fmtN(t.debit) + " is not a valid multiple of ₦50.",
          regime.citation,
          "Charged " + fmtN(t.debit) + " • nearest lawful amount " + fmtN(allowedLevy) + " • excess " + fmtN(r2(t.debit - allowedLevy)));
      }

      /* ---------- CAMF ---------- */
      case "camf": {
        if (ctx.accountType === "savings") {
          return mkFinding(t, "violation", 0,
            "Account maintenance fees are NOT permitted on savings accounts. CAMF applies to current accounts only. The full amount is refundable.",
            RULES.mustBeFree.savings_maintenance.citation,
            "Permitted on savings: ₦0.00 • Charged: " + fmtN(t.debit));
        }
        if (ctx.accountType === "domiciliary") {
          return mkFinding(t, "review", null,
            "A naira 'maintenance fee' appeared on a domiciliary account. The CBN Guide permits CAMF on naira current accounts (₦1/mille) and a 0.05%/$10 commission on domiciliary withdrawals — ask the bank which rule this debit was charged under.",
            RULES.camf.citation);
        }
        return mkFinding(t, "compliant", null,
          "CAMF is permitted on current accounts at max ₦1 per ₦1,000 of your own debit transactions. Whether THIS amount is correct is verified arithmetically in the cross-check below, which recomputes the cap from your statement's actual turnover.",
          RULES.camf.citation,
          "See 'CAMF recomputation' cross-check for the month-by-month arithmetic.");
      }

      /* ---------- cards ---------- */
      case "card_maintenance": {
        if (ctx.accountType !== "savings") {
          return mkFinding(t, "violation", 0,
            "Naira card maintenance fees are only permitted on cards linked to SAVINGS accounts. On a " + ctx.accountType + " account this charge is not allowed at all and is fully refundable.",
            RULES.cards.citationMaint,
            "Permitted on " + ctx.accountType + " accounts: ₦0.00 • Charged: " + fmtN(t.debit));
        }
        var cmCap = capWithVat(RULES.cards.maintenancePerQuarterMax, t, rate);
        if (t.debit <= cmCap + TOL) {
          return mkFinding(t, "compliant", cmCap,
            "Within the ₦50-per-quarter cap" + (t.hasSeparateVat ? "" : " (VAT-inclusive reading: ₦53.75)") + ". The cross-check below confirms it was charged at most once this quarter.",
            RULES.cards.citationMaint,
            "Cap " + fmtN(cmCap) + " • charged " + fmtN(t.debit));
        }
        return mkFinding(t, "violation", cmCap,
          "Above the ₦50 per quarter cap for naira card maintenance.",
          RULES.cards.citationMaint,
          "Cap " + fmtN(cmCap) + (t.hasSeparateVat ? " (VAT charged separately)" : " (incl. VAT allowance)") + " • charged " + fmtN(t.debit) + " • excess " + fmtN(r2(t.debit - cmCap)));
      }

      case "card_issuance": {
        var ciMax = RULES.cards.issuanceMaxFor(t.date);
        var ciCite = RULES.cards.citationIssuanceFor(t.date);
        var ciCbnCap = capWithVat(ciMax, t, rate);
        var ciBankCap = null;
        if (bankProfile && bankProfile.publicBankSchedule) {
          if (bankProfile.publicBankSchedule.cardIssuanceVatInclusiveMax && !t.hasSeparateVat) ciBankCap = bankProfile.publicBankSchedule.cardIssuanceVatInclusiveMax;
          else if (bankProfile.publicBankSchedule.cardIssuanceMax) ciBankCap = capWithVat(bankProfile.publicBankSchedule.cardIssuanceMax, t, rate);
        }
        var ciCap = ciCbnCap;
        var ciBasis = ciBankCap !== null && t.debit > ciBankCap + TOL && ciBankCap < ciCap
          ? " The selected bank advertises a lower price. Verify that it applies to your card." : "";
        if (ciBasis && t.debit <= ciCap + TOL) {
          return mkFinding(t, "advisory", ciCap, "Within the CBN cap." + ciBasis, ciCite,
            "CBN cap " + fmtN(ciCap) + " • bank-published price " + fmtN(ciBankCap));
        }
        if (t.debit <= ciCap + TOL) {
          return mkFinding(t, "compliant", ciCap, "Within the one-off card issuance/replacement cap for this date." + ciBasis,
            ciCite, "CBN cap " + fmtN(ciCbnCap) + (ciBankCap !== null ? " • bank-published cap " + fmtN(ciBankCap) : "") + " • allowed " + fmtN(ciCap) + " • charged " + fmtN(t.debit));
        }
        return mkFinding(t, "violation", ciCap, "Above the permitted one-off cap for card issuance/replacement for this date." + ciBasis,
          ciCite,
          "CBN cap " + fmtN(ciCbnCap) + (ciBankCap !== null ? " • bank-published cap " + fmtN(ciBankCap) : "") + " • allowed " + fmtN(ciCap) + " • charged " + fmtN(t.debit) + " • excess " + fmtN(r2(t.debit - ciCap)));
      }

      /* ---------- possible customer payment, not a bank fee ---------- */
      case "suspect_transfer": {
        return mkFinding(t, "review", null,
          "This debit contains charge/commission wording, but " + fmtN(t.debit) + " does not match any CBN transfer-fee tier (₦10/₦25/₦50 + VAT) and no separate bank-fee line accompanies it. It is most likely a payment YOU made (for example a commission you paid to someone), not a bank charge. If so, mark it 'Not a charge' in the All-transactions tab. Only if the bank confirms in writing that this is THEIR fee does it become disputable as an overcharge.",
          "CBN Guide to Charges 2020 — electronic funds transfer fees: ≤₦5,000 → ₦10; ₦5,001–₦50,000 → ₦25; above ₦50,000 → ₦50, plus VAT");
      }

      /* ---------- electronic transfers ---------- */
      case "eft": {
        if (ctx.accountType === "domiciliary") {
          return mkFinding(t, "review", null, "Confirm the transfer currency and route before applying a naira domestic transfer cap.", RULES.eftCitationFor(t.date));
        }
        if (!transferMatch) {
          return mkFinding(t, "review", null,
            "No reliable transfer match. Ask for the original transfer reference and amount so the correct fee tier can be checked.",
            RULES.eftCitationFor(t.date));
        }
        var parent = transferMatch.parent;
        if (/\b(USD|EUR|GBP|DOMICILIARY|FOREIGN CURRENCY|FCY)\b/i.test(ctx.product || "")) {
          return mkFinding(t, "review", null, "The account product indicates foreign currency. Verify the debit currency and transfer tariff.", "Account product verification");
        }
        if (EVIDENCE.channel(t, parent) === "special route") {
          return mkFinding(t, "review", null, "The transfer description suggests a branch, international, bulk or special payment route. Obtain the channel-specific tariff before comparing the commission.", "Transfer channel verification");
        }
        if (isOwnAccountSameBankTransfer(parent)) {
          return mkFinding(t, "violation", 0,
            "Own-account transfers within the same bank are not eligible for an electronic transfer fee. The full fee is refundable.",
            RULES.eftOwnAccountSameBankCitation,
            "Permitted charge: ₦0.00 • Charged: " + fmtN(t.debit) + " • Refund due: " + fmtN(t.debit));
        }
        var feeCapEx = RULES.eftFeeFor(parent.debit, t.date);
        var comparable = EVIDENCE.prices(parent.debit, t.date, t.hasSeparateVat).find(function (price) { return price.id === bankProfile?.id; });
        var how = "matched to a " + fmtN(parent.debit) + " transfer by " + transferMatch.method;
        var cbnCapIncl = capWithVat(feeCapEx, t, rate);
        var bankCapComparable = comparable ? comparable.amount : null;
        var eftCap = cbnCapIncl;
        var basis = "the CBN ceiling was used";
        if (bankCapComparable !== null && bankCapComparable < eftCap &&
            t.debit > bankCapComparable + TOL && t.debit <= eftCap + TOL) {
          return mkFinding(t, "advisory", eftCap,
            "Within the CBN ceiling. Verify whether the lower bank-published price applies to this transfer.",
            RULES.eftCitationFor(t.date),
            "CBN cap " + fmtN(eftCap) + " • bank-published price " + fmtN(bankCapComparable));
        }
        if (t.debit <= eftCap + TOL) {
          return mkFinding(t, "compliant", eftCap,
            "Within the transfer-fee cap for this date (" + how + "); " + basis + ".",
            RULES.eftCitationFor(t.date),
            "CBN tier cap " + fmtN(cbnCapIncl) + (bankCapComparable !== null ? " • bank-published comparable cap " + fmtN(bankCapComparable) : "") + " • allowed " + fmtN(eftCap) + " • charged " + fmtN(t.debit));
        }
        return mkFinding(t, "violation", eftCap,
          "Above the permitted electronic transfer-fee cap for this date (" + how + "); " + basis + ".",
          RULES.eftCitationFor(t.date),
          "CBN tier cap " + fmtN(cbnCapIncl) + (bankCapComparable !== null ? " • bank-published comparable cap " + fmtN(bankCapComparable) : "") + " • allowed " + fmtN(eftCap) + " • charged " + fmtN(t.debit) + " • excess " + fmtN(r2(t.debit - eftCap)));
      }

      /* ---------- USSD session fees ---------- */
      case "ussd_session_fee": {
        if (t.date && t.date >= RULES.ussd.eubFrom) {
          return mkFinding(t, "review", null,
            "Your bank debited a USSD session fee of " + fmtN(t.debit) + ". Under the End-User Billing policy (rolled out from mid-2025) USSD sessions are billed to your AIRTIME by your phone network — a bank that has migrated to EUB must not debit your bank account for USSD sessions. Ask the bank when it migrated to EUB; if this debit is after that date, it is refundable.",
            RULES.ussd.eubCitation,
            "Charged: " + fmtN(t.debit) + " • If the bank was on EUB at this date, permitted charge is ₦0.00");
        }
        var ussdCap = r2(RULES.ussd.sessionFeeMax);
        if (t.debit <= ussdCap + TOL) {
          return mkFinding(t, "compliant", ussdCap,
            "Single USSD session fee within the NCC cost-recovery benchmark (₦6.98/session).",
            RULES.ussd.citation, "Benchmark " + fmtN(ussdCap) + " • charged " + fmtN(t.debit));
        }
        return mkFinding(t, "review", null,
          "This USSD session-fee debit of " + fmtN(t.debit) + " exceeds a single ₦6.98 session. It may bundle several sessions — ask the bank for the session count; anything above ₦6.98 × sessions is refundable.",
          RULES.ussd.citation,
          "Single-session benchmark " + fmtN(ussdCap) + " • charged " + fmtN(t.debit));
      }

      /* ---------- ATM ---------- */
      case "atm_fee": return evalAtm(t, atmsByReference, rate);

      /* ---------- SMS ---------- */
      case "sms_alert": {
        var sms = EVIDENCE.sms(t, vat, bankProfile);
        var smsFinding = mkFinding(t, sms.match ? "advisory" : "review", null,
          sms.match ? "The debit fits " + sms.match.quantity + " alerts at the indicated rate. Confirm the actual delivery log and cost with the bank."
            : "The amount and available rate do not establish a unique message count. Request the itemised SMS bill and VAT invoice.",
          RULES.sms.citation, sms.breakdown);
        smsFinding.billingPeriod = sms.period;
        return smsFinding;
      }

      /* ---------- cash handling (cashless policy) ---------- */
      case "cash_deposit_fee": {
        var depositRule = RULES.applicableRule(t.date, ["excess_cash_deposit", "cash_deposit_suspension"]);
        if (depositRule) {
          return mkFinding(t, "violation", depositRule.max,
            depositRule.publication === "cash2026"
              ? "The CBN removed fees for excess cash deposits from 1 January 2026."
              : "The CBN suspended cash deposit processing fees at the time of this charge.",
            depositRule.citation);
        }
        return mkFinding(t, "review", null,
          "Confirm the historical cash-deposit rules, any suspension, and the transactions behind this fee.",
          RULES.cashless.citation);
      }

      case "cash_withdrawal_fee": {
        var policy = RULES.applicableRule(t.date, ["excess_cash_withdrawal"]);
        if (policy) {
          var limit = policy[holderClass];
          return mkFinding(t, "review", null,
            "Confirm weekly cash withdrawals across all channels and any exemption. The fee is " +
            (limit.rate * 100) + "% of the amount above " + fmtN(limit.threshold) + " for this customer type.", policy.citation);
        }
        return mkFinding(t, "review", null,
          "Check the historical cash-withdrawal threshold and any applicable exemption.", RULES.cashless.citation);
      }

      /* ---------- fixed-cap single charges ---------- */
      case "hardware_token": case "bills_payment": case "rtgs":
      case "standing_order": case "stopped_cheque": case "counter_cheque":
      case "statement_request": case "bulk_payment": case "cashback_purchase": {
        var fc = RULES.applicableRule(t.date, [t.chargeType]);
        if (!fc) return mkFinding(t, "review", null, "No verified cap for this date.", "CBN charge register");
        var fcCap = capWithVat(fc.max, t, rate);
        if (t.debit <= fcCap + TOL) {
          return mkFinding(t, "compliant", fcCap, "Within the CBN cap.", fc.citation,
            "Cap " + fmtN(fcCap) + " • charged " + fmtN(t.debit));
        }
        if (fc.perUnit) {
          return mkFinding(t, "review", null,
            "The CBN cap applies per " + fc.perUnit + ". Confirm how many units this line covers before claiming an excess.",
            fc.citation, "One unit: " + fmtN(fcCap) + " • charged " + fmtN(t.debit));
        }
        return mkFinding(t, "violation", fcCap, "Above the CBN cap for this charge.",
          fc.citation, "Cap " + fmtN(fcCap) + " • charged " + fmtN(t.debit) + " • excess " + fmtN(r2(t.debit - fcCap)));
      }

      case "cheque_book": return mkFinding(t, "advisory", null,
        "Cheque books are charged at cost recovery. Ask the bank for its actual cost.", RULES.advisoryTypes.cheque_book.citation);
      case "nonclearing_slip": return mkFinding(t, "review", null,
        "A fixed CBN cap for this specific booklet was not verified.", RULES.advisoryTypes.nonclearing_slip.citation);
      case "bank_draft": return evalBankDraft(t, ctx, rate);

      /* ---------- advisory (cost-recovery / negotiable) types ---------- */
      case "returned_unfunded":
      case "fx_commission": case "swift_charge": case "legal_search":
      case "credit_report": case "loan_fee": case "pos_merchant":
      case "insurance_premium": case "premium_account_forfeiture":
      case "credit_card_interest": case "fx_card_maintenance":
      case "savings_withdrawal_interest_forfeiture": case "fixed_deposit_early_liquidation":
      case "bond_guarantee": case "treasury_bill_processing": case "syndicated_lending_fee": {
        var at = RULES.advisoryTypes[t.chargeType];
        return mkFinding(t, "advisory", null,
          at.name + " — the CBN sets this at cost-recovery / a formula the statement alone cannot verify. Governing rule: " + at.citation,
          at.citation);
      }

      /* ---------- the honest default ---------- */
      case "unknown_charge":
      default:
        return mkFinding(t, "review", null,
          "The description contains a fee term without a unique service identifier. Confirm who initiated the debit and which service was supplied.",
          "Service and tariff clause unconfirmed");
    }
  }

  function evalBankDraft(t, ctx, rate) {
    var n = PATTERNS.norm(t.narration);
    if (/NON[-\s]?CUSTOMER/.test(n) || !["current", "savings"].includes(ctx.accountType)) {
      return mkFinding(t, "advisory", null,
        "Confirm the account type and draft value with the bank before applying the customer or non-customer rule.",
        RULES.advisoryTypes.bank_draft.citation);
    }
    var base = RULES.bankDraft[ctx.accountType];
    var cap = capWithVat(base, t, rate);
    if (t.debit <= cap + TOL) {
      return mkFinding(t, "compliant", cap,
        "Within the customer bank-draft cap for a " + (ctx.accountType || "current") + " account.",
        RULES.advisoryTypes.bank_draft.citation, "Cap " + fmtN(cap) + " • charged " + fmtN(t.debit));
    }
    return mkFinding(t, "violation", cap,
      "Above the customer bank-draft cap for a " + (ctx.accountType || "current") + " account.",
      RULES.advisoryTypes.bank_draft.citation, "Cap " + fmtN(cap) + " • charged " + fmtN(t.debit) + " • excess " + fmtN(r2(t.debit - cap)));
  }

  /* ---------------- ATM evaluator ---------------- */
  function evalAtm(t, atmsByReference, rate) {
    var regime = RULES.atm.regime(t.date);
    var narration = PATTERNS.norm(t.narration);
    var withdrawal = linkedAtmWithdrawal(t, atmsByReference);
    var evidence = narration + " " + PATTERNS.norm(withdrawal?.narration);
    if (/\b(INTERNATIONAL|FOREIGN|OVERSEAS|FX|USD|GBP|EUR)\b/.test(evidence)) {
      return mkFinding(t, "review", null, "International ATM withdrawals use cost recovery. Confirm the acquirer's actual fee.", regime.citation);
    }

    var domestic = /\b(DOMESTIC|LOCAL ATM|NIGERIA)\b/.test(evidence);
    var otherBank = /\b(NOT[- ]ON[- ]US|REMOTE[- ]ON[- ]US|OTHER BANK)\b/.test(evidence);
    var ownBank = !otherBank && /\b(OWN[- ]BANK|ON[- ]US)\b/.test(evidence);
    if (!domestic || (!ownBank && !otherBank) || (!withdrawal && !/\b(WD|CWDL|WITHDRAWAL)\b/.test(narration))) {
      return mkFinding(t, "review", null, "Confirm the country, ATM operator and related withdrawal before applying an ATM fee cap.", regime.citation);
    }
    var cap = regime.onUs;
    if (!ownBank && regime.era === "pre2025") {
      cap = capWithVat(regime.notOnUsFee, t, rate);
    } else if (!ownBank) {
      if (!withdrawal || RULES.atm.regime(withdrawal.date) !== regime) {
        return mkFinding(t, "review", null, "Confirm the withdrawal amount, transaction date and ATM location before applying the revised fee.", regime.citation);
      }
      var chunks = Math.ceil(withdrawal.debit / regime.chunk);
      var branch = /\b(ON[- ]SITE|BRANCH ATM)\b/.test(evidence) && !/\bOFF[- ]SITE\b/.test(evidence);
      cap = r2(chunks * capWithVat(branch ? regime.onSitePer20k : regime.offSiteMaxPer20k, t, rate));
    }
    if (t.debit > cap + TOL) {
      var operations = RULES.applicableRule(t.date, ["atm_operations"]);
      if (operations) {
        return mkFinding(t, "review", cap,
          "This exceeds the 2025 fee benchmark. The later operating guidelines refer broadly to superseding earlier ATM rules and do not list replacement caps. Confirm the applicable fee and its disclosure with the bank.",
          regime.citation + "; " + operations.citation,
          "Benchmark " + fmtN(cap) + " • charged " + fmtN(t.debit));
      }
      return mkFinding(t, "violation", cap, "Above the verified domestic ATM fee ceiling for this transaction.", regime.citation,
        "Ceiling " + fmtN(cap) + " • charged " + fmtN(t.debit));
    }
    return mkFinding(t, "advisory", cap,
      "Within the maximum used for this check. Confirm any free-withdrawal allowance or applicable off-site surcharge.",
      regime.citation);
  }

  /* ------------- customer-payment vs bank-fee disambiguation ------------- */

  /** Could this amount be a lawful electronic-transfer fee?
   *  Tiers ₦10/₦25/₦50 — bare, or with the VAT of that date bundled in. */
  function isFeeLikeAmount(amount, date) {
    var rate = RULES.vatRate(date);
    var bases = [10, 25, 50];
    for (var i = 0; i < bases.length; i++) {
      if (Math.abs(amount - bases[i]) <= 0.02) return true;
      if (Math.abs(amount - r2(bases[i] * (1 + rate))) <= 0.02) return true;
    }
    return false;
  }

  var GENERIC_NARR_WORDS = /^(THE|FOR|AND|FROM|CHARGE|CHARGES|FEE|FEES|CHG|COMMISSION|COMM|VAT|TRF|TRANSFER|NIP|NEFT|MOB|UTO|CIB|REF|WITH)$/;

  function narrTokens(s) {
    var seen = {}, out = [];
    PATTERNS.norm(s).split(/[^A-Z0-9]+/).forEach(function (w) {
      if (w.length < 3 || GENERIC_NARR_WORDS.test(w) || seen[w]) return;
      seen[w] = 1; out.push(w);
    });
    return out;
  }

  /** Do two narrations describe the same transaction? Token overlap with
   *  prefix tolerance, because fee lines truncate names ("OSH" vs
   *  "OSHIMODI"). Generic charge/transfer words are ignored. */
  function similarNarr(a, b) {
    var A = narrTokens(a), B = narrTokens(b);
    if (!A.length || !B.length) return false;
    var hits = 0;
    A.forEach(function (w) {
      var hit = B.some(function (v) {
        return v === w || (w.length >= 4 && v.indexOf(w) === 0) || (v.length >= 4 && w.indexOf(v) === 0);
      });
      if (hit) hits++;
    });
    return hits / Math.min(A.length, B.length) >= 0.5;
  }

  /** Same-day txns within a few positions of t. */
  function nearbyTxns(t, txns, span) {
    var out = [];
    for (var j = Math.max(0, t.index - span); j <= Math.min(txns.length - 1, t.index + span); j++) {
      var x = txns[j];
      if (x !== t && sameDay(x.date, t.date)) out.push(x);
    }
    return out;
  }

  function refineChargeClassification(txns) {
    txns.forEach(function (t) {
      if (t.overridden || (t.chargeType !== "eft" && t.chargeType !== "unknown_charge")) return;
      if (t.debit <= 0 || isFeeLikeAmount(t.debit, t.date)) return; // fee-sized: plausible bank fee

      var near = nearbyTxns(t, txns, 4);

      // (a) it has its OWN small fee line with a mirrored narration
      //     (e.g. "/charge|FT/..." right before "FT/...") -> it is the
      //     customer's payment, because banks do not levy transfer fees
      //     on their own charges
      var feeTwin = near.find ? near.find(twinTest) : near.filter(twinTest)[0];
      function twinTest(x) {
        return x.debit > 0 && isFeeLikeAmount(x.debit, x.date) && similarNarr(t.narration, x.narration);
      }
      if (feeTwin) { t.chargeType = null; t.autoCleared = true; return; }

      // (b) small non-standard amount mirroring a LARGER nearby debit ->
      //     it is the fee FOR that transfer (e.g. "/charge|FT/..." beside
      //     "FT/..."); remember the parent so the exact tier is enforced
      if (t.debit <= 200) {
        var parent = null;
        near.forEach(function (x) {
          if (!parent && !x.chargeType && x.debit >= t.debit * 5 && similarNarr(t.narration, x.narration)) parent = x;
        });
        if (parent) { t._feeParent = parent; t.chargeType = "eft"; }
        return; // small amounts stay fee candidates either way
      }

      // (c) a large "commission/charge"-worded debit with no fee structure
      //     and no twin: most likely the customer's own payment — the
      //     auditor asks instead of accusing
      if (t.chargeType === "eft") t.chargeType = "suspect_transfer";
    });
  }

  /* ---------------- linkage helpers ---------------- */

  /** Deterministic own-account/same-bank transfer marker. We only apply the
   *  exemption where the narration explicitly says it is an own/self transfer
   *  AND does not carry interbank rails such as NIP/NEFT/RTGS. Same-account-name
   *  transfers to another bank remain chargeable under the normal transfer-fee
   *  tiers, as confirmed by the user. */
  function isOwnAccountSameBankTransfer(t) {
    var n = PATTERNS.norm(t && t.narration);
    if (!n) return false;
    var own = /\bOWN\s+(ACCOUNT|ACCT|A\/?C)\b|\bSELF\s+TRANSFER\b|\bTRANSFER\s+TO\s+SELF\b|\bTO\s+SELF\b|\bBETWEEN\s+(OWN|MY)\s+ACCOUNTS?\b|\bINTERNAL\s+TRANSFER\b/.test(n);
    if (!own) return false;
    var interbankRails = /\b(NIP|NEFT|RTGS|INTERBANK|INTER\s+BANK|OTHER\s+BANK|TO\s+OTHER\s+BANK)\b/.test(n);
    return !interbankRails;
  }

  function statementReference(txn) {
    return String(txn.reference || txn.ref || "").trim().toUpperCase();
  }

  function matchTransfer(fee, byDay, byReference) {
    var ref = statementReference(fee);
    var day = civilDay(fee.date);
    var exact = (byReference.get(ref) || []).filter(function (t) { return Math.abs(civilDay(t.date) - day) <= 1; });
    if (exact.length) return exact.length === 1 ? { parent: exact[0], method: "shared reference" } : null;
    var sameDayRows = byDay.get(day) || [];
    if (fee._feeParent && !sameDayRows.includes(fee._feeParent)) sameDayRows = sameDayRows.concat(fee._feeParent);
    var candidates = sameDayRows.filter(function (t) {
      return ref.length < 6 || statementReference(t).length < 6;
    });
    var named = candidates.filter(function (t) { return Math.abs(t.index - fee.index) <= 4 && similarNarr(t.narration, fee.narration); });
    if (named.length) return named.length === 1 ? { parent: named[0], method: "matching description and nearby rows" } : null;
    return sameDayRows.length === 1 && candidates.length === 1 && Math.abs(candidates[0].index - fee.index) === 1
      ? { parent: candidates[0], method: "the only same-day transfer and an adjacent statement row" } : null;
  }

  function transactionEvidence(t) {
    return { date: t.date, reference: statementReference(t), narration: t.narration, amount: t.debit || t.credit };
  }

  function draftComparison(rule, cap, charged, note) {
    return { clause: rule.clause, page: rule.page, cap: cap, charged: charged,
      aboveProposedCap: charged > cap + TOL, note: note || "" };
  }

  function draftForFinding(t, ctx, match) {
    var draft = RULES.draft;
    if (civilDay(t.date) < Date.parse(draft.publication.publishedOn) / 86400000 || ctx.accountType === "domiciliary") return null;
    if (t.chargeType === "card_maintenance" && (ctx.accountType === "savings" || ctx.accountType === "current") &&
        !/\b(USD|GBP|EUR|FX|DOLLAR|FOREIGN)\b/.test(PATTERNS.norm(t.narration))) {
      return draftComparison(draft.cardMaintenance, draft.cardMaintenance.max, t.debit, "If this is a naira debit or credit card.");
    }
    if (t.chargeType !== "eft" || !match) return null;
    var parent = match.parent;
    if (isOwnAccountSameBankTransfer(parent)) return draftComparison(draft.eft, draft.eft.intraBank, t.debit);
    if (!/\b(NIP|INTER[ -]?BANK)\b/.test(PATTERNS.norm(parent.narration))) return null;
    var cap = draft.eft.tiers.find(function (tier) { return parent.debit <= tier[0]; })[1];
    return draftComparison(draft.eft, cap, t.hasSeparateVat ? t.debit : r2(t.debit / (1 + RULES.vatRate(t.date))),
      "Domestic interbank comparison, excluding VAT. The draft sets a different basis for microfinance banks.");
  }

  function linkedAtmWithdrawal(fee, atmsByReference) {
    var reference = statementReference(fee);
    if (reference.length < 6) return null;
    var matches = (atmsByReference.get(reference) || []).filter(function (t) {
      return daysBetween(t.date, fee.date) <= 1.01;
    });
    return matches.length === 1 ? matches[0] : null;
  }

  /* =====================================================================
   * AGGREGATE CROSS-CHECKS
   * ===================================================================== */

  /** Recompute the lawful CAMF cap month by month from the statement's own
   *  debit turnover and compare with what was charged. */
  function aggCamf(txns, findings, ctx, minDate, maxDate, out) {
    if (ctx.accountType !== "current") return;
    var camfTxns = txns.filter(function (t) { return t.chargeType === "camf" && Number.isFinite(t.date?.getTime?.()) && t.date >= RULES.coverageStart; });
    if (!camfTxns.length) return;

    var byMonth = {};
    camfTxns.forEach(function (t) {
      (byMonth[monthKey(t.date)] = byMonth[monthKey(t.date)] || []).push(t);
    });

    Object.keys(byMonth).sort().forEach(function (mk) {
      var parts = mk.split("-"), y = +parts[0], m0 = +parts[1] - 1;
      var covered = monthFullyCovered(minDate, maxDate, y, m0);
      var monthCamf = byMonth[mk];
      var rate = RULES.vatRate(monthCamf[0].date);

      // ex-VAT reading of what was charged (generous to the bank)
      var chargedEx = 0;
      monthCamf.forEach(function (t) {
        chargedEx = r2(chargedEx + (t.hasSeparateVat ? t.debit : r2(t.debit / (1 + rate))));
      });

      // customer-induced debit turnover: all debits that are not charges,
      // excluding deterministically identified own-account same-bank transfers.
      var turnover = 0, ownSameBankTurnover = 0;
      txns.forEach(function (x) {
        if (x.debit > 0 && !x.chargeType && Number.isFinite(x.date?.getTime?.()) && monthKey(x.date) === mk) {
          if (isOwnAccountSameBankTransfer(x)) ownSameBankTurnover = r2(ownSameBankTurnover + x.debit);
          else turnover = r2(turnover + x.debit);
        }
      });
      var perMille = RULES.camf.perMilleFor(monthCamf[0].date);
      var camfCite = RULES.camf.citationFor(monthCamf[0].date);
      var cap = r2(turnover * perMille / 1000);
      var capFormula = "₦" + perMille + "/mille";

      if (!covered) {
        out.push({
          id: "camf-" + mk, title: "CAMF check — " + mk + " (incomplete month)",
          verdict: "advisory", excess: 0,
          detail: "CAMF of " + fmtN(chargedEx) + " (ex-VAT) was charged in " + mk + ", but the statement does not cover that whole month, so the " + capFormula + " cap cannot be recomputed fairly. Upload a statement covering the full month to audit it.",
          citation: camfCite, txns: monthCamf.map(function (t) { return t.index; })
        });
        return;
      }
      if (chargedEx > cap + TOL) {
        var excess = r2(chargedEx - cap);
        var exclusionNote = ownSameBankTurnover > 0 ? " Deterministically identified own-account same-bank transfers totalling " + fmtN(ownSameBankTurnover) + " were excluded from turnover." : " Same-name transfers that cannot be identified from the narration remain included, so the true cap may be even lower.";
        out.push({
          id: "camf-" + mk, title: "CAMF overcharge — " + mk,
          verdict: "violation", excess: excess,
          detail: "Your customer-induced debits in " + mk + " totalled " + fmtN(turnover) + ", so the maximum lawful CAMF (" + capFormula + " for this date) is " + fmtN(cap) + " (ex-VAT). The bank charged " + fmtN(chargedEx) + " (ex-VAT) — an overcharge of " + fmtN(excess) + ". (Bank charges were excluded from turnover." + exclusionNote + ")",
          citation: camfCite, txns: monthCamf.map(function (t) { return t.index; })
        });
      } else {
        out.push({
          id: "camf-" + mk, title: "CAMF verified — " + mk,
          verdict: "compliant", excess: 0,
          detail: "Recomputed cap: " + fmtN(turnover) + " of customer-induced debits at " + capFormula + " = " + fmtN(cap) + " (ex-VAT). Charged: " + fmtN(chargedEx) + " (ex-VAT) — within the cap." + (ownSameBankTurnover > 0 ? " Own-account same-bank transfers totalling " + fmtN(ownSameBankTurnover) + " were excluded from turnover." : ""),
          citation: camfCite, txns: monthCamf.map(function (t) { return t.index; })
        });
      }
      var draftRate = RULES.draft.camf.perMille[y];
      if (draftRate !== undefined && (y > 2026 || m0 >= 4)) {
        out[out.length - 1].draft = draftComparison(RULES.draft.camf, r2(turnover * draftRate / 1000), chargedEx,
          "Proposed ₦" + draftRate + " per ₦1,000 of eligible debits, excluding VAT. This uses the turnover estimated from your statement.");
      }
    });
  }

  /** Levy (EMTL/stamp duty) total vs count of qualifying transfers. */
  function aggLevy(txns, findings, ctx, out) {
    if (ctx.salaryAccount) return; // exemptions require inspecting the underlying payment
    var byIndex = new Map(findings.map(function (f) { return [f.txnIndex, f]; }));
    var levyTxns = txns.filter(function (t) {
      if (t.chargeType !== "levy") return false;
      var f = byIndex.get(t.index);
      return f && !f.reversal && f.verdict !== "violation" && t.date >= RULES.coverageStart && t.debit % RULES.levy.amount === 0;
    });
    if (!levyTxns.length) return;

    var pre = levyTxns.filter(function (t) { return t.date < RULES.dateOf("2026-01-01"); });
    var post = levyTxns.filter(function (t) { return t.date >= RULES.dateOf("2026-01-01"); });

    function check(group, qualifying, label, citation) {
      if (!group.length) return;
      var total = 0;
      group.forEach(function (t) { total = r2(total + t.debit); });
      var maxLawful = qualifying * RULES.levy.amount;
      if (total > maxLawful + TOL) {
        out.push({
          id: "levy-" + label, title: "Levy count needs verification (" + label + ")",
          verdict: "review", excess: 0,
          detail: "The statement shows " + qualifying + " qualifying transaction(s) of ₦10,000+ in this period (counted generously — every one of them was assumed levy-eligible, though own-account transfers are exempt). Maximum lawful levy: " + qualifying + " × ₦50 = " + fmtN(maxLawful) + ". Total levy debited: " + fmtN(total) + ". Difference: " + fmtN(r2(total - maxLawful)) + ". Confirm which transfers the bank linked to these fees before claiming a refund.",
          citation: citation, txns: group.map(function (t) { return t.index; })
        });
      } else {
        out.push({
          id: "levy-" + label, title: "Levy count comparison (" + label + ")",
          verdict: "advisory", excess: 0,
          detail: "Total levy debited " + fmtN(total) + " ≤ " + qualifying + " qualifying transaction(s) × ₦50 = " + fmtN(maxLawful) + ".",
          citation: citation, txns: group.map(function (t) { return t.index; })
        });
      }
    }

    // EMTL era: trigger is RECEIPTS of ₦10,000+
    var inflows = txns.filter(function (t) {
      return t.credit >= RULES.levy.threshold && t.date < RULES.dateOf("2026-01-01");
    }).length;
    check(pre, inflows, "EMTL on receipts, to Dec 2025", RULES.levy.regime(RULES.dateOf("2025-06-01")).citation);

    // Stamp-duty era: trigger is OUTGOING transfers of ₦10,000+
    var outflows = txns.filter(function (t) {
      return t.debit >= RULES.levy.threshold && !t.chargeType && t.date >= RULES.dateOf("2026-01-01");
    }).length;
    check(post, outflows, "stamp duty on transfers, from Jan 2026", RULES.levy.regime(RULES.dateOf("2026-01-02")).citation);
  }

  /** Pre-March-2025: first 3 not-on-us ATM withdrawals each month are free. */
  function aggAtmFreeRule(txns, findings, minDate, maxDate, out) {
    var fees = txns.filter(function (t) {
      return t.chargeType === "atm_fee" && RULES.atm.regime(t.date)?.era === "pre2025";
    });
    if (!fees.length) return;
    var byMonth = {};
    fees.forEach(function (t) { (byMonth[monthKey(t.date)] = byMonth[monthKey(t.date)] || []).push(t); });

    Object.keys(byMonth).sort().forEach(function (mk) {
      var parts = mk.split("-"), y = +parts[0], m0 = +parts[1] - 1;
      if (!monthFullyCovered(minDate, maxDate, y, m0)) return;
      var monthFees = byMonth[mk];
      var withdrawals = txns.filter(function (x) {
        return x._isAtmWd && Number.isFinite(x.date?.getTime?.()) && monthKey(x.date) === mk;
      }).length;
      if (withdrawals === 0) return; // cannot verify the rule without seeing withdrawals
      var chargeable = Math.max(0, withdrawals - 3);
      if (monthFees.length > chargeable) {
        out.push({
          id: "atm3-" + mk, title: "ATM free withdrawals need review — " + mk,
          verdict: "review", excess: 0,
          detail: "The statement shows more fee lines than the estimated allowance. Verify the domestic other-bank withdrawals, transaction dates and fee references with the bank.",
          citation: RULES.atm.regime(monthFees[0].date).citation,
          txns: monthFees.map(function (t) { return t.index; })
        });
      } else {
        out.push({
          id: "atm3-" + mk, title: "ATM monthly fee count comparison — " + mk,
          verdict: "advisory", excess: 0,
          detail: withdrawals + " ATM withdrawal(s) and " + monthFees.length + " fee(s) in " + mk + " — consistent with 3 free not-on-us withdrawals.",
          citation: RULES.atm.regime(RULES.dateOf("2024-06-01")).citation,
          txns: monthFees.map(function (t) { return t.index; })
        });
      }
    });
  }

  /** Card maintenance may be charged at most ONCE per quarter. */
  function aggCardMaintQuarter(txns, findings, ctx, out) {
    if (ctx.accountType !== "savings") return; // non-savings already violations per-charge
    var byQ = {};
    txns.filter(function (t) { return t.chargeType === "card_maintenance" && t.date >= RULES.coverageStart; })
      .forEach(function (t) { (byQ[quarterKey(t.date)] = byQ[quarterKey(t.date)] || []).push(t); });
    Object.keys(byQ).sort().forEach(function (qk) {
      var list = byQ[qk];
      if (list.length > 1) {
        out.push({
          id: "cardq-" + qk, title: "Card maintenance charges to compare — " + qk,
          verdict: "review", excess: 0,
          detail: "Multiple fees posted in the same calendar quarter. Confirm the card identifier and billed quarter for each line before claiming a duplicate.",
          citation: RULES.cards.citationMaint,
          txns: list.map(function (t) { return t.index; })
        });
      }
    });
  }

  function aggRepeatedCharges(charges, transferMatches, out) {
    var serviceTypes = new Set(["camf", "card_maintenance", "sms_alert", "premium_account_forfeiture", "unknown_charge"]);
    var repeated = new Map(), sameReference = new Map(), sameTransfer = new Map();
    function add(map, key, charge) {
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(charge);
    }
    charges.forEach(function (t) {
      if (!Number.isFinite(t.date?.getTime?.()) || t.chargeType === "vat") return;
      if (serviceTypes.has(t.chargeType)) {
        var label = t.chargeType === "unknown_charge" ? PATTERNS.norm(t.narration) : t.chargeType;
        add(repeated, JSON.stringify([t.chargeType, label, r2(t.debit)]), t);
      }
      var ref = statementReference(t);
      if (ref.length >= 6) add(sameReference, JSON.stringify([ref, t.chargeType, r2(t.debit)]), t);
      var match = transferMatches.get(t);
      if (match) add(sameTransfer, JSON.stringify([match.parent.index, r2(t.debit)]), t);
    });
    repeated.forEach(function (rows) {
      var months = new Set(rows.map(function (t) { return monthKey(t.date); }));
      if (months.size < 3) return;
      var dates = Array.from(months).sort();
      var type = rows[0].chargeType;
      var label = type === "unknown_charge" ? rows[0].narration : RULES.typeNames[type];
      out.push({
        id: "recurring-" + rows[0].index, title: "Recurring deduction: " + label,
        verdict: "advisory", excess: 0,
        detail: rows.length + " deductions of " + fmtN(rows[0].debit) + " across " + months.size +
          " months (" + dates[0] + " to " + dates[dates.length - 1] + "), totalling " +
          fmtN(r2(rows.reduce(function (sum, t) { return sum + t.debit; }, 0))) +
          ". Check whether the service and billing frequency match your account terms.",
        citation: "Statement pattern only. Recurrence does not establish an overcharge.",
        txns: rows.map(function (t) { return t.index; })
      });
    });
    var flagged = new Set();
    function flag(rows, basis) {
      out.push({
        id: "repeat-ref-" + rows[0].index, title: "Possible duplicate deduction",
        kind: "possible_duplicate", verdict: "review", excess: 0,
        detail: rows.length + " charges of " + fmtN(rows[0].debit) + " share " + basis +
          ". Check whether these were distinct billable events or whether one was reversed before disputing a deduction.",
        citation: "Statement evidence",
        evidence: rows.map(transactionEvidence),
        txns: rows.map(function (t) { return t.index; })
      });
      rows.forEach(function (t) { flagged.add(t); });
    }
    sameReference.forEach(function (rows) {
      rows.sort(function (a, b) { return a.date - b.date || a.index - b.index; });
      var group = [];
      rows.forEach(function (t) {
        if (group.length && civilDay(t.date) - civilDay(group[group.length - 1].date) > 1) {
          if (group.length > 1) flag(group, "a charge type and reference on the same or consecutive days");
          group = [];
        }
        group.push(t);
      });
      if (group.length > 1) flag(group, "a charge type and reference on the same or consecutive days");
    });
    sameTransfer.forEach(function (rows) {
      if (rows.length > 1 && rows.some(function (t) { return !flagged.has(t); })) flag(rows, "the same likely transfer");
    });
  }

  var API = { audit: audit, fmtN: fmtN, monthKey: monthKey, quarterKey: quarterKey };
  if (typeof module !== "undefined" && module.exports) module.exports = API;
  else global.CBN_ENGINE = API;

})(typeof window !== "undefined" ? window : globalThis);
