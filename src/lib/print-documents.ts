import type { Tables } from "@/integrations/supabase/types";
import { formatCurrency } from "@/lib/audit";
import { HOSPITAL_INFO, TEST_CATEGORIES, type TestCategory } from "@/lib/data";

export type InvoiceLineItem = {
  description: string;
  amount: number;
};

export type LabResultValues = {
  templateId?: string | undefined;
  doctorName?: string | undefined;
  invoiceId?: string | undefined;
  invoiceNumber?: string | undefined;
  parameters?: Record<string, string> | undefined;
};

export function findTemplateForLabOrder(
  testName: string,
  values?: LabResultValues,
): TestCategory | undefined {
  if (values?.templateId) {
    const byId = TEST_CATEGORIES.find((c) => c.id === values.templateId);
    if (byId) return byId;
  }
  const normalized = String(testName ?? "")
    .trim()
    .toLowerCase();
  return TEST_CATEGORIES.find((c) => c.name.toLowerCase() === normalized);
}

export function isLabValueAbnormal(rawValue: string, normalRange?: string): boolean {
  const valStr = String(rawValue ?? "").trim();
  const rangeStr = String(normalRange ?? "").trim();
  if (!valStr || !rangeStr) return false;

  const num = Number(valStr);
  if (!Number.isNaN(num)) {
    const rangeMatch = /^(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)$/.exec(rangeStr);
    if (rangeMatch) {
      return num < Number(rangeMatch[1]) || num > Number(rangeMatch[2]);
    }
    const ltMatch = /^<\s*(\d+(?:\.\d+)?)$/.exec(rangeStr);
    if (ltMatch) {
      return num >= Number(ltMatch[1]);
    }
    const gtMatch = /^>\s*(\d+(?:\.\d+)?)$/.exec(rangeStr);
    if (gtMatch) {
      return num <= Number(gtMatch[1]);
    }
  }

  const lowerVal = valStr.toLowerCase();
  const lowerRange = rangeStr.toLowerCase();
  if (
    (lowerRange === "negative" || lowerRange === "non-reactive" || lowerRange === "nil") &&
    (lowerVal.includes("positive") || lowerVal.includes("reactive") || lowerVal === "+")
  ) {
    return true;
  }

  return false;
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export type PrintableChitraInvoice = {
  invoice_number: string;
  created_at: string;
  status?: string | null;
  payment_mode?: string | null;
  items?: unknown;
  subtotal?: number | null;
  discount?: number | null;
  tax?: number | null;
  total?: number | null;
  paid_amount?: number | null;
  notes?: string | null;
  patients?: {
    full_name?: string | null;
    uhid?: string | null;
    phone?: string | null;
  } | null;
};

export function printChitraInvoiceReceipt(
  invoice: PrintableChitraInvoice,
  patientFallback?: { full_name?: string; uhid?: string; phone?: string },
): boolean {
  const patientName = invoice.patients?.full_name ?? patientFallback?.full_name ?? "Patient";
  const patientUhid = invoice.patients?.uhid ?? patientFallback?.uhid ?? "—";
  const patientPhone = invoice.patients?.phone ?? patientFallback?.phone ?? "—";
  const rawItems = Array.isArray(invoice.items) ? (invoice.items as InvoiceLineItem[]) : [];
  const items: InvoiceLineItem[] =
    rawItems.length > 0
      ? rawItems
      : [
          {
            description: "Hospital Services",
            amount: Number(invoice.subtotal ?? invoice.total ?? 0),
          },
        ];

  const subtotal = Number(invoice.subtotal ?? items.reduce((s, i) => s + Number(i.amount || 0), 0));
  const discount = Number(invoice.discount ?? 0);
  const tax = Number(invoice.tax ?? 0);
  const total = Number(invoice.total ?? Math.max(subtotal - discount + tax, 0));
  const paid = Number(invoice.paid_amount ?? 0);
  const balance = Math.max(total - paid, 0);

  const invoiceNumber = escapeHtml(invoice.invoice_number);
  const invoiceStatus = escapeHtml(String(invoice.status ?? "unpaid").toUpperCase());
  const invoiceDate = escapeHtml(new Date(invoice.created_at).toLocaleString("en-IN"));
  const paymentMode = escapeHtml(String(invoice.payment_mode || "cash").toUpperCase());
  const escapedPatientName = escapeHtml(patientName);
  const escapedPatientUhid = escapeHtml(patientUhid);
  const escapedPatientPhone = escapeHtml(patientPhone);
  const escapedHospitalName = escapeHtml(HOSPITAL_INFO.name);
  const escapedHospitalAddress = escapeHtml(HOSPITAL_INFO.address);
  const escapedNotes = invoice.notes ? escapeHtml(invoice.notes) : "";

  const rowsHtml = items
    .map(
      (item, index) => `<tr>
        <td>${index + 1}</td>
        <td>${escapeHtml(item.description || "Hospital Service")}</td>
        <td style="text-align:right;font-weight:600;">${escapeHtml(formatCurrency(Number(item.amount || 0)))}</td>
      </tr>`,
    )
    .join("");

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Chitra Bill Receipt - ${invoiceNumber}</title>
  <style>
    body { font-family: Arial, sans-serif; padding: 36px; color: #1a202c; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #1e40af; padding-bottom: 12px; margin-bottom: 18px; }
    .header h1 { margin: 0; font-size: 22px; color: #1e3a8a; text-transform: uppercase; }
    .header p { margin: 3px 0 0; font-size: 12px; color: #475569; }
    .badge { display: inline-block; padding: 4px 10px; border-radius: 6px; font-size: 11px; font-weight: 700; text-transform: uppercase; background: #dbeafe; color: #1e40af; }
    .meta { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px 16px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 16px; font-size: 12.5px; margin-bottom: 20px; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; }
    th, td { border: 1px solid #cbd5e1; padding: 8px 12px; text-align: left; font-size: 13px; }
    th { background: #eff6ff; color: #1e3a8a; font-weight: 700; }
    .totals { margin-top: 16px; margin-left: auto; width: 300px; font-size: 13px; }
    .totals-row { display: flex; justify-content: space-between; padding: 5px 0; border-bottom: 1px solid #e2e8f0; }
    .totals-row.net { font-weight: 700; font-size: 14.5px; color: #1e3a8a; border-bottom: 2px solid #1e40af; }
    .footer { margin-top: 48px; display: flex; justify-content: space-between; font-size: 12px; color: #475569; border-top: 1px solid #e2e8f0; padding-top: 12px; }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <h1>${escapedHospitalName}</h1>
      <p>Chitra Bill Flow · Hospital Accounts & Billing · ${escapedHospitalAddress}</p>
    </div>
    <div style="text-align:right;">
      <div class="badge">${invoiceStatus}</div>
      <div style="margin-top:6px;font-size:13px;"><b>Receipt #:</b> ${invoiceNumber}</div>
    </div>
  </div>

  <div class="meta">
    <div><b>Patient Name:</b> ${escapedPatientName}</div>
    <div><b>UHID:</b> ${escapedPatientUhid}</div>
    <div><b>Mobile:</b> ${escapedPatientPhone}</div>
    <div><b>Invoice Date:</b> ${invoiceDate}</div>
    <div><b>Payment Mode:</b> ${paymentMode}</div>
    <div><b>Balance Due:</b> ${escapeHtml(formatCurrency(balance))}</div>
  </div>

  <table>
    <thead>
      <tr>
        <th style="width:48px;">#</th>
        <th>Particulars / Service Description</th>
        <th style="width:140px;text-align:right;">Amount (INR)</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
    </tbody>
  </table>

  <div class="totals">
    <div class="totals-row"><span>Subtotal</span><span>${escapeHtml(formatCurrency(subtotal))}</span></div>
    <div class="totals-row"><span>Discount</span><span>- ${escapeHtml(formatCurrency(discount))}</span></div>
    ${tax > 0 ? `<div class="totals-row"><span>Tax / GST</span><span>+ ${escapeHtml(formatCurrency(tax))}</span></div>` : ""}
    <div class="totals-row net"><span>Net Payable</span><span>${escapeHtml(formatCurrency(total))}</span></div>
    <div class="totals-row"><span>Amount Received</span><span><b>${escapeHtml(formatCurrency(paid))}</b></span></div>
    <div class="totals-row"><span>Balance Due</span><span><b>${escapeHtml(formatCurrency(balance))}</b></span></div>
  </div>

  ${escapedNotes ? `<p style="margin-top:14px;font-size:12px;color:#475569;"><b>Notes:</b> ${escapedNotes}</p>` : ""}

  <div class="footer">
    <div>Generated by Bhagwati Smart Hospital ERP & Chitra Bill Flow</div>
    <div><b>Authorized Billing Signatory</b></div>
  </div>
</body>
</html>`;

  const w = window.open("", "_blank");
  if (!w) {
    return false;
  }
  w.document.write(html);
  w.document.close();
  w.print();
  return true;
}

export type LabOrderForPrint = Tables<"lab_orders"> & {
  patients?: { full_name?: string | null; uhid?: string | null; phone?: string | null } | null;
};

export function printPathologyReportSheet(
  order: LabOrderForPrint,
  patientFallback?: { full_name?: string; uhid?: string; phone?: string },
) {
  const values = (order.result_values ?? {}) as LabResultValues;
  const template = findTemplateForLabOrder(order.test_name, values);
  const params = values.parameters ?? {};
  const patientName = order.patients?.full_name ?? patientFallback?.full_name ?? "Patient";
  const patientUhid = order.patients?.uhid ?? patientFallback?.uhid ?? "—";
  const doctorName = values.doctorName || "Duty Medical Officer";

  const rowsHtml = template
    ? template.subcategories
        .map((sub) => {
          const val = params[sub.id] || "—";
          const abnormal = isLabValueAbnormal(val, sub.normalRange);
          return `<tr style="${abnormal ? "background:#fff5f5;color:#c53030;font-weight:700;" : ""}">
            <td>${sub.name}</td>
            <td><b>${val}</b>${abnormal ? " *" : ""}</td>
            <td>${sub.unit || "—"}</td>
            <td>${sub.normalRange || "—"}</td>
          </tr>`;
        })
        .join("")
    : `<tr><td colspan="4">${order.result_summary || "Findings pending"}</td></tr>`;

  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Pathology Report - ${patientName} (${patientUhid})</title>
  <style>
    body { font-family: Arial, sans-serif; padding: 36px; color: #1a202c; }
    .header { text-align: center; border-bottom: 2px solid #1e40af; padding-bottom: 12px; margin-bottom: 20px; }
    .header h1 { margin: 0; font-size: 22px; color: #1e3a8a; text-transform: uppercase; }
    .header p { margin: 4px 0 0; font-size: 12px; color: #4a5568; }
    .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 24px; font-size: 13px; margin-bottom: 20px; background: #f8fafc; padding: 12px 16px; border-radius: 8px; border: 1px solid #e2e8f0; }
    h3 { margin: 16px 0 8px; font-size: 15px; color: #1e3a8a; text-transform: uppercase; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; }
    th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; font-size: 12.5px; }
    th { background: #eff6ff; color: #1e3a8a; font-weight: 700; }
    .notes { margin-top: 14px; font-size: 12.5px; color: #334155; }
    .signatures { margin-top: 48px; display: flex; justify-content: space-between; font-size: 12px; color: #475569; }
    .footer { margin-top: 28px; text-align: center; font-size: 11px; color: #64748b; border-top: 1px solid #e2e8f0; padding-top: 10px; }
  </style>
</head>
<body>
  <div class="header">
    <h1>${HOSPITAL_INFO.name}</h1>
    <p>${HOSPITAL_INFO.tagline} · ${HOSPITAL_INFO.address}</p>
  </div>
  <div class="meta">
    <div><b>Patient Name:</b> ${patientName}</div>
    <div><b>UHID:</b> ${patientUhid}</div>
    <div><b>Referring Doctor:</b> ${doctorName}</div>
    <div><b>Barcode / Sample ID:</b> ${order.barcode || "—"}</div>
    <div><b>Date:</b> ${new Date(order.created_at).toLocaleString("en-IN")}</div>
    <div><b>Report Status:</b> ${String(order.status ?? "ordered").toUpperCase()}</div>
  </div>
  <h3>${order.test_name} (${String(order.category || "pathology").toUpperCase()})</h3>
  <table>
    <thead>
      <tr>
        <th>Investigation Parameter</th>
        <th>Observed Value</th>
        <th>Unit</th>
        <th>Biological Reference Interval</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
    </tbody>
  </table>
  ${order.result_summary ? `<div class="notes"><b>Clinical Impression / Summary:</b> ${order.result_summary}</div>` : ""}
  <div class="signatures">
    <div>Lab Technician</div>
    <div><b>${order.status === "approved" ? "Digitally Approved by Pathologist" : "Pending Pathologist Approval"}</b></div>
  </div>
  <div class="footer">
    Generated by Bhagwati Smart Hospital ERP & Pathology Nexus · Values marked with * are outside reference range
  </div>
</body>
</html>`;

  const w = window.open("", "_blank");
  if (w) {
    w.document.write(html);
    w.document.close();
    w.print();
  }
}
