// Settings, in this order: environment variable > report-kit.config.json (next to SKILL.md) > default.
//   REPORT_HUB_DIR    store for all reports + comments      default ~/agent-reports
//   REPORT_HUB_PORT   hub port                               default 4790
//   REPORT_TZ / TZ    time zone for stamps                   default: system time zone
//   REPORT_TZ_LABEL   short label after times ("UTC")        default: the zone's short name
//   REPORT_AUTHOR     author on new reports                  default: session name or $USER
//   REPORT_HUB_LABEL  launchd label (macOS auto-start)       default com.agent-reports.hub
//   REPORT_REPO       repo for the composer's "/" skills and "@" files   default: the folder the hub runs in
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const skillRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let file = {};
try { file = JSON.parse(fs.readFileSync(path.join(skillRoot, 'report-kit.config.json'), 'utf8')); } catch {}
const home = (p) => (p && p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p);
const E = process.env;
const pick = (k) => E[k];

export const config = {
  get storeDir() { return home(pick('REPORT_HUB_DIR') || file.storeDir || '~/agent-reports'); },
  get port() { return Number(pick('REPORT_HUB_PORT') || file.port || 4790); },
  get timeZone() { return pick('REPORT_TZ') || file.timeZone || pick('TZ') || Intl.DateTimeFormat().resolvedOptions().timeZone; },
  get tzLabel() {
    if (pick('REPORT_TZ_LABEL')) return pick('REPORT_TZ_LABEL');
    if (!pick('REPORT_TZ') && file.tzLabel) return file.tzLabel;
    try { return new Intl.DateTimeFormat('en-US', { timeZone: this.timeZone, timeZoneName: 'short' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName').value; } catch { return ''; }
  },
  get author() { return pick('REPORT_AUTHOR') || file.author || pick('CLAUDE_SESSION_NAME') || pick('USER') || 'agent'; },
  get launchdLabel() { return pick('REPORT_HUB_LABEL') || file.launchdLabel || 'com.agent-reports.hub'; },
  get logName() { return file.logName || ''; },
  get repo() { return home(pick('REPORT_REPO') || file.repo || '') || process.cwd(); },
};

function parts(d, withYear) {
  return Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: config.timeZone, ...(withYear ? { year: '2-digit' } : {}), day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d).map((x) => [x.type, x.value]));
}
const lbl = () => (config.tzLabel ? ` ${config.tzLabel}` : '');
// "07-12 17:40 UTC"
export function localTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = parts(d);
  return `${p.day}-${p.month} ${p.hour}:${p.minute}${lbl()}`;
}
// "07-12-26 17:40 UTC"
export function localNow(d = new Date()) {
  const p = parts(d, true);
  return `${p.day}-${p.month}-${p.year} ${p.hour}:${p.minute}${lbl()}`;
}
