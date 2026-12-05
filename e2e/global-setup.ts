import fs from "node:fs";
import path from "node:path";

const BASE_URL = `http://127.0.0.1:${process.env["E2E_PORT"] ?? "4173"}`;
const SNAPSHOT_PATH = path.resolve(process.cwd(), ".data", ".e2e-db-snapshot.json");

type DbSnapshot = {
  existed: boolean;
  body: string | null;
};

async function globalSetup(): Promise<void> {
  fs.mkdirSync(path.dirname(SNAPSHOT_PATH), { recursive: true });

  // Preserve an existing snapshot from a crashed/aborted prior run rather than overwriting with dirty state.
  if (fs.existsSync(SNAPSHOT_PATH)) {
    return;
  }

  const response = await fetch(`${BASE_URL}/api/local-db`, {
    method: "GET",
    headers: { "x-bhn-local-db": "1" },
  });
  let snapshot: DbSnapshot;

  if (response.status === 200) {
    snapshot = { existed: true, body: await response.text() };
  } else if (response.status === 404) {
    snapshot = { existed: false, body: null };
  } else {
    throw new Error(`Unexpected GET /api/local-db status during globalSetup: ${response.status}`);
  }

  fs.writeFileSync(SNAPSHOT_PATH, JSON.stringify(snapshot), "utf-8");
}

export default globalSetup;
