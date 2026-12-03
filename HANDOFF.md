# Bank Statement Auditor — Handoff

## Scanned statement review cleanup — build 93

The scan confirmation step keeps its collapsed "View scanned details" safeguard
but no longer repeats a "Review scanned statement" heading inside the expanded
content. Clean scans remain collapsed and can proceed directly to the CBN audit.
Low-confidence reads, mapping problems, excluded rows and checksum mismatches
still open the details automatically. 544 automated tests pass.

## Customer audience section — build 92

The landing page now explains who Checkam is for across eight target groups:
SME owners, accountants, churches and mosques, schools, cooperatives, NGOs,
political campaign accounts and POS operators. Each compact card pairs the role
with a specific benefit, followed by a direct "Check my statement" action that
opens the existing account setup flow.

The desktop layout uses four columns, tablets use two, and phones use one
readable column with a full-width 52px action. The section disappears once the
workflow starts. 543 automated tests pass, and the mobile browser check covered
the full card list, heading, action, focus handoff and workflow transition.

## Complaint journey — build 91

Paid reports with a refundable amount now include a six-step complaint tracker.
Users can generate the bank complaint letter, record when the bank received it,
download a calendar reminder for the two-week deadline, generate a CBN
escalation letter once that date arrives, and save the bank response status,
reference and notes.

The journey is keyed to the paid report fingerprint and stays in local browser
storage. Checkam does not upload it. An unresolved journey shows a landing-page
reminder when the user returns after the deadline. The CBN letter follows the
official complaints guidance and asks the user to attach proof of the bank
complaint and supporting records. Both letters download as editable Word files.

540 automated tests pass. A mobile browser run covered the sample audit, bank
letter generation, submission-date entry, deadline calculation, the enabled CBN
escalation step, and the response form. That run also caught and fixed a
timezone date shift in the generated escalation letter.

## Bank statement health score — build 90

Every audit now includes a mobile-first "Your Bank Statement Health Score"
card. The overall 0–100 score is the equal-weight average of charge clarity,
duplicate risk, CBN compliance risk, unexplained deductions and refund
potential. Higher scores mean fewer concerns. Each category is a collapsed
native disclosure with its own score, status, progress bar and plain-language
evidence. The card states that the result is a Checkam estimate rather than a
credit score or bank rating.

The score uses the audit verdicts, charge and refund totals, merged duplicate
rows, excluded rows, balance confidence and statement-summary reconciliation.
It is stored inside paid report copies so returning users see the same score.

521 automated tests pass. Browser checks covered the sample audit at 375px and
1024px in dark and light themes. The report showed five 52px disclosure rows,
accessible progress values, no console errors and no horizontal overflow.

## Installable PWA — build 89

Checkam can now be installed from supported mobile and desktop browsers. It
ships a standalone web app manifest, branded normal and maskable icons, an
Android/browser install prompt, and iPhone/iPad Add to Home Screen guidance.

A versioned service worker keeps the complete private statement-reading and
report shell available when the network drops, including the PDF, spreadsheet
and Word export libraries. Navigations prefer the network so releases remain
fresh; payment and analytics API requests always bypass the cache. Firebase
serves the manifest and service worker with revalidation headers while keeping
versioned static assets long-lived.

512 automated tests pass. A 375px browser check found no horizontal overflow or
console errors. After the local server was stopped, the cached app reopened as
build 89 and completed the sample scan to 23 transactions / Ready.

## Statement difference locator — build 88

Failed statement checks now open a mobile-friendly “Locate read differences”
panel. PDF rows retain their source page through parsing, so every running-
balance break can show the two surrounding pages, parsed rows and dates, plus
the exact net debit or credit needed to reconcile the balances. Excluded rows
also show their PDF page and reason, while failed statement totals say whether
the PDF summary or parsed result is higher.

When a balance break and a debit/credit summary difference are the same amount,
the panel marks a Strong match and explains the more likely side (for example,
an extra parsed debit versus a debit missing from the parsed result).

The panel labels these as evidence and candidate causes rather than claiming a
single PDF can prove whether the bank omitted a row, the parser misread it, or
the bank's own summary is wrong. The previous “statement was parsed correctly”
message now states only what balance arithmetic proves: the rows read are
internally consistent. Clean statements do not show the panel.

502 tests pass. Browser checks covered a 375px phone, desktop dark mode and the
clean sample flow; disclosures have 48px tap targets and no horizontal overflow.

