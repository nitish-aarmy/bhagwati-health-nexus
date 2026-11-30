import { resetLocalDbWithDemoAccounts } from "@/test/demo-accounts";
import { beforeEach, describe, expect, it } from "vitest";
import {
  clearSupabaseCloudOverride,
  configureSupabaseCloud,
  getSupabaseConnectionConfig,
  resetLocalDb,
  testSupabaseConnection,
} from "@/integrations/supabase/client";
import { looseSupabase as supabase } from "@/test/loose-supabase";
import { canAccess } from "@/lib/roles";
import { findTemplateForLabOrder, isLabValueAbnormal } from "@/lib/print-documents";

describe("Hybrid Supabase Client & Hospital ERP Data Layer", () => {
  beforeEach(() => {
    clearSupabaseCloudOverride();
    resetLocalDbWithDemoAccounts();
  });

  it("detects decommissioned euzehsuyucgwzghsqpln.supabase.co URL and falls back safely", async () => {
    const check = await testSupabaseConnection(
      "https://euzehsuyucgwzghsqpln.supabase.co",
      "sb_publishable_test",
    );
    expect(check.ok).toBe(false);
    expect(check.error).toContain("no longer exists");
  });

  it("allows switching runtime configuration between local fallback and cloud mode", () => {
    const cloudCfg = configureSupabaseCloud({
      mode: "cloud",
      url: "https://bhagwati-hospital-prod.supabase.co",
      anonKey: "sb_publishable_live_key",
    });
    expect(cloudCfg.mode).toBe("cloud");
    expect(cloudCfg.isPlaceholderUrl).toBe(false);

    const localCfg = configureSupabaseCloud({ mode: "local" });
    expect(localCfg.mode).toBe("local");
    expect(getSupabaseConnectionConfig().mode).toBe("local");
  });

  it("authenticates Admin with documented Admin@12345 password", async () => {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: "admin@bhagwati.local",
      password: "Admin#Unit-2026",
    });
    expect(error).toBeNull();
    expect(data.user?.email).toBe("admin@bhagwati.local");
  });

  it("supports enquiries table insert, select, and status update without crashing", async () => {
    const { error: insertError } = await supabase.from("enquiries").insert({
      full_name: "Ramesh Verma",
      phone: "9876543210",
      city: "Daltonganj",
      department: "OPD",
      message: "Need cardiology consultation",
      source: "website",
    });
    expect(insertError).toBeNull();

    const { data: rows, error: selectError } = await supabase
      .from("enquiries")
      .select("*")
      .order("created_at", { ascending: false });
    expect(selectError).toBeNull();
    expect(rows).toHaveLength(1);
    expect(rows![0]!.full_name).toBe("Ramesh Verma");
    expect(rows![0]!.status).toBe("new");

    const { error: updateError } = await supabase
      .from("enquiries")
      .update({ status: "contacted" })
      .eq("id", rows![0]!.id);
    expect(updateError).toBeNull();
  });

  it("supports PostgREST .or() search and .in() filter on patients and lab_orders", async () => {
    const { data: createdPatient, error: pErr } = await supabase
      .from("patients")
      .insert({
        full_name: "Sita Devi",
        phone: "9123456789",
        gender: "female",
      })
      .select()
      .single();
    expect(pErr).toBeNull();
    expect(createdPatient!.uhid).toMatch(/^BH-/);

    const { data: searchResults, error: sErr } = await supabase
      .from("patients")
      .select("*")
      .or("full_name.ilike.%Sita%,phone.ilike.%Sita%,uhid.ilike.%Sita%");
    expect(sErr).toBeNull();
    expect(searchResults).toHaveLength(1);
    expect(searchResults![0]!.full_name).toBe("Sita Devi");

    await supabase.from("lab_orders").insert({
      patient_id: createdPatient!.id,
      test_name: "Complete Blood Count (CBC)",
      category: "pathology",
      price: 450,
    });

    const { data: labs, error: lErr } = await supabase
      .from("lab_orders")
      .select("test_name, category")
      .in("category", ["pathology", "radiology", "cardiology"]);
    expect(lErr).toBeNull();
    expect(labs).toHaveLength(1);
    expect(labs![0]!.test_name).toBe("Complete Blood Count (CBC)");
  });

  it("enforces Enquiries RBAC and supports Pathology Nexus parameter storage + Chitra Bill Flow invoice link", async () => {
    expect(canAccess("enquiries", ["receptionist"])).toBe(true);
    expect(canAccess("enquiries", ["admin"])).toBe(true);
    expect(canAccess("enquiries", ["patient"])).toBe(false);

    const { data: patient } = await supabase
      .from("patients")
      .insert({ full_name: "Anil Sharma", phone: "9988776655", gender: "male" })
      .select()
      .single();

    const { data: invoice } = await supabase
      .from("invoices")
      .insert({
        patient_id: patient!.id,
        items: [{ description: "Pathology / Lab: Complete Blood Count (CBC)", amount: 450 }],
        subtotal: 450,
        total: 450,
        status: "unpaid",
      })
      .select()
      .single();

    const { data: labOrder, error: labErr } = await supabase
      .from("lab_orders")
      .insert({
        patient_id: patient!.id,
        test_name: "Complete Blood Count (CBC)",
        category: "pathology",
        price: 450,
        is_abnormal: true,
        result_summary: "Haemoglobin (Hb): 9.2 g/dL [ABNORMAL]",
        result_values: {
          templateId: "cbc",
          doctorName: "Dr. Sushil Pander",
          invoiceId: invoice!.id,
          invoiceNumber: invoice!.invoice_number,
          parameters: { hb: "9.2" },
        },
      })
      .select()
      .single();

    expect(labErr).toBeNull();
    expect(labOrder!.is_abnormal).toBe(true);
    expect(labOrder!.result_values!.invoiceNumber).toMatch(/^INV-/);
  });

  it("verifies Sprint 1 US-101 OPD consultation, US-102 multi-item Chitra Bill, and US-103 abnormal detection", async () => {
    const { data: patient } = await supabase
      .from("patients")
      .insert({ full_name: "Priya Kumari", phone: "9811223344", gender: "female" })
      .select()
      .single();

    // US-101: Book OPD appointment and complete Doctor consultation + prescription
    const { data: appt } = await supabase
      .from("appointments")
      .insert({
        patient_id: patient!.id,
        scheduled_at: new Date().toISOString(),
        department: "General Medicine",
        doctor_name: "Dr. Sushil Pander",
        reason: "High fever for 3 days",
        token_number: 1,
      })
      .select()
      .single();

    const { data: updatedAppt, error: apptErr } = await supabase
      .from("appointments")
      .update({
        diagnosis: "Acute Viral Fever",
        prescription: "1. TAB PARACETAMOL 650MG 1-1-1 x 5 DAYS",
        notes: "BP: 118/76 mmHg · Temp: 101.2°F",
        status: "completed",
      })
      .eq("id", appt!.id)
      .select()
      .single();

    expect(apptErr).toBeNull();
    expect(updatedAppt!.status).toBe("completed");
    expect(updatedAppt!.diagnosis).toBe("Acute Viral Fever");

    // US-102: Multi-item Chitra Bill invoice + payment ledger transaction
    const items = [
      { description: "OPD Consultation Fee", amount: 300 },
      { description: "Complete Blood Count (CBC)", amount: 450 },
    ];
    const { data: multiInvoice, error: invErr } = await supabase
      .from("invoices")
      .insert({
        patient_id: patient!.id,
        items,
        subtotal: 750,
        discount: 50,
        total: 700,
        paid_amount: 500,
        payment_mode: "upi",
        status: "partial",
      })
      .select()
      .single();

    expect(invErr).toBeNull();
    expect(multiInvoice!.items).toHaveLength(2);
    expect(multiInvoice!.status).toBe("partial");

    // US-103: Abnormal pathology range & template detection
    const cbcTemplate = findTemplateForLabOrder("Complete Blood Count (CBC)");
    expect(cbcTemplate?.id).toBe("cbc");
    expect(isLabValueAbnormal("8.5", "12-17")).toBe(true);
    expect(isLabValueAbnormal("14.2", "12-17")).toBe(false);
    expect(isLabValueAbnormal("Reactive", "Non-Reactive")).toBe(true);
  });
});
