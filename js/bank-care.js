(function (root) {
  "use strict";
  const node = typeof module !== "undefined" && module.exports;
  const kit = node ? require("./complaint-kit.js") : root.CHECKAM_KIT;
  const report = node ? require("./report.js") : root.CBN_REPORT;
  const tracker = root.CHECKAM_COMPLAINTS;
  const { esc, fmtN, fmtDate } = report;

  function schedule(audit, bank) {
    const period = audit.summary.coveragePeriod || audit.summary.period;
    const rows = [];
    const labels = { violation: "Excess", review: "Please explain", advisory: "Advisory" };
    for (const item of audit.findings.concat(audit.aggregates)) {
      if (item.verdict === "compliant" || item.reversal) continue;
      const heading = item.txn ? fmtDate(item.txn.date) + " / " + item.typeName + " / " + fmtN(item.charged) : item.title;
      const details = item.txn ? [item.txn.narration, item.txn.reference, item.reason, item.math, item.needed] : [item.detail];
      rows.push({
        heading: labels[item.verdict] + " / " + heading + (item.excess ? " / Excess " + fmtN(item.excess) : ""),
        detail: details.filter(Boolean).join(" - "), basis: item.citation || ""
      });
    }
    return { bank, period: fmtDate(period.from) + " to " + fmtDate(period.to),
      summary: audit.summary.txnCount + " transactions / " + audit.summary.chargeCount +
        " charges / Estimated excess " + fmtN(audit.summary.refundDue) + " / " + audit.summary.counts.compliant + " within limits", rows };
  }

  function letter(audit, name) {
    const data = schedule(audit, name);
    const lines = ["Dear " + name + " Customer Care,", "",
      "Please investigate the following entries on my account for " + data.period + "."];
    if (audit.summary.refundDue > 0) lines.push("My estimated excess charges are " + fmtN(audit.summary.refundDue) + ". Please refund any confirmed excess.");
    lines.push("Please explain each unresolved debit and provide the related transaction references, applicable tariff and calculation.", "");
    data.rows.slice(0, 12).forEach((row, index) => lines.push((index + 1) + ". " + row.heading));
    if (data.rows.length > 12) lines.push("There are " + (data.rows.length - 12) + " further entries in the audit schedule.");
    lines.push("", "Please acknowledge this complaint and send me a tracking reference.", "", "Yours faithfully,");
    return lines.join("\n");
  }

  function options(selected) {
    return '<option value="">Select a bank</option>' + Object.entries(kit.banks).map(([id, bank]) =>
      '<option value="' + id + '"' + (id === selected ? " selected" : "") + '>' + esc(bank.name) + '</option>').join("");
  }

  function contacts(bank) {
    if (!bank) return '<p>Choose a listed bank to see its official contacts.</p>';
    return '<div class="care-contact"><a href="mailto:' + bank.email + '">' + bank.email + '</a>' +
      '<a href="tel:' + bank.phone + '">' + bank.phone + '</a>' +
      (bank.whatsapp ? '<a target="_blank" rel="noopener noreferrer" href="https://wa.me/' + bank.whatsapp + '">WhatsApp +' + bank.whatsapp + '</a>' : '') +
      (bank.form ? '<a target="_blank" rel="noopener noreferrer" href="' + bank.form + '">Bank complaint form</a>' : '') +
      (bank === kit.banks.gtbank ? '<small>This contact comes from an older GTBank publication. Confirm the address with the bank before sharing details.</small>' : '') +
      '<a target="_blank" rel="noopener noreferrer" href="' + bank.source + '">Official source</a><small>Checked ' + kit.checked + '</small></div>';
  }

  function directory(host) {
    host.innerHTML = '<label>Bank<select>' + options("") + '</select></label><div></div>';
    const select = host.querySelector("select");
    select.onchange = () => { host.querySelector("div").innerHTML = contacts(kit.banks[select.value]); };
  }

  function mount(host, audit, ctx, fingerprint, demo, refresh) {
    const selected = Object.hasOwn(kit.banks, ctx.bankId) ? ctx.bankId : "";
    host.innerHTML = '<details class="info-disclosure"><summary>Contact your bank</summary><div class="care-form">' +
      '<label>Send to<select id="care-bank">' + options(selected) + '</select></label><div id="care-contact"></div>' +
      '<button type="button" class="btn btn-ghost" id="care-download">Download audit PDF</button>' +
      '<small>Includes dated findings, disputed charges and references. Check the PDF before sharing.</small>' +
      '<form id="care-form"><label>Your name<input name="customer" autocomplete="name" required maxlength="100"></label>' +
      '<label>Reply email<input name="reply" type="email" autocomplete="email" required maxlength="254"></label>' +
      '<label>Complaint email<textarea name="message" rows="10" required minlength="20" maxlength="15500"></textarea></label>' +
      '<small>Your name will appear below the message. Include only the account details your bank needs. Keep PINs, passwords and card details private.</small>' +
      '<label class="care-check"><input name="attach" type="checkbox">Attach audit PDF</label>' +
      '<label class="care-check"><input name="approve" type="checkbox" required><span id="care-consent"></span></label>' +
      '<button class="btn btn-primary" type="submit">Send complaint</button></form>' +
      '<p role="status" id="care-status"></p><div id="care-history"></div></div></details>';
    const find = selector => host.querySelector(selector);
    const select = find("#care-bank"), form = find("#care-form"), status = find("#care-status");
    const fields = form.elements;
    const submit = form.querySelector("button");
    const history = find("#care-history");
    let activeId = "", previousName = "", busy = false;
    function records() { return tracker.load(fingerprint)?.submissions || []; }

    function hasSubmission() {
      return records().some(item => item.status === "sent" || item.status === "pending");
    }
    function record(entry) {
      const submissions = records().filter(item => item.requestId !== entry.requestId).concat(entry);
      const patch = { submissions, bankName: kit.banks[entry.bankId].name, refundDue: audit.summary.refundDue };
      if (entry.status === "sent") {
        patch.submittedAt = entry.sentAt;
        patch.letterGeneratedAt = entry.createdAt;
      }
      const saved = tracker.save(fingerprint, patch);
      if (host.contains(form)) { showHistory(); refresh(); }
      return saved;
    }
    function showHistory() {
      history.replaceChildren();
      for (const item of records().reverse()) {
        const row = document.createElement("p");
        const label = item.status === "sent" ? "Accepted for sending" : item.status === "pending" ? "Awaiting confirmation" : item.status === "unconfirmed" ? "No record found" : "Failed";
        row.textContent = label + " · " + item.recipient + " · " + new Date(item.sentAt || item.createdAt).toLocaleString("en-GB");
        if (item.status === "pending") {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "btn btn-ghost";
          button.textContent = "Check status";
          button.onclick = () => request(item, "status");
          row.append(button);
        }
        history.append(row);
      }
    }
    function updateBank() {
      const bank = kit.banks[select.value];
      find("#care-contact").innerHTML = contacts(bank);
      form.hidden = !bank || demo || !schedule(audit, bank?.name || "").rows.length;
      status.textContent = demo ? "Sending is disabled for sample statements." : "";
      fields.approve.checked = false;
      activeId = "";
      if (!bank) return;
      if (!fields.message.value) fields.message.value = letter(audit, bank.name);
      else if (previousName) fields.message.value = fields.message.value.replace("Dear " + previousName + " Customer Care,", "Dear " + bank.name + " Customer Care,");
      previousName = bank.name;
      find("#care-consent").textContent = "I approve sending my message, name, reply address and selected attachment through CheckAm and AgentMail to " + bank.email + ".";
    }
    select.onchange = updateBank;
    form.oninput = event => {
      if (event.target !== fields.approve) {
        activeId = "";
        fields.approve.checked = false;
      }
    };
    find("#care-download").onclick = () => {
      const data = schedule(audit, kit.banks[select.value]?.name || audit.bankProfile?.name || "Bank statement");
      const url = URL.createObjectURL(new Blob([kit.pdf(data)], { type: "application/pdf" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "CheckAm-audit.pdf";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    };
    async function request(entry, action) {
      if (busy || demo) return;
      busy = true;
      const bank = kit.banks[entry.bankId];
      try {
        const payload = { ...root.CBN_PAYWALL.complaintAccess(fingerprint), action, fingerprint, bankId: entry.bankId, requestId: entry.requestId };
        if (action === "send") {
          if (!fields.approve.checked || select.value !== entry.bankId) return;
          Object.assign(payload, { approved: true, recipient: bank.email, directoryDate: kit.checked,
            replyTo: fields.reply.value.trim(), text: fields.message.value.trim() + "\n" + fields.customer.value.trim() });
          if (fields.attach.checked) payload.report = schedule(audit, bank.name);
          if (new Blob([JSON.stringify(payload)]).size > 3500000) {
            status.textContent = "The schedule is too large for email. Download it and use the bank’s complaint channel.";
            return;
          }
          if (!record(entry)) { status.textContent = "Allow browser storage to keep a submission record before sending."; return; }
        }
        Array.from(fields).forEach(field => { field.disabled = true; });
        select.disabled = true;
        status.textContent = action === "send" ? "Submitting complaint…" : "Checking submission…";
        const response = await fetch("/api/complaints", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
        const result = await response.json();
        if (result.status === "sent") {
          entry.status = "sent";
          entry.sentAt = result.sentAt;
          status.textContent = "Accepted for sending to " + bank.email + ". Record the date your bank acknowledges receipt in the tracker.";
          fields.approve.checked = false;
          activeId = "";
        } else if (action === "status" && result.status === "unknown" && Date.now() - Date.parse(entry.createdAt) > 60000) {
          entry.status = "unconfirmed";
          fields.approve.checked = false;
          activeId = "";
          status.textContent = "No submission record found for this access. Confirm with your bank before sending again.";
        } else if (result.status === "failed" || (action === "send" && [400, 403, 429].includes(response.status))) {
          entry.status = "failed";
          activeId = "";
          status.textContent = response.status === 429 ? "Submission limit reached. Try later." :
            response.status === 403 ? "Restore your paid report or trial before sending." : "Submission failed. Check your details and attachment or use the bank’s official channel.";
        } else {
          status.textContent = "Submission unconfirmed. Check status after one minute. If it remains pending, contact your bank before resubmitting.";
        }
        if (!record(entry)) status.textContent += " Browser storage failed. Keep a copy of this confirmation.";
      } catch {
        status.textContent = "Unable to confirm submission. Check your connection and submission history before retrying.";
      } finally {
        busy = false;
        Array.from(fields).forEach(field => { field.disabled = false; });
        select.disabled = false;
        submit.disabled = hasSubmission();
      }
    }
    form.onsubmit = event => {
      event.preventDefault();
      if (busy || demo || !select.value || !fields.approve.checked || submit.disabled || hasSubmission()) return;
      if (!activeId) activeId = crypto.randomUUID().replace(/-/g, "");
      request({ bankId: select.value, recipient: kit.banks[select.value].email, requestId: activeId,
        status: "pending", createdAt: new Date().toISOString() }, "send");
    };
    updateBank();
    showHistory();
    submit.disabled = hasSubmission();
  }
  const api = { schedule, letter, mount, directory };
  if (node) module.exports = api;
  else root.CHECKAM_CARE = api;
})(typeof window !== "undefined" ? window : globalThis);