## Animated statement scanner — build 87

The landing page now pairs its primary message with an anonymous, fictional
bank statement illustration and a focused scan-beam animation. The visual is
an inline SVG with fixed intrinsic dimensions, so it adds no image request,
stays sharp on every screen and cannot expose customer data. A short caption
reinforces that scanning happens locally in the browser.

The animation uses transforms only, does not block any controls and becomes a
static scanned state when the device requests reduced motion. Browser checks
covered 320px and 375px phones, 812×375 landscape, 768px tablet and 1024px
desktop layouts in light and dark themes with no horizontal overflow. All 492
automated tests pass.

## Mobile-first UI refinement — build 86

The primary Checkam journey now uses a compact four-step mobile progress bar,
clearer visual hierarchy, consistent SVG icons, smaller inline help links and
stronger primary/secondary action styling. Controls provide stable press and
focus feedback, preserve 48px mobile tap targets, respect device safe areas,
and keep light, dark, reduced-motion and landscape layouts aligned. Keyboard
users can skip directly to the main workflow, active steps expose
`aria-current`, and the theme control announces the action it will perform.

489 tests pass. Browser checks covered 320px and 375px phones, 812×375
landscape, 768px tablet and 1024px desktop layouts in light and dark themes.
The complete sample journey reached the audit/paywall at 320px with no page
overflow, unnamed controls or touch targets below 44px.

## Document-only statement chooser — build 85

The statement upload now requests one document file only: PDF, CSV, TXT, XLSX
or XLS. Where supported, Checkam uses the browser's document picker with the
generic "all files" option excluded; other browsers use an explicitly typed
file input with no camera capture or image, video or audio types. The upload
card keeps its single file icon and the existing drag-and-drop path.

483 tests pass, including picker restrictions, fallback behaviour, selection,
cancel handling and the existing audit/payment suite. A mobile browser check
confirmed one document icon, no capture attribute and no media MIME types. The
phone operating system still controls the final appearance of its native file
chooser.

## Mobile audit table — build 84

Paid charge findings now render as a compact mobile table with Result, Charge
and Amount columns. Each native details/summary row remains keyboard and screen
reader accessible; tapping it reveals labeled Why flagged, Calculation and CBN
basis sections. Verdict colour/icon, narration, date, charge type, charged
amount and refundable excess remain visible in the collapsed row. Filters,
payment gating, CSV, print and saved paid reports are unchanged.

475 tests pass, including table structure, filtering, escaping, collapsed-row
content, disclosure semantics and mobile CSS. Browser checks at 390px and 320px
verified 64px tap rows, correct expansion and no horizontal overflow.

## Returning paid reports — build 83

After a report is unlocked, Checkam automatically saves a bounded local copy
of its paid findings, calculations, aggregate cross-checks and report metadata.
Returning customers on the same browser see View paid report(s) on the opening
screen. Opening a saved report revalidates its existing server receipt before
showing anything, so the local copy cannot bypass payment expiry or receipt
validation and never starts a second checkout.

The original statement file and full ordinary-transaction ledger are not saved.
Restored reports retain findings, CSV export, printing and the demand letter;
customers re-scan only to revisit every transaction or change classifications.
Another device, private browsing, or cleared site data still requires the
original statement. Storage is capped at the eight most recent paid reports.

465 tests pass, including local persistence, date revival for rendering and
exports, receipt-first reopening, bounded history and privacy copy. A 390px
browser check completed the sample audit/paywall flow with no console errors.

## Visible bank autocomplete — build 82

Bank search suggestions now appear directly below the search field after the
customer types three characters. Matches use bank-name words, profile IDs and
aliases, so searches such as ACC, FIR, GTB and ALAT work without opening the
native bank dropdown. Suggestions are large tap targets; choosing one updates
the bank profile, clears the search and hides the results. The complete
alphabetical selector remains available as a fallback.

453 tests pass, including the three-character threshold, multi-bank prefixes,
aliases, empty results, preserved selection and autocomplete accessibility.

## Searchable alphabetical bank picker — build 81

The Bank / tariff profile list now displays all 19 profiles alphabetically.
A mobile-friendly search field filters by bank name, profile ID and common
aliases such as GTB and ALAT, so customers do not need to scroll through the
full list. Selecting a result clears the search and restores the complete
alphabetical list; filtering never silently changes the selected bank.

