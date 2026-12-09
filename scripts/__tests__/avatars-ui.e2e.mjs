// Real-browser check: who is on a comment card.
//   - my own messages show my GitHub avatar image + login + a small "(you)" (from /team/people, isMe = gh api user);
//   - a teammate's message shows their avatar + login;
//   - a broken avatar image falls back to the initials;
//   - Claude's replies and notes show an orange spark mark (no purple "C"), and Claude's anchor marker in the text
//     is the same orange spark;
//   - a reply typed by a real click shows my face too.
// 1440 light, 2400 dark, 390 touch. Scratch store with a seeded people cache (no gh, no network); fake names only.
//   PLAYWRIGHT=<path to playwright> node scripts/__tests__/avatars-ui.e2e.mjs [shotDir]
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
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'avatars-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const { startHub } = await import('./hub-proc.mjs');
const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FAKE = 'avatars-fake-agent';
const face = (c) => 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="${c}"/><circle cx="20" cy="16" r="8" fill="#fff"/></svg>`);
const MD = '# Faces plan\n\n## Costs\n\nThe build takes ten minutes on every push.\n\n## Risks\n\nThe cache can go stale after a deploy.\n';

function store(meAvatar) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'faces-'));
  const env = { ...process.env, REPORT_HUB_DIR: dir, REPORT_TZ: 'UTC', REPORT_NO_AUTOSTART: '1', REPORT_TEAM_SYNC: 'off', REPORT_TEAM_GH: 'off', REPORT_TEAM_AGENTS: 'off', REPORT_DELIVER_ALLOW: FAKE, REPORT_HUB_DELIVER_ONLY: 'none-tmp' };
  const md = path.join(dir, 'faces.md'); fs.writeFileSync(md, MD);
  const id = execFileSync('node', [path.join(S, 'hub.mjs'), 'add', md, '--author', FAKE], { env, encoding: 'utf8' }).match(/^added (\S+)/m)[1];
  // the people cache people.mjs writes after `gh api user` (fresh, so it is never refreshed: no gh call)
  fs.writeFileSync(path.join(dir, '.hub-people.json'), JSON.stringify({ at: new Date().toISOString(), meLogin: 'tester-me', me: { login: 'tester-me', name: 'Tess Ter', avatar: meAvatar }, people: [{ login: 'tester-me', name: 'Tess Ter', avatar: meAvatar }, { login: 'alice-mate', name: 'Alice Ng', email: 'alice@example.test', avatar: face('#2a9d8f') }] }));
  return { dir, env, id };
}

async function run(label, viewport, scheme, broken) {
  const L = label + (broken ? ' (broken image)' : ''), phone = viewport.width < 900;
  const st = store(broken ? 'http://127.0.0.1:9/nope.png' : face('#6c5ce7'));
  const { applyToFile: addComment } = await import(path.join(S, 'comments-store.mjs'));
  const cf = path.join(st.dir, 'reports', st.id, 'comments.json');
  addComment(cf, { op: 'add', anchor: { quote: 'ten minutes' }, text: 'Can this be faster?', author: 'you' });
  addComment(cf, { op: 'add', anchor: { quote: 'go stale' }, text: 'Seen it twice this week.', author: 'you' });
  let doc = JSON.parse(fs.readFileSync(cf, 'utf8'));
  const [t1, t2] = doc.threads.map((t) => t.id);
  doc.threads[1].messages[0].by = { name: 'Alice Ng', email: 'alice@example.test' }; // a teammate wrote thread 2
  fs.writeFileSync(cf, JSON.stringify(doc));
  addComment(cf, { op: 'reply', threadId: t1, text: 'Yes: cache the deps.', author: 'claude', agent: { name: FAKE } });
  const h = await startHub(S, st.env);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport, colorScheme: scheme, hasTouch: phone }); page.setDefaultTimeout(8000);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    page.on('dialog', (d) => { errs.push(`browser dialog: ${d.message()}`); d.dismiss().catch(() => {}); });
    await page.goto(`${h.base}r/${st.id}/`);
    if (phone) { await page.tap('#cmtBtn'); await sleep(450); } // the report alone: Comments in the top bar opens the sheet
    await page.waitForSelector('#threads .th .who');
    await page.waitForFunction(() => document.querySelector('#threads .who.you') && /tester-me/.test(document.querySelector('#threads .who.you').textContent), null, { timeout: 6000 }).catch(() => {});
    await sleep(broken ? 600 : 300);
    const cards = () => page.evaluate(() => [...document.querySelectorAll('#threads .th .msg')].map((m) => { const av = m.querySelector('.av'), im = av && av.querySelector('img'), w = m.querySelector('.who'); const cs = av && getComputedStyle(av); return { who: w ? w.textContent.trim() : '', cls: av ? av.className : '', img: !!(im && im.complete && im.naturalWidth > 0), imgEl: !!im, txt: av ? av.textContent.trim() : '', bg: cs ? cs.backgroundImage.slice(0, 40) : '', bgc: cs ? cs.backgroundColor : '', fs: cs ? cs.fontSize : '', aria: av ? av.getAttribute('aria-label') : '' }; }));
    const c = await cards();
    const mine = c.find((x) => /tester-me/.test(x.who)), mate = c.find((x) => /alice-mate/.test(x.who)), cl = c.find((x) => /claude/.test(x.cls));
    if (!broken) check(`${L}: my comment shows my GitHub avatar image and login "tester-me (you)", not "You"/"Y"`, !!mine && mine.who === 'tester-me (you)' && mine.img && !c.some((x) => x.who === 'You'), JSON.stringify(mine || c));
    else check(`${L}: my avatar image fails -> initials "TT" show, login still "tester-me (you)"`, !!mine && mine.who === 'tester-me (you)' && !mine.imgEl && mine.txt === 'TT', JSON.stringify(mine || c));
    check(`${L}: a teammate's comment shows their avatar image and login "alice-mate"`, !!mate && mate.who === 'alice-mate' && mate.img, JSON.stringify(mate || c));
    check(`${L}: Claude's reply shows the orange spark mark (no "C" letter), labelled Claude`, !!cl && cl.txt === '' && /data:image\/svg\+xml/.test(cl.bg) && cl.aria === 'Claude' && !c.some((x) => /claude/.test(x.cls) && x.txt === 'C'), JSON.stringify(cl || c));
    const tip = await page.evaluate(() => (document.querySelector('#threads .who.you') || {}).title || '');
    check(`${L}: hovering my name shows my full name and @login`, /Tess Ter · @tester-me/.test(tip), tip);
    // Claude's anchor marker in the text: the same orange spark, no letter
    if (phone) { await page.tap('#closeSheet').catch(() => {}); await sleep(300); }
    const mk = await page.evaluate(() => { const m = document.querySelector('main.doc mark.cm.cc'); if (!m) return null; const a = getComputedStyle(m, '::after'); return { content: a.content, bg: a.backgroundImage.slice(0, 40), w: a.width }; });
    check(`${L}: Claude's anchor marker in the text is the orange spark (no "C")`, !!mk && (mk.content === '""' || mk.content === "''") && /data:image\/svg\+xml/.test(mk.bg), JSON.stringify(mk));
    const svg = await page.evaluate(() => decodeURIComponent(getComputedStyle(document.documentElement).getPropertyValue('--k-claude-mark'))); // authors: the mark comes from the registry
    check(`${L}: the spark is drawn in Claude orange #D97757`, /#D97757/i.test(svg) && (svg.match(/<path/g) || []).length === 8, svg.slice(0, 60));
    await page.screenshot({ path: path.join(SHOTS, `${L.replace(/\W+/g, '-')}-text-marker.png`) });
    // a real-click reply: my face on the new message
    if (!broken) {
      if (phone) { await page.tap('#cmtBtn'); await sleep(450); }
      await page.locator(`#threads .th[data-t="${t2}"] button.rlink`).first().click();
      const ta = page.locator(`#threads .th[data-t="${t2}"] .rin textarea`).first(); await ta.fill('I will look at it today.');
      await page.locator(`#threads .th[data-t="${t2}"] .rin button.pri`).first().click();
      await page.waitForFunction(() => [...document.querySelectorAll('#threads .msg')].some((m) => /look at it today/.test(m.textContent)), null, { timeout: 6000 }).catch(() => {});
      await sleep(300);
      const r = await page.evaluate(() => { const m = [...document.querySelectorAll('#threads .msg')].find((x) => /look at it today/.test(x.textContent)); if (!m) return null; const im = m.querySelector('.av img'); return { who: m.querySelector('.who').textContent.trim(), img: !!(im && im.naturalWidth > 0) }; });
      check(`${L}: my new reply (real click) shows my avatar and "tester-me (you)"`, !!r && r.who === 'tester-me (you)' && r.img, JSON.stringify(r));
    }
    await page.locator('aside.margin, #threads').first().screenshot({ path: path.join(SHOTS, `${L.replace(/\W+/g, '-')}-cards.png`) }).catch(() => page.screenshot({ path: path.join(SHOTS, `${L.replace(/\W+/g, '-')}-cards.png`) }));
    check(`${L}: no sideways scroll, no dialogs, no page errors`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1) && !errs.length, errs.join(' | '));
  } catch (e) {
    for (const [i, pg] of (browser.contexts().flatMap((x) => x.pages())).entries()) await pg.screenshot({ path: path.join(SHOTS, `${label}-FAIL-${i}.png`) }).catch(() => {});
    throw e;
  } finally { await browser.close(); h.stop(); }
}

for (const [label, vp, scheme, broken] of [['1440-light', { width: 1440, height: 900 }, 'light'], ['2400-dark', { width: 2400, height: 1300 }, 'dark'], ['390-touch', { width: 390, height: 844 }, 'light'], ['1440-light', { width: 1440, height: 900 }, 'light', true]]) {
  try { await run(label, vp, scheme, broken); } catch (e) { check(`${label}${broken ? ' (broken image)' : ''}: run finished`, false, String(e.message).split('\n')[0]); }
}
console.log(results.join('\n'));
console.log(`shots: ${SHOTS}`);
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
