import { beforeEach, describe, expect, it } from "vitest";

import { clearSupabaseCloudOverride, resetLocalDb } from "@/integrations/supabase/client";
import { looseSupabase as supabase } from "@/test/loose-supabase";

// Local rows must carry the same defaults as Postgres columns, otherwise pages
// crash on fields that are never null in the cloud (e.g. lab_orders.status).
describe("local engine mirrors Postgres column defaults", () => {
  beforeEach(() => {
    clearSupabaseCloudOverride();
    resetLocalDb();
  });

  it("lab_orders get status/category/price/is_abnormal/result_values", async () => {
    const { data, error } = await supabase
      .from("lab_orders")
      .insert({ patient_id: "p-1", test_name: "CBC" })
      .select()
      .single();
    expect(error).toBeNull();
    expect(data).toMatchObject({
      status: "ordered",
      category: "pathology",
      price: 0,
      is_abnormal: false,
      result_values: {},
    });
  });

  it("appointments and follow_ups get their defaults; explicit values win", async () => {
    const appt = await supabase
      .from("appointments")
      .insert({ patient_id: "p-1" })
      .select()
      .single();
    expect(appt.data).toMatchObject({ status: "scheduled", visit_type: "opd" });
    expect(typeof appt.data.scheduled_at).toBe("string");

    const fu = await supabase
      .from("follow_ups")
      .insert({ patient_id: "p-1", type: "revisit" })
      .select()
      .single();
    expect(fu.data).toMatchObject({ type: "revisit", is_done: false });
    expect(fu.data.due_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
