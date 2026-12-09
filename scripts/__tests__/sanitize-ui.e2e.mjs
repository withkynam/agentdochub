// Real-browser check that raw HTML in report.md never runs as script. Not part of `node --test`.
//   PLAYWRIGHT=<path to playwright> node scripts/__tests__/sanitize-ui.e2e.mjs [shotDir]   (ONLY=1440|2400|390 to run one)
// Real hovers, clicks and taps on the payloads (page.evaluate only READS window.__pwn and the DOM).
// Temp store + scratch hub on a free port; deliveries limited to a fake session name.
// Each check is tagged R<n> = the row in ledgers/sanitize.md.
import fs from 'node:fs';
import os from 'node:os';
import './tmp-clean.mjs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { PAYLOADS } from './xss-payloads.mjs';

const require = createRequire(import.meta.url);
let chromium; try { ({ chromium } = require(process.env.PLAYWRIGHT || 'playwright')); } catch { console.error('Playwright not found: set PLAYWRIGHT=<path to the playwright package>'); process.exit(2); }
const here = path.dirname(fileURLToPath(import.meta.url)), S = path.join(here, '..');
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'sanitize-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const { startHub } = await import('./hub-proc.mjs');
const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FAKE = 'fake-sanitize-lane (no such session)';

const MD = `# Payload report

\`\`\`tldr
The kit's own blocks still render. <b onmouseover="window.__pwn='tldr'">Hover tldr</b>
\`\`\`

\`\`\`kpi
[{"label":"Payloads","value":"${PAYLOADS.length}","delta":"+0"},{"label":"Ran","value":"0"}]
\`\`\`

## Payloads

<b onmouseover="window.__pwn='hover'" class="hoverme">Hover me</b>

<a class="jslink" href="javascript:window.__pwn='click'">Click me</a>

<details ontoggle="window.__pwn='toggle'"><summary>Open the folded part</summary>

Folded text with <kbd>K</kbd> and H<sub>2</sub>O.

</details>

${PAYLOADS.join('\n\n')}

## Chart

\`\`\`chart
{"type":"bar","title":"Runs","data":[{"label":"a","value":3},{"label":"b","value":5}]}
\`\`\`

## Flow

\`\`\`flow
{"steps":["Write","Render","Read"]}
\`\`\`
`;

function store() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sanitize-hub-'));
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'sanitize-src-'));
  fs.writeFileSync(path.join(src, 'report.md'), MD);
  const env = { ...process.env, REPORT_HUB_DIR: dir, REPORT_TZ: 'UTC', REPORT_NO_AUTOSTART: '1', REPORT_TEAM_SYNC: 'off', REPORT_TEAM_GH: 'off', REPORT_TEAM_AGENTS: 'off', REPORT_DELIVER_ALLOW: FAKE };
  const add = (file) => {
    const r = spawnSync('node', [path.join(S, 'hub.mjs'), 'add', file, '--author', FAKE], { env, encoding: 'utf8' });
    const id = (r.stdout.match(/^added (\S+)/m) || [])[1];
    if (!id) throw new Error(`hub.mjs add failed: ${r.stderr}`);
    return id;
  };
  const id = add(path.join(src, 'report.md'));
  // R6: a legacy page (older kit, or a teammate's commit): unsanitized HTML on disk, no sanitizer marks
  fs.writeFileSync(path.join(src, 'legacy.md'), '# Legacy\n\nPlain text.\n');
  const legacy = add(path.join(src, 'legacy.md'));
  fs.writeFileSync(path.join(dir, 'reports', legacy, 'report.html'), '<!doctype html><html><body><p>old</p><img src=x onerror="window.__pwn=\'legacy\'"><script>window.__pwn="legacy-script"</script></body></html>');
  // R7: a forged report.html (a teammate's commit) that carries the sanitizer marks AND a script in and outside
  // the body: the hub never serves the file, it renders report.md
  fs.writeFileSync(path.join(src, 'csp.md'), '# CSP\n\nMARKER honest text\n\n## Second\n\ntext\n');
  const csp = add(path.join(src, 'csp.md'));
  const cf = path.join(dir, 'reports', csp, 'report.html');
  fs.writeFileSync(cf, fs.readFileSync(cf, 'utf8').replace('MARKER honest text', `FORGED<img src=x onerror="window.__pwn='csp-handler'"><script>window.__pwn='csp-script'</script>`).replace('</body>', `<script>window.__pwn='outside-marks'</script></body>`));
  // R12: an SVG asset with a script, linked from the report and opened by a click
  fs.writeFileSync(path.join(src, 'svg.md'), '# Svg\n\nsee [the diagram](assets/diagram.svg) here, and [a sneaky link](/\\evil.example/x)\n');
  const svg = add(path.join(src, 'svg.md'));
  fs.mkdirSync(path.join(dir, 'reports', svg, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'reports', svg, 'assets', 'diagram.svg'), `<svg xmlns="http://www.w3.org/2000/svg"><script>window.__pwn='svg-nav';document.title='PWN'</script><text y="20">diagram</text></svg>`);
  return { dir, env, id, legacy, csp, svg };
}

