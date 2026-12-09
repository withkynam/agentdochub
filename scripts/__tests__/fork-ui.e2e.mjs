// Real-browser check: "Keep <name>'s chat clean" with the mode Subagent (default) | Fork.
//   Subagent: the owner gets ONE short line + a brief file; replies read "Claude · <owner> (subagent)"; follow-ups too.
//   Fork:
//   The per-report switch under the Agent Session line (personal, survives a reload), a tag in a reply that then runs
//   in a fork ("Working in a fork: <fork>"), the fork's reply ("Claude · <fork> (fork of <owner>)"), a follow-up that
//   goes to the SAME fork, the fork's name in the @ list, the switch in the Send ▾ panel (off -> straight to the
//   owner, on -> a fork) and in the Edit composer, and the fallback note when the owner is not running.
//   A fake `claude` on PATH records its argv: no real session is ever forked. The owner and fork names are fake and
//   are the only names on REPORT_DELIVER_ALLOW. 1440 light, 2400 dark, 390 touch.
//   PLAYWRIGHT=<path to playwright> node scripts/__tests__/fork-ui.e2e.mjs [shotDir]
import fs from 'node:fs';
import os from 'node:os';
import './tmp-clean.mjs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
let chromium; try { ({ chromium } = require(process.env.PLAYWRIGHT || 'playwright')); } catch { console.error('Playwright not found: set PLAYWRIGHT=<path to the playwright package>'); process.exit(2); }
const here = path.dirname(fileURLToPath(import.meta.url)), S = path.join(here, '..');
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'fork-ui-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const { startHub } = await import('./hub-proc.mjs');
const { pending } = await import(path.join(S, 'agent-link.mjs'));
const { applyToFile } = await import(path.join(S, 'comments-store.mjs'));
const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + String(extra).replace(/\n/g, ' ⏎ ') : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const OWN = 'fork-ui-owner-tmp', TAGF = `${OWN} › tag 10:00`, SENDF = `${OWN} › comments 10:00`, EDITF = `${OWN} › edit 10:00`, FUF = `${OWN} › follow-up 10:00`;
const MD = '# Fork plan\n\n## Costs\n\nThe build takes ten minutes on every push.\n\n## Risks\n\nThe cache can go stale after a deploy.\n';

