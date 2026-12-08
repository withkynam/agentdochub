// Pure op-log helpers (no Node APIs): shared by the Node stores and the static Pages site.
export const rid = (n = 5) => Array.from(globalThis.crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('');
// FNV-1a: dedupe key for old log lines that have no oid.
const fnv = (s) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16); };
// Parse log text: entries de-duplicated by oid (or raw line), in time order (ties: file order / oid).
export function parseLog(raw) {
  const seen = new Set(), out = [];
  String(raw || '').split('\n').forEach((line, i) => {
    if (!line.trim()) return;
    let e;
    try { e = JSON.parse(line); } catch { return; }
    const key = e.oid || 'h' + fnv(line) + line.length;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ ...e, key, n: i });
  });
  return out.sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')) || (a.oid && b.oid ? a.key.localeCompare(b.key) : a.n - b.n));
}
export function replayText(raw, empty, step) {
  let doc = empty(), skipped = 0;
  for (const e of parseLog(raw)) {
    if (!e.op) continue;
    if (e.op.op === '_base') { doc = JSON.parse(JSON.stringify(e.op.doc)); continue; }
    try { doc = step(doc, e) || doc; } catch { skipped++; }
  }
  return { doc, skipped };
}
