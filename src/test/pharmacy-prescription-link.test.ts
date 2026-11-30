import { describe, expect, it } from "vitest";
import {
  latestPrescriptionFor,
  prescriptionRefLabel,
  prescriptionsFor,
} from "@/routes/_authenticated/pharmacy";

const appts = [
  {
    id: "a1",
    patient_id: "p1",
    scheduled_at: "2026-11-01T10:00:00Z",
    prescription: "TAB A",
    doctor_name: "Dr. One",
    token_number: 3,
  },
  {
    id: "a2",
    patient_id: "p1",
    scheduled_at: "2026-11-20T10:00:00Z",
    prescription: "CAP B 500MG\nTAB C",
    doctor_name: "Dr. Two",
    token_number: 7,
  },
  {
    id: "a3",
    patient_id: "p1",
    scheduled_at: "2026-11-25T10:00:00Z",
    prescription: "   ",
    doctor_name: "Dr. Three",
    token_number: null,
  },
  {
    id: "a4",
    patient_id: "p2",
    scheduled_at: "2026-11-28T10:00:00Z",
    prescription: "TAB D",
    doctor_name: null,
    token_number: null,
  },
];

describe("pharmacy prescription link defaults", () => {
  it("lists only the patient's non-empty prescriptions, newest first", () => {
    expect(prescriptionsFor(appts, "p1").map((a) => a.id)).toEqual(["a2", "a1"]);
    expect(prescriptionsFor(appts, "")).toEqual([]);
  });

  it("defaults to the latest prescription, or none", () => {
    expect(latestPrescriptionFor(appts, "p1")?.id).toBe("a2");
    expect(latestPrescriptionFor(appts, "p9")).toBeNull();
  });

  it("builds a readable reference from doctor, token and first line", () => {
    expect(prescriptionRefLabel(appts[1]!)).toBe("Dr. Two (Token #7) — CAP B 500MG");
    expect(prescriptionRefLabel(appts[3]!)).toBe("OPD Doctor — TAB D");
  });
});
