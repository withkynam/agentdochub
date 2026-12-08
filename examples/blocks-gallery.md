---
title: Blocks gallery
---

# Blocks gallery

```tldr
- Every chart and diagram block the kit can draw, one section each.
- Each title states the takeaway, not the axis names.
- Without the libraries each block shows a small table instead.
```

## Sankey

Most visitors leave before signing up; the paid step keeps a quarter.

```sankey
{"title":"Only 1 in 8 visitors becomes a paying host","links":[
 {"from":"Visits","to":"Sign-ups","value":480},
 {"from":"Visits","to":"Left","value":520},
 {"from":"Sign-ups","to":"Hosts","value":240},
 {"from":"Sign-ups","to":"Guests only","value":240},
 {"from":"Hosts","to":"Paid","value":120},
 {"from":"Hosts","to":"Free","value":120}]}
```

## Quadrant

Two cheap, high-value fixes should go first.

```quadrant
{"title":"Cache and retry are the cheap, high-value wins","x":["Low effort","High effort"],"y":["Low value","High value"],
 "quadrants":{"topLeft":"Do now","topRight":"Plan","bottomLeft":"Maybe","bottomRight":"Skip"},
 "points":[{"label":"Cache","x":0.2,"y":0.85,"status":"ok"},{"label":"Retry","x":0.3,"y":0.7,"status":"ok"},
 {"label":"Rewrite feed","x":0.85,"y":0.75},{"label":"New icons","x":0.25,"y":0.2},{"label":"Kafka","x":0.8,"y":0.2,"status":"bad"}]}
```

## Gantt

The load test slipped two days; launch still fits.

```gantt
{"title":"Launch still fits after a two-day load-test slip","tasks":[
 {"label":"Build blocks","start":"2026-12-01","end":"2026-12-04","section":"Build","status":"done"},
 {"label":"Browser QA","start":"2026-12-04","end":"2026-12-06","section":"Build","status":"ok"},
 {"label":"Load test","start":"2026-12-06","days":4,"section":"Prove","status":"watch"},
 {"label":"Fix overload","start":"2026-12-08","days":2,"section":"Prove","status":"bad"},
 {"label":"Launch","start":"2026-12-11","days":1,"section":"Ship"}]}
```

## Sequence

A vote touches the database once; the push goes back to every phone.

```sequence
{"title":"One vote costs one database write and one push","steps":[
 {"from":"Phone","to":"Worker","text":"POST vote"},
 {"from":"Worker","to":"Room","text":"apply vote"},
 {"from":"Room","to":"D1","text":"write once"},
 {"from":"Room","to":"Phone","text":"push new totals","reply":true}]}
```

## Mindmap

The kit splits into three parts; blocks are the biggest.

```mindmap
{"title":"Blocks are the largest part of the kit","root":"Report kit","children":[
 {"label":"Blocks","children":["Charts","Diagrams","Scorecard"]},
 {"label":"Hub","children":["Comments","Inbox"]},
 {"label":"Agents","children":["Cheat sheet","Lint"]}]}
```

## Radar

Plan B wins on safety and speed; it costs more.

```radar
{"title":"Plan B is safer and faster, but costs more","axes":["Speed","Cost","Safety","Effort","Reach"],"max":5,
 "series":[{"name":"Plan A","values":[3,4,2,4,3]},{"name":"Plan B","values":[5,2,5,3,4]}]}
```

## Pie

Most commits skipped the queue.

```pie
{"title":"Two thirds of commits skipped the queue","data":[{"label":"Direct","value":236},{"label":"Queue","value":132}]}
```

## Journey

Joining is smooth; paying is where guests struggle.

```journey
{"title":"Guests struggle at the payment step","sections":[
 {"label":"Join","steps":[{"label":"Open link","score":5,"who":["Guest"]},{"label":"Sign in","score":3,"who":["Guest"]}]},
 {"label":"Pay","steps":[{"label":"Enter card","score":2,"who":["Guest"]},{"label":"Confirm","score":4,"who":["Guest","Host"]}]}]}
```

## Waterfall

The fix removed most errors; a new bug added some back.

```waterfall
{"title":"Errors fell 40% after the fix","better":"down","data":[
 {"label":"Before","value":120,"total":true},{"label":"Retry fix","value":-38},{"label":"Cache","value":-22},
 {"label":"New bug","value":12},{"label":"Now","total":true}]}
```

## Heatmap

Errors cluster on Monday mornings.

```heatmap
{"title":"Errors cluster on Monday mornings","x":["Mon","Tue","Wed","Thu","Fri"],"y":["Morning","Afternoon","Evening"],
 "values":[[14,4,3,5,2],[6,3,2,2,1],[2,1,1,3,4]]}
```

## Bullet

Two of three speed targets are met.

```bullet
{"title":"Two of three speed targets are met","rows":[
 {"label":"LCP (s)","value":2.1,"target":2.5,"max":4,"better":"down"},
 {"label":"INP (ms)","value":240,"target":200,"max":400,"better":"down"},
 {"label":"Uptime %","value":99.95,"target":99.9,"max":100}]}
```

## Slope

Every page got faster except search.

```slope
{"title":"Every page got faster except search","from":"Before","to":"After","better":"down","rows":[
 {"label":"Home","before":900,"after":600},{"label":"Session","before":1400,"after":950},
 {"label":"Search","before":700,"after":820}]}
```

## Dumbbell

The same numbers as a dumbbell: the gap shows the size of the change.

```dumbbell
{"title":"Session page gained the most (450 ms)","from":"Before","to":"After","better":"down","rows":[
 {"label":"Home","before":900,"after":600},{"label":"Session","before":1400,"after":950},
 {"label":"Search","before":700,"after":820}]}
```

## Scatter

Big wins sit in the top left: high impact, little effort.

```scatter
{"title":"Cache gives the most impact per day of work","x":"Effort (days)","y":"Impact (1-10)","points":[
 {"label":"Cache","x":2,"y":9,"size":40,"status":"ok"},{"label":"Retry","x":1,"y":6,"size":20},
 {"label":"Rewrite","x":9,"y":8,"size":60},{"label":"Icons","x":3,"y":2,"size":10,"status":"watch"}]}
```

## Small multiples

Errors fell on every page; visits rose on every page.

```multiples
{"title":"Errors fell on all three pages","labels":["W1","W2","W3","W4"],"panels":[
 {"name":"Home","values":[12,9,6,4],"status":"ok"},{"name":"Session","values":[20,16,11,9],"status":"ok"},
 {"name":"Search","values":[8,8,7,7],"status":"watch"}]}
```

## Combo

Visits doubled while the error rate halved.

```combo
{"title":"Visits doubled while the error rate halved","labels":["W1","W2","W3","W4"],
 "bars":{"name":"Visits","values":[300,420,510,640]},"line":{"name":"Error %","values":[4.2,3.4,2.5,2.1]}}
```

## Scorecard

One red row needs an owner this week.

```scorecard
{"title":"One red row needs an owner this week","rows":[
 {"label":"Uptime","status":"ok","value":"99.95%","target":"99.9%","owner":"ops"},
 {"label":"Error rate","status":"watch","value":"2.1%","target":"2%","note":"falling"},
 {"label":"Load test","status":"bad","value":"not run","target":"300 phones","note":"needs an owner"},
 {"label":"Docs","status":"done","value":"cheat sheet","owner":"kit"}]}
```
