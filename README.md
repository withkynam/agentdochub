# agentdochub

Formerly vc-review-situation; the old URL redirects.

**A home for your coding agent's reports.** One local hub holds every report your agent writes, in tabs and
folders like Arc. Select any text to leave a Google-Docs-style comment, then tell your agent "read my
comments": it reads them, replies and fixes the report. Agents write plain Markdown; the kit turns it into a
calm page with KPI tiles, Vega-Lite charts and Mermaid diagrams, light and dark. Everything stays private on
your machine, and it needs nothing but Node.

![The report hub showing a demo report](docs/screenshot.png)

## Install (Claude Code)

1. **Copy the skill** into your skills folder (all projects or one project):
   ```bash
   git clone https://github.com/withkynam/agentdochub ~/.claude/skills/agentdochub
   # or: git clone https://github.com/withkynam/agentdochub .claude/skills/agentdochub
   ```
2. **Run the hub** (Node 18+):
   ```bash
   node ~/.claude/skills/agentdochub/scripts/serve-report.mjs --hub   # http://127.0.0.1:4790/
   ```
   On macOS you can start it at login: `node scripts/hub-autostart.mjs install`.
3. **Ask your agent for a report**: "write a report on what changed this week". It writes Markdown, adds it
   to the hub and gives you the link.

Try the demo: `node scripts/hub.mjs add examples/demo-report.md --folder Demo`.

## What you get

- **Live hub.** Pages update on their own when your agent edits a report, replies to a comment or adds a tab.
  A small toast says what changed ("Agent updated this report", "New reply on comment 3", "New tab: …").
  Your scroll position, open sections, selection and any comment you are typing are kept. Template changes
  hot-reload too. Server-sent events, with a 2-second poll as fallback.
- **Rename and icons like Arc.** Click a tab's icon for an emoji or coloured-letter picker; double-click a name
  to rename it (Enter saves, Esc cancels). The new name shows in the sidebar, header, report title, browser tab
  and copied reference; the report's Markdown is never rewritten.
- **Outline that stays out of the way.** With the tab sidebar pinned, the outline slides in when you hover the
  left edge; with the sidebar on auto-hide, the outline is a pinned column.
- **Tabs and folders like Arc.** Drag tabs between tabs, into folders or out to the top level; drag folders
  to reorder them; works with a mouse and with a long press on a phone. Pin tabs to a Pinned section at the top.
  Archived tabs and folders sit in a folded section at the bottom with Restore and Delete. A dot marks tabs
  with changes you have not seen. Every change is a logged operation; nothing is lost.
- **Comments like Google Docs, down to the detail.** Select any text and press Comment: a sentence, a table
  cell, a KPI label, a checklist item, a decision option, or the words inside a diagram box or a chart label.
  The exact element is highlighted and stays highlighted after re-renders. Hover a chart, diagram or image to
  comment on the whole block. Reply, edit, resolve, reopen, step through with ↑/↓ (j/k).
- **Your agent answers in the page.** Each report has an agent session; the header shows whether it is
  working, waiting for you, idle or stopped. Press **Send comments to agent**, or type **@claude** in a comment, and the
  agent session gets a compact reference and replies right there ("Claude replied" toast). One-time setup:
  `node scripts/inbox-hook.mjs install` prints the Claude Code hook entries to add.
- **Reports that do not go stale.** `node scripts/hub.mjs mine` lists the reports the current session owns and
  how long ago each was updated. When a session's newest report is older than 30 minutes, the same inbox hook
  adds one reminder line with the exact update command (`hub.mjs update <id> <file.md>`): at most once per
  30 minutes per report, never to a subagent, never blocking, local files only. Set `REPORT_NUDGE_MIN` to
  change the limit (`off` stops it). The hook's shell gate uses builtins only, so it costs well under a
  millisecond per tool call; if you installed the hook before this, run `inbox-hook.mjs install` once more.
- **Decisions you can act on.** Approve the recommendation, pick another option, write your own answer, or
  ignore. `n` jumps to the next decision that still needs you; the header counts them.
