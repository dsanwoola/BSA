/* Shared browser and Cloud Function directory and PDF layout. */
(function (root) {
  "use strict";
  const checked = "2026-12-17";
  const banks = {
    access: { name: "Access Bank", email: "contactcenter@accessbankplc.com", phone: "07003000000", whatsapp: "2349090901901", source: "https://www.accessbankplc.com/help/complaint-channels" },
    ecobank: { name: "Ecobank Nigeria", email: "engcontactcentre@ecobank.com", phone: "07005000000", source: "https://www.ecobank.com/ng/personal-banking/security-centre/bank-verification-number" },
    fidelity: { name: "Fidelity Bank", email: "true.serve@fidelitybank.ng", phone: "070034335489", whatsapp: "2349030005252", source: "https://www.fidelitybank.ng/contact-us/" },
    firstbank: { name: "FirstBank", email: "firstcontact@firstbanknigeria.com", phone: "07080625000", source: "https://complaints.firstbanknigeria.com/faq", form: "https://complaints.firstbanknigeria.com/" },
    fcmb: { name: "First City Monument Bank", email: "customerservice@fcmb.com", phone: "07003290000", whatsapp: "2349099999814", source: "https://www.fcmb.com/docs/FCMB%20Grievance%20Mechanism.pdf#page=6" },
    gtbank: { name: "GTBank", email: "complaints@gtbank.com", phone: "070048266632", source: "https://csr.gtbank.com/autism/wp-content/uploads/2017/07/Orange-Ribbon-Initiative-Recap.pdf#page=15" },
    keystone: { name: "Keystone Bank", email: "contactcentre@keystonebankng.com", phone: "070020003000", source: "https://www.keystonebankng.com/personal-banking/card-services/" },
    polaris: { name: "Polaris Bank", email: "yescenter@polarisbanklimited.com", phone: "07007652747", source: "https://www.polarisbanklimited.com/contact-us/" },
    providus: { name: "ProvidusBank", email: "businessconcierge@providusbank.com", phone: "02012270200", source: "https://www.providusbank.com/documents/Sustainability%20Report%202025%20%E2%80%93%20ESG%20Disclosures%20%283%29.pdf#page=92" },
    stanbic: { name: "Stanbic IBTC Bank", email: "complaintsnigeria@stanbicibtc.com", phone: "07009099099", source: "https://www.stanbicibtcbank.com/static_file/Nigeria/nigeriabank/Common%20content/Stanbic%20IBTC%20Service%20Charter.pdf#page=8" },
    standardchartered: { name: "Standard Chartered Nigeria", email: "clientcare.ng@sc.com", phone: "02012704611", source: "https://www.sc.com/ng/contact-us/" },
    sterling: { name: "Sterling Bank", email: "customercare@sterling.ng", phone: "07008220000", whatsapp: "2349060006449", source: "https://sterling.ng/promise/" },
    uba: { name: "UBA", email: "cfc@ubagroup.com", phone: "02012808822", source: "https://www.ubagroup.com/nigeria/help/contact-us/" },
    union_titan: { name: "Union Bank", email: "customerservice@unionbankng.com", phone: "07007007000", whatsapp: "2349070070001", source: "https://unionbankng.com/support/" },
    wema: { name: "Wema Bank / ALAT", email: "purpleconnect@wemabank.com", phone: "07000787753", whatsapp: "2349044411010", source: "https://wemabank.com/contact-us", form: "https://purpleconnect.wemabank.com/support/tickets/new" },
    zenith: { name: "Zenith Bank", email: "zenithdirect@zenithbank.com", phone: "02012787000", source: "https://www.digital.zenithbank.com/pdfs/annualreport2025.pdf#page=323", form: "https://selfservice.zenithbank.com/ZB-Add-Case/?casetype=COMPLAINT" }
  };

  // All PDF objects are ASCII. Encode statement text only as escaped literal strings.
  function plain(value) {
    return String(value).replace(/₦/g, "NGN ").replace(/[–—]/g, "-").replace(/[×]/g, "x")
      .replace(/[•·]/g, " / ").replace(/§/g, "section ").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
      .replace(/[^\x20-\x7e]/g, " ").replace(/\s+/g, " ").trim();
  }

  function pdf(report) {
    const pages = [];
    let y, content;
    function text(value, size, bold, color, position) {
      const literal = plain(value).replace(/[\\()]/g, "\\$&");
      content.push("BT /" + (bold ? "F2" : "F1") + " " + size + " Tf " + color + " rg 44 " + position + " Td (" + literal + ") Tj ET");
    }
    function startPage() {
      content = ["0.01 0.24 0.18 rg 0 750 595 92 re f", "1 0.76 0.08 rg 0 746 595 4 re f"];
      pages.push(content);
      text("CheckAm    /    Bank charge audit", 19, true, "1 1 1", 797);
      text(report.bank + "   |   " + report.period, 11, false, "1 1 1", 771);
      y = 716;
    }
    function paragraph(value, bold) {
      const lines = plain(value).match(/.{1,80}(?:\s|$)|.{1,80}/g) || [];
      for (const line of lines) {
        if (y < 65) startPage();
        text(line, bold ? 11 : 10, bold, bold ? "0 0.28 0.20" : "0.16 0.21 0.23", y);
        y -= 15;
      }
      y -= 5;
    }
    startPage();
    paragraph(report.summary, true);
    paragraph("Please verify each disputed charge against the applicable tariff. Review items require supporting information and are excluded from the estimated excess.");
    for (const row of report.rows) {
      if (y < 155) startPage();
      content.push("0.84 0.88 0.85 RG 44 " + y + " m 551 " + y + " l S");
      y -= 18;
      paragraph(row.heading, true);
      paragraph(row.detail, false);
      paragraph(row.basis, false);
    }
    const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "",
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>"];
    const kids = [];
    pages.forEach(function (page, index) {
      content = page;
      text("CHECKAM.NG     /     Private audit schedule                                  Page " + (index + 1) + " of " + pages.length, 9, true, "0.25 0.37 0.33", 32);
      const stream = content.join("\n") + "\n";
      const id = objects.length + 1;
      kids.push(id + " 0 R");
      objects.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents " + (id + 1) + " 0 R >>",
        "<< /Length " + stream.length + " >>\nstream\n" + stream + "endstream");
    });
    objects[1] = "<< /Type /Pages /Count " + pages.length + " /Kids [" + kids.join(" ") + "] >>";
    let result = "%PDF-1.4\n";
    let offsets = "0000000000 65535 f \n";
    objects.forEach(function (object, index) {
      offsets += String(result.length).padStart(10, "0") + " 00000 n \n";
      result += (index + 1) + " 0 obj\n" + object + "\nendobj\n";
    });
    const count = objects.length + 1;
    return result + "xref\n0 " + count + "\n" + offsets + "trailer\n<< /Size " + count +
      " /Root 1 0 R >>\nstartxref\n" + result.length + "\n%%EOF\n";
  }

  const api = { banks, checked, pdf };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.CHECKAM_KIT = api;
})(typeof window !== "undefined" ? window : globalThis);
