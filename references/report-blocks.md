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
| Flow of amounts between stages (funnel, budget) | `sankey` |
| Effort vs value, prioritising | `quadrant` (2×2) |
| Schedule, plan with dates | `gantt` |
| Who calls whom, in order | `sequence` |
| Break one topic into parts | `mindmap` |
| Compare options on 3+ qualities | `radar` |
| One small share split (2-8 parts) | `pie` (or `chart` `donut`) |
| How a user feels step by step | `journey` |
| What added and removed to get from A to B | `waterfall` |
| A number across two categories (day × hour) | `heatmap` |
| Actual vs target per metric | `bullet` |
| Before/after for several items, rank changes | `slope` |
| Before/after where the gap size matters | `dumbbell` |
| Two numbers per item, maybe a third as size | `scatter` (add `size` for bubbles) |
| Same trend for several items side by side | `multiples` |
| Two different units over time (count + rate) | `combo` |
| Health of several areas with owners | `scorecard` |
| Jargon the reader may not know | `glossary` near the top |
| "Do this", risks, wins, hints | callouts `[!needs-you]`, `[!warning]`, `[!done]`, `[!tip]` |
| Proof from a screen (one wide screenshot) | image alone on its line `![what it shows](shot.png)` |
| Before → after, reference → built | ` ```images pair ` |
| Several screens of one flow (3 or more) | ` ```images gallery ` |
| Extra proof most readers skip | ` ```images collapsed ` |
| A phone screenshot, an icon, a shot per table row | image in a table cell, a list item or a sentence (small preview) |
| A screenshot worth naming but not showing | a link `[the old screen](old.png)` (opens the viewer) |
| Proof that moves (a flow, a bug repro) | video or GIF `![what it shows](clip.mp4)` |
| Long tables, raw lists, logs | inside `<details>` |

At most one visual per section. Every chart `title` states the takeaway ("Errors fell 40% after the fix", not "Errors by week"). Each section: one-line takeaway, then the visual, then folded detail.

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

### More charts and diagrams

Each draws with Mermaid or Vega-Lite in the hub and falls back to a small table (mindmap: a list) offline.
Strict mode names the bad field and shows an example. `status` works where listed: ok, watch, bad, info, done, open, blocked.

**sankey** (flows must go one way; no loops)
````
```sankey
{"title":"Only 1 in 8 visitors pays","links":[{"from":"Visits","to":"Sign-ups","value":480},{"from":"Sign-ups","to":"Paid","value":120}]}
```
````

**quadrant** (`x`/`y` low end first; points 0..1; quadrant keys topLeft, topRight, bottomLeft, bottomRight)
````
```quadrant
{"title":"Cache is the cheap, high-value win","x":["Low effort","High effort"],"y":["Low value","High value"],"quadrants":{"topLeft":"Do now","topRight":"Plan","bottomLeft":"Maybe","bottomRight":"Skip"},"points":[{"label":"Cache","x":0.2,"y":0.85,"status":"ok"}]}
```
````

**gantt** (dates `YYYY-MM-DD`; `end` or `days`; status done/ok = green, watch/open = amber, bad/blocked = red)
````
```gantt
{"title":"Launch still fits","tasks":[{"label":"Build","start":"2026-12-01","end":"2026-12-04","section":"Build","status":"done"},{"label":"Load test","start":"2026-12-06","days":4,"section":"Prove","status":"watch"}]}
```
````

**sequence** (`reply:true` draws a dashed return arrow)
````
```sequence
{"title":"One vote costs one write","steps":[{"from":"Phone","to":"Worker","text":"POST vote"},{"from":"Worker","to":"Phone","text":"new totals","reply":true}]}
```
````

**mindmap** (children are strings or `{label, children}`; 4 levels max)
````
```mindmap
{"title":"Blocks are the biggest part","root":"Report kit","children":[{"label":"Blocks","children":["Charts","Diagrams"]},"Hub"]}
```
````

**radar** (3+ axes; one number per axis per series; drawn with Vega-Lite because Mermaid 11.4 has no radar)
````
```radar
{"title":"Plan B is safer but costs more","axes":["Speed","Cost","Safety"],"max":5,"series":[{"name":"Plan A","values":[3,4,2]},{"name":"Plan B","values":[5,2,5]}]}
```
````

**pie** (2-8 parts)
````
```pie
{"title":"Two thirds skipped the queue","data":[{"label":"Direct","value":236},{"label":"Queue","value":132}]}
```
````

**journey** (score 1 = bad to 5 = great; `who` optional)
````
```journey
{"title":"Guests struggle at payment","sections":[{"label":"Pay","steps":[{"label":"Enter card","score":2,"who":["Guest"]}]}]}
```
````

**waterfall** (first item is the start level with `total:true`; later `total:true` without value = running total; `better` colours changes)
````
```waterfall
{"title":"Errors fell 40% after the fix","better":"down","data":[{"label":"Before","value":120,"total":true},{"label":"Fix","value":-48},{"label":"Now","total":true}]}
```
````

**heatmap** (`values`: one row per `y` name, one number per `x` name)
````
```heatmap
{"title":"Errors cluster on Monday mornings","x":["Mon","Tue"],"y":["Morning","Evening"],"values":[[14,4],[2,1]]}
```
````

**bullet** (drawn as % of target, real numbers on the bars; `better`: up or down)
````
```bullet
{"title":"Two of three targets met","rows":[{"label":"LCP (s)","value":2.1,"target":2.5,"better":"down"}]}
```
````

**slope** and **dumbbell** (same input; `better` colours each line)
````
```slope
{"title":"Every page got faster except search","from":"Before","to":"After","better":"down","rows":[{"label":"Home","before":900,"after":600}]}
```
````

**scatter** (add `size` to make bubbles)
````
```scatter
{"title":"Cache gives most impact per day","x":"Effort (days)","y":"Impact","points":[{"label":"Cache","x":2,"y":9,"size":40,"status":"ok"}]}
```
````

**multiples** (one small line chart per panel, shared y axis; 9 panels max)
````
```multiples
{"title":"Errors fell on all pages","labels":["W1","W2","W3"],"panels":[{"name":"Home","values":[12,9,6]},{"name":"Search","values":[8,8,7],"status":"watch"}]}
```
````

**combo** (bars on the left axis, line on the right)
````
```combo
{"title":"Visits doubled, error rate halved","labels":["W1","W2"],"bars":{"name":"Visits","values":[300,640]},"line":{"name":"Error %","values":[4.2,2.1]}}
```
````

**scorecard** (plain table with a coloured dot; empty columns are hidden)
````
```scorecard
{"title":"One red row needs an owner","rows":[{"label":"Uptime","status":"ok","value":"99.95%","target":"99.9%","owner":"ops"},{"label":"Load test","status":"bad","note":"needs an owner"}]}
```
````

All of these are shown in `examples/blocks-gallery.md`.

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

**image layouts** (the size follows the position; no extra syntax)

| Where the image is | How it shows | Use it for |
|---|---|---|
| Alone on its own line | Full width, caption under it. A tall or small image keeps its shape, centred. | One wide desktop screenshot |
| In a table cell, a list item or a sentence | Small preview, 96 px tall at most | One shot per row or step; icons |
| A link, `[text](shot.png)` | Just the words; a click opens the viewer | Proof to name, not show |

````
```images pair
![Before](shots/before.png)
![After](shots/after.png)
```

```images gallery
![Step 1: cart](shots/cart.png)
![Step 2: address](shots/address.png)
![Step 3: pay](shots/pay.png)
```

```images collapsed Old screens, for reference
![Old cart](shots/old-cart.png)
![Old pay](shots/old-pay.png)
```
````

| Block | Shows | When to use |
|---|---|---|
| `images pair` | Exactly 2 images side by side, the label above each, an arrow between. Stacks on a phone. | before → after, reference → built |
| `images gallery` | A wrapping row of thumbnails, the label under each | 3 or more shots of one flow; any phone screenshots |
| `images collapsed` | An "N images ▸" strip, closed until opened. Words after `collapsed` are its title. | Proof most readers skip |

- The inside is plain Markdown images, one per line, so the file stays readable as text on GitHub (GitHub shows the block as code; the images only appear in the report).
- Every image and every link to an image opens one viewer. ‹ › step through all images of the report in page order. Esc returns to the same place. Nothing opens a new tab.
- The lint warns when a tall or narrow screenshot sits alone at full width, and when 4 or more images in a row are not in a gallery.
- Look at the page after you add images. A phone screenshot alone on a line is the usual mistake: put two in a pair, or several in a gallery.

**video / GIF** (copied in like images; .mp4 .webm .mov play inline at full width with controls, no autoplay, the first frame as poster; the caption sits under it; click or ⤢ opens the full-screen viewer)
```
![Checkout flow on a phone](shots/checkout.mp4)

![Loading spinner](shots/spinner.gif)
```
Keep a clip under 10 MB (over 50 MB is refused). A file that is missing shows a fix-it line in the report.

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
