import { beforeEach, describe, expect, it } from "vitest";
import { clearSupabaseCloudOverride } from "@/integrations/supabase/client";
import { toIpdWriteError } from "@/routes/_authenticated/ipd";
import { resetLocalDbWithDemoAccounts } from "@/test/demo-accounts";
import { looseSupabase as supabase } from "@/test/loose-supabase";

const PATIENT = "33333333-3333-4333-8333-333333333333";

describe("DATA-2 beds: offline engine mirrors ipd_admissions_active_bed_key", () => {
  beforeEach(async () => {
    clearSupabaseCloudOverride();
    resetLocalDbWithDemoAccounts();
    await supabase.auth.signInWithPassword({
      email: "admin@bhagwati.local",
      password: "Admin#Unit-2026",
    });
  });

  it("rejects a second active admission in the same ward+bed", async () => {
    const first = await supabase.from("ipd_admissions").insert({
      patient_id: PATIENT,
      admission_status: "admitted",
      ward: "ICU",
      bed_number: "ICU-01",
    });
    expect(first.error).toBeNull();
    const second = await supabase.from("ipd_admissions").insert({
      patient_id: PATIENT,
      admission_status: "under_treatment",
      ward: " icu ",
      bed_number: "icu-01 ",
    });
    expect(second.error).toMatchObject({ code: "23505" });
    const { data } = await supabase.from("ipd_admissions").select("*");
    expect(data).toHaveLength(1);
  });

  it("rejects admitting a requested row into an occupied bed, allows other wards and discharged beds", async () => {
    await supabase.from("ipd_admissions").insert({
      id: "a-1",
      patient_id: PATIENT,
      admission_status: "admitted",
      ward: "ICU",
      bed_number: "ICU-02",
    });
    await supabase.from("ipd_admissions").insert({
      id: "a-2",
      patient_id: PATIENT,
      admission_status: "requested",
      ward: "ICU",
      bed_number: "ICU-02",
    });
    const bad = await supabase
      .from("ipd_admissions")
      .update({ admission_status: "admitted" })
      .eq("id", "a-2");
    expect(bad.error).toMatchObject({ code: "23505" });
    const row = await supabase.from("ipd_admissions").select("*").eq("id", "a-2").single();
    expect(row.data.admission_status).toBe("requested");

    expect(
      (
        await supabase.from("ipd_admissions").insert({
          patient_id: PATIENT,
          admission_status: "admitted",
          ward: "General",
          bed_number: "ICU-02",
        })
      ).error,
    ).toBeNull();
    await supabase
      .from("ipd_admissions")
      .update({ admission_status: "discharged" })
      .eq("id", "a-1");
    expect(
      (
        await supabase
          .from("ipd_admissions")
          .update({ admission_status: "admitted" })
          .eq("id", "a-2")
      ).error,
    ).toBeNull();
  });

  it("turns the constraint error into a clear message", () => {
    expect(toIpdWriteError({ code: "23505", message: "dup" }, "ICU", "ICU-01").message).toMatch(
      /Bed ICU-01 in ICU ward was just taken/,
    );
    expect(toIpdWriteError({ message: "other" }, "ICU", "1").message).toBe("other");
  });
});
