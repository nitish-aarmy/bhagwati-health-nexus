import { RouterProvider } from "@tanstack/react-router";
import { createRoot } from "react-dom/client";

import { getRouter } from "./router";

export function isDesktopElectronRuntime(): boolean {
  if (typeof navigator === "undefined" || typeof window === "undefined") {
    return false;
  }

  const userAgent = navigator.userAgent ?? "";
  const hasElectronMarker = /electron/i.test(userAgent);
  const hasElectronProcess = Boolean(
    (globalThis as typeof globalThis & { process?: { versions?: { electron?: string } } }).process
      ?.versions?.electron,
  );
  const hasPreloadDesktopFlag = Boolean(
    (window as typeof window & { electron?: { isDesktop?: boolean } }).electron?.isDesktop,
  );

  return (
    hasPreloadDesktopFlag ||
    hasElectronMarker ||
    hasElectronProcess ||
    window.location.protocol === "file:"
  );
}

export function getMountTarget(): HTMLElement | null {
  if (typeof document === "undefined") {
    return null;
  }

  return document.getElementById("root") ?? document.body ?? null;
}

export function mountClientApp() {
  if (typeof document === "undefined") {
    return;
  }

  const router = getRouter();
  const rootElement = getMountTarget();
  if (!rootElement) {
    return;
  }

  createRoot(rootElement).render(<RouterProvider router={router} />);
}
