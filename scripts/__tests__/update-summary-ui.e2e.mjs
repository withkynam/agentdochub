// Real-browser check: every update note says WHAT changed (the changed rows' and bullets' own words first, the
// line counts after). Not part of `node --test` (needs Playwright).
//   PLAYWRIGHT=<path to playwright> node scripts/__tests__/update-summary-ui.e2e.mjs [shotDir]     (ONLY=1440|2400|390 to run one)
// Real clicks / taps only (page.evaluate only READS state). Temp store + scratch hub on a free port (hub-proc.mjs).
// The hub sees a FAKE agent list (--agents-file) and REPORT_DELIVER_ALLOW names a fake session only, so no real agent
// session is ever reached. Runs 1440 light, 2400 dark and 390 touch. Each check is tagged S<n> = the row in ledgers/notes3.md.
import fs from 'node:fs';
import os from 'node:os';
import './tmp-clean.mjs'; // removes this run's temp dirs on exit
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { startHub } from './hub-proc.mjs';

const require = createRequire(import.meta.url);
let chromium; try { ({ chromium } = require(process.env.PLAYWRIGHT || 'playwright')); } catch { console.error('Playwright not found: set PLAYWRIGHT=<path to the playwright package>'); process.exit(2); }
const here = path.dirname(fileURLToPath(import.meta.url)), S = path.join(here, '..');
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'update-summary-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const LONG = 'The export now writes one PDF per report and one Markdown bundle per folder, keeps every image next to its page, and names each file after the report title so a reader can find it again later.';
const doc = ({ rows, risks, plan, marks, timeline, extra = '' }) => `# Hub build\n\nIntro line one.\n\n## Live now\n\n| Part | State |\n|---|---|\n${rows.map((r) => `| ${r[0]} | ${r[1]} |`).join('\n')}\n\n## Risks\n\n${risks.map((b) => `- ${b}`).join('\n')}\n\n## Plan\n\n${plan.map((b) => `- ${b}`).join('\n')}\n\n## Marks\n\n${marks.join('\n\n')}\n\n## Old rule\n\nThis part does not change at all.\n\n${extra}## Timeline\n\n${timeline.join('\n\n')}\n`;
const A = doc({ rows: [['Search', 'wip'], ['Switch', 'done']], risks: ['Disk may fill up on long runs.', 'Tests are slow.'], plan: ['Alpha gate is red', 'Beta lane waits', 'Gamma is queued', 'Delta has no owner'], marks: ['—'], timeline: ['Ship on Friday.'] });
const B = doc({ rows: [['Search', 'wip'], ['Switch', 'done'], ['Export dropdown', 'PDF and Markdown, live']], risks: ['Disk may fill up on short runs too.', 'Tests are slow.'], plan: ['Export ships Monday', 'Phone QR is live', 'Hub restarts itself', 'Nine tests were added'], marks: ['—', '– –', '· ·'], timeline: ['Ship on Friday.', LONG],
  extra: '## Findings\n\nThe load test passed at 400 users.\n\n- Memory stayed under 2 GB.\n\n' });
const WHO = 'fake-lane-notes3', SID = 'sid-notes3-0001', OLDTEXT = 'Changed: 4 lines added, 4 lines removed (22:39)';
const T = '\\(\\d\\d:\\d\\d\\)$';
// heading -> what its note must say (the whole message text)
const WANT = {
  'live-now': new RegExp(`^Changed: added "Export dropdown \\| PDF and Markdown, live" ${T}`),
  risks: new RegExp(`^Changed: the disk risk now covers short runs · "Disk may fill up on long runs\\." → "Disk may fill up on short runs too\\." ${T}`),
  plan: new RegExp(`^Changed: (added|removed|") .*; \\+\\d more \\(4 lines added, 4 removed\\) ${T}`),
  marks: new RegExp(`^Changed: 2 lines added ${T}`),
  findings: new RegExp(`^Added this section: "The load test passed at 400 users\\."; "Memory stayed under 2 GB\\." ${T}`),
  timeline: new RegExp(`^Changed: added "The export now writes one PDF per report .*…" ${T}`),
  'old-rule': /^Changed: 4 lines added, 4 lines removed \(22:39\)$/,
};