449 tests pass, including ordering, alias searches, empty results, clearing the
filter and the search field's accessibility attributes. A browser check at
390px confirmed the search, result count and bank selector fit without overflow.

## Restore access button — build 80

The paywall now has an "Already paid? Restore access" button above the receipt
email field. It checks the saved browser receipt against payStatus and, when
necessary, retries payVerify for the existing transaction. It never creates a
quote, opens Flutterwave or requires an email address. Automatic restore remains.

Visible feedback distinguishes a missing receipt, pending confirmation, expired
access, invalid/mismatched receipt and network failure. Customers who were charged
are told not to pay again. Restore help explains that the original browser and
statement file are required; cross-device/email recovery is NOT implemented.
No backend, receipt expiry or calendar pricing changes were made.

440 tests pass, including duplicate taps, paused checkout, interrupted payment
confirmation and stale responses after changing reports. Browser checks at 390px
and 320px verified visible feedback, keyboard activation, no page overflow, empty
email support and no Flutterwave script load. Publish through the main-branch
GitHub Hosting workflow; no customer payment was taken for testing.

## Calendar pricing — build 79

The owner confirmed that each additional six-month block adds the base price:
individual N3,000 / N6,000 / N9,000 and business N5,000 / N10,000 / N15,000
for up to 6 / 12 / 18 months, continuing in further blocks. This purchases one
statement report, not a subscription or multiple statements.

Shared browser/server pricing now uses calendar months instead of 183-day
blocks. July–December (184 days) is one block; January 1–July 1 starts the
second. Both endpoints count, and boundaries remain anchored to the original
start. When the start day is absent from a target month, its final day remains
included (August 31–February 28/29). The browser sends civil YYYY-MM-DD dates
for quotes so time zones cannot shift the billing boundary. The fingerprint,
existing orders/receipts, verification, payment recovery and 400-day receipt
expiry are unchanged. Email-based recovery is still not implemented.

428 tests pass, including server quote boundaries, leap years and existing
payment recovery tests. Browser/server quote parity was checked under UTC,
Africa/Lagos and America/Los_Angeles. Deploy payQuote first via Firebase CLI;
the existing main-branch workflow deploys only Hosting, not backend functions.

## Mobile compact UI — build 78

The scan review is collapsed behind View scanned details, beside Run CBN audit
on desktop and stacked at 56px tall on phones. Warnings, missing columns,
account mismatches, excluded rows and incomplete reconciliation automatically
expose review details; existing audit validation remains enforced. Invalid
mapping clears stale checksum state and display.

Long guidance is available through native details/summary controls across the
account, upload, report, payment and letter screens. Summary amounts remain
visible with tap-to-expand explanations. Prices, billing periods, receipt
email and payment errors stay visible. Full analysis stays payment-gated;
print expands report disclosures temporarily and restores their previous state.
The Word download and live payment configuration are unchanged.

Verified 417 automated tests, JavaScript syntax checks and git diff --check.
Browser checks used responsive 320px and 390px widths plus a 1280px desktop:
no page overflow, stacked/side-by-side scan actions, mapping error recovery,
native disclosure keyboard activation, light/dark themes and locked report gate.
No real payment was made. Deployment uses the existing main-branch GitHub
Actions Firebase Hosting workflow. Refresh an existing tab to load build 78.

## Word letter download — build 77

Refund Demand Letter now downloads as `refund_demand_letter.docx` instead of
plain text. The modal retains its editable preview and Copy to clipboard action.
`js/word-export.js` generates a genuine Word package on-device using vendored
docx 9.6.1 (`vendor/docx-9.6.1.js`, MIT license alongside it), loaded only when
requested. It preserves preview edits and Unicode, formats findings as Word
numbered paragraphs, and keeps the signature block together. No letter content
is uploaded. Binary Blob downloads bypass the BOM used by CSV/text downloads.

`node tests/run_tests.js` passes 400 tests. The actual generated sample opened
successfully in Microsoft Word and was exported to PDF for visual inspection;
the final one-page sample has no clipping or split signature. ZIP CRCs, XML,
numbering, edited text, Unicode, page geometry, and CSV/BOM regression checks
passed. LibreOffice was unavailable, so Microsoft Word was used for rendering.
Build77 keeps live checkout enabled. Refresh existing tabs to load the update.

## Payment launch update — 27 August 2026

