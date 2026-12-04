import { readFileSync } from "node:fs";
import path from "node:path";

import { beforeEach, describe, expect, it } from "vitest";

import { clearSupabaseCloudOverride, resetLocalDb } from "@/integrations/supabase/client";
import {
  SYSTEM_RX_TEMPLATES,
  applyTemplate,
  containsNsaid,
  draftFromSaved,
  emptyDraft,
  findLastRxForPatient,
  formatPrescriptionText,
  normalizeTemplateRow,
  parsePrescriptionText,
  repeatLastRx,
} from "@/lib/rx-templates";
import { looseSupabase as supabase } from "@/test/loose-supabase";

const MIGRATION = path.resolve(
  process.cwd(),
  "supabase/migrations/20261204100000_rx_templates_and_favourites.sql",
);

describe("RX-1 prescription text format", () => {
  it("round-trips every system template (rows, advice, tests)", () => {
    for (const t of SYSTEM_RX_TEMPLATES) {
      const text = formatPrescriptionText({
        medicines: t.medicines.map((m) => ({ ...m })),
        advice: t.advice,
        tests: [...t.tests],
        freeText: "",
      });
      const parsed = parsePrescriptionText(text);
      expect(parsed.medicines, t.name).toEqual(t.medicines);
      expect(parsed.advice, t.name).toBe(t.advice);
      expect(parsed.tests, t.name).toEqual(t.tests);
      expect(parsed.freeText, t.name).toBe("");
    }
  });

  it("keeps old free-text prescriptions verbatim", () => {
    const old = "TAB PARACETAMOL 650MG - 1-1-1 x 5 DAYS\nPlenty of fluids";
    const draft = draftFromSaved("Viral Fever", old);
    expect(draft.medicines).toEqual([]);
    expect(draft.freeText).toBe(old);
    expect(formatPrescriptionText(draft)).toBe(old);
  });

  it("writes numbered lines pharmacy/print can read", () => {
    const text = formatPrescriptionText({
      medicines: [
        {
          name: "Paracetamol",
          dose: "650 mg",
          frequency: "1-1-1",
          duration: "3 days",
          food: "After food",
        },
      ],
      advice: "Rest",
      tests: ["Complete Blood Count (CBC)"],
      freeText: "Review in 3 days",
    });
    expect(text).toBe(
      "1. Paracetamol · 650 mg — 1-1-1 — After food — 3 days\n\nAdvice: Rest\n\nTests advised: Complete Blood Count (CBC)\n\nReview in 3 days",
    );
  });
});

describe("RX-1 templates and last Rx", () => {
  const fever = normalizeTemplateRow({
    ...SYSTEM_RX_TEMPLATES[0],
    scope: "system",
    doctor_id: null,
  });

  it("has 15 system templates and the dengue one avoids NSAIDs", () => {
    expect(SYSTEM_RX_TEMPLATES).toHaveLength(15);
    const dengue = SYSTEM_RX_TEMPLATES.find((t) => /dengue/i.test(t.name))!;
    expect(containsNsaid(dengue.medicines)).toBe(false);
    expect(dengue.advice).toMatch(/DO NOT take NSAIDs/);
  });

  it("applying a template fills diagnosis, medicines, advice and tests without mutating it", () => {
    const next = applyTemplate(emptyDraft(), fever);
    expect(next.diagnosis).toBe("Acute viral fever");
    expect(next.medicines).toEqual(fever.medicines);
    expect(next.advice).toBe(fever.advice);
    expect(next.tests).toEqual(["Complete Blood Count (CBC)"]);
    next.medicines[0]!.dose = "500 mg";
    expect(fever.medicines[0]!.dose).toBe("650 mg");
  });

  it("finds the latest earlier Rx for the same patient only", () => {
    const appts = [
      { id: "a1", patient_id: "p1", scheduled_at: "2026-11-01T10:00:00Z", prescription: "old" },
      { id: "a2", patient_id: "p1", scheduled_at: "2026-11-20T10:00:00Z", prescription: "newer" },
      { id: "a3", patient_id: "p1", scheduled_at: "2026-12-04T10:00:00Z", prescription: null },
      { id: "b1", patient_id: "p2", scheduled_at: "2026-12-01T10:00:00Z", prescription: "other" },
    ];
    expect(findLastRxForPatient(appts, "p1", "a3")?.prescription).toBe("newer");
    expect(findLastRxForPatient(appts, "p2", "b1")).toBeNull();
  });

  it("repeating the last Rx restores structured rows; keeps a typed diagnosis", () => {
    const last = {
      appointmentId: "a2",
      scheduledAt: "2026-11-20T10:00:00Z",
      diagnosis: "Acid peptic disease / GERD",
      prescription:
        "1. Pantoprazole 40 mg — 1-0-0 — Before food — 14 days\n\nAdvice: Avoid spicy food.",
    };
    const repeated = repeatLastRx(emptyDraft(), last);
    expect(repeated.medicines).toEqual([
      {
        name: "Pantoprazole",
        dose: "40 mg",
        frequency: "1-0-0",
        duration: "14 days",
        food: "Before food",
      },
    ]);
    expect(repeated.advice).toBe("Avoid spicy food.");
    expect(repeated.diagnosis).toBe("Acid peptic disease / GERD");
    expect(repeatLastRx({ ...emptyDraft(), diagnosis: "Typed" }, last).diagnosis).toBe("Typed");
  });
});

