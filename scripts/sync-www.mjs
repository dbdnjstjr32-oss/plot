import { cpSync, rmSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'www');
const ENTRIES = ['index.html', 'manifest.webmanifest', 'sw.js', 'styles', 'src', 'icons', 'vendor'];

mkdirSync(out, { recursive: true });

for (const entry of ENTRIES) {
  const from = path.join(root, entry);
  if (!existsSync(from)) {
    console.error(`Missing entry: ${entry}`);
    process.exit(1);
  }
  rmSync(path.join(out, entry), { recursive: true, force: true });
  cpSync(from, path.join(out, entry), { recursive: true });
}

console.log(`Synced www/ (${ENTRIES.join(', ')})`);
