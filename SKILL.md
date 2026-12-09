---
name: agentdochub
description: "Use when an agent writes, updates or publishes a report to the doc hub, answers or resolves hub comments, re-anchors after edits, handles Send to agent / @claude / edit requests, syncs a team store, exports, or runs the hub server. Standalone: no other skill needed."
license: MIT
trigger_keywords: agentdochub, doc hub, report hub, write a report, update a report, report comments, read my comments, check the report, Send to agent, @claude, team sync, export, hub server
---

# agentdochub: agent reports with comments

All paths below are relative to this skill folder (the folder holding this file).

## When to use

- Any report longer than one screen: catch-ups, reviews, handoffs, test results, plans to approve.
- The user says "read my comments" or "check the report".

## Write a report

**You decide the layout. The user never picks elements.** Write the report ONCE as Markdown, using the
blocks in `references/report-blocks.md` (one-page cheat sheet). Rules of style: `references/report-standard.md`.

- Always start with a ```` ```tldr ```` box and ```` ```kpi ```` tiles.
- Numbers over time -> line chart. Parts of a whole -> donut or stacked. Steps -> flow. Dates -> timeline.
  Choices -> decision cards. Todo -> checklist. Who depends on what -> graph.
- At most one visual per section. Long detail goes in `<details>`.
- Short sentences, plain words. Explain each technical name once in 6 words or fewer.
- Images size themselves by position: alone on a line = full width; in a table cell, list item or sentence =
  small preview. Use ```` ```images pair ```` for before → after, ```` ```images gallery ```` for several (and
  for phone screenshots), ```` ```images collapsed ```` for proof most readers skip.

**Look at the page after every add or update (mandatory).** A render with no error can still look wrong. Open
the link, or take a screenshot of it and open that. Check nothing is broken or huge and each image fits its
place. Fix every `lint` line the command printed, then update again.

Then add it to the hub (renders it, prints the link and a reference):

```bash
node scripts/hub.mjs add <report.md> --folder "<Area>" [--after <earlier-id>] [--icon 📊]
node scripts/hub.mjs update <id> [new.md]   # re-render after edits; comments stay
node scripts/hub.mjs list                   # ids, folders, open comment counts
```

If the hub is not running, start it: `node scripts/serve-report.mjs --hub` (http://127.0.0.1:4790/).
Give the user the link printed by `hub.mjs add`.

**Rule: say what changed on every update.** Pass one `--note "<heading>: <what changed, one line>"` for each
section you added, changed or removed:
`node scripts/hub.mjs update <id> new.md --note "Risks: added the memory risk" --note "Timeline: ship date moved"`.
The hub leaves each one as an update note from Claude on that section (orange anchor with Claude's spark mark,
one-click resolve; the Claude avatar of the comments' author filter lists them, with Resolve all). **A `--note` must name WHAT changed in
that section** (the row, the number, the decision), never "updated". The hub adds its own summary after your words:
the changed rows' and bullets' own words (about 120 characters each, at most 3, then `+N more`), then the line
counts, e.g. `Changed: <your note> · added "Export | live"; "Search | wip" → "Search | done" (3 lines added, 2 removed)`.
Without `--note` the reader gets only that summary. Update notes never count as open comments and are never sent
back to you.

**Rule: keep text that has comments or highlights on it; rewrite around it.** `update` refuses a text that would
detach any (their words are gone, not just moved) and lists them. If that text must go, add
`--allow-detach "<why>"`: the reader sees your reason, and each one is listed as "lost its place" to re-attach.

The hub is live: when you add or update a report, or reply to a comment, open pages refresh on their own
(keeping the reader's scroll and drafts). No need to tell the user to reload.

Charts render with Vega-Lite and diagrams with Mermaid (vendored, served by the hub, no network).
Opened as a plain file, the page falls back to built-in SVG drawings.

## Agent session, "Send comments to agent" and @claude

Each report has one **agent session** (default: the author passed to `hub.mjs add --author`, else the session
name). Change it with `node scripts/hub.mjs agent-session <id> "<session name>"`. The hub header shows the owner and its
live state from `claude agents --json`: working, waiting for you, idle, or stopped.

- **Send comments to agent** (header button) and **@claude** in any comment or reply put a compact reference into the
  owner's inbox (`<store>/inbox/`). The inbox hook hands it to that session on its next tool call, end of turn
  or prompt. Install the hook once: `node scripts/inbox-hook.mjs install` prints the settings entries to add.
- **When you receive such a message you must answer in the page:** for each comment id run
  `node scripts/comments.mjs show <comments.json> <id>` if you need context, then
  `node scripts/comments.mjs reply <comments.json> <id> "..."`. The reply appears live with a "Claude replied" toast.
  Resolve only when the user's ask is done.
- Reference format (also what "Copy comment reference" copies): one line per open comment,
  `#<id> "<quote, 8 words>" — <comment, 20 words>`, then the command for full context.

## Read my comments

1. `node scripts/hub.mjs list` -> reports with open comments.
2. For each: `node scripts/comments.mjs list <store>/reports/<id>/comments.json` (path is in `hub.mjs ref <id>`).
3. Answer every open thread: `node scripts/comments.mjs reply <file> <threadId> "..."` (shows as Claude).
4. Fix the report if asked, `hub.mjs update <id>`, then `node scripts/comments.mjs resolve <file> <threadId>`.

Never delete or purge the user's comments.

## Settings

Environment variable > `report-kit.config.json` next to this file > default.

| Setting | Env | Default |
|---|---|---|
| Store for reports + comments | `REPORT_HUB_DIR` | `~/agent-reports` |
| Port | `REPORT_HUB_PORT` | `4790` |
| Time zone / label | `REPORT_TZ`, `REPORT_TZ_LABEL` | system zone |
| Author on new reports | `REPORT_AUTHOR` (or `--author`) | session name or `$USER` |
| macOS auto-start label | `REPORT_HUB_LABEL` | `com.agent-reports.hub` |

Auto-start at login (macOS, optional): `node scripts/hub-autostart.mjs install` (`status`, `uninstall`).

## Checklist

- [ ] Markdown written once, added with `hub.mjs add`, no block errors.
- [ ] TL;DR + KPI tiles first; one visual per section; detail folded.
- [ ] You looked at the rendered page after the last update; no `lint` lines; every image fits its place.
- [ ] Link given to the user; comments answered and resolved when asked.

Tests: `node --test scripts/__tests__/*.test.mjs`.
