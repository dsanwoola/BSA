"use strict";
// Scheduled source review. A changed page must never silently redirect complaints.
const { execFileSync } = require("node:child_process");
const { banks } = require("../js/complaint-kit.js");

async function checkSource(bank) {
  const response = await fetch(bank.source, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw Error("Source returned HTTP " + response.status);
  const content = Buffer.from(await response.arrayBuffer());
  const text = content.subarray(0, 4).toString() === "%PDF"
    ? execFileSync("pdftotext", ["-", "-"], { input: content, encoding: "utf8", maxBuffer: 16000000 })
    : content.toString().replace(/<[^>]*>/g, " ").replace(/&#64;|&commat;/gi, "@");
  const digits = text.replace(/\D/g, "");
  const missing = [];
  if (!text.toLowerCase().replace(/\s+/g, "").includes(bank.email)) missing.push("email");
  if (!digits.includes(bank.phone.slice(1))) missing.push("phone");
  if (bank.whatsapp && !digits.includes(bank.whatsapp.slice(3))) missing.push("WhatsApp");
  if (bank.form) {
    const form = await fetch(bank.form, { signal: AbortSignal.timeout(15000) });
    if (!form.ok) missing.push("complaint form");
    await form.body?.cancel();
  }
  if (missing.length) throw Error("Confirm " + missing.join(", ") + " with the bank");
}

(async () => {
  for (const bank of Object.values(banks)) {
    try {
      await checkSource(bank);
      console.log(bank.name + " contact details located");
    } catch (error) {
      console.error("::error::" + bank.name + " requires manual review. " + error.message + " " + bank.source);
      process.exitCode = 1;
    }
  }
})();