describe("RX-1 seed: TypeScript twin matches the SQL migration", () => {
  it("same ids, names, diagnoses, medicines, advice and tests", () => {
    const sql = readFileSync(MIGRATION, "utf8");
    const block = sql.slice(sql.indexOf("-- RX_SEED:BEGIN"), sql.indexOf("-- RX_SEED:END"));
    const rowRe =
      /\('(b4000000-[0-9a-f-]+)', 'system', NULL, '((?:[^']|'')*)',\s*'((?:[^']|'')*)',\s*'(\[.*?\])'::jsonb,\s*'((?:[^']|'')*)',\s*'(\[.*?\])'::jsonb\)/gs;
    const rows = [...block.matchAll(rowRe)].map((m) => ({
      id: m[1],
      name: m[2]!.replace(/''/g, "'"),
      diagnosis: m[3]!.replace(/''/g, "'"),
      medicines: JSON.parse(m[4]!),
      advice: m[5]!.replace(/''/g, "'"),
      tests: JSON.parse(m[6]!),
    }));
    expect(rows).toHaveLength(15);
    expect(rows).toEqual(
      SYSTEM_RX_TEMPLATES.map((t) => ({
        id: t.id,
        name: t.name,
        diagnosis: t.diagnosis,
        medicines: t.medicines,
        advice: t.advice,
        tests: t.tests,
      })),
    );
  });
});

describe("RX-1 offline engine", () => {
  beforeEach(() => {
    clearSupabaseCloudOverride();
    resetLocalDb();
  });

  it("seeds the 15 system templates", async () => {
    const { data, error } = await supabase.from("rx_templates").select("*");
    expect(error).toBeNull();
    expect(data.filter((r: { scope: string }) => r.scope === "system")).toHaveLength(15);
  });

  it("personal templates get defaults; duplicate name per doctor is rejected", async () => {
    const first = await supabase
      .from("rx_templates")
      .insert({ name: "My fever" })
      .select()
      .single();
    expect(first.error).toBeNull();
    expect(first.data).toMatchObject({
      scope: "personal",
      diagnosis: "",
      medicines: [],
      tests: [],
      free_text: "",
    });
    const dup = await supabase.from("rx_templates").insert({ name: "my FEVER" });
    expect(dup.error?.code).toBe("23505");
  });

  it("system templates cannot be edited or deleted offline", async () => {
    const id = SYSTEM_RX_TEMPLATES[0]!.id;
    const upd = await supabase.from("rx_templates").update({ diagnosis: "x" }).eq("id", id);
    expect(upd.error?.code).toBe("42501");
    const del = await supabase.from("rx_templates").delete().eq("id", id);
    expect(del.error?.code).toBe("42501");
    const { data } = await supabase.from("rx_templates").select("*").eq("id", id).single();
    expect(data.diagnosis).toBe("Acute viral fever");
  });

  it("favourite medicines reject duplicates", async () => {
    const ok = await supabase
      .from("rx_favourite_medicines")
      .insert({ name: "Paracetamol", dose: "650 mg" });
    expect(ok.error).toBeNull();
    const dup = await supabase
      .from("rx_favourite_medicines")
      .insert({ name: "paracetamol", dose: "650 MG" });
    expect(dup.error?.code).toBe("23505");
  });
});