- **Read fast.** Every thread is fully expanded. Filter chips (Open · Unread · Resolved · All) pick what you
  see, and ↑/↓ (j/k) step through that filter; threads with an unread agent reply are marked. Comments are grouped by section. Click one bar, point or diagram box to comment on
  just that item. Each outline row shows its words and comment count ("1.9k words · 💬 6"; click the count to
  jump to those comments), a reading progress bar, focus mode (`f` or the Focus button),
  and Save as PDF (comments optional).
- **Fast.** Recent tabs stay loaded and the next ones preload, so switching is instant; chart libraries load
  only for reports that use them. `node scripts/perf-check.mjs <hub url>` checks every interaction against a
  budget in a real browser; `scripts/__tests__/perf.test.mjs` guards the server side.
- **Charts and diagrams from plain JSON blocks**, drawn with Vega-Lite and Mermaid, light and dark.
- **One search box** across every report (`/` in the hub sidebar).
- **Search that works from memory** (both searches share one matcher, `scripts/search-core.mjs`). Type the words
  you remember: any of them matches. Results holding the most words come first ("2/2 words", then "1/2 words"),
  then the exact phrase, then words close together. Word forms and irregular forms count (send, sending, sent), so
  does a word you are still typing, and one typo on words of 5+ letters. Every matched word is marked.
- **Search inside a report.** Search sits in the middle switch of the top bar, next to Decisions and Highlights
  (also `/` or Ctrl/⌘ + F while reading). A box opens at the top of what you are reading and the content below
  filters in place as you type: in the report, matching snippets grouped by section, each with Jump; in the
  Decisions or Highlights list, the rows that match. Clear the box or press Esc to get everything back. ↑ ↓ and
  Enter work; a small chip row filters by text, tables, comments, decisions, highlights, and by section. It finds
  close words too: any case or accent, word forms (run, running), typos (paymnet) and many words at once. A jump
  opens folded blocks and flashes the spot.

## Keys

`/` search (inside a report: that report; in the hub sidebar: all reports) · Ctrl/⌘ + F search inside the report · `j`/`k` or ↑/↓ next/previous thread in the active filter · `n` next decision that needs you ·
`f` focus mode · Ctrl/⌘ + `\` sidebar pin/auto-hide.

## Comments

Select any text on a report, press **Comment**, type. Reply, edit, resolve and reopen like Google Docs.
Then say **"read my comments"** to your agent. It lists open threads, answers each one in the page, fixes
the report and resolves the thread. Comments are stored as an append-only log; nothing is ever lost.

## Blocks

Agents use fenced JSON blocks inside Markdown: `tldr`, `kpi`, `chart` (bar, hbar, stacked, donut, line),
`flow`, `timeline`, `graph`, `progress`, `compare`, `checklist`, `decision`, `glossary`, plus callouts.
Cheat sheet: [references/report-blocks.md](references/report-blocks.md). Style rules:
[references/report-standard.md](references/report-standard.md).

## Settings

| Setting | Env | Default |
|---|---|---|
| Store | `REPORT_HUB_DIR` | `~/agent-reports` |
| Port | `REPORT_HUB_PORT` | `4790` |
| Time zone | `REPORT_TZ` | system |
| Author | `REPORT_AUTHOR` | session name or `$USER` |

Or put the same keys (`storeDir`, `port`, `timeZone`, `author`) in `report-kit.config.json` next to `SKILL.md`.

## Privacy

The hub listens on 127.0.0.1 only. Reports, comments and the chart libraries stay on your machine; pages
make no network calls.

**Sign in on phone** (team stores with the Pages app): the hub shows a QR that hands your phone a fine-grained
token for the reports repo, inside the link's `#` fragment (never sent to any server; works once, for 2 minutes);
the phone keeps it until you press Sign out there.

## Tests

```bash
pnpm install
pnpm test    # unit tests
pnpm e2e     # browser tests
```

## License

MIT, see [LICENSE](LICENSE). Bundled libraries (marked, Mermaid, Vega, Vega-Lite, Vega-Embed) keep their own
licenses: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
