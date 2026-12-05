import fs from "node:fs";
import path from "node:path";

const BASE_URL = `http://127.0.0.1:${process.env["E2E_PORT"] ?? "4173"}`;
const DATA_DIR = path.resolve(process.cwd(), ".data");
const SNAPSHOT_PATH = path.join(DATA_DIR, ".e2e-db-snapshot.json");
const DB_FILE_PATH = path.join(DATA_DIR, "bhagwati-hospital-db.json");

type DbSnapshot = {
  existed: boolean;
  body: string | null;
};

async function globalTeardown(): Promise<void> {
  if (!fs.existsSync(SNAPSHOT_PATH)) {
    return;
  }

  let restored = false;
  try {
    const raw = fs.readFileSync(SNAPSHOT_PATH, "utf-8");
    const snapshot = JSON.parse(raw) as DbSnapshot;

    if (snapshot.existed && snapshot.body !== null) {
      let posted = false;
      try {
        const response = await fetch(`${BASE_URL}/api/local-db`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-bhn-local-db": "1" },
          body: snapshot.body,
        });
        posted = response.ok;
      } catch {
        posted = false;
      }
      if (!posted) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
        fs.writeFileSync(DB_FILE_PATH, snapshot.body, "utf-8");
      }
      restored = true;
    } else {
      fs.rmSync(DB_FILE_PATH, { force: true });
      restored = true;
    }
  } finally {
    if (restored) {
      fs.rmSync(SNAPSHOT_PATH, { force: true });
    }
  }
}

export default globalTeardown;