async function run(label, viewport, scheme, touch) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'us-ui-'));
  // fake names only: nothing here can be delivered to (or named after) a real session
  const env = { ...process.env, REPORT_HUB_DIR: dir, REPORT_TZ: 'UTC', REPORT_DELIVER_ALLOW: WHO, REPORT_AGENT_SESSION: '', CLAUDE_SESSION_NAME: '' };
  const cli = (...a) => execFileSync('node', [path.join(S, 'hub.mjs'), ...a], { env, encoding: 'utf8' });
  const f = path.join(dir, 'r.md');
  fs.writeFileSync(f, A);
  const id = cli('add', f, '--author', WHO).match(/^added (\S+)/)[1];
  const rd = path.join(dir, 'reports', id), cf = path.join(rd, 'comments.json');
  const { hubOp } = await import(path.join(S, 'hub-store.mjs'));
  hubOp({ op: 'owner', id, owner: WHO, ownerSessionId: SID }, dir);
  // setup data (not a user action): one note written under the OLD rule (line counts only), on a section that stays
  const { applyToFile, load } = await import(path.join(S, 'comments-store.mjs'));
  applyToFile(cf, { op: 'note', tid: 'oldnote1', mid: 'oldmsg1', anchor: { quote: 'Old rule', headingId: 'old-rule' }, text: OLDTEXT, note: { type: 'changed', sec: 'old-rule', heading: 'Old rule', key: 'old-key' }, agent: { name: WHO, sessionId: SID } });
  const agents = path.join(dir, 'agents.json');
  fs.writeFileSync(agents, JSON.stringify([{ name: WHO, sessionId: SID, status: 'idle' }]));
  const hp = await startHub(S, env, { args: ['--agents-file', agents] }), BASE = hp.base;
  const shot = (page, n) => page.screenshot({ path: path.join(SHOTS, `notes3-${label}-${n}.png`) });
  const browser = await chromium.launch();
  let step = '';
  try {
    const ctx = await browser.newContext({ viewport, colorScheme: scheme, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
    const page = await ctx.newPage();
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    const frameOf = async () => { for (let i = 0; i < 100; i++) { const fr = page.frames().find((x) => x.url().includes(`/r/${id}/`)); if (fr) { try { await fr.waitForSelector('main.doc', { timeout: 2000 }); return fr; } catch {} } await sleep(100); } throw new Error('report frame not found'); };
    const ev = async (fn, arg) => { let last; for (let i = 0; i < 6; i++) { try { return await (await frameOf()).evaluate(fn, arg); } catch (e) { last = e; await sleep(300); } } throw last; };
    const until = async (fn, arg, ms = 10000) => { const t0 = Date.now(); for (;;) { let v = null; try { v = await ev(fn, arg); } catch {} if (v) return v; if (Date.now() - t0 > ms) return null; await sleep(200); } };
    const act = async (loc) => { step = String(loc); await loc.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {}); return touch ? loc.tap({ timeout: 8000 }) : loc.click({ timeout: 8000 }); };
    const L = async (sel, opt) => (await frameOf()).locator(sel, opt);
    // what the reader sees in each note card: the rendered text of every message (innerText = what is painted)
    const notes = () => ev(() => [...document.querySelectorAll('#threads .th.upd')].map((c) => ({ act: c.classList.contains('act'), msgs: [...c.querySelectorAll('.msg .tx')].map((x) => x.innerText.replace(/\s+/g, ' ').trim()) })));

    await page.goto(BASE + '#' + id);
    await until(() => document.querySelectorAll('main.doc mark.cm').length >= 1);
    const before = await until(() => { const b = document.querySelector('#cfilter .chip[data-f="open"]'), a = document.querySelector('#cauthors button[data-login="agent:claude"]'); return b && a && `${b.querySelector('b').textContent} | ${a.title}`; });
    check(`S1 ${label}: before the update the page has the one old note (Open 1; Claude's avatar in the author filter counts 1 thread)`, /^1 \| .*· 1 threads?$/.test(String(before)), String(before));

    // ---- the agent updates the report (CLI): a table row added, a bullet edited (with --note), many changes, symbols only, a new section, one long line ----
    fs.writeFileSync(f, B);
    const out = cli('update', id, f, '--agent-session', WHO, '--note', 'Risks: the disk risk now covers short runs');
    check(`S2 ${label}: hub.mjs update reports the notes and repeats the rule for the sections without --note`, /update notes: 1 added, 5 changed \(1 in your words\)/.test(out) && /5 sections got a plain diff summary\. Rule: name what changed in each section/.test(out), out.split('\n').slice(1, 4).join(' / '));
    const live = await until(() => { const b = document.querySelector('#cfilter .chip[data-f="open"]'), a = document.querySelector('#cauthors button[data-login="agent:claude"]'); return b && a && b.querySelector('b').textContent === '7' && /· 7 threads$/.test(a.title) && document.querySelectorAll('main.doc mark.cm[data-kind="claude"]').length >= 7; }, null, 15000);
    check(`S3 ${label}: the new notes arrive on their own (no reload): Open 7, Claude's avatar counts 7 threads, a Claude anchor on each changed heading`, !!live);
    await sleep(300);
    await shot(page, '1-anchors');

    // ---- click the purple anchor on "Plan": its card opens (on a phone the comments sheet opens) ----
    await act(await L('mark.cm[data-kind="claude"]', { hasText: 'Plan' }));
    if (touch) await until(() => document.querySelector('aside.margin').classList.contains('open') || null, null, 3000);
    const planCard = await until(() => { const a = document.querySelector('#threads .th.upd.act .msg .tx'); return a && a.innerText.replace(/\s+/g, ' ').trim(); });
    check(`S4 ${label}: clicking the Plan anchor opens its note: 3 quoted items, "+N more", then "(4 lines added, 4 removed)"`, !!planCard && WANT.plan.test(planCard) && (planCard.match(/(added|removed) "|" → "/g) || []).length === 3, String(planCard));
    await sleep(250);
    await shot(page, '2-plan-card');

    // ---- Claude's avatar in the author filter: every note, each one saying what changed ----
    await act(await L('#cauthors button[data-login="agent:claude"]'));
    await until(() => !!document.querySelector('#cauthors button[data-login="agent:claude"][aria-pressed="true"]') && document.querySelectorAll('#threads .th.upd').length === 7);
    const all = (await notes()).flatMap((c) => c.msgs), byKey = {};
    for (const [k, re] of Object.entries(WANT)) byKey[k] = all.find((t) => re.test(t)) || '';
    check(`S5 ${label}: a table row added is quoted as one row: added "Export dropdown | PDF and Markdown, live"`, !!byKey['live-now'], all.join(' || ').slice(0, 300));
    check(`S6 ${label}: a bullet edited with --note: the agent's words first, then "old" → "new"`, !!byKey.risks, all.find((t) => /disk risk/.test(t)) || '');
    check(`S7 ${label}: a new section's note quotes its first lines`, !!byKey.findings, all.find((t) => /^Added/.test(t)) || '');
    const longItem = (byKey.timeline.match(/added "(.*)"/) || [])[1] || '';
    check(`S8 ${label}: one long line is cut at about 120 characters with "…"`, !!byKey.timeline && longItem.length <= 120 && longItem.length >= 100 && longItem.endsWith('…'), `${longItem.length}: ${longItem.slice(-30)}`);
    check(`S9 ${label}: counts alone only where the diff has no words (the Marks section: "2 lines added")`, !!byKey.marks && all.filter((t) => /^(Changed|Added this section): \d+ lines? (added|removed)/.test(t)).length === 2, all.filter((t) => /^\w[\w ]*: \d+ lines?/.test(t)).join(' || '));
    check(`S10 ${label}: the note written under the old rule keeps its old words`, byKey['old-rule'] === OLDTEXT && load(cf).threads.find((t) => t.id === 'oldnote1').messages.length === 1, byKey['old-rule']);
    check(`S11 ${label}: 7 notes, every one matched (nothing unexpected)`, all.length === 7 && Object.values(byKey).every(Boolean), `${all.length} / missing ${Object.entries(byKey).filter(([, v]) => !v).map(([k]) => k).join()}`);
    // layout: the long notes wrap inside their card and the comments column; nothing is cut off or scrolls sideways
    const fit = await ev(() => { const col = document.querySelector('aside.margin').getBoundingClientRect(); const bad = [...document.querySelectorAll('#threads .th.upd .msg .tx')].filter((x) => { const r = x.getBoundingClientRect(), c = x.closest('.th').getBoundingClientRect(); return x.scrollWidth > x.clientWidth + 1 || r.right > c.right + 1 || r.left < c.left - 1 || c.right > Math.min(col.right, innerWidth) + 1 || r.height < 10; }).length; return { bad, side: document.documentElement.scrollWidth > innerWidth + 1, n: document.querySelectorAll('#threads .th.upd .msg .tx').length }; });
    check(`S12 ${label}: long notes wrap inside their card and the comments column; no sideways scroll`, !!fit && fit.n === 7 && fit.bad === 0 && !fit.side, JSON.stringify(fit));
    await sleep(250);
    await shot(page, '3-updates');
    // the longest card, scrolled into view for the eye
    await (await L('#threads .th.upd', { hasText: 'The export now writes' })).scrollIntoViewIfNeeded().catch(() => {});
    await sleep(250);
    await shot(page, '4-updates-end');

    // ---- the same update again adds nothing; a later change adds ONE line with the new words ----
    const snap = fs.readFileSync(cf, 'utf8');
    const out2 = cli('update', id, f, '--agent-session', WHO);
    check(`S13 ${label}: running the identical update again adds no note`, fs.readFileSync(cf, 'utf8') === snap && !/update notes: \d/.test(out2));
    fs.writeFileSync(f, B.replace('| Search | wip |', '| Search | done, with keyboard |'));
    cli('update', id, f, '--agent-session', WHO);
    const again = await until(() => { const x = [...document.querySelectorAll('#threads .th.upd .msg .tx')].map((e) => e.innerText.replace(/\s+/g, ' ').trim()).find((t) => /^Changed: "Search \| wip" → "Search \| done, with keyboard" \(\d\d:\d\d\)$/.test(t)); return x || null; }, null, 15000);
    if (!again && touch && !(await ev(() => document.querySelector('aside.margin').classList.contains('open')))) { await act(await L('#cfab')); }
    const again2 = again || await until(() => [...document.querySelectorAll('#threads .th.upd .msg .tx')].map((e) => e.innerText.replace(/\s+/g, ' ').trim()).find((t) => /^Changed: "Search \| wip" → "Search \| done, with keyboard" \(\d\d:\d\d\)$/.test(t)) || null, null, 8000);
    const live2 = load(cf).threads.find((t) => t.kind === 'update' && t.anchor.headingId === 'live-now');
    check(`S14 ${label}: a changed table row arrives live as ONE change of that row ("Search | wip" → "Search | done, with keyboard"), a second line in the same card`, !!again2 && live2.messages.length === 2, String(again2));
    await sleep(300);
    await shot(page, '5-row-changed');
    check(`S15 ${label}: no page errors`, !errs.length, errs.join(' | '));
  } catch (e) {
    check(`${label}: run completed`, false, `${String(e && e.message).split('\n')[0]} (at ${step})`);
  } finally { await browser.close().catch(() => {}); hp.stop(); await sleep(200); }
}

const ONLY = process.env.ONLY || '';
if (!ONLY || ONLY === '1440') await run('1440-light', { width: 1440, height: 900 }, 'light', false);
if (!ONLY || ONLY === '2400') await run('2400-dark', { width: 2400, height: 1300 }, 'dark', false);
if (!ONLY || ONLY === '390') await run('390-touch', { width: 390, height: 844 }, 'light', true);
console.log(results.join('\n'));
console.log(`${results.filter((r) => r.startsWith('PASS')).length} passed, ${results.filter((r) => r.startsWith('FAIL')).length} failed`);
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