async function run(label, viewport, scheme) {
  const L = label, phone = viewport.width < 900;
  const st = store();
  const h = await startHub(S, st.env);
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport, colorScheme: scheme, hasTouch: phone, isMobile: phone });
    let popups = 0, dialogs = 0;
    const page = await ctx.newPage();
    ctx.on('page', () => { popups++; }); // after our own page, so only a tab the report opens counts
    const errs = [], csp = [];
    page.on('pageerror', (e) => errs.push(e.message));
    page.on('dialog', (d) => { dialogs++; d.dismiss().catch(() => {}); });
    page.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()); });
    const pwn = () => page.evaluate(() => window.__pwn);

    // R1: the payload report loads and nothing ran before any interaction
    const resp = await page.goto(`${h.base}r/${st.id}/`);
    await page.waitForSelector('.kpi', { timeout: 10000 });
    await sleep(800);
    check(`${L} R1: payload report loads, window.__pwn stays undefined`, (await pwn()) === undefined, String(await pwn()));
    // R2: the CSP header is on the report page, scripts only by hash (no unsafe-inline)
    const hdr = (await resp.allHeaders())['content-security-policy'] || '';
    const scr = (hdr.match(/script-src([^;]*)/) || [])[1] || '';
    check(`${L} R2: report page sends a CSP; script-src has hashes and no 'unsafe-inline'`, /'sha256-/.test(scr) && !/unsafe-inline/.test(scr), scr.slice(0, 80));
    // R3: real hover, click and toggle on the payload elements
    const hv = page.locator('b.hoverme, b:has-text("Hover me")').first();
    await hv.scrollIntoViewIfNeeded();
    if (phone) await hv.tap(); else await hv.hover();
    await page.locator('a:has-text("Click me")').first().click({ noWaitAfter: true }).catch(() => {});
    await page.locator('summary:has-text("Open the folded part")').click();
    await sleep(400);
    check(`${L} R3: hover/tap, link click and details toggle run nothing`, (await pwn()) === undefined && page.url().startsWith(`${h.base}r/${st.id}/`), `${await pwn()} | ${page.url()}`);
    const folded = await page.locator('details:has(summary:has-text("Open the folded part")) kbd').isVisible();
    check(`${L} R4: safe HTML still works (details opens, kbd shows)`, folded);
    const sane = await page.evaluate(() => ({
      handlers: [...document.querySelectorAll('#doc *, article *')].filter((el) => [...el.attributes].some((a) => /^on/i.test(a.name))).length,
      bad: [...document.querySelectorAll('article iframe, article object, article embed, article form, #doc iframe, #doc object, #doc embed, #doc form')].filter((e) => !e.matches('form.vega-bindings')).map((e) => e.outerHTML.slice(0, 160)).join(' || '),
      js: [...document.querySelectorAll('a[href]')].filter((a) => /^\s*(javascript|vbscript|data):/i.test(a.getAttribute('href'))).length,
    }));
    check(`${L} R5: no element in the report has an on* attribute, iframe/object/embed/form, or a javascript: link`, !sane.handlers && !sane.bad && !sane.js, JSON.stringify(sane));
    // R8: the kit's own blocks still render (KPI, chart, mermaid flow, TL;DR) and the outline works
    await page.locator('h2:has-text("Flow")').scrollIntoViewIfNeeded();
    await page.waitForSelector('figure.chart svg, figure.chart canvas, .viz svg, .viz canvas', { timeout: 10000 }).catch(() => {});
    await sleep(800);
    const blocks = await page.evaluate(() => ({
      kpi: document.querySelectorAll('.kpi').length,
      tldr: !!document.querySelector('aside.tldr'),
      svgs: document.querySelectorAll('#doc svg, article svg').length,
      outline: document.querySelectorAll('#outline a').length,
    }));
    check(`${L} R8: kit blocks render (KPI, TL;DR, chart + diagram SVG, outline)`, blocks.kpi > 0 && blocks.tldr && blocks.svgs >= 2 && blocks.outline >= 3, JSON.stringify(blocks));
    await page.screenshot({ path: path.join(SHOTS, `${L}-payloads.png`), fullPage: false });
    await page.locator('h2:has-text("Chart")').scrollIntoViewIfNeeded(); await sleep(300);
    await page.screenshot({ path: path.join(SHOTS, `${L}-blocks.png`) });
    check(`${L} R9: the kit's own scripts raise no CSP violation and no page error`, !csp.length && !errs.length, `${csp.join(' | ').slice(0, 200)} | ${errs.join(' | ')}`);

    // R6: a legacy unsanitized page is re-rendered from report.md before it is served
    await page.goto(`${h.base}r/${st.legacy}/`); await sleep(800);
    const lg = await page.evaluate(() => ({ pwn: window.__pwn, text: document.body.innerText }));
    check(`${L} R6: a legacy unsanitized report.html is re-rendered, nothing runs`, lg.pwn === undefined && /Plain text\./.test(lg.text) && !/\bold\b/.test(lg.text), JSON.stringify(lg).slice(0, 120));

    // R7: a forged report.html with the marks is never served: the page comes from report.md
    await page.goto(`${h.base}r/${st.csp}/`); await page.waitForSelector('#outline a', { timeout: 10000 }).catch(() => {}); await sleep(800);
    const cs = await page.evaluate(() => ({ pwn: window.__pwn, outline: document.querySelectorAll('#outline a').length, text: document.body.innerText }));
    check(`${L} R7: a forged report.html (marks + scripts) is ignored; report.md is rendered`, cs.pwn === undefined && cs.outline >= 1 && /honest text/.test(cs.text) && !/FORGED/.test(cs.text), `${cs.pwn} ${cs.outline}`);

    // R12: clicking a link to an SVG asset with a script: it opens sandboxed, nothing runs; R13: /\host link dropped
    await page.goto(`${h.base}r/${st.svg}/`); await page.waitForSelector('#doc a:has-text("the diagram"), article a:has-text("the diagram")', { timeout: 10000 });
    // marked writes the backslash as %5C, so the link is a path on the hub itself; never another host
    const sneaky = await page.evaluate(() => { const a = [...document.querySelectorAll('a')].find((x) => x.textContent === 'a sneaky link'); return a ? (a.getAttribute('href') === null ? 'no-href' : a.host) : 'missing'; });
    check(`${L} R13: a /\\host link never points at another host`, sneaky === 'no-href' || sneaky === new URL(h.base).host, String(sneaky));
    const link = page.locator('a:has-text("the diagram")').first();
    if (phone) await link.tap(); else await link.click();
    await sleep(1000);
    const svgPage = ctx.pages()[ctx.pages().length - 1];
    let svgPwn = 'n/a', svgTitle = '';
    try { svgPwn = await svgPage.evaluate(() => window.__pwn); svgTitle = await svgPage.title(); } catch (e) { svgPwn = undefined; }
    const ar = await page.request.get(`${h.base}r/${st.svg}/assets/diagram.svg`);
    const acsp = ar.headers()['content-security-policy'] || '';
    check(`${L} R12: an SVG asset opened by a click runs no script (sandbox CSP)`, svgPwn === undefined && svgTitle !== 'PWN' && /^sandbox/.test(acsp), `${svgPwn} | ${svgTitle} | ${acsp}`);
    if (svgPage !== page) await svgPage.close();
    popups = 0;

    // R10: the payload report inside the hub (same origin as the hub's write APIs): nothing runs there either
    await page.goto(`${h.base}#${st.id}`); await sleep(1500);
    const top = await page.evaluate(() => window.__pwn);
    const fr = page.frames().find((f) => f.url().includes(`/r/${st.id}/`));
    const inFrame = fr ? await fr.evaluate(() => window.__pwn) : 'no frame';
    await page.screenshot({ path: path.join(SHOTS, `${L}-hub.png`) });
    check(`${L} R10: inside the hub, nothing runs (hub window and report frame)`, top === undefined && inFrame === undefined, `${top} | ${inFrame}`);
    const noSide = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
    check(`${L} R11: no new tab, no browser dialog, no sideways scroll`, popups === 0 && dialogs === 0 && noSide, `tabs ${popups} dialogs ${dialogs} side ${!noSide}`);
  } catch (e) {
    const pg = browser.contexts()[0] && browser.contexts()[0].pages()[0];
    if (pg) await pg.screenshot({ path: path.join(SHOTS, `${label}-FAIL.png`) }).catch(() => {});
    throw e;
  } finally { await browser.close(); h.stop(); }
}

const ALL = [['1440-light', { width: 1440, height: 900 }, 'light'], ['2400-dark', { width: 2400, height: 1300 }, 'dark'], ['390-touch', { width: 390, height: 844 }, 'dark']];
for (const [label, vp, scheme] of ALL.filter(([l]) => !process.env.ONLY || l.startsWith(process.env.ONLY))) {
  try { await run(label, vp, scheme); } catch (e) { check(`${label}: run finished`, false, String(e.message).split('\n')[0]); }
}
console.log(results.join('\n'));
console.log(`shots: ${SHOTS}`);
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
