# Report standard

Commands below run from this skill folder (`scripts/...`). Settings: `scripts/config.mjs`.

How to write a long report (catch-up, situation review, program status) so it is quick to read and easy to
comment on. Write it once as Markdown, render it to HTML, let the user comment, answer the comments.

## Who decides the layout

The user never chooses elements or layout. The agent decides which blocks to use and how to organise the
text, then hands over a finished report. Use the decision table in `report-blocks.md` (cheat sheet with a
copyable example for every block). Always: TL;DR, then KPI tiles, then one visual per section, detail folded.

## 0. Hard limits (checked by the lint)

Outside `<details>`:

| Limit | Max |
|---|---|
| Sentence | 15 words (lint warns over 20) |
| Paragraph | 40 words |
| Bullet | one line (lint warns over 25 words) |
| TL;DR | 5 bullets |
| Section opening | 1-line takeaway, then a tile, chart, diagram or short table |
| First use of a technical name | explain it in 6 words or fewer |
| Image alone on its line (full width) | wide screenshots only: the lint warns on a tall (over 1.25× its width) or narrow (under 480 px) one |
| Images in a row outside a gallery | 3 (lint warns at 4: use ` ```images gallery ` or ` ```images collapsed `) |

`render-report.mjs` prints `lint <file>:<line>: ...` for each break. Fix them all before you share the page.
Long detail is allowed only inside `<details>`.

## 1. Writing rules

1. **Answer first.** Start with a ```tldr block of 5 lines or fewer: what happened, what is open, what the
   reader must decide.
2. **Numbers up top.** Then a ```kpi block with 3 to 6 tiles.
3. **Every section has the same shape:** one or two takeaway sentences, then a chart, diagram or short table,
   then the detail folded inside `<details>`.
4. **Background before detail.** Say why a thing exists before what it did.
5. **Plain English.** Short sentences (15 words or fewer). Common words. No jargon and no fancy words ("use", not "leverage").
6. **Keep technical names, explain them once.** Keep every sha, script, branch and tool name, but the first
   time, add 6 plain words or fewer: "merge queue = the gate before main". A short
   "Words used here" list near the top works well.
7. **Cut hard.** If a line does not help the reader decide or understand, delete it or fold it.
8. **Fixed status words:** `ok`, `watch`, `bad`, `info`, `done`, `open`, `blocked`. A table cell with only
   one of these words, or inline `[[word]]`, becomes a coloured badge. Do not invent other status words.