This update supersedes the older deployment notes below. Build **76** enables
checkout at `https://checkam.ng` with `data-payments-live="true"` after the
approved dashboard webhook cutover. Build 75 was deliberately paused.
Firebase project `bank-statement-auditor` now has `payQuote`, `payVerify`,
`payStatus`, `flwWebhook`, and `flwRouter` deployed in `us-central1` (Node 22).
Analytics was left unchanged. All three `FLW_*` secrets are enabled at version 1.
The existing deny-all Firestore rules were compiled and deployed to the
Standard `(default)` database in `europe-west2`.

The user approved sharing the Neighbours NG Technologies Nigeria Limited
Flutterwave merchant (100819022), while preserving FoodCard notifications.
Checkam's live secret key and webhook hash reuse FoodCard's deployed version 3;
the public key came from the merchant's Live API keys page. No key was rotated.
**The live Flutterwave dashboard webhook was saved with the user's approval**
on 27 August 2026 and verified to persist after a page reload. The original
FoodCard URL (also the rollback destination) is:
`https://europe-west1-foodcard-ng-dev.cloudfunctions.net/handleFlutterwaveWebhook`
The saved shared gateway is:
`https://us-central1-bank-statement-auditor.cloudfunctions.net/flwRouter`
The gateway authenticates the existing hash, handles Checkam references locally,
and forwards other events to that fixed FoodCard endpoint with the original
request bytes, hash, and optional signature. Non-200 downstream responses return
503. FoodCard now depends on the gateway. The EXISTING webhook hash was
re-entered securely when saving; it was not rotated or printed. Existing JSON,
retry, v3 and dashboard-resend preferences were retained. Obtain action-time
confirmation before future changes to this external form.

Build 75 includes these payment fixes:
- Quote creates a random receipt before checkout and stores only its hash.
- Browser saves the receipt before accepting payment and can recover a
  webhook-confirmed payment after a lost callback.
- Verification requires that receipt and its statement fingerprint.
- Concurrent confirmations use a database transaction and do not rotate tokens.
- Retry confirmation verifies the same payment; cancelled checkout reuses its order.
- Temporary webhook verification failures return 503 so Flutterwave can retry.
- Customer enters their own receipt email; no fixed merchant email is supplied.

Hosting now explicitly excludes hidden folder descendants, backend source,
rules, package manifests and deployment logs. The old `**/.*` pattern included
hidden-directory contents in deployment manifests. The corrected release has
24 public files; `.git/HEAD`, `.claude/settings.local.json` and
`functions/payments.js` were verified to return 404. Avoid rolling Hosting back
to old releases containing those folders. Firebase cache files are local only.

Verification: `node tests/run_tests.js` passes **389 tests**, including mocked
backend/browser recovery and webhook forwarding. Live non-financial probes
confirmed: Flutterwave key authenticates; quote is NGN 3,000 with a live public
key and no-store headers; unpaid receipt stays locked; wrong tokens, foreign
origins, unsigned webhooks and anonymous Firestore access are rejected.
One synthetic unpaid order was created; no customer statement was used.
FoodCard and the router both reject bad hashes (401) and accept an authenticated
PENDING transfer probe for a random nonexistent reference (200, no balance or
payment change). An earlier custom healthcheck event returned 401 because the
deployed FoodCard mapper rejects unknown event names, not because of a bad hash.
**No sandbox or live charge has been made; real payment/unlock is unverified.**

Next: have the user perform or explicitly authorize a real payment test and
confirm report unlock plus receipt restoration. Existing build75 browser tabs
must refresh to load build76 and enable the button. Do not describe a real
charge or paid-report unlock as verified until that test has happened.

**For:** Chineye / Hermes
**Date:** 13 June 2026
**Build:** 19 (shown in the app header as `build 19`; bump `APP_BUILD` in `js/app.js` **and** the `?v=N` query strings in `index.html` together on every change — stale browser cache has bitten us before)

---

## 1. Project root
```
C:\Users\Deen\Downloads\ClaudeProjects\Bank Charge Auditor
```
(POSIX form, for git-bash: `/c/Users/Deen/Downloads/ClaudeProjects/Bank Charge Auditor`)

