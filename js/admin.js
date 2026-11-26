import { initializeApp } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-app.js";
import {
  browserPopupRedirectResolver,
  getAuth,
  GoogleAuthProvider,
  inMemoryPersistence,
  onAuthStateChanged,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js";

const firebaseConfig = {
  apiKey: "AIzaSyAf4Qk8yW62syB-kDnwtfbBjvvDbp861ZM",
  authDomain: "bank-statement-auditor.firebaseapp.com",
  projectId: "bank-statement-auditor",
  appId: "1:39981039437:web:bc690ab771bcbb201b4104"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

const $ = (selector) => document.querySelector(selector);
const state = { user: null, nextCursor: null, cursors: [null], page: 1, loading: false };

function setAuthStatus(message, good) {
  const node = $("#auth-status");
  node.textContent = message || "";
  node.classList.toggle("good", !!good);
}

function friendlyAuthError(error) {
  const code = error && error.code;
  if (code === "auth/popup-closed-by-user") return "Sign-in was cancelled.";
  if (code === "auth/popup-blocked") return "Allow the sign-in popup, then try again.";
  if (code === "auth/invalid-credential" || code === "auth/wrong-password" || code === "auth/user-not-found") return "The email or password is incorrect.";
  if (code === "auth/too-many-requests") return "Too many attempts. Wait a few minutes and try again.";
  if (code === "auth/network-request-failed") return "Check your internet connection and try again.";
  return "Sign-in could not be completed. Try again.";
}

function showSignedOut() {
  state.user = null;
  $("#trial-tools").hidden = true;
  $("#trial-tools").open = false;
  $("#generated-trial-code").textContent = "";
  $("#trial-admin-status").textContent = "";
  $("#btn-trial-copy").hidden = true;
  $("#sign-in-view").hidden = false;
  $("#dashboard").hidden = true;
  $("#viewer").hidden = true;
  $("#admin-password").value = "";
}

function showSignedIn(user) {
  state.user = user;
  $("#sign-in-view").hidden = true;
  $("#dashboard").hidden = false;
  $("#viewer").hidden = false;
  $("#viewer-email").textContent = user.email || "Authorised account";
  resetPagination();
  loadDashboard(null);
  user.getIdTokenResult().then(({ claims }) => {
    if (state.user === user) {
      $("#trial-tools").hidden = claims.superAdmin !== true && claims.role !== "super_admin";
    }
  }).catch(() => {});
}

async function apiRequest(params) {
  if (!state.user) throw new Error("sign_in_required");
  const token = await state.user.getIdToken();
  const query = new URLSearchParams(params || {});
  const response = await fetch("/api/admin/billing?" + query.toString(), {
    method: "GET",
    headers: { Authorization: "Bearer " + token, Accept: "application/json" },
    cache: "no-store"
  });
  const body = await response.json().catch(() => ({}));
  if (response.status === 401) {
    await signOut(auth);
    throw new Error("session_expired");
  }
  if (response.status === 403) throw new Error("billing_access_required");
  if (!response.ok || !body.ok) throw new Error(body.error || "billing_data_unavailable");
  return body;
}

function naira(value) {
  return new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN", maximumFractionDigits: 0 }).format(Number(value) || 0);
}

function number(value) {
  return new Intl.NumberFormat("en-NG").format(Number(value) || 0);
}

function dateTime(value) {
  if (!value) return "Unavailable";
  return new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" }).format(new Date(value));
}

function percent(numerator, denominator) {
  if (!denominator) return "0%";
  return Math.round((numerator / denominator) * 100) + "%";
}

function renderSummary(summary) {
  if (!summary) return;
  $("#metric-revenue").textContent = naira(summary.revenue);
  $("#metric-recent-revenue").textContent = naira(summary.last30DaysRevenue);
  $("#metric-recent-orders").textContent = number(summary.last30DaysOrders) + " payments";
  $("#metric-paid").textContent = number(summary.paidOrders);
  $("#metric-pending").textContent = number(summary.unconfirmedOrders);
  $("#metric-blocks").textContent = number(summary.paidBlocks);
  $("#metric-success").textContent = percent(summary.paidOrders, summary.totalOrders) + " success rate";
  $("#summary-grid").setAttribute("aria-busy", "false");
}

function addCell(row, label, main, sub, className) {
  const cell = document.createElement("td");
  cell.dataset.label = label;
  if (className) cell.className = className;
  const primary = document.createElement("span");
  primary.className = "cell-main";
  primary.textContent = main;
  cell.appendChild(primary);
  if (sub) {
    const secondary = document.createElement("span");
    secondary.className = "cell-sub";
    secondary.textContent = sub;
    cell.appendChild(secondary);
  }
  row.appendChild(cell);
}

function renderTransactions(transactions) {
  const body = $("#transactions-body");
  body.replaceChildren();
  transactions.forEach((transaction) => {
    const row = document.createElement("tr");
    addCell(row, "Date", dateTime(transaction.createdAt), transaction.paidAt ? "Paid " + dateTime(transaction.paidAt) : "Created order");
    addCell(row, "Customer", transaction.customerEmail || "Unavailable", transaction.holderType === "individual" ? "Individual account" : "Business account");
    addCell(row, "Reference", transaction.txRef, transaction.flwTransactionId ? "Flutterwave ID " + transaction.flwTransactionId : "No gateway ID", "reference");
    const period = transaction.periodFrom && transaction.periodTo ? transaction.periodFrom + " to " + transaction.periodTo : "Date range unavailable";
    addCell(row, "Statement", number(transaction.blocks) + (transaction.blocks === 1 ? " block" : " blocks"), period);
    addCell(row, "Amount", naira(transaction.paidAmount || transaction.amount), transaction.currency || "NGN", "amount");
    const statusCell = document.createElement("td");
    statusCell.dataset.label = "Status";
    const badge = document.createElement("span");
    badge.className = "status-badge status-" + transaction.status;
    badge.textContent = transaction.status === "attention" ? "Needs attention" : transaction.status;
    statusCell.appendChild(badge);
    if (transaction.issue) {
      const issue = document.createElement("span");
      issue.className = "cell-sub";
      issue.textContent = transaction.issue;
      statusCell.appendChild(issue);
    }
    row.appendChild(statusCell);
    body.appendChild(row);
  });
  $("#empty-state").hidden = transactions.length !== 0;
  $(".table-wrap").hidden = transactions.length === 0;
}

function filterParams(cursor, includeSummary) {
  const params = { limit: "40" };
  const search = $("#filter-search").value.trim();
  const status = $("#filter-status").value;
  const from = $("#filter-from").value;
  const to = $("#filter-to").value;
  if (search) params.search = search;
  if (status !== "all") params.status = status;
  if (from) params.from = from;
  if (to) params.to = to;
  if (cursor) params.cursor = cursor;
  if (!includeSummary) params.summary = "0";
  return params;
}

async function loadDashboard(cursor) {
  if (state.loading) return;
  state.loading = true;
  $("#table-status").textContent = "Loading transactions…";
  $("#btn-refresh").disabled = true;
  try {
    const result = await apiRequest(filterParams(cursor, true));
    renderSummary(result.summary);
    renderTransactions(result.transactions || []);
    state.nextCursor = result.nextCursor || null;
    $("#btn-next").disabled = !state.nextCursor;
    $("#btn-previous").disabled = state.page <= 1;
    $("#page-number").textContent = "Page " + state.page;
    $("#last-updated").textContent = "Updated " + dateTime(result.generatedAt);
    $("#table-status").textContent = number((result.transactions || []).length) + " transactions shown";
  } catch (error) {
    if (error.message === "billing_access_required") {
      $("#table-status").textContent = "This account is signed in but does not have accounts access.";
    } else if (error.message !== "session_expired") {
      $("#table-status").textContent = "Payment data could not be loaded. Try again.";
    }
  } finally {
    state.loading = false;
    $("#btn-refresh").disabled = false;
  }
}

function resetPagination() {
  state.cursors = [null];
  state.page = 1;
  state.nextCursor = null;
}

function csvCell(value) {
  let text = value == null ? "" : String(value);
  if (/^[=+\-@]/.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}

function transactionRow(item) {
  return [item.createdAt, item.paidAt, item.customerEmail, item.txRef, item.flwTransactionId, item.holderType, item.periodFrom, item.periodTo, item.blocks, item.amount, item.paidAmount, item.currency, item.status, item.issue].map(csvCell).join(",");
}

async function exportCsv() {
  if (state.loading) return;
  const button = $("#btn-export");
  button.disabled = true;
  button.textContent = "Preparing export…";
  try {
    let cursor = null;
    let rows = [];
    let pages = 0;
    do {
      const params = filterParams(cursor, false);
      params.limit = "100";
      const result = await apiRequest(params);
      rows = rows.concat(result.transactions || []);
      cursor = result.nextCursor || null;
      pages++;
    } while (cursor && pages < 20);
    const header = ["Created at", "Paid at", "Receipt email", "CheckAm reference", "Flutterwave ID", "Account type", "Period from", "Period to", "6-month blocks", "Quoted amount", "Paid amount", "Currency", "Status", "Issue"].map(csvCell).join(",");
    const csv = "\uFEFF" + [header].concat(rows.map(transactionRow)).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "checkam-payments-" + new Date().toISOString().slice(0, 10) + ".csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    $("#table-status").textContent = number(rows.length) + " transactions exported.";
  } catch (error) {
    $("#table-status").textContent = "The export could not be prepared. Try again.";
  } finally {
    button.disabled = false;
    button.textContent = "Export CSV";
  }
}

$("#btn-google-sign-in").addEventListener("click", async () => {
  setAuthStatus("Opening secure Google sign-in…", true);
  try {
    await signInWithPopup(auth, googleProvider, browserPopupRedirectResolver);
  } catch (error) {
    setAuthStatus(friendlyAuthError(error), false);
  }
});

$("#email-sign-in-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  setAuthStatus("Signing in…", true);
  try {
    await signInWithEmailAndPassword(auth, $("#admin-email").value.trim(), $("#admin-password").value);
  } catch (error) {
    setAuthStatus(friendlyAuthError(error), false);
  }
});

$("#btn-reset-password").addEventListener("click", async () => {
  const email = $("#admin-email").value.trim();
  if (!email || !$("#admin-email").checkValidity()) {
    $("#admin-email").reportValidity();
    return;
  }
  try {
    await sendPasswordResetEmail(auth, email);
    setAuthStatus("If the account supports password sign-in, a reset email has been sent.", true);
  } catch (error) {
    setAuthStatus("If the account supports password sign-in, a reset email will be sent.", true);
  }
});

$("#btn-sign-out").addEventListener("click", () => signOut(auth));
$("#btn-trial-generate").addEventListener("click", async () => {
  const user = state.user;
  if (!user) return;
  const button = $("#btn-trial-generate");
  const status = $("#trial-admin-status");
  button.disabled = true;
  status.textContent = "Generating code…";
  $("#generated-trial-code").textContent = "";
  $("#btn-trial-copy").hidden = true;
  try {
    const token = await user.getIdToken();
    const response = await fetch("/api/trial", {
      method: "POST",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "issue" })
    });
    const result = await response.json();
    if (!response.ok || !result.code) throw new Error("Trial code unavailable");
    if (state.user !== user) return;
    $("#generated-trial-code").textContent = result.code;
    $("#btn-trial-copy").hidden = false;
    status.textContent = "Copy this code before leaving.";
  } catch {
    if (state.user === user) status.textContent = "Could not generate a code. Try again.";
  } finally {
    button.disabled = false;
  }
});
$("#btn-trial-copy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText($("#generated-trial-code").textContent);
    $("#trial-admin-status").textContent = "Code copied.";
  } catch {
    $("#trial-admin-status").textContent = "Select and copy the displayed code.";
  }
});
$("#btn-refresh").addEventListener("click", () => loadDashboard(state.cursors[state.page - 1]));
$("#btn-export").addEventListener("click", exportCsv);
$("#billing-filters").addEventListener("submit", (event) => { event.preventDefault(); resetPagination(); loadDashboard(null); });
$("#btn-clear-filters").addEventListener("click", () => { $("#billing-filters").reset(); resetPagination(); loadDashboard(null); });
$("#btn-next").addEventListener("click", () => {
  if (!state.nextCursor) return;
  state.cursors[state.page] = state.nextCursor;
  state.page++;
  loadDashboard(state.nextCursor);
});
$("#btn-previous").addEventListener("click", () => {
  if (state.page <= 1) return;
  state.page--;
  loadDashboard(state.cursors[state.page - 1]);
});

await setPersistence(auth, inMemoryPersistence);
onAuthStateChanged(auth, (user) => {
  setAuthStatus("");
  if (user) showSignedIn(user);
  else showSignedOut();
});
