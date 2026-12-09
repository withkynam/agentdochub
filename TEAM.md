## Use it with your team

Your report store can be a git repo that the whole team shares. Comments, replies, decisions, ticks,
highlights and tabs sync between machines; each person keeps their own pins and read state.

### Set up (one command, the first person)

```bash
node scripts/hub.mjs team setup                 # creates <your GitHub user>/agent-reports (private)
node scripts/hub.mjs team setup --repo acme/reports --public   # pick the name / make it public
```

This needs the GitHub CLI (`gh auth login` once). It creates the repo, turns your current store into a
team store, pushes it, and prints the line your teammates run. Already have a remote?
`node scripts/hub.mjs team init <remote-url>`.

### Join (one command, everyone else)

```bash
node scripts/hub.mjs team join acme/reports                    # into your configured store folder (must be empty)
node scripts/hub.mjs team join acme/reports --dir ~/team-reports   # anywhere else
```

`join` clones the repo, rebuilds every view, and points the kit at it by writing `storeDir` into
`report-kit.config.json` (next to SKILL.md). Restart the hub afterwards. `REPORT_HUB_DIR` still wins if
you set it.

### Syncing

The hub syncs by itself: every 30 seconds, when you come back to the hub window, and about 5 seconds after you change something. A sync
commits your changes, pulls (rebase), rebuilds the views, and pushes. Offline is fine: the sync waits and
the status shows the error. By hand: `node scripts/hub.mjs team sync` or `team status`.
Turn auto-sync off with `REPORT_TEAM_SYNC=off`.

Names come from `git config user.name` / `user.email`. Every comment, reply, decision and highlight
records who made it.

### What syncs and what stays personal

| Syncs to the team | Stays on your machine |
|---|---|
| Reports (`report.md`, `meta.json`, images) | Pins and pinned order |
| Comments and replies | Which reports you opened, callouts you handled |
| Decisions and checklist ticks | Which replies you have read |
| Highlights and their notes | Sidebar width and folded folders (browser) |
| Tabs, folders, names, icons, order | `inbox/`: @claude requests for your own agent sessions |

How it stays conflict-free: every change is one line in an append-only log (`*.log.jsonl`), merged with
git's union driver. After each pull the hub rebuilds `hub.json`, `comments.json`, `highlights.json`,
`checklist.json`, `decisions.json` and `report.html` from the logs, so two people commenting at the same
time both keep their comments. Those rebuilt files are not committed.

The one real conflict is two people editing the same `report.md`: the later edit wins, the earlier
version stays in git history, and the hub shows a notice naming the file.

### @claude with a team

You can only talk to your own agent sessions. Nobody can send work to someone else's agent.
- `@claude` on your own report goes to that report's agent session, on your computer, once. Its reply comes back
  as a normal synced comment, labelled with the session and your name.
- `@claude` on Alice's report, or `@alice/<agent>`, does not reach any agent. It is a mention of Alice and lands
  in her Inbox.
- Every hub shares a small heartbeat (`presence/<machine>.json`: who, which agent sessions, last seen; no paths),
  so the page can show "Alice's agent: online / idle / offline · last seen 2 h". It is for display only.

### A site for your phone (GitHub Pages)

`team setup` also publishes a phone site on GitHub Pages (`team pages off` turns it off; `--no-pages` skips it).
- **Private reports repo:** setup makes a second, public repo `<name>-hub` that holds only the sign-in screen and app (free on any plan; `--pages-on-repo` serves it from the private repo instead, which needs a paid plan). Readers sign in with a fine-grained token scoped to just the reports repo (Contents: Read and write); the token stays in their browser, and Sign out removes it. Reports and their images are read from the private repo with that token.
- **Public reports repo:** the site holds every report, readable by anyone; commenting still needs a GitHub sign-in.

From the site you can comment, reply, decide and highlight. Each change is saved to the repo as a small new
file, the hub folds it in on its next sync, and an @claude in it reaches the report's agent on the hub machine.
While signed in, the page checks for new replies every 20 seconds (every 3 seconds right after your own change).
