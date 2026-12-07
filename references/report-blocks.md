# Report blocks: cheat sheet

Every block is a fenced code block with a name and small JSON. Copy, change the values, done.
A malformed block stops `hub.mjs add` / `render-report.mjs` with a "fix it like" message.

## How the agent picks blocks (the user never chooses)

| The content is… | Use |
|---|---|
| The answer | `tldr` first, always (5 bullets max) |
| Headline numbers | `kpi` tiles, always, right after the TL;DR (add `trend` when you have history) |
| Numbers over time | `chart` `line` |
| Compare a few items | `chart` `hbar` (long labels) or `bar` |
| Parts of a whole | `chart` `donut` (one total) or `stacked` (several rows) |
| Before vs after | `compare` |
| How far along | `progress` |
| Steps / a pipeline | `flow` |
| Dates / incidents in order | `timeline` |
| Who depends on whom, ownership | `graph` |
| A choice the user must make | `decision` (one card per choice, with your recommendation) |
| Work to do | `checklist` |
| Jargon the reader may not know | `glossary` near the top |
| "Do this", risks, wins, hints | callouts `[!needs-you]`, `[!warning]`, `[!done]`, `[!tip]` |
| Proof from a screen | image `![what it shows](shot.png)` |
| Long tables, raw lists, logs | inside `<details>` |

At most one visual per section. Each section: one-line takeaway, then the visual, then folded detail.

## Blocks

**tldr**
````
```tldr
- 368 commits in 5 days; 132 through the queue.
```
````

**kpi** (`status`: ok, watch, bad, info, done, open, blocked; `trend` optional)
````
```kpi
[{"label":"Commits","value":368,"status":"info","note":"5 days","trend":[55,43,57,33,74]}]
```
````

**chart** bar / hbar / donut
````
```chart
{"type":"hbar","title":"Commits per group","data":[{"label":"Queue","value":18,"status":"ok"}]}
```
````

**chart** stacked
````
```chart
{"type":"stacked","data":[{"label":"12-04","parts":[{"label":"queue","value":12},{"label":"direct","value":45}]}]}
```
````

**chart** line
````
```chart
{"type":"line","labels":["12-02","12-03"],"series":[{"name":"queue","values":[0,12]},{"name":"direct","values":[55,43]}]}
```
````

**flow**
````
```flow
{"title":"Path of one change","steps":["Branch",{"label":"Queue","note":"merge-queue.mjs","status":"info"},"Main"]}
```
````

**timeline**
````
```timeline
{"events":[{"date":"12-06 21:23","label":"Wrong env id; browser tests blocked","status":"bad"}]}
```
````

**progress**
````
```progress
{"title":"Program","items":[{"label":"Specs written","done":3,"total":4}]}
```
````

**compare** (`better`: "up" or "down" colours the change)
````
```compare
{"rows":[{"label":"Wait per item","before":45,"after":18,"better":"down","unit":"min"}]}
```
````

**checklist** (ticks saved in the hub)
````
```checklist
{"title":"Before the event","items":["Run the phone test",{"text":"Add env ids","done":true}]}
```
````

**graph** (left to right, auto layout)
````
```graph
{"nodes":[{"id":"u","label":"feature branch"},{"id":"q","label":"merge queue"},{"id":"m","label":"main","status":"ok"}],"edges":[["u","q"],["q","m"]]}
```
````

**decision** (the user clicks a choice; read it with `decisions.mjs list <id>`)
````
```decision
{"question":"Enforce the e2e gate now?","options":["Yes",{"label":"Not yet","note":"watch one more day"}],"recommended":"Yes","why":"Stops untested UI reaching main."}
```
````

**glossary** (meaning 1-6 words; later uses get a dotted underline + tooltip)
````
```glossary
{"merge queue":"the gate before main","verifier":"second agent that checks"}
```
````

**callouts** (GitHub style; one per quote block)
```
> [!needs-you] Pick a rollout date.

> [!warning] Main can go red again.

> [!done] Queue is live.

> [!tip] Press / to search.
```

**image** (copied into the report on `hub.mjs add`)
```
![Phone after the fix](shots/phone-after.png)
```

**folded detail**
```
<details>
<summary>All 30 rows</summary>

| a | b |
|---|---|

</details>
```

Also automatic: copy buttons on code blocks; `path/in/repo.ts:12` in backticks becomes a VS Code link;
the stamp line under the title (author, local time, "follows"); a "Since last report" box when added with `--after`.
