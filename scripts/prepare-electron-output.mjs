import fs from 'fs/promises';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const targetDir = path.join(projectRoot, 'dist-electron');

async function exists(candidate) {
  try {
    await fs.access(candidate);
    return true;
  } catch {
    return false;
  }
}

const sourceDir = path.join(projectRoot, '.output');
if (!(await exists(sourceDir))) {
  console.log('No .output bundle found. Running the Vite build to create it...');
  const buildCommand = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  execFileSync(buildCommand, ['vite', 'build'], {
    cwd: projectRoot,
    stdio: 'inherit',
  });
}

if (!(await exists(sourceDir))) {
  throw new Error(`Build output was not generated at ${sourceDir}.`);
}

async function removeDirWithRetry(dir, retries = 8, delayMs = 500) {
  let lastError;
  for (let attempt = 1; attempt <= retries; attempt += 1) {
    try {
      await fs.rm(dir, { recursive: true, force: true });
      return;
    } catch (error) {
      lastError = error;
      if (error && error.code !== 'EBUSY') {
        throw error;
      }
      if (attempt < retries) {
        console.warn(`Waiting for ${dir} to unlock before retrying (${attempt}/${retries})...`);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }
  throw lastError;
}

await removeDirWithRetry(targetDir);
await fs.mkdir(targetDir, { recursive: true });
await fs.cp(sourceDir, targetDir, { recursive: true, force: true });

console.log(`Prepared Electron output in ${targetDir}`);