## 2. GitHub
- **Repo:** https://github.com/dsanwoola/BSA
- **Remote:** `origin` → `https://github.com/dsanwoola/BSA.git`
- **Current branch:** `main`
- **Auth:** pushes work via Windows Credential Manager on the current machine (the `gh` CLI is **not** logged in). A new maintainer must set up their own GitHub auth (`gh auth login` or a credential helper) before they can push.
- **Auto-sync:** a Claude Code **Stop hook** in `.claude/settings.local.json` runs `node sync-to-github.js` (async) after each session, committing and pushing any changes. That file is git-ignored (machine-specific), so it is **not** in the repo — a new maintainer won't inherit the hook and should re-create it if wanted. Manual sync any time: `node sync-to-github.js`.

## 2.5. Firebase (configured but not integrated)
- **Firebase Project ID:** `bank-statement-auditor`
- **Hosting:** configured in `firebase.json` (public root: `.`) but **NOT DEPLOYED**. Hosting config includes no-cache headers for HTML and long-lived cache for JS/CSS, matching the app's versioning strategy.
- **Cloud Functions:** `functions/index.js` exports an `analytics` Cloud Function that tracks user events (app_load, audit_completed, file_read_error, export_csv, etc.) to Firestore collections (`analytics/summary`, `analytics_daily/`, `analytics_hourly/`). CORS-whitelisted for bank-statement-auditor.web.app, firebaseapp.com, and localhost:8765.
- **Integration status:** The analytics function is **configured but NOT integrated into the app code** — there are no Firebase SDK imports in `js/`, and the function endpoint is not called anywhere. If you want to enable analytics, you must:
  1. Deploy with `npx firebase deploy --only hosting,functions`
  2. Wire the function endpoint into `js/app.js` (would require HTTPS-only and is currently **opt-out** for privacy)
  3. Update `.firebaserc` to use the correct project ID if deploying to a different project
- **Data:** no private data in Firestore; this is read-only usage telemetry (only event names and bucketed metrics like refund amount ranges).

## 3. Tech stack
- **Pure client-side web app** — no backend, no build step, no framework. Plain HTML + CSS + ES5-style vanilla JavaScript (UMD modules that run in both the browser and Node for tests).
- **Vendored libraries** (committed in `vendor/`, so the app runs fully offline):
  - `xlsx.full.min.js` (SheetJS) — Excel parsing
  - `pdf.min.js` + `pdf.worker.min.js` (Mozilla pdf.js) — PDF text extraction
- **Tests:** run on **Node.js** (no test framework — a self-contained assertion script).
- **Local dev server:** Python 3 (`serve.py`, standard library only).

## 4. Run command
The app is static — it can be opened directly, but a server is recommended (the demo + fixture loading and no-cache behaviour rely on it):
```
python serve.py            # serves http://localhost:8765 with caching disabled
```
Then open http://localhost:8765 . Alternatively, double-click `index.html` (works offline; no page-count cache control).

## 5. Test command
```
node tests/run_tests.js
```
- **Location:** `tests/run_tests.js` (single file).
- **Current result:** **194 tests, all passing.**
- Covers: amount/date parsing, CSV quoting, column detection, the narration classifier, every CBN charge family, VAT pairing, the EMTL→stamp-duty 2026 switch, ATM/CAMF/levy cross-checks, PDF table reconstruction (header-anchored columns, wrapped dates, page-break dedupe, balance-chain repair), and the customer-payment-vs-bank-fee disambiguation.
- **Real-bank fixtures:** if `reference/fixtures/*.json` are present locally, the suite additionally runs full real-statement regressions (100% balance chain + all checksums required). These fixtures are **git-ignored** (they contain real transaction data) — they will NOT exist on a fresh clone, and the suite skips them gracefully (still 100% of the committed tests pass). See §7.

## 6. Deployment status
- **Not yet deployed to production.** No production hosting is set up.
- `serve.py` (no-cache) and the manual `?v=N` cache-busting are **dev-only**.
- **Hosting options:**
  1. **Firebase Hosting** (ready to deploy): `firebase.json` is configured, just run `npx firebase deploy --only hosting`. Serves at `https://bank-statement-auditor.web.app`. (Cloud Functions are also configured but optional; see §2.5.)
  2. **GitHub Pages, Netlify, or Cloudflare Pages** (free static hosts): `vendor/` is committed so no install/build is needed. For GitHub Pages, verify the relative worker path `vendor/pdf.worker.min.js` resolves at `/BSA/` (subpath).
- **Pre-deploy checks:** (a) confirm the relative worker path `vendor/pdf.worker.min.js` resolves when served from a subpath; (b) serve over HTTPS; (c) test a large PDF on mobile; (d) if using Firebase Hosting, decide whether to enable the analytics Cloud Function (currently wired only to config, not app code).