function store() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forkui-')), cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'forkui-cwd-'));
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'forkui-bin-')), argLog = path.join(bin, 'argv.jsonl');
  fs.writeFileSync(path.join(bin, 'claude'), `#!/usr/bin/env node\nrequire('fs').appendFileSync(${JSON.stringify(argLog)}, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd() }) + '\\n');\nconsole.log('  claude attach 9f8e7d6c    open in this terminal');\n`, { mode: 0o755 });
  const agents = path.join(dir, 'agents.json');
  const owner = { pid: 4242, id: 'aaaa1111', kind: 'background', name: OWN, sessionId: 'sid-owner-fake', status: 'idle', state: 'done', cwd, startedAt: 5 };
  fs.writeFileSync(agents, JSON.stringify([owner]));
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, REPORT_HUB_DIR: dir, REPORT_TZ: 'UTC', REPORT_NO_AUTOSTART: '1', REPORT_TEAM_SYNC: 'off', REPORT_TEAM_GH: 'off', REPORT_TEAM_AGENTS: 'off', REPORT_FORK_HHMM: '10:00' };
  const md = path.join(dir, 'f.md'); fs.writeFileSync(md, MD);
  const id = execFileSync('node', [path.join(S, 'hub.mjs'), 'add', md, '--author', OWN], { env, encoding: 'utf8' }).match(/^added (\S+)/m)[1];
  const calls = () => { try { return fs.readFileSync(argLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
  return { dir, env, id, agents, owner, cwd, calls, cf: path.join(dir, 'reports', id, 'comments.json') };
}

async function run(L, viewport, scheme) {
  const phone = viewport.width < 900, st = store();
  applyToFile(st.cf, { op: 'add', anchor: { quote: 'ten minutes' }, text: 'Can this be faster?', author: 'you' });
  let t1 = JSON.parse(fs.readFileSync(st.cf, 'utf8')).threads[0].id;
  const h = await startHub(S, st.env, { allow: [OWN, TAGF, SENDF, `${SENDF} 2`, EDITF, FUF], args: ['--agents-file', st.agents] });
  const j = (p) => fetch(h.base + p).then((r) => r.json()).catch((e) => String(e));
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport, colorScheme: scheme, hasTouch: phone }); page.setDefaultTimeout(8000);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    page.on('dialog', (d) => { errs.push(`browser dialog: ${d.message()}`); d.dismiss().catch(() => {}); });
    const shot = (n, p = page) => p.screenshot({ path: path.join(SHOTS, `${L}-${n}.png`) });
    const frame = async () => { for (let i = 0; i < 100; i++) { const fr = page.frames().find((x) => x.url().includes(`/r/${st.id}/`)); if (fr) { try { await fr.waitForSelector('main.doc', { timeout: 2000 }); return fr; } catch {} } await sleep(100); } throw new Error('report frame not found'); };
    // phone: a real touch at the element's centre (inside the comments sheet Playwright's own tap() waits on scrolling)
    const tap = async (fr, sel) => { if (!phone) return fr.click(sel); const loc = fr.locator(sel).first(); await loc.waitFor({ state: 'visible' }); await loc.evaluate((e) => e.scrollIntoView({ block: 'center' })); await sleep(150); const b = await loc.boundingBox(); return page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); };
    // phone: the comments live in a sheet opened with the 💬 button
    const openThreads = async (fr) => { if (phone && (await fr.isVisible('#cfab'))) { await tap(fr, '#cfab'); await sleep(600); } };
    const marker = (fr) => fr.evaluate((id) => { const w = document.querySelector(`.th[data-t="${id}"] .cwait`); return w ? w.textContent : ''; }, t1);
    const toast = (re) => page.waitForFunction((src) => { const t = document.querySelector('#iui-toast.on,#toast.on'); return t && new RegExp(src).test(t.textContent) ? t.textContent : false; }, re.source, { timeout: 8000 }).then((x) => x.jsonValue()).catch(() => '');
    // "Reply…" is a link that opens the reply box of that thread
    const openReply = async (fr, id) => { const ta = `.th[data-t="${id}"] .rin textarea >> visible=true`; if (!(await fr.isVisible(ta))) { await tap(fr, `.th[data-t="${id}"] .rlink`); await sleep(250); } await tap(fr, ta); return ta; };
    const reply = async (fr, text) => { await openThreads(fr); const ta = await openReply(fr, t1); await fr.type(ta, text); await sleep(300); await tap(fr, `.th[data-t="${t1}"] .rin .btn.pri >> visible=true`); await sleep(400); };

    await page.goto(`${h.base}#${st.id}`);
    let fr = await frame();
    await openThreads(fr);
    // ---- 1. "Work runs in: [Main chat] [Subagent] [Fork] [Background session]" under the Agent Session line ----
    await fr.waitForSelector('#runLine:not([hidden])');
    const sw = await fr.evaluate(() => { const l = document.querySelector('#runLine'), r = l.getBoundingClientRect(), o = document.querySelector('#ownerbar').getBoundingClientRect(), bs = [...l.querySelectorAll('#runMode button')]; return { label: l.querySelector('.rll').textContent, opts: bs.map((b) => b.textContent), on: bs.filter((b) => b.getAttribute('aria-checked') === 'true').map((b) => b.textContent), roles: bs.every((b) => b.getAttribute('role') === 'radio'), tips: bs.map((b) => b.title), below: r.top >= o.bottom - 1, minH: Math.min(...bs.map((b) => b.getBoundingClientRect().height)), fits: bs.every((b) => b.getBoundingClientRect().right <= innerWidth + 0.5) && r.left >= 0, status: document.querySelector('#ownerbar .os').textContent }; });
    check(`${L}: one choice "Work runs in: Main chat · Subagent · Fork · Background session" under the Agent Session line; Main chat picked by default`, sw.label === 'Work runs in:' && sw.opts.join('|') === 'Main chat|Subagent|Fork|Background session' && sw.on.join() === 'Main chat' && sw.roles && sw.below && sw.fits && (!phone || sw.minH >= 40), JSON.stringify(sw));
    const rows = await fr.evaluate(() => { const m = {}; for (const b of document.querySelectorAll('#runMode button')) { const t = Math.round(b.getBoundingClientRect().top); m[t] = (m[t] || 0) + 1; } return Object.values(m); });
    check(`${L}: the 4 options sit on one row or an even 2×2 (never one alone on a 2nd row)`, rows.join() === '4' || rows.join() === '2,2', rows.join());
    check(`${L}: each option has its plain tooltip`, sw.tips[0] === `Goes straight into ${OWN}’s conversation.` && sw.tips[1] === `${OWN} starts a helper; its chat gets one short line.` && sw.tips[2] === `A copy of ${OWN} does the work in its own session.` && sw.tips[3] === `A fresh session runs the work and reports back to ${OWN} when done.`, JSON.stringify(sw.tips));
    check(`${L}: the Agent Session line never says "unknown"`, !/unknown/.test(sw.status), sw.status);
    await tap(fr, '#runMode [data-m="subagent"]');
    const tt = await toast(/now runs in a subagent/);
    const mode = () => fr.evaluate(() => [...document.querySelectorAll('#runMode [aria-checked="true"]')].map((b) => b.textContent).join(','));
    check(`${L}: picking "Subagent" highlights it and says so`, tt.includes(OWN) && (await mode()) === 'Subagent', tt);
    await shot('switch-on');
    await page.reload(); fr = await frame(); await openThreads(fr); await fr.waitForFunction(() => /Subagent/.test((document.querySelector('#runMode [aria-checked="true"]') || {}).textContent || ''), null, { timeout: 6000 }).catch(() => {});
    check(`${L}: the pick is remembered after a reload (a personal op)`, (await mode()) === 'Subagent' && fs.readFileSync(path.join(st.dir, 'hub.local.log.jsonl'), 'utf8').includes('"my-fork"'));

    // ---- 1b. subagent mode: a tag sends ONE short line; the work is in a brief file ----
    await reply(fr, '@claude SUBAGENT-WORK please');
    for (let i = 0; i < 40 && !pending(st.dir, OWN).length; i++) await sleep(100);
    const line = (pending(st.dir, OWN)[0] || {}).text || '', bp = (line.match(/Read (\S+\.md) and do/) || [])[1] || '';
    check(`${L}: subagent: the owner got one short line asking for a background subagent, without the comment text (${line.length} chars)`, /Start a background subagent \(Agent tool, run_in_background: true/.test(line) && !line.includes('SUBAGENT-WORK') && line.length < 600 && st.calls().length === 0, line.slice(0, 200));
    check(`${L}: subagent: the brief file holds the work and the signing rule`, !!bp && fs.existsSync(bp) && fs.readFileSync(bp, 'utf8').includes('SUBAGENT-WORK') && /REPORT_AGENT_VIA=subagent/.test(fs.readFileSync(bp, 'utf8')), bp);
    // the fake owner has no live socket, so the line is queued for its next action (a live one shows "A subagent of … is working on this")
    await fr.waitForFunction((id) => /subagent task/.test((document.querySelector(`.th[data-t="${id}"] .cwait`) || {}).textContent || ''), t1, { timeout: 8000 }).catch(() => {});
    check(`${L}: subagent: the thread shows "Sent as a subagent task; it starts on ${OWN}'s next action"`, (await marker(fr)) === `Sent as a subagent task; it starts on ${OWN}’s next action`, await marker(fr));
    await shot('subagent-working');
    // the subagent replies the way the brief says (the real CLI, with the env hint)
    execFileSync('node', [path.join(S, 'comments.mjs'), 'reply', st.cf, t1, 'Subagent: done, it can be 4 minutes.'], { env: { ...st.env, REPORT_AGENT_VIA: 'subagent', REPORT_AGENT_SESSION: OWN } });
    await page.reload(); fr = await frame(); await openThreads(fr);
    const heads = () => fr.evaluate(() => [...document.querySelectorAll('.msg .nm')].filter((n) => n.querySelector('.who.claude')).map((n) => ({ who: n.querySelector('.who').textContent.replace(/\s+/g, ''), at: n.querySelector('.at').textContent, atFits: n.querySelector('.at').scrollWidth <= n.querySelector('.at').clientWidth + 1 })));
    await fr.waitForFunction(() => /subagent/.test([...document.querySelectorAll('.msg .at')].map((x) => x.textContent).join('|')), null, { timeout: 8000 }).catch(() => {});
    const sh = await heads();
    check(`${L}: subagent: the reply reads "Claude · ${OWN}" with "· subagent" on its time line`, sh.some((x) => x.who === `Claude·${OWN}` && / · subagent$/.test(x.at)), JSON.stringify(sh));
    check(`${L}: the pick still shows Subagent (no stale repaint)`, (await mode()) === 'Subagent');
    await shot('subagent-reply');
    // a follow-up in that thread also goes as a subagent brief
    await reply(fr, 'Thanks, FOLLOWUP-WORK too.');
    for (let i = 0; i < 40 && pending(st.dir, OWN).length < 2; i++) await sleep(100);
    const l2 = (pending(st.dir, OWN)[1] || {}).text || '';
    check(`${L}: subagent: the follow-up also went as a short subagent line, not the text`, /Start a background subagent/.test(l2) && !l2.includes('FOLLOWUP-WORK') && st.calls().length === 0, l2.slice(0, 120));
    const ownerBase = pending(st.dir, OWN).length;
    // switch the mode to Fork; the rest of the thread work below runs in forks
    await tap(fr, '#runMode [data-m="fork"]');
    const tf = await toast(/now runs in a fork/);
    check(`${L}: picking "Fork" says so`, tf.includes(OWN) && (await mode()) === 'Fork', tf);
    applyToFile(st.cf, { op: 'add', anchor: { quote: 'ten minutes' }, text: 'Second question', author: 'you' });
    t1 = JSON.parse(fs.readFileSync(st.cf, 'utf8')).threads.slice(-1)[0].id;
    await page.reload(); fr = await frame(); await openThreads(fr);

    // ---- 2. a tag in a reply runs in a fork ----
    await reply(fr, '@claude please check this');
    for (let i = 0; i < 40 && !st.calls().length; i++) await sleep(100);
    const c1 = st.calls()[0] || { argv: [] };
    check(`${L}: the tag started claude --bg --resume <owner id> --fork-session --name "${TAGF}" from the owner's folder`, c1.argv.slice(0, 6).join(' ') === `--bg --resume sid-owner-fake --fork-session --name ${TAGF}` && fs.realpathSync(c1.cwd || '/') === fs.realpathSync(st.cwd) && /please check this/.test(c1.argv[8] || ''), JSON.stringify(c1.argv.slice(0, 6)) + ' msgs=' + JSON.stringify(JSON.parse(fs.readFileSync(st.cf, 'utf8')).threads[0].messages.map((m) => m.text)) + ' claude=' + JSON.stringify(await j(`r/${st.id}/claude`)) + ' log=' + h.log.join('').slice(-300));
    check(`${L}: nothing went into the owner's chat or inbox`, pending(st.dir, OWN).length === ownerBase);
    await fr.waitForFunction((id) => /Working in a fork/.test((document.querySelector(`.th[data-t="${id}"] .cwait`) || {}).textContent || ''), t1, { timeout: 8000 }).catch(() => {});
    check(`${L}: the thread shows "Working in a fork: ${TAGF}"`, (await marker(fr)) === `Working in a fork: ${TAGF}`, (await marker(fr)) + ' errs=' + errs.join(' | '));
    await shot('working-in-fork');

    // ---- 3. the fork replies; the reply names the fork and its owner ----
    applyToFile(st.cf, { op: 'reply', threadId: t1, text: 'Checked: it can be 4 minutes.', author: 'claude', agent: { name: TAGF, sessionId: 'sid-fork-fake' } });
    fs.writeFileSync(st.agents, JSON.stringify([st.owner, { ...st.owner, pid: 5151, id: 'bbbb2222', name: TAGF, sessionId: 'sid-fork-fake' }]));
    await page.reload(); fr = await frame(); await openThreads(fr);
    await fr.waitForFunction(() => /fork of/.test([...document.querySelectorAll('.msg .at')].map((x) => x.textContent).join('|')), null, { timeout: 8000 }).catch(() => {});
    const who = await heads();
    // the fork's name must really be readable (not squeezed to nothing by "(fork of …)")
    const agnW = await fr.evaluate(() => Math.max(0, ...[...document.querySelectorAll('.who.claude .agn')].map((x) => x.getBoundingClientRect().width)));
    check(`${L}: the fork's name is visible in the reply header (${Math.round(agnW)}px wide)`, agnW >= 30, String(agnW));
    check(`${L}: the reply reads "Claude · ${TAGF}" with "· fork of ${OWN}" on its time line`, who.some((w) => w.who === `Claude·${TAGF}`.replace(/\s+/g, '') && w.at.endsWith(` · fork of ${OWN}`)), JSON.stringify(who));
    check(`${L}: the "Working in a fork" marker is gone after the reply`, (await marker(fr)) === '');
    const fu = await fr.evaluate((id) => (document.querySelector(`.th[data-t="${id}"] .fuline .fut`) || {}).textContent || '', t1);
    check(`${L}: the reply box says the follow-up goes to the fork`, fu.includes(TAGF.slice(0, 10)), fu);
    await shot('fork-reply');

    // ---- 4. the @ list shows the fork ----
    await openThreads(fr); const ta = await openReply(fr, t1); await fr.type(ta, '@');
    await fr.waitForSelector('.sg-pop,.sg,.mpop,[role="listbox"]', { timeout: 4000 }).catch(() => {});
    await sleep(500);
    const list = await fr.evaluate(() => [...document.querySelectorAll('[role="listbox"] [role="option"], .sg-item, .sgi')].map((x) => x.textContent.replace(/\s+/g, ' ')));
    check(`${L}: the @ list shows the fork, marked "fork of ${OWN}"`, list.some((x) => x.includes(TAGF) && x.includes(`fork of ${OWN}`)), JSON.stringify(list).slice(0, 300));
    await shot('at-list');
    await page.keyboard.press('Escape'); await fr.fill(ta, '');

    // ---- 5. a plain follow-up goes to the SAME fork, never forked again, never to the owner ----
    await reply(fr, 'Great, do it.');
    for (let i = 0; i < 40 && !pending(st.dir, TAGF).length; i++) await sleep(100);
    check(`${L}: the follow-up went to ${TAGF} (no new fork, nothing for the owner)`, pending(st.dir, TAGF).length === 1 && st.calls().length === 1 && pending(st.dir, OWN).length === ownerBase, `${pending(st.dir, TAGF).length} ${st.calls().length}`);

    // ---- 6. the Send ▾ panel: the same "Work runs in:" choice, for this send only ----
    const closed = () => page.waitForFunction(() => !document.querySelector('.sendp'), null, { timeout: 4000 }).catch(() => {});
    const openPanel = async () => { await page.click('#sendBtn'); await page.waitForSelector('.sendp #sendRun'); };
    await openPanel();
    const sp = await page.evaluate(() => { const g = document.querySelector('#sendRun'), r = document.querySelector('.sendp').getBoundingClientRect(), bs = [...g.querySelectorAll('button')]; return { label: g.parentNode.querySelector('.rll').textContent, opts: bs.map((b) => b.textContent).join('|'), mode: bs.filter((b) => b.getAttribute('aria-checked') === 'true').map((b) => b.textContent).join(), onTop: (() => { const q = g.getBoundingClientRect(), e = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2); return !!e && !!e.closest('.sendp'); })(), fits: r.right <= innerWidth + 0.5 && r.left >= 0 && r.bottom <= innerHeight + 0.5 && bs.every((b) => b.getBoundingClientRect().right <= r.right + 0.5) }; });
    check(`${L}: the Send panel has "Work runs in:" with the 4 options, "Fork" picked (my setting), on top, fits`, sp.label === 'Work runs in:' && sp.opts === 'Main chat|Subagent|Fork|Background session' && sp.mode === 'Fork' && sp.fits && sp.onTop, JSON.stringify(sp));
    await sleep(450); await shot('send-panel'); // after the panel's open animation
    await page.click('#sendRun [data-m="direct"]'); await page.click('#sendGo');
    const ts1 = await toast(/Sent|Queued/); await closed();
    check(`${L}: Send panel "Main chat" -> straight to the owner, no fork`, pending(st.dir, OWN).length === ownerBase + 1 && !/subagent/.test(pending(st.dir, OWN)[ownerBase].text) && st.calls().length === 1, ts1);
    await openPanel(); await page.click('#sendRun [data-m="subagent"]'); await page.click('#sendGo');
    const tsa = await toast(/as a subagent task/); await closed();
    check(`${L}: Send panel "Subagent" -> one short line for the owner`, tsa.includes(OWN) && pending(st.dir, OWN).length === ownerBase + 2 && /Start a background subagent/.test(pending(st.dir, OWN)[ownerBase + 1].text) && st.calls().length === 1, tsa);
    await openPanel();
    check(`${L}: the panel starts from my setting again (Fork)`, (await page.evaluate(() => document.querySelector('#sendRun [aria-checked="true"]').textContent)) === 'Fork');
    await page.click('#sendGo');
    const ts2 = await toast(/to a fork/); await closed();
    check(`${L}: Send panel "Fork" -> sent to a fork "${SENDF}", the owner untouched`, ts2.includes(SENDF) && st.calls().length === 2 && st.calls()[1].argv[5] === SENDF && st.calls()[1].argv.includes('--fork-session') && pending(st.dir, OWN).length === ownerBase + 2, ts2);
    await shot('send-toast');
    // Background session: a fresh session (no --resume), a unique name, reports back to the owner when done
    await openPanel(); await page.click('#sendRun [data-m="background"]'); await page.click('#sendGo');
    const BGF = `${SENDF} 2`;
    const ts3 = await toast(/background session/); await closed();
    const c3 = st.calls()[2] || { argv: [] };
    check(`${L}: Send panel "Background session" -> claude --bg --name "${BGF}" with NO --resume, from the owner's folder; nothing to the owner now`, ts3.includes(BGF) && c3.argv.slice(0, 3).join('|') === `--bg|--name|${BGF}` && !c3.argv.includes('--resume') && fs.realpathSync(c3.cwd || '/') === fs.realpathSync(st.cwd) && pending(st.dir, OWN).length === ownerBase + 2, ts3 + ' ' + JSON.stringify(c3.argv.slice(0, 4)));
    check(`${L}: the background brief ends with ONE line back to the owner when done`, /When done, SendMessage the owner "fork-ui-owner-tmp" ONE short line: 'comments on Fork plan done: <one-line result>'/.test(c3.argv[5] || ''), (c3.argv[5] || '').slice(-260));
    check(`${L}: the fork brief has the same report-back line`, /When done, SendMessage the owner "fork-ui-owner-tmp" ONE short line: 'comments on Fork plan done/.test(st.calls()[1].argv[8] || ''));
    await shot('send-background');

    // ---- 7. the Edit composer switch ----
    fr = await frame();
    const drag = async (text) => {
      const r = await fr.evaluate((text) => { const w = document.createTreeWalker(document.querySelector('main.doc'), NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) { const i = n.nodeValue.indexOf(text); if (i >= 0) { n.parentNode.scrollIntoView({ block: 'center' }); const g = document.createRange(); g.setStart(n, i); g.setEnd(n, i + text.length); const b = g.getBoundingClientRect(); return { x1: b.left + 1, x2: b.right - 1, y: b.top + b.height / 2 }; } } return null; }, text);
      await sleep(150);
      const off = await (await fr.frameElement()).boundingBox();
      await page.mouse.move(off.x + r.x1, off.y + r.y); await page.mouse.down(); await page.mouse.move(off.x + r.x2, off.y + r.y, { steps: 6 }); await page.mouse.up(); await sleep(250);
    };
    if (phone && (await fr.isVisible('#closeSheet'))) { await tap(fr, '#closeSheet'); await sleep(500); }
    await drag('go stale'); await tap(fr, '#selbar .edb'); await fr.waitForSelector('.edcard.ask .edrun');
    const efOf = () => fr.evaluate(() => { const l = document.querySelector('.edcard.ask .edrun'), c = document.querySelector('.edcard.ask').getBoundingClientRect(), bs = [...l.querySelectorAll('.runmode button')]; return { label: l.querySelector('.rll').textContent, opts: bs.map((b) => b.textContent).join('|'), mode: bs.filter((b) => b.getAttribute('aria-checked') === 'true').map((b) => b.textContent).join(), tip: bs[3].title, fits: c.right <= innerWidth + 0.5 && c.left >= 0 && bs.every((b) => b.getBoundingClientRect().right <= c.right + 0.5) }; });
    const ef = await efOf();
    check(`${L}: the Edit popup has "Work runs in:" with the 4 options, "Fork" picked from my setting`, ef.label === 'Work runs in:' && ef.opts === 'Main chat|Subagent|Fork|Background session' && ef.mode === 'Fork' && ef.tip === `A fresh session runs the work and reports back to ${OWN} when done.` && ef.fits, JSON.stringify(ef));
    await fr.type('.edcard.ask textarea', 'Say how often');
    await shot('edit-composer');
    await page.keyboard.press('Enter');
    await fr.waitForFunction(() => /Working in a fork/.test((document.querySelector('.edcard.st') || {}).textContent || ''), null, { timeout: 8000 }).catch(() => {});
    const es = await fr.evaluate(() => (document.querySelector('.edcard.st') || {}).textContent || '');
    check(`${L}: the edit runs in a fork: "Working in a fork: ${EDITF}"`, es.includes(`Working in a fork: ${EDITF}`) && st.calls().length === 4 && st.calls()[3].argv[5] === EDITF && /edit request/.test(st.calls()[3].argv[8]) && /'edit on Fork plan done/.test(st.calls()[3].argv[8]), es);
    await shot('edit-fork');
    // a second edit, this time picking "Subagent" in the composer
    await drag('every push'); await tap(fr, '#selbar .edb'); await fr.waitForSelector('.edcard.ask .edrun');
    await tap(fr, '.edcard.ask .runmode [data-m="subagent"]');
    check(`${L}: picking "Subagent" in the composer`, (await efOf()).mode === 'Subagent');
    await fr.type('.edcard.ask textarea', 'EDIT-WORK shorten'); await page.keyboard.press('Enter');
    await fr.waitForFunction(() => [...document.querySelectorAll('.edcard.st')].some((c) => /subagent task/.test(c.textContent)), null, { timeout: 8000 }).catch(() => {});
    const es2 = await fr.evaluate(() => [...document.querySelectorAll('.edcard.st')].map((c) => c.textContent).join(' | '));
    const le = (pending(st.dir, OWN)[ownerBase + 2] || {}).text || '';
    check(`${L}: the subagent edit: "Sent as a subagent task…", one short line for the owner, no fork`, es2.includes(`Sent as a subagent task. It starts on ${OWN}’s next action.`) && /^From the report hub \(edit request by your user\)/.test(le) && /Start a background subagent/.test(le) && !le.includes('EDIT-WORK') && st.calls().length === 4, es2 + ' :: ' + le.slice(0, 100));
    await shot('edit-subagent');

    // ---- 8. owner not running -> normal delivery, with a clear note ----
    fs.writeFileSync(st.agents, JSON.stringify([]));
    applyToFile(st.cf, { op: 'add', anchor: { quote: 'after a deploy' }, text: 'Old note', author: 'you' });
    const t2 = JSON.parse(fs.readFileSync(st.cf, 'utf8')).threads.slice(-1)[0].id;
    await page.reload(); fr = await frame(); await openThreads(fr);
    const ta2 = await openReply(fr, t2); await fr.type(ta2, '@claude look'); await sleep(300); await tap(fr, `.th[data-t="${t2}"] .rin .btn.pri >> visible=true`);
    await fr.waitForFunction((id) => /Couldn’t run it in a fork/.test((document.querySelector(`.th[data-t="${id}"] .cwait`) || {}).textContent || ''), t2, { timeout: 8000 }).catch(() => {});
    const fb = await fr.evaluate((id) => (document.querySelector(`.th[data-t="${id}"] .cwait`) || {}).textContent || '', t2);
    check(`${L}: owner stopped -> "Couldn't run it in a fork (… isn't running …), so it went to ${OWN} directly"; no fork started`, /Couldn’t run it in a fork \(.*isn't running.*\), so it went to/.test(fb) && !st.calls().slice(4).some((c) => c.argv.includes('--fork-session')) && pending(st.dir, OWN).length === ownerBase + 4, fb);
    await fr.evaluate((id) => document.querySelector(`.th[data-t="${id}"]`).scrollIntoView({ block: 'center' }), t2);
    await shot('fallback');

    check(`${L}: no sideways scroll`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1) && await fr.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    check(`${L}: no browser dialog, no page errors`, !errs.length, errs.join(' | '));
  } catch (e) {
    for (const [i, pg] of (browser.contexts().flatMap((c) => c.pages())).entries()) await pg.screenshot({ path: path.join(SHOTS, `${L}-FAIL-${i}.png`) }).catch(() => {});
    throw e;
  } finally { await browser.close(); h.stop(); }
}

for (const [label, vp, scheme] of [['1440-light', { width: 1440, height: 900 }, 'light'], ['2400-dark', { width: 2400, height: 1300 }, 'dark'], ['390-touch', { width: 390, height: 844 }, 'light']]) {
  try { await run(label, vp, scheme); } catch (e) { check(`${label}: run finished`, false, String(e.message).split("\n").slice(0,8).join(" | ")); }
}
console.log(results.join('\n'));
console.log(`shots: ${SHOTS}`);
if (results.some((r) => r.startsWith('FAIL'))) process.exitCode = 1;
