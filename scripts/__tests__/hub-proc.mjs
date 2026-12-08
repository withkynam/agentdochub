// Test helper (not a test file): start a hub child process on a port the OS says is free, and return only once
// THAT process printed its ready line ("report hub: <url>"). Any fixed port may be held by another process on the
// machine; talking to it would give a false result.
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';

export const freePort = () => new Promise((ok, no) => { const s = net.createServer(); s.on('error', no); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

// S = the kit's scripts folder; env = the child's environment (REPORT_HUB_DIR etc.). Returns {srv, base, port, log, stop}.
export async function startHub(S, env, { timeoutMs = 15000 } = {}) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const port = await freePort();
    const base = `http://127.0.0.1:${port}/`, log = [];
    const srv = spawn('node', [path.join(S, 'serve-report.mjs'), '--hub', '--port', String(port)], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    srv.stdout.on('data', (d) => log.push(String(d))); srv.stderr.on('data', (d) => log.push(String(d)));
    let exited = false;
    srv.on('exit', () => { exited = true; });
    const t0 = Date.now();
    while (!exited && !log.join('').includes(`report hub: ${base}`) && Date.now() - t0 < timeoutMs) await new Promise((r) => setTimeout(r, 100));
    if (log.join('').includes(`report hub: ${base}`)) return { srv, base, port, log, stop: () => srv.kill() };
    srv.kill(); // lost the port race (or failed): try another free port
  }
  throw new Error('the hub did not start (3 tries)');
}
