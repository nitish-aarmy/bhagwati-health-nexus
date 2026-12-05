import { describe, it, expect } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient } from "@tanstack/react-query";
import { buildSummaryQueueItem, doctorDisplayName } from "@/routes/_authenticated/referrals";
import { RootContent } from "@/routes/__root";

describe("discharge summary helpers and app shell", () => {
  it("should include the doctor specialty in discharge summary labels", () => {
    const doctor = {
      id: "d1",
      name: "DR ANUP KUMAR",
      degree: "MS",
      speciality: "GENERAL SURGERY",
      details: "CONSULTANT",
    } as unknown as Parameters<typeof doctorDisplayName>[0];

    expect(doctorDisplayName(doctor)).toContain("GENERAL SURGERY");
  });

  it("should keep the patient draft snapshot inside the saved discharge summary queue item", () => {
    const item = buildSummaryQueueItem({
      patientId: "p-1",
      patientName: "Asha singh",
      summaryMode: "discharge_summary",
      status: "saved",
      draft: {
        chiefComplaints: ["Fever"],
        diagnosis: ["Typhoid"],
        patientConditionDuringDischarge: "Stable on discharge",
      },
    });

    expect(item.patientName).toBe("ASHA SINGH");
    expect(item.draftSnapshot?.chiefComplaints).toEqual(["Fever"]);
    expect(item.draftSnapshot?.diagnosis).toEqual(["Typhoid"]);
    expect(item.draftSnapshot?.patientConditionDuringDischarge).toBe("Stable on discharge");
  });

  it("should render the app shell without an empty white-screen gate", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    act(() => {
      root.render(
        createElement(RootContent, {
          queryClient: new QueryClient(),
          outletContent: createElement("div", null, "App shell visible"),
        }),
      );
    });

    expect(container.textContent).toContain("App shell visible");
    root.unmount();
    container.remove();
  });
});
