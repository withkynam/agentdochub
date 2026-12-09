// Test helper (not a test file): start a hub child process on a port the OS says is free, and return only once
// THAT process printed its ready line ("report hub: <url>"). Any fixed port may be held by another process on the
// machine; talking to it would give a false result.
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';

export const freePort = () => new Promise((ok, no) => { const s = net.createServer(); s.on('error', no); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

// S = the kit's scripts folder; env = the child's environment (REPORT_HUB_DIR etc.). Returns {srv, base, port, log, stop}.
// args = extra serve-report.mjs flags (e.g. --agents-file <json> for a fake agent list).
// A scratch hub ALWAYS runs with REPORT_DELIVER_ALLOW: "" (default) = it delivers to no agent session at all;
// a test that really needs delivery names its own throwaway sessions: startHub(S, env, { allow: ['x-tmp'] })
// (or sets REPORT_DELIVER_ALLOW in the env it passes; { allow } wins). It is never left unset.
export async function startHub(S, env, { timeoutMs = 15000, args = [], allow } = {}) {
  env = { ...env, REPORT_DELIVER_ALLOW: allow ? allow.join(',') : (env.REPORT_DELIVER_ALLOW || '') };
  for (let attempt = 0; attempt < 3; attempt++) {
    const port = await freePort();
    const base = `http://127.0.0.1:${port}/`, log = [];
    const srv = spawn('node', [path.join(S, 'serve-report.mjs'), '--hub', '--port', String(port), ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    srv.stdout.on('data', (d) => log.push(String(d))); srv.stderr.on('data', (d) => log.push(String(d)));
    let exited = false;
    srv.on('exit', () => { exited = true; });
    // never leave a hub behind: one left running from a crashed or timed-out test kept re-creating its store folder
    const reap = () => { if (!exited) { try { srv.kill(); } catch {} } };
    process.on('exit', reap);
    const t0 = Date.now();
    while (!exited && !log.join('').includes(`report hub: ${base}`) && Date.now() - t0 < timeoutMs) await new Promise((r) => setTimeout(r, 100));
    if (log.join('').includes(`report hub: ${base}`)) return { srv, base, port, log, stop: () => srv.kill() };
    srv.kill(); // lost the port race (or failed): try another free port
  }
  throw new Error('the hub did not start (3 tries)');
}
