// Types for route-fallback.cjs (used by the Electron main process and Vitest).
export declare function isFilesystemAssetRequest(pathname?: string, isPackaged?: boolean): boolean;
export declare function shouldServeSpaIndex(pathname?: string, isPackaged?: boolean): boolean;
export declare function normalizeBuiltHtmlTemplate(
  html?: string,
  assetRoot?: string,
  isPackaged?: boolean,
): string;
export declare function readPackagedHtmlShell(
  fallbackHtml?: string,
  indexCandidates?: string[],
  assetRoot?: string,
  isPackaged?: boolean,
): string;
