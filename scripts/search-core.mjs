// The ONE matcher behind both searches: "Search" inside a report (runs in the page) and "Search reports" in the hub
// sidebar (runs here, in the server). Its code lives in templates/report/search.js, part 1 (pure, no DOM): fold case
// and accents, word stems and irregular forms (send / sent), prefix, one typo on 5+ letter words, ANY typed word
// matches, ranked by distinct words matched, then the exact phrase, then closeness. This file only loads that code.
import fs from 'node:fs';
import vm from 'node:vm';

const src = fs.readFileSync(new URL('../templates/report/search.js', import.meta.url), 'utf8');
const box = {};
box.globalThis = box; // no `document` here: the file defines the matcher and stops before its page part
vm.runInNewContext(src, box, { filename: 'templates/report/search.js' });

/** {foldText, stem, lexKeys, buildIndex, search, rank, marks, excerpt, ...}: see templates/report/search.js */
export const matcher = box.ReportSearch;
