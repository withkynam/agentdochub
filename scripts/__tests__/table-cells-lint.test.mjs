import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lintReport } from '../report-lib.mjs';

const tableMsgs = (md) => lintReport(md).filter((w) => /table row has/.test(w.msg));

test('a row with fewer cells than its header warns with the line', () => {
  const md = ['# R', '', '| # | Ask | Status | Shot |', '|---|---|---|---|', '| 1 | a | done | x |', '| 2 | b · done · shot.png |', ''].join('\n');
  const w = tableMsgs(md);
  assert.equal(w.length, 1);
  assert.equal(w[0].line, 6);
  assert.match(w[0].msg, /2 cells but the header has 4/);
});

test('escaped pipes, inline code and fenced tables do not warn', () => {
  const md = ['| a | b |', '|---|---|', '| `x|y` | c \\| d |', '', '```', '| a | b |', '|---|---|', '| only |', '```', ''].join('\n');
  assert.deepEqual(tableMsgs(md), []);
});