9. **Times use one time zone** (the hub's setting; default the system zone), written like `12-07 17:40 UTC`.
10. **Tables: 7 columns at most.** Over 10 rows get a filter box on their own; over about 15 rows go inside
    `<details>`.
11. **Stable heading ids.** Headings get ids from their text. If a heading may be renamed, pin it:
    `## Gaps {#gaps}`. Comments anchor to these ids.
12. **Action titles.** Every chart or diagram `title` states the takeaway, as a sentence with the number:
    "Errors fell 40% after the fix", not "Errors by week". The reader should get the point without
    reading the axes. Same for the section's first line.

## 2. Blocks

Fenced blocks with these names are drawn as pictures. Bad JSON shows a red box instead of breaking the page.

More charts and diagrams (sankey, quadrant, gantt, sequence, mindmap, radar, pie, journey, waterfall, heatmap,
bullet, slope, dumbbell, scatter, multiples, combo, scorecard): see `report-blocks.md` for when to use each.

````markdown
```tldr
- Short line one.
```

```kpi
[{"label":"Commits","value":368,"status":"info","note":"5 days"}]
```

```chart
{"type":"hbar","title":"Commits per group","data":[{"label":"Queue","value":18,"status":"ok"}]}
```

```flow
{"title":"Path of one change","steps":["Branch",{"label":"Queue","note":"merge-queue.mjs","status":"info"},"Main"]}
```

```timeline
{"title":"Incidents","events":[{"date":"12-06 21:23","label":"Wrong env id","status":"bad"}]}
```
````

| Block | Shape | Notes |
|---|---|---|
| `kpi` | `[{label, value, status?, note?}]` | status colours the tile's top edge |
| `chart` | `{type, title?, data}` | `bar` (columns), `hbar` (rows, best for long labels), `donut` (parts of a whole), `stacked` (`data:[{label, parts:[{label,value,status?}]}]`) |
| `flow` | `{title?, steps:[string or {label, note?, status?}]}` | boxes and arrows, 4 per row (2 on a phone) |
| `timeline` | `{title?, events:[{date, label, status?}]}` | dots coloured by status |
| `tldr` | Markdown | the answer box |
| `chart` `line` | `{type:"line", labels:[...], series:[{name, values:[...], status?}]}` | trends over time, several series |
| kpi `trend` | `"trend":[3,5,8]` on a kpi item | sparkline inside the tile |
| `progress` | `{title?, items:[{label, done, total, status?}]}` | bars with `3 / 4 75%` |
| `compare` | `{title?, before?, after?, rows:[{label, before, after, better:"up"\|"down", unit?}]}` | before/after with coloured change arrows |
| `checklist` | `{id?, title?, items:[text \| {id?, text, done?}]}` | clickable in the hub; ticks saved op-based to `checklist.json` + `checklist.log.jsonl` |
| `graph` | `{title?, nodes:[{id, label?, status?}], edges:[[from,to] \| {from,to,label?}]}` | auto laid out left to right (dependencies, ownership) |
| image | `![alt](shot.png)` | `hub.mjs add` copies local images into `reports/<id>/assets/`. Alone on its line: full width. In a table cell, list item or sentence: small preview (96 px). A link `[text](shot.png)` opens the viewer |
| `images pair` | 2 Markdown images inside the fence | side by side, label above each (before → after, reference → built); stacks on a phone |
| `images gallery` | Markdown images inside the fence | a wrapping row of thumbnails; use for 3+ shots and for phone screenshots |
| `images collapsed` | Markdown images inside; a title after the word | an "N images ▸" strip, closed until opened; for proof most readers skip |
| video / GIF | `![caption](clip.mp4)` | copied like images; inline player (controls, no autoplay, poster), caption under it, full-screen viewer |
| `decision` | `{id?, question, options:[text \| {id?, label, note?}], recommended, why}` | user clicks a choice; saved to `decisions.json` (+ log); `decisions.mjs list <id>` |
| `glossary` | `{"term":"meaning (1-6 words)"}` | later uses get a dotted underline + tooltip |
| callouts | `> [!needs-you] text` (also `warning`, `done`, `tip`) | coloured boxes |

Automatic: copy button on every code block; `path/in/repo` in backticks (when the file exists) links to
VS Code; a stamp line under the title (author from `--author` or the session name, local time, "follows");
a "Since last report" box (new sections, done todos, decisions, changed KPIs) when added with `--after`.
Strict check: a malformed block stops `hub.mjs add` and `render-report.mjs` with a "fix it like" example.

Data items take an optional `status` from the fixed list; without it charts use calm default colours.
`<details><summary>…</summary>` passes through: leave a blank line after `<summary>` so Markdown inside works.
Optional front matter `---\ntitle: …\ndate: …\n---` overrides the first `# heading` and the render time.

## 3. Workflow

1. Write `<name>.md` in the task folder.
2. Render: `node scripts/render-report.mjs <name>.md` (writes `<name>.html`).
3. Serve: `node scripts/serve-report.mjs <name>.html` and give the user
   `http://127.0.0.1:4790/` (localhost only). Opened as a plain file, the page works but says "Open with
   serve-report to comment".
4. The user selects text, presses Comment, writes. Threads save to `<name>.comments.json` next to the page.
5. Read them: `node scripts/comments.mjs list <name>.comments.json`
   (prints each open thread with its quote and messages; `--all` includes resolved).
6. Answer: `comments.mjs reply <file> <threadId> "text"` (author `claude`) and, when done,
   `comments.mjs resolve <file> <threadId>`. The open page picks up replies within about 8 seconds.
   The reply records which session wrote it and the card shows "Claude · <session name>". The name comes from
   `--agent-session "<name>"`, else `REPORT_AGENT_SESSION` / `CLAUDE_SESSION_NAME`, else Claude Code's own
   session file (`~/.claude/sessions/<pid>.json`), else the report's Agent Session (`scripts/reply-session.mjs`).
7. Fix the report, re-render. Comments stay: each anchor is `{headingId, quote, prefix, suffix}` and is found
   again by its quote and the text around it. A comment whose text was deleted shows as "text not found".

Safety: the page sends one action at a time (add, reply, edit, resolve, reopen, delete, restore), never a
whole file, so two tabs cannot wipe each other. Every action is appended first to `<name>.comments.log.jsonl`
(history, never rewritten). Delete is soft (`status: "deleted"` or `deleted` on a message, hidden in the page);
only `comments.mjs purge <file>` removes deleted items.

Comment file shape: `{threads:[{id, anchor, status:"open"|"resolved", messages:[{id, author, text, at}]}]}`.

## 3b. The report hub (default home for every report)

One place for all reports, shared by every agent session and checkout (outside git).

| Thing | Where |
|---|---|
| Store | `~/agent-reports/` by default (settings: `scripts/config.mjs`; env `REPORT_HUB_DIR`, `REPORT_HUB_PORT`, `REPORT_TZ`, `REPORT_AUTHOR`, or a `report-kit.config.json` next to SKILL.md) |
| Tabs, folders, order | `hub.json`; every change also appended to `hub.log.jsonl` |
| One report | `reports/<id>/report.md, report.html, comments.json, comments.log.jsonl, highlights.json, meta.json` |
| Page | `serve-report.mjs --hub`, port 4790; link to one report: `http://127.0.0.1:4790/#<id>` |

1. Write `report.md`. Run `hub.mjs add report.md --folder "<Area>"`. The tab appears in the open hub within 2 s.
2. A follow-up: `hub.mjs add next.md --after <id>`. It sits right after the source, in its folder.
3. Edit and re-render: `hub.mjs update <id> [new.md]`. Comments stay.
   Keep it current: `hub.mjs mine` lists the reports your session owns with their age. Update yours after each
   milestone, when a blocker appears or clears, before you go idle, and at least every 30 minutes while you
   work. Start the TL;DR with `Updated HH:MM <time zone>. <state>`. The inbox hook reminds you once when it is
   older than 30 minutes (`REPORT_NUDGE_MIN`).
4. Hand a report to another agent: "Copy reference" (or `hub.mjs ref <id>`), paste it into the message.
5. Sidebar (like Arc): tinted panel, folder icons, a coloured letter or emoji per tab (`hub.mjs add --icon 📊`,
   `hub.mjs icon <id> 📊`), pink dot = new tab you have not opened, the tray icon archives. folders fold; drag tabs to reorder or into a folder; right-click or ⋯ for copy
   reference, rename, pin, move, archive, delete. "Archived" sits at the bottom. Pin the sidebar open or let it
   auto-hide (it shows when the mouse touches the left edge); toggle with ⇤ or Ctrl/⌘ + \. Phone: ☰ drawer.
6. Nothing is lost: archive and delete are soft. `hub.mjs restore <id>` brings a report back. Only
   `hub.mjs purge` drops deleted entries from `hub.json`, and the files stay on disk.
7. Search box at the top of the sidebar (key `/`) searches titles and text of every report.
8. Auto-start at login: `node scripts/hub-autostart.mjs install [--repo <checkout>]` (`status`, `uninstall`); macOS only; log in `~/Library/Logs/`.
9. Each report keeps its own comments. "read my comments" = `hub.mjs list`, then `comments.mjs list` per report.

**@claude and Send comments to agent** go straight into the owner session through its local socket when it runs, and
are always logged in the inbox as the fallback (queued for the hook when the owner is stopped). The thread shows
"Claude is replying…" or the "not running / queued" notice; details in SKILL.md "Owner session, Send comments to agent and @claude".
`window.__focusThread(id)` scrolls to a thread's anchor (centred), opens its card, sets the counter and flashes it.

## 3c. Highlights

Readers mark text or an element detail in one of 5 colours: yellow, green, blue, pink, purple.

| Thing | Where |
|---|---|
| Data | `highlights.json` next to `comments.json` (single file: `<name>.highlights.json`): `{highlights:[{id, anchor, color, context?, threadId?, at, deleted?}]}`; `anchor` is the comment anchor |
| Log | `highlights.log.jsonl`, one line per op, never rewritten |
| Page API | `GET /r/<id>/highlights`; `POST` one op: `add {anchor, color, context?}`, `recolor {id, color}`, `note {id, text}`, `remove {id}`, `restore {id}`. Whole files are refused |
| Read them | `node scripts/highlights.mjs list <highlights.json> [--color pink] [--all]` (report order, by section) |

- A highlight is only a coloured mark. A comment on highlighted text is a normal comment thread (the popover's
  Comment opens the usual composer on the same anchor); the Highlights view shows only those threads.
- **Top bar: "Decisions n" and "Highlights n"** sit in the middle of the top bar (the hub bar, or the report's own bar
  when it is opened alone). Either opens a list view in place of the report: rows in report order, a stepper
  (↑/↓ too), filter chips (colours, or All / Needs you / Answered), a click or Enter jumps to the item. The same
  button again, Esc or "Back to report" returns to the place you left. "Decisions n" counts the decisions that
  still need you. You can comment from inside a list: select words in a row, press Comment. The comments column
  shows comments only; in a list view it shows the comments on that list's items.
- **"Send comments to agent" is a split button: [Send comments to agent | ⧉ | ➤].** The button opens the review
  panel: the open comments with a tick each (all on), a box "Extra instructions for the agent" (a draft kept per
  report in the browser), the target agent session, and Send (Cmd/Ctrl+Enter; Esc closes). ⧉ copies the comment
  reference. ➤ ("Send all now") sends every open comment at once, with no panel. The server route is
  `POST /r/<id>/send` with an optional body `{threads:[ids], instructions:"…"}`; `sendPayload()` in
  `scripts/agent-link.mjs` builds the message. The instructions arrive before the comments, between `<<<` and
  `>>>`, under the line "Extra instructions from your user (they wrote this themselves in the hub; follow it):".
- Legacy: the old `note` op still replays. A stored `note` text that is not yet a thread becomes one, once, the next
  time the page reads comments or highlights (logged as `migrate-note`).
- Remove is soft: `highlights.mjs restore <file> <id>` brings it back.
- The copied reference (`hub.mjs ref`, "Send comments to agent") lists up to 10 highlights after the comments.

## 4. Comments page keys

- Select text, press **Comment**.
- Header **↑ / ↓** and `2 / 5`: step through comments in page order. Keys `j` / `k` or Alt+↓ / Alt+↑.
  Resolved ones count only when "Show resolved" is on.
- ✓ resolves a thread, ↺ reopens it. Edit and Delete are under ⋯ on each message.
- **Resize the comments column:** drag its left edge (a handle shows on hover). 300 px to 55% of the window; the
  report keeps at least 360 px. Remembered per browser; double-click the edge (or Enter on it) resets; ← / → on the
  focused edge move it 16 px. An expanded thread fills the same column and keeps its own remembered width.
  Code: `templates/report/column.js` + `column.css` (one CSS variable, `--cmw`, read by every desktop grid rule).

## 4b. Author colours, and adding an agent

One registry decides every "who wrote it" colour on the report page and in the hub: `templates/report/authors.js`.

| Kind | Colour | Used for |
|---|---|---|
| `you` | purple (the accent) | your comment threads |
| `teammate` | green, pink or blue, fixed per person | a teammate's threads |
| `claude` | orange `#D97757`, spark mark | Claude's replies, update notes and threads |
| `codex` | teal, "Cx" mark | replies written by Codex |
| `decision` | yellow | decision cards, Decisions rows, Inbox decisions |

**Adding an agent = ONE entry** in `KINDS`. Nothing else changes: no CSS, no other JS.

```js
gemini:{label:'Gemini',agent:true,color:'#4285F4',mark:{text:'G'}},
```

- `color`: a literal `#RRGGBB` (the mark is drawn in it). `bg` (the soft tint) defaults to the colour at 22 %.
- `mark`: 1-2 letters (`{text:'G'}`) or SVG shapes on a 24 x 24 box (`{svg:'<path d="…"/>'}`).
- `dark: {color, bg}`: only when dark mode needs another shade.
- The agent signs its replies with its name: `REPORT_AGENT_APP=gemini node scripts/comments.mjs reply <file> <id> "…"`.
  That is stored as `agent.app` on the message. A name the registry does not know is drawn as Claude.

**How the page uses it.** `__authors.stamp(el, thing)` sets `data-kind` (who started the thread, or who wrote the
message) and `data-ak` (the last agent that wrote in it). CSS reads `--k` (colour), `--kbg` (tint), `--kmark` (mark)
and `--ak…` for the agent; all the rules are in `templates/report/authors.css`. A card's side bar and quote bar are
the thread's colour; the unread dot is the colour of the agent that replied.

**For other code** (`window.Authors`, same object as `__authors`): `kindOf(thing)`, `meta(kindOrThing)` ->
`{kind, label, agent, color, bg, mark, avatar()}`, `kinds()`, `label(thing)`, `stamp(el, thing)`.

**Rules (checked by `scripts/__tests__/authors.test.mjs`):** no author colour literal outside the registry; no page
code names a kind; never add a per-author class or override. Need a new coloured spot? Stamp it and read `--k`.

## 5. Requirements checklist (from the user; keep all of these)

**Workflow**
- [ ] Write the report once, as Markdown with small JSON blocks. Add it with `hub.mjs add` (it renders). Never hand-write HTML.
- [ ] Lint clean (no `lint` lines from the render).
- [ ] Look at the page after every add or update (open it, or take a screenshot and open that). Check each image's size and layout: wide shots alone, pairs for before → after, galleries for many, small previews in tables.
- [ ] One hub for all reports (`serve-report.mjs --hub`); give the user `http://127.0.0.1:4790/#<id>`.
- [ ] Hub: folders, drag to reorder, pin, archive, soft delete, Copy reference, auto-hide sidebar, live new tabs.
- [ ] "read my comments" / "check the report" means: `comments.mjs list`, reply in the page, fix, re-render, resolve.

**Layout**
- [ ] Left outline of all headings: click to jump, scroll-spy highlight, collapsible; phone gets an Outline drawer.
- [ ] Title, date, TL;DR box (5 bullets max), KPI tiles.
- [ ] Charts (`bar`, `hbar`, `stacked`, `donut`) and diagrams (`flow`, `timeline`) instead of walls of text.
- [ ] Fixed status badges; long tables sortable, filterable, sticky header, folded in `<details>`.
- [ ] Light and dark mode; readable at 390 px phone width and 1440 px desktop.

**Language**
- [ ] Simple plain English. Sentences of 15 words or fewer. Bullets one line.
- [ ] Each section: 1-line takeaway, then a tile, chart, diagram or short table, then folded detail.
- [ ] Background context before details.
- [ ] Keep every technical name (sha, script, branch, queue); explain each in 6 words or fewer on first use.
- [ ] Times in the hub's time zone (`12-07 17:40 UTC`).

**Comments**
- [ ] Google-Docs style: select text, Comment, highlight on the text, cards beside it (phone: bottom sheet).
- [ ] Reply, edit, delete (soft), resolve/reopen, "Resolved" toggle, open count in the header.
- [ ] ↑/↓ buttons with position (`2 / 5`), keys j/k and Alt+↑/↓. Never greyed at the ends: they wrap around (last → first, first → last), in every stepper (comments, Highlights, Decisions, hub Inbox).
- [ ] Commenting never moves the page.
- [ ] Never lose a comment: one action per request, append-only log, soft delete, purge only by CLI.
- [ ] Anchors survive re-rendering (quote + context + heading id).

## Inbox (was "Needs you") (hub list of what waits on the user)

`scripts/needs-you.mjs` builds one list across every live (not archived, not deleted) report, newest first.
Each item: `{kind, report, title, owner, text (one line), at (ISO), target:{type, id}}`.

| kind | shows when | drops off when |
|---|---|---|
| `reply` | an open thread's newest message is from `claude` | the user reads it (`reads.json` count >= claude messages), or the thread is resolved |
| `decision` | a `decision` card has no choice and no action in `decisions.json` | any decide action (approve, pick, edit, ignore) |
| `new-report` | the report was never opened | hub op `{op:'opened', id}`, or the id is in the page's `seen` list |
| `callout` | a `> [!needs-you] ...` callout | hub op `{op:'handled', id, key}` (key = `target.id`), or a resolved comment thread whose quote is inside the callout text |

Hub server: `GET /needs-you[?seen=id1,id2]` returns `{count, items}`. `POST /needs-you` takes one op:
`{op:'opened', id}`, `{op:'handled', id, key}`, `{op:'unhandled', id, key}` (hub ops, logged in `hub.log.jsonl`) or
`{op:'read', id, threadId}` (writes `<report>/reads.json`, logged in `reads.log.jsonl`); it answers with the new list.
Live events: `{type:'needs-you'}` after any hub, report, comments, decisions or reads change; refetch the list then.
Agents: `node scripts/needs-you.mjs list [--json]` answers "what is the user waiting on?".
