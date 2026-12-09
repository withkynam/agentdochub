// Report-kit tests leave nothing in $TMPDIR: every test file imports tmp-clean.mjs, and a real test file run in its
// own TMPDIR ends with that folder empty.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const here = path.dirname(new URL(import.meta.url).pathname);

test('tmp-clean: every test file and browser check that makes temp dirs imports tmp-clean.mjs', () => {
  const missing = fs.readdirSync(here)
    .filter((f) => /\.(test|e2e)\.mjs$/.test(f) && f !== 'tmp-clean.test.mjs')
    .filter((f) => { const s = fs.readFileSync(path.join(here, f), 'utf8'); return /mkdtemp/.test(s) && !/import '\.\/tmp-clean\.mjs'/.test(s); });
  assert.deepEqual(missing, [], 'add `import \'./tmp-clean.mjs\';` to these files');
});

test('tmp-clean: running a real test file (with two-clone git repos) leaves its TMPDIR empty', () => {
  // a private TMPDIR, so other processes' temp dirs can never be counted or touched
  const box = fs.mkdtempSync(path.join(os.tmpdir(), 'rk-tmpbox-'));
  try {
    const env = { ...process.env, TMPDIR: box, REPORT_TEAM_GH: 'off', REPORT_TEAM_AGENTS: 'off', REPORT_TEAM_SYNC: 'off', REPORT_MACHINE_ID: 'test-m' };
    delete env.REPORT_KEEP_TMP; delete env.NODE_TEST_CONTEXT;
    for (const f of ['folders.test.mjs', 'highlights.test.mjs']) {
      execFileSync(process.execPath, ['--test', path.join(here, f)], { env, stdio: 'pipe' });
      assert.deepEqual(fs.readdirSync(box), [], `${f} left temp dirs behind`);
    }
  } finally { fs.rmSync(box, { recursive: true, force: true }); }
});

test('tmp-clean: only the dirs this process made are removed (never someone else\'s)', () => {
  const box = fs.mkdtempSync(path.join(os.tmpdir(), 'rk-tmpbox-'));
  try {
    const other = path.join(box, 'other-process-dir'); fs.mkdirSync(other);
    const script = `import '${path.join(here, 'tmp-clean.mjs')}'; import fs from 'node:fs'; fs.mkdtempSync('${box}/mine-');`;
    execFileSync(process.execPath, ['--input-type=module', '-e', script], { stdio: 'pipe' });
    assert.deepEqual(fs.readdirSync(box), ['other-process-dir']);
  } finally { fs.rmSync(box, { recursive: true, force: true }); }
});
