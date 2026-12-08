// Test helper (import it first in every report-kit test file): every temp dir THIS process makes with
// fs.mkdtempSync is removed when the process exits (pass, fail or process.exit). Only those exact paths are
// removed: never a pattern, never another process's dirs. REPORT_KEEP_TMP=1 keeps them for debugging.
import fs from 'node:fs';

const made = new Set();
if (!fs.mkdtempSync.__tracked) {
  const orig = fs.mkdtempSync;
  const tracked = function (...a) { const d = orig.apply(this, a); made.add(d); return d; };
  tracked.__tracked = true;
  fs.mkdtempSync = tracked;
  const clean = () => {
    if (process.env.REPORT_KEEP_TMP === '1') return;
    for (const d of made) { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 3 }); } catch {} }
    made.clear();
  };
  process.on('exit', clean);
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => { clean(); process.exit(130); });
}
export const tmpMade = () => [...made];
