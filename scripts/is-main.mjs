// True when this module is the script node was started with, also through a symlink (~/.report-hub-kit/current).
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
export function isMain(metaUrl) {
  if (!process.argv[1]) return false;
  try { return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(metaUrl)); } catch { return false; }
}
