// Types for runtime-paths.cjs (used by the Electron main process and Vitest).
interface RuntimeRootOptions {
  appIsPackaged?: boolean;
  projectRoot?: string;
  resourcesPath?: string;
  fsImpl?: { existsSync(path: string): boolean };
}
export declare function resolveAppRuntimeRoot(options?: RuntimeRootOptions): string;
export declare function resolveAppOutputRoot(options?: RuntimeRootOptions): string;
export declare function hasBuiltRuntimeOutput(options?: RuntimeRootOptions): boolean;
export declare function getAvailablePort(
  startPort?: number,
  host?: string,
  maxAttempts?: number,
): Promise<number>;