## 7. Current known blockers / risks
1. **Production deployment not done** (see §6) — the only hard blocker to a public URL.
2. **Parser validated against 3 banks only** — Fidelity (corporate), GTBank/“GTW”, and OPay. Other banks/fintechs (Access, Zenith, UBA, First Bank, Kuda, Moniepoint, PalmPay…) are untested layouts. The app degrades **safely** (guided mapping step + checksum warnings rather than silent misreads), but “works with any bank” is aspirational. The fixture system (`reference/fixtures/`) is built to absorb new layouts during a beta.
3. **CBN rules are hardcoded with dates** in `js/rules.js`. Accuracy depends on keeping them current; some entries are review-sensitive assumptions (SMS ₦4→₦6, cashless-fee suspension windows, the 1 Jan 2026 stamp-duty switch). Needs a periodic review process and an in-app “rules last reviewed” date.
4. **No telemetry by design** (privacy) → you are blind to in-the-wild parser failures. Consider an *opt-in*, amounts-free “share the layout that failed” feature.
5. **Accessibility / browser support** are partial: CSS `:has()` (cosmetic) needs Chrome 105+/Safari 15.4+; keyboard activation of the dropzone, modal focus-trapping, and contrast need a pass before claiming full a11y (relevant for government/corporate buyers).
6. **Performance ceiling:** parse + audit run on the main thread (a scanning overlay covers the ~5s on a 4,000-txn statement). Very large statements (10k+ txns) would benefit from moving work to a Web Worker.

(Full detail in the launch-readiness review delivered separately.)

## 8. Key files

### Parser — `js/parser.js`
File reading (CSV/Excel/PDF), header-anchored PDF column reconstruction, date/amount parsing, hero-section metadata mining, balance-chain repair & page-break dedupe, and the statement-totals/transaction-count checksums. Largest and most intricate file; most bank-specific quirks live here.

### Rules (CBN knowledge base) — `js/rules.js`
**Single source of truth for every CBN charge cap, threshold, date, and legal citation.** Update this one file when CBN issues a new circular. Paired with `js/patterns.js` (narration → charge-type classifier).

### Audit engine — `js/engine.js`
Deterministic, date-aware evaluation of each charge against the rules; the four-verdict system (violation / compliant / review / advisory); the aggregate cross-checks (CAMF recompute, levy count, ATM monthly allowance, quarterly card fee); and customer-payment-vs-bank-fee disambiguation. **Never guesses** — anything uncertain → “review”.

### Report generation — `js/report.js`
Renders the dashboard, findings, and cross-checks; CSV export; the printable report; and the pre-filled CBN-citing **refund demand letter**. All user/statement text is HTML-escaped here via `esc()` (XSS-safe).

### UI controller — `js/app.js`
4-step flow (account context → upload → verify-the-read mapping → report), the scanning overlay, the header-row picker, manual reclassification, and the `APP_BUILD` constant.

### Tests — `tests/run_tests.js`
See §5.

### Reference (not code) — `reference/`
`stanbic_2025_pricing_guide.pdf` + `.txt`: a public bank tariff published “in line with the CBN Guide”, used to cross-verify the caps in `rules.js`. (Real user statements and fixtures here are git-ignored.)

## 9. Secrets / private data in the repo
**None.** Verified against the tracked file list and the remote:
- No real bank statements — `reference/user_statement*.pdf` are git-ignored.
- No test fixtures with real data — `reference/fixtures/` is git-ignored.
- No `.env`, API keys, tokens, credentials, or private keys.
- No `settings.local.json` (git-ignored; contains only the local auto-sync hook).
- **No statement content ever leaves the browser.** The app does make network calls, and this is what each one carries:
  - `js/analytics.js` → `/api/analytics`: aggregate counters and bucketed metrics only (no narrations, balances, names or account numbers).
  - `js/paywall.js` → `/api/pay/*`: the account holder type, the statement's **date range**, and a SHA-256 **fingerprint** of `period-from|period-to|txn-count`. The fingerprint is non-reversible and carries no statement content; it exists so one payment unlocks one statement.
  - `checkout.flutterwave.com/v3.js` is loaded **only when the user clicks to pay**, never while a statement is being parsed.
  Statements themselves are parsed and audited entirely in the browser.
