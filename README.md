# vc-review-situation

**A home for your coding agent's reports.** One local hub holds every report your agent writes, in tabs and
folders like Arc. Select any text to leave a Google-Docs-style comment, then tell your agent "read my
comments": it reads them, replies and fixes the report. Agents write plain Markdown; the kit turns it into a
calm page with KPI tiles, Vega-Lite charts and Mermaid diagrams, light and dark. Everything stays private on
your machine, and it needs nothing but Node.

![The report hub showing a demo report](docs/screenshot.png)

## Install (Claude Code)

1. **Copy the skill** into your skills folder (all projects or one project):
   ```bash
   git clone https://github.com/withkynam/vc-review-situation ~/.claude/skills/vc-review-situation
   # or: git clone https://github.com/withkynam/vc-review-situation .claude/skills/vc-review-situation
   ```
2. **Run the hub** (Node 18+):
   ```bash
   node ~/.claude/skills/vc-review-situation/scripts/serve-report.mjs --hub   # http://127.0.0.1:4790/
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
- **Tabs and folders like Arc.** Drag tabs between tabs, into folders or out to the top level; drag folders
  to reorder them; works with a mouse and with a long press on a phone. Pin tabs to a Pinned section at the top.
  Archived tabs and folders sit in a folded section at the bottom with Restore and Delete. A dot marks tabs
  with changes you have not seen. Every change is a logged operation; nothing is lost.
- **Comments like Google Docs.** Select text and press Comment, or hover any chart, diagram or image and
  comment on the whole block. Reply, edit, resolve, reopen, step through with ↑/↓ (j/k).
- **Charts and diagrams from plain JSON blocks**, drawn with Vega-Lite and Mermaid, light and dark.
- **One search box** across every report (`/`).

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

## Tests

```bash
node --test scripts/__tests__/*.test.mjs
```

## License

MIT, see [LICENSE](LICENSE). Bundled libraries (marked, Mermaid, Vega, Vega-Lite, Vega-Embed) keep their own
licenses: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
