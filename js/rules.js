/* Audit rules backed by the official CBN charge register. */

(function (global) {
  "use strict";

  /** Round to kobo (2dp) to avoid float noise. */
  function r2(n) { return Math.round(n * 100) / 100; }

  /** date helper: 'YYYY-MM-DD' -> Date (local midnight) */
  function d(iso) {
    var p = iso.split("-");
    return new Date(+p[0], +p[1] - 1, +p[2]);
  }

  var catalog = typeof module !== "undefined" && module.exports ? require("./cbn-charges.js") : global.CBN_CHARGES;
  var fees = catalog.entries;
  function feeOn(id, date) { return date === undefined ? fees[id] : catalog.activeOn(date, [id]); }

  var RULES = {
    publications: catalog.publications,
    applicableRule: catalog.activeOn,
    draft: catalog.draft,

    metadata: {
      version: "2026.12.2",
      lastReviewed: "4 December 2026",
      reviewCadence: "Quarterly, or immediately after any CBN/Nigerian tax circular affecting bank charges",
      sources: [
        "CBN Guide to Charges by Banks, Other Financial and Non-Bank Financial Institutions (effective 1 Jan 2020)",
        "CBN Circular on Review of ATM Transaction Fees (10 Feb 2025; effective 1 Mar 2025)",
        "Finance Act 2020 and EMTL Regulations",
        "Nigeria Tax Act 2025 stamp duty provisions effective 1 Jan 2026",
        "NCC/CBN End-User Billing policy for USSD banking (phased from mid-2025)",
        "CBN Cashless Policy circulars"
      ]
    },

    /** Earliest date the knowledge base covers. Transactions before this
     *  are sent to human review rather than judged with the wrong rules. */
    coverageStart: d("2020-01-01"),

    /* ---------------- VAT ---------------- */
    /** VAT moved from 5% to 7.5% on 1 Feb 2020 (Finance Act 2019). */
    vatRate: function (date) {
      return date < d("2020-02-01") ? 0.05 : 0.075;
    },

    /* ---------------- Electronic funds transfer (NIP/USSD/mobile) ----- */
    eftFeeFor: function (amount, date) {
      var rule = feeOn("eft", date);
      return rule ? rule.tiers.find(function (tier) { return amount <= tier[0]; })?.[1] ?? rule.tiers.at(-1)[1] : null;
    },
    eftCitationFor: function (date) { return feeOn("eft", date)?.citation || fees.eft.citation; },
    eftMaxFee: fees.eft.tiers.at(-1)[1],
    eftOwnAccountSameBankFeeAllowed: false,
    eftOwnAccountSameBankCitation: "Operational rule confirmed June 2026 — own-account transfers within the same bank should not attract electronic transfer fees; own-account transfers to another bank remain subject to normal transfer-fee tiers",

    /* ---------------- Levy / stamp duty on transfers ------------------ */
    /** Per-event levy is ₦50 flat in both regimes; what changes is who
     *  pays and which leg triggers it. */
    levy: {
      amount: 50,
      threshold: 10000,
      vatApplies: false,
      regime: function (date) {
        if (date < d("2026-01-01")) {
          return {
            name: "Electronic Money Transfer Levy (EMTL)",
            citation: "Finance Act 2020 & EMTL Regulations — ₦50 on electronic RECEIPTS of ₦10,000 and above",
            trigger: "credit"
          };
        }
        return {
          name: "Stamp Duty on Electronic Transfers",
          citation: fees.electronic_stamp_duty.citation,
          trigger: "debit"
        };
      }
    },

    /* ---------------- Current account maintenance fee ----------------- */
    camf: {
      perMille: fees.camf.perMille,
      perMilleFor: function (date) { return feeOn("camf", date)?.perMille ?? null; },
      allowedOn: fees.camf.accounts,
      citation: fees.camf.citation,
      citationFor: function (date) { return feeOn("camf", date)?.citation || fees.camf.citation; }
    },

    cards: {
      issuanceMax: fees.card_issuance.max,
      issuanceMaxFor: function (date) { return feeOn("card_issuance", date)?.max ?? null; },
      maintenancePerQuarterMax: fees.card_maintenance.max,
      maintenanceAllowedOn: fees.card_maintenance.accounts,
      fxMaintenancePerAnnumUSD: 10,
      citationIssuance: fees.card_issuance.citation,
      citationIssuanceFor: function (date) { return feeOn("card_issuance", date)?.citation || fees.card_issuance.citation; },
      citationMaint: fees.card_maintenance.citation
    },

    /* ---------------- USSD session fees ---------------- */
    /** Pre-EUB: USSD session cost (₦6.98/session) was passed through by
     *  banks as cost recovery. Under the NCC/CBN End-User Billing policy
     *  (banks migrated in phases from mid-2025) the telco bills the
     *  customer's airtime directly and the BANK must not debit the account
     *  for USSD sessions at all. Migration dates vary by bank, so post-EUB
     *  session-fee debits are flagged for review, not auto-violated. */
    ussd: {
      sessionFeeMax: 6.98,
      eubFrom: d("2025-06-01"),
      citation: "NCC-approved USSD pricing — ₦6.98 per 120-second session, passed through at cost recovery",
      eubCitation: "NCC/CBN End-User Billing policy (phased from mid-2025) — once a bank is on EUB, USSD sessions are billed to the customer's AIRTIME by the telco; the bank must not debit the bank account for USSD session fees"
    },

    /* ---------------- ATM ---------------- */
    atm: {
      regime: function (date) {
        return catalog.activeOn(date, ["atm", "atm_legacy"]);
      }
    },

    /* ---------------- SMS alerts ---------------- */
    /** [G2020] Mandatory SMS alerts: cost recovery only, and only for
     *  customer-induced transactions. Bank-induced = free. Email = free.
     *  Typical telco cost: ₦4/SMS; raised to ₦6/SMS after the Feb 2025
     *  telecom tariff review. These thresholds are configurable. */
    sms: {
      unitMax: function (date) { return date < d("2025-02-01") ? 4 : 6; },
      citation: fees.sms_alert.citation
    },

    /* ---------------- Fixed caps (single-event charges) --------------- */
    /** type -> { max (ex-VAT), vat: true/false, perUnit?, citation } */
    fixedCaps: {
      hardware_token: fees.hardware_token,
      bills_payment: fees.bills_payment,
      rtgs: fees.rtgs,
      standing_order: fees.standing_order,
      stopped_cheque: fees.stopped_cheque,
      counter_cheque: fees.counter_cheque,
      statement_request: fees.statement_request,
      bulk_payment: fees.bulk_payment,
      cashback_purchase: fees.cashback_purchase
    },
    bankDraft: fees.bank_draft,

    /* ---------------- Charges that must be FREE ----------------------- */
    /** Any debit matching these types is an automatic violation. */
    mustBeFree: {
      cot: {
        name: "Commission on Turnover (COT)",
        citation: "COT was phased out completely by the CBN (zero since 2016; replaced by the Current Account Maintenance Fee in the Guide to Charges). Any COT charge is illegal."
      },
      account_closure: {
        name: "Account closure fee",
        citation: fees.account_closure.citation
      },
      account_reactivation: {
        name: "Account reactivation / dormancy fee",
        citation: fees.account_reactivation.citation
      },
      pin_reset: {
        name: "Card/PIN reissue or reset fee",
        citation: fees.pin_reset.citation
      },
      email_alert: {
        name: "Email notification fee",
        citation: fees.email_alert.citation
      },
      otc_cheque_deposit_own: {
        name: "Over-the-counter cheque deposit (own account)",
        citation: "CBN Guide to Charges 2020 — OTC cheque deposit into own account: NO CHARGE"
      },
      letter_of_discharge: {
        name: "Letter of discharge fee",
        citation: fees.letter_of_discharge.citation
      },
      draft_repurchase: {
        name: "Draft repurchase fee",
        citation: fees.draft_repurchase.citation
      },
      bvn_charge: {
        name: "BVN enrolment/verification fee",
        citation: "BVN enrolment and verification is free of charge (CBN/NIBSS directive)"
      },
      savings_maintenance: {
        name: "Maintenance fee on a savings account",
        citation: "CBN Guide to Charges 2020 — account maintenance fees apply to CURRENT accounts only (₦1/mille CAMF). There is no permitted maintenance fee on savings accounts."
      }
    },

    /* ---------------- Cashless-policy cash handling -------------------- */
    cashless: {
      revisedFrom: d(fees.excess_cash_deposit.effectiveFrom),
      revisedDeposit: fees.excess_cash_deposit,
      revisedWithdrawal: fees.excess_cash_withdrawal,
      verifiedDepositSuspension: fees.cash_deposit_suspension,
      citation: "CBN Guide to Charges 2020, §§9.4 and 11.18 — check the cash policy and any suspension or exemption in force on the transaction date."
    },

    /* ---------------- Cost-recovery / negotiable types ----------------- */
    /** Recognized charges where the Guide sets no fixed naira cap. The
     *  auditor reports them as ADVISORY with the governing rule, never as
     *  compliant, because compliance cannot be proven from the statement. */
    advisoryTypes: {
      cheque_book: { name: "Cheque book fee", citation: fees.cheque_book.citation },
      nonclearing_slip: { name: "Non-clearing withdrawal slip booklet", citation: "Ask the bank for the applicable charge and written approval or cost basis." },
      bank_draft: { name: "Bank draft / manager’s cheque", citation: fees.bank_draft.citation },
      returned_unfunded: { name: "Returned cheque / failed direct debit (unfunded account)", citation: "Unverified fee reference for manual review — failed direct debit due to insufficient funds: 1% of amount or ₦5,000, whichever is higher, drawer only; failed direct debit not due to insufficient funds is free." },
      fx_commission: { name: "Domiciliary account withdrawal commission", citation: "CBN Guide to Charges 2020 — 0.05% of transaction value or $10, whichever is LOWER" },
      swift_charge: { name: "SWIFT / offshore transfer charge", citation: "CBN Guide to Charges 2020 — international transfers: cost recovery + commission as per FX provisions; verify against your bank's published tariff" },
      legal_search: { name: "CAC/legal search, CTC or security perfection fee", citation: "CBN Guide to Charges 2020 — cost recovery only" },
      credit_report: { name: "Credit reference report fee", citation: "CBN Guide to Charges 2020 — cost recovery, applicable to customer-induced reports only" },
      loan_fee: { name: "Loan/credit facility fee", citation: "CBN Guide to Charges 2020 — management fee max 1% of principal (one-off); total lending fees must not exceed 2%; penal rate max 1% flat per month on unpaid amount" },
      pos_merchant: { name: "POS merchant service commission (MSC)", citation: "Unverified fee reference for manual review — merchant service fees are category/card-scheme based: supermarkets/schools/pharmacies/utilities/airlines 0.5% capped ₦1,000 locally; hotels 1.25%–2% local; travel airline ₦200 flat or 0.5%; restaurants/NGOs/religious orgs 1.25% capped ₦100 on Interswitch; fuel 0.6875%; international cards 3%–5.5% depending category." },
      insurance_premium: { name: "Insurance premium", citation: "CBN Guide to Charges 2020 — exact premium only; customer must be offered a choice of at least 3 insurers" },
      premium_account_forfeiture: { name: "Premium account minimum-balance forfeiture fee", citation: "Unverified fee reference for manual review — Gold/Platinum premium current account fees may be waived when minimum balances are maintained; if balance falls below minimum, Gold forfeiture fee is ₦2,500/month and Platinum may use ₦1/mille." },
      credit_card_interest: { name: "Credit card interest", citation: "Unverified fee reference for manual review — credit-card interest: 2.5% per month for naira, 30% per annum." },
      fx_card_maintenance: { name: "Foreign-currency card maintenance", citation: "Unverified fee reference for manual review — foreign-currency card maintenance: $10 per annum." },
      savings_withdrawal_interest_forfeiture: { name: "Savings excess-withdrawal interest forfeiture", citation: "Unverified fee reference for manual review — savings interest is generally forfeited for the month from the 5th withdrawal onward; some products forfeit bonus/premium interest after more than one withdrawal in a quarter." },
      fixed_deposit_early_liquidation: { name: "Fixed deposit early-liquidation interest penalty", citation: "Unverified fee reference for manual review — early liquidation penalty on interest: 0–25% tenor elapsed = 100%; 26–50% = 75%; 51–75% = 50%; 76–90% = 25%; 91–100% = no penalty." },
      bond_guarantee: { name: "Bond / bank guarantee fee", citation: "Unverified fee reference for manual review — performance bond, advance payment guarantee, and bank guarantee: negotiable, maximum 1% of bond value." },
      treasury_bill_processing: { name: "Treasury bill processing fee", citation: "Unverified fee reference for manual review — purchase/sale of treasury bills processing fee: ₦100 per form; custodian fee per CBN custodianship guideline; S4 settlement cost recovery." },
      syndicated_lending_fee: { name: "Consortium / syndicated lending fee", citation: "Unverified fee reference for manual review — agency/underwriting fees negotiable; management fee max 1% of principal; commitment/non-drawing fee max 0.5% of undisbursed amount." }
    },

    /* ---------------- Display names for every charge type -------------- */
    typeNames: {
      eft: "Electronic transfer fee (NIP/USSD/app)",
      eft_vat: "VAT on transfer fee",
      levy: "EMTL / Stamp duty (₦50 levy)",
      camf: "Current account maintenance fee (CAMF)",
      card_issuance: "Card issuance / replacement fee",
      card_maintenance: "Card maintenance fee",
      atm_fee: "ATM withdrawal fee",
      sms_alert: "SMS alert fee",
      ussd_session_fee: "USSD session fee",
      vat: "VAT on a bank charge",
      hardware_token: "Hardware token fee",
      bills_payment: "Bills payment fee",
      rtgs: "RTGS transfer fee",
      standing_order: "Standing order fee",
      stopped_cheque: "Stop-cheque order fee",
      counter_cheque: "Counter cheque fee",
      statement_request: "Statement request fee",
      bulk_payment: "Bulk payment fee",
      cashback_purchase: "Cash-back purchase fee",
      cot: "Commission on Turnover (COT)",
      account_closure: "Account closure fee",
      account_reactivation: "Reactivation / dormancy fee",
      pin_reset: "PIN reissue/reset fee",
      email_alert: "Email notification fee",
      bvn_charge: "BVN fee",
      savings_maintenance: "Maintenance fee on savings account",
      cash_deposit_fee: "Cash deposit processing fee",
      cash_withdrawal_fee: "Cash withdrawal processing fee",
      cheque_book: "Cheque book fee",
      nonclearing_slip: "Non-clearing withdrawal slip fee",
      bank_draft: "Bank draft fee",
      returned_unfunded: "Returned cheque / failed debit fee",
      fx_commission: "Domiciliary withdrawal commission",
      swift_charge: "SWIFT / international transfer charge",
      legal_search: "Search / CTC / perfection fee",
      credit_report: "Credit report fee",
      loan_fee: "Loan facility fee",
      pos_merchant: "POS merchant commission",
      premium_account_forfeiture: "Premium account forfeiture fee",
      credit_card_interest: "Credit card interest",
      fx_card_maintenance: "Foreign-currency card maintenance",
      savings_withdrawal_interest_forfeiture: "Savings excess-withdrawal interest forfeiture",
      fixed_deposit_early_liquidation: "Fixed deposit early liquidation penalty",
      bond_guarantee: "Bond / guarantee fee",
      treasury_bill_processing: "Treasury bill processing fee",
      syndicated_lending_fee: "Syndicated lending fee",
      insurance_premium: "Insurance premium",
      otc_cheque_deposit_own: "OTC cheque deposit fee (own account)",
      letter_of_discharge: "Letter of discharge fee",
      draft_repurchase: "Draft repurchase fee",
      suspect_transfer: "Possible customer payment (confirm)",
      unknown_charge: "Unrecognized bank charge"
    },

    r2: r2,
    dateOf: d
  };

  /* UMD-ish export: browser global + Node (for the test suite). */
  if (typeof module !== "undefined" && module.exports) module.exports = RULES;
  else global.CBN_RULES = RULES;

})(typeof window !== "undefined" ? window : globalThis);