- The only bundled statement is the **synthetic demo** (`samples/sample_statement.csv` — “CHIOMA OBI / FIRST DEMO BANK”, fabricated).
- **Firestore:** `firestore.rules` now denies **all** client reads and writes. Every legitimate access goes through Cloud Functions on the Admin SDK, which bypasses rules. This matters most for the `orders` collection, which holds payment unlock tokens. Deploy the rules with `firebase deploy --only firestore:rules`.

To re-verify at any time:
```
git ls-files | grep -iE "user_statement|fixtures|\.env|secret|settings.local"   # expect: no output
git ls-tree -r --name-only origin/main | grep -iE "user_statement|fixtures"      # expect: no output
```

## 10. Payments — Flutterwave paywall

The audit is free; the **report that proves it** is paid. After an audit runs,
the reader sees the integrity verdict, the summary cards (including the refund
figure) and a breakdown of *what kinds* of charge were flagged. Everything
else — per-charge dates, narrations, arithmetic, CBN citations, the transaction
ledger, the demand letter, CSV export and print — is behind the paywall.

### Price

| Statement holder | Per 6-month block |
|---|---|
| Individual | ₦3,000 |
| Business / Government | ₦5,000 |

A "6-month block" is **183 days**, not six calendar months. This matters: a
statement running 5 Jan – 1 Jul touches seven calendar months but is under six
months long, and bills as one block. Statements longer than a block bill one
unit per block started (a 12-month individual statement is 2 × ₦3,000).

Prices and the block rule live in one place — `js/pricing.js`, copied verbatim
to `functions/pricing.js`. **Edit both, or the test suite fails.** That guard
exists because a client that quotes one price while the server charges another
is a bug that only shows up on a real customer's card.

### How it is enforced

1. `POST /api/pay/quote` — the browser sends the holder type, the statement's
   date range, and a statement fingerprint. **The server computes the price**;
   the client never states an amount. It opens a pending order and returns a
   `tx_ref`, the amount, and the Flutterwave public key.
2. The browser runs `FlutterwaveCheckout()` with that `tx_ref` and amount.
3. `POST /api/pay/verify` — the server calls Flutterwave's verify endpoint with
   the **secret** key and unlocks only if `status`, `tx_ref`, `currency` and
   `amount` all match the order it opened. It then issues a random unlock token
   (stored hashed, so a leaked backup cannot be replayed).
4. `POST /api/pay/webhook` — the same fulfilment path, driven by Flutterwave and
   authenticated by the `verif-hash` header, so a customer who closes the tab
   mid-payment still gets what they paid for. Fulfilment is idempotent.
5. `POST /api/pay/status` — exchanges a stored receipt for the unlock on a later
   visit. An unlock is **bound to the statement it was bought for**: presenting a
   valid receipt against a different statement does not unlock it.

Locked report sections are **not rendered into the page at all** while locked —
they are not rendered-then-hidden, because CSS hiding would put the whole
report one DevTools click away.

Flutterwave's `checkout.flutterwave.com/v3.js` is **lazy-loaded on click**, never
with the page, so third-party JS is not present in the document while a bank
statement is being parsed.

### Known limit — read this before promising anything

The audit runs on the reader's own machine, because their statement never
leaves it. A developer can therefore still reach the findings by calling the
engine from the browser console. Closing that hole completely would mean
uploading statements to a server, which is the one thing this product promises
never to do. **The gate is built to make paying the easy path and to stop casual
sharing — not to defeat someone willing to reverse-engineer it.** The same
tradeoff is recorded in `LAUNCH_MONETIZATION.md`.

Relatedly, the statement's date range is supplied by the client, so a modified
client could under-declare the period to buy fewer blocks. The floor is still
one block, so the worst case is an underpayment, never a free report.

### Configuration — required before payments work

Nothing ships with keys. Set all three in Secret Manager, then deploy:

```bash
firebase functions:secrets:set FLW_PUBLIC_KEY
firebase functions:secrets:set FLW_SECRET_KEY
firebase functions:secrets:set FLW_WEBHOOK_HASH
```

`FLW_WEBHOOK_HASH` must match the secret hash set on the Flutterwave dashboard
under **Settings → Webhooks**, where the webhook URL is:

```
https://checkam.ng/api/pay/webhook
```

