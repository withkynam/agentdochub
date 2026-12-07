#!/usr/bin/env node
// Start the report hub at login (macOS LaunchAgent).
//   node hub-autostart.mjs install [--repo <checkout>] [--port 4790]
//   node hub-autostart.mjs uninstall
//   node hub-autostart.mjs status
// Logs go to ~/Library/Logs/<label>.log (a plain path: launchd jobs can fail when their
// log file carried a macOS provenance/access tag). KeepAlive restarts the server if it exits, e.g. while
// another server still holds the port.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

import { config } from './config.mjs';
import { isMain } from './is-main.mjs';
export const LABEL = config.launchdLabel;
const home = os.homedir();
export const PLIST = path.join(home, 'Library', 'LaunchAgents', `${LABEL}.plist`);
export const LOG = path.join(home, 'Library', 'Logs', config.logName || 'agent-report-hub.log');
const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function plist({ repo, port = 4790, node = process.execPath, storeDir }) {
  // this copy of the kit serves; --repo is only the working directory (file links resolve against it)
  // keep the path as invoked (e.g. ~/.report-hub-kit/current/...), so switching the symlink ships a new version
  const self = process.argv[1] && /hub-autostart\.mjs$/.test(process.argv[1]) ? path.resolve(process.argv[1]) : new URL(import.meta.url).pathname;
  const script = path.join(path.dirname(self), 'serve-report.mjs').replace(/(\.report-hub-kit\/)[^/]+\//, '$1current/');
  const env = { PATH: `${path.dirname(node)}:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin`, HOME: home };
  if (storeDir) env.REPORT_HUB_DIR = storeDir;
  const args = [node, script, '--hub', '--port', String(port)];
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${args.map((a) => `    <string>${xml(a)}</string>`).join('\n')}
  </array>
  <key>WorkingDirectory</key><string>${xml(repo)}</string>
  <key>EnvironmentVariables</key>
  <dict>
${Object.entries(env).map(([k, v]) => `    <key>${k}</key><string>${xml(v)}</string>`).join('\n')}
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>15</integer>
  <key>StandardOutPath</key><string>${xml(LOG)}</string>
  <key>StandardErrorPath</key><string>${xml(LOG)}</string>
</dict>
</plist>
`;
}

const uid = () => process.getuid();
const lc = (...a) => { try { return execFileSync('launchctl', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return e.stdout || e.message; } };

if (isMain(import.meta.url)) {
  const [cmd, ...rest] = process.argv.slice(2);
  const opt = (k, d) => { const i = rest.indexOf(`--${k}`); return i >= 0 ? rest[i + 1] : d; };
  if (cmd === 'install') {
    const repo = path.resolve(opt('repo', config.repo));
    if (process.platform !== 'darwin') { console.error('auto-start uses launchd (macOS only). Elsewhere run: node serve-report.mjs --hub'); process.exit(2); }
    fs.mkdirSync(path.dirname(PLIST), { recursive: true });
    fs.mkdirSync(path.dirname(LOG), { recursive: true });
    fs.writeFileSync(PLIST, plist({ repo, port: Number(opt('port', config.port)) }));
    lc('bootout', `gui/${uid()}/${LABEL}`);
    // bootout finishes asynchronously; bootstrap right after it can fail with error 5, so retry for a few seconds
    let out = '';
    for (let i = 0; i < 10; i++) { out = lc('bootstrap', `gui/${uid()}`, PLIST); if (!/failed|error/i.test(out)) break; execFileSync('sleep', ['0.5']); }
    console.log(`installed ${PLIST}\nrepo ${repo}\nlog  ${LOG}${out.trim() ? `\nlaunchctl: ${out.trim()}` : ''}`);
  } else if (cmd === 'uninstall') {
    lc('bootout', `gui/${uid()}/${LABEL}`);
    fs.rmSync(PLIST, { force: true });
    console.log(`removed ${PLIST}`);
  } else if (cmd === 'status') {
    const p = lc('print', `gui/${uid()}/${LABEL}`);
    const pick = (re) => (p.match(re) || [])[1] || '-';
    console.log(`plist:  ${fs.existsSync(PLIST) ? PLIST : 'not installed'}`);
    console.log(`state:  ${pick(/state = (\S+)/)}  pid: ${pick(/\bpid = (\d+)/)}  last exit: ${pick(/last exit code = (.+)/)}`);
    console.log(`log:    ${LOG}`);
    try { console.log(fs.readFileSync(LOG, 'utf8').trim().split('\n').slice(-3).join('\n')); } catch {}
  } else {
    console.error('usage: hub-autostart.mjs install [--repo <checkout>] [--port 4790] | uninstall | status');
    process.exit(2);
  }
}