Until `FLW_PUBLIC_KEY` is set, `/api/pay/quote` returns `503
payments_unconfigured` and the unlock button shows "Payments are not switched
on yet." **Do not deploy the paywall to production before the keys are set** —
every report would be locked with no way to pay.

Test with Flutterwave's sandbox keys first; the same code path serves both.

### Firestore

`firestore.rules` denies all client access. Every read and write goes through
Cloud Functions on the Admin SDK, which bypasses rules. The `orders` collection
holds unlock tokens — a client able to read it could unlock every report ever
bought, so it must never be exposed, not even for reads.

Deploy rules with:

```bash
firebase deploy --only firestore:rules
```

## Build 94 — supplied CheckAm logo

- Replaced the old shield/naira header mark and text lockup with the supplied
  transparent CheckAm wordmark.
- Added a responsive mobile header treatment that preserves the logo's 3:1
  aspect ratio beside the theme control without horizontal overflow.
- Replaced the favicon, Apple touch icon, and PWA icons with the matching
  statement-and-check symbol.
- Added the wordmark to the offline app-shell cache.
- Verified at 390 px and 1280 px viewport widths; 545 tests pass.

## Build 95 — accounts billing overview

- Added `/admin.html`, a protected accounts dashboard with revenue and payment
  totals, recent activity, status/date/search filters, pagination, refresh, and
  CSV export.
- Added `/api/admin/billing`. It verifies a non-revoked Firebase ID token and
  allows only `superAdmin`, `billingViewer`, `super_admin`, or `accounts`
  claims. Returned payment fields are allowlisted; unlock token hashes and
  statement fingerprints never leave the backend.
- Payment quotes now require and retain a normalized receipt email so accounts
  can reconcile new transactions. Older transactions remain visible with the
  email shown as unavailable.
- Added the `orders(status, createdAt desc)` Firestore composite index. Browser
  access to Firestore remains fully denied; the dashboard reads only through
  the Admin SDK endpoint.
- The admin view is responsive: the desktop table becomes labelled transaction
  cards on narrow screens. Authentication uses in-memory persistence so an
  accounts session is not left signed in on a shared device.
- Upgraded `firebase-admin` to 14.5.0 and `firebase-functions` to 7.4.0; the
  production dependency audit reports zero known vulnerabilities.
- Updated the PWA cache to build 95 while keeping the admin page network-only.
- Verified with the complete automated suite: 557 tests pass.

## Official CBN charge register

`js/cbn-charges.js` stores the CBN sources used by the audit, their effective
dates and section references, and the supported charge limits. The rules
load it before the audit runs locally. A published bank tariff can identify
a price difference for review. The confirmed CBN rule sets the regulatory
ceiling. The covered Guide entries are common Part 1 bank charges, with
separate updates for ATM and cash handling.

The April 2026 exposure draft is excluded from automated limits. Add a
replacement only after checking its final publication and effective date
against the CBN. For historical cash charges outside the verified date
ranges, check the circular in force at the time. Saved reports retain their
original findings and can be checked again with the same statement and receipt.

Build 98 checks the applicable ATM and cash deposit rules against each
transaction date. ATM overages after the March 2026 operating guidelines are
review items because those guidelines broadly supersede prior ATM rules
without specifying new prices. International ATM fees, unlinked stamp duty,
possible duplicate card fees, and per-unit charges without a unit count need
supporting evidence before they contribute to a refund amount.

## AgentMail payment confirmations

The `paymentConfirmation` function watches the default Firestore database in
`europe-west2`. It sends a CheckAm confirmation when an order goes from
pending to paid. AgentMail receives the email address, payment amount and
CheckAm reference. Report contents and access tokens stay out of the email.
The order records AgentMail acceptance and its message ID for support.
Temporary failures retry for up to 23 hours using a stable send key.

Create a sending inbox in the AgentMail console. Create an inbox-scoped API
key with `message_send` permission and enter it directly at the Firebase CLI
prompt. Enter the sender inbox ID (its email address) at the second prompt.

```powershell
firebase functions:secrets:set AGENTMAIL_API_KEY --project bank-statement-auditor
firebase functions:secrets:set AGENTMAIL_INBOX_ID --project bank-statement-auditor
firebase deploy --only functions:paymentConfirmation --project bank-statement-auditor
```

Use a controlled new payment to verify one AgentMail confirmation and check
the order's `paymentConfirmationMessageId`. Flutterwave customer receipts
are managed separately in the Flutterwave dashboard.

