# Weekly agent report: checkout redesign

```tldr
- The new checkout is **live for 20% of users**. Errors are flat.
- One choice for you: roll out to everyone now, or wait a week.
- Two tests are still flaky. Fixes are in review.
```

```kpi
[{"label":"Conversion","value":"3.4%","status":"ok","trend":[2.9,3.0,3.1,3.0,3.3,3.4],"note":"up from 2.9%"},
 {"label":"Error rate","value":"0.21%","status":"watch","trend":[0.2,0.22,0.19,0.23,0.21]},
 {"label":"Open bugs","value":4,"status":"bad","trend":[9,8,6,5,4]},
 {"label":"Tests passing","value":"412 / 414","status":"ok"}]
```

```glossary
{"canary":"a small slice of real users","flaky test":"a test that fails at random"}
```

## Where we are

The canary started on Monday. Numbers look good so far.

```chart
{"type":"line","title":"Conversion by day (%)","labels":["Mon","Tue","Wed","Thu","Fri","Sat","Sun"],
 "series":[{"name":"New checkout","values":[3.1,3.2,3.3,3.2,3.4,3.5,3.4],"status":"ok"},{"name":"Old checkout","values":[2.9,3.0,2.9,3.0,2.9,3.0,2.9]}]}
```

```chart
{"type":"bar","title":"Page load (ms, lower is better)","data":[{"label":"Cart","value":420},{"label":"Address","value":380},{"label":"Payment","value":610,"status":"watch"},{"label":"Done","value":240}]}
```

## Where time went

```chart
{"type":"donut","title":"Hours this week","data":[{"label":"Build","value":22},{"label":"Tests","value":11},{"label":"Review","value":6},{"label":"Meetings","value":3}]}
```

```chart
{"type":"stacked","title":"Tests by area","data":[{"label":"Cart","parts":[{"label":"pass","value":120,"status":"ok"},{"label":"flaky","value":1,"status":"watch"}]},{"label":"Payment","parts":[{"label":"pass","value":160,"status":"ok"},{"label":"flaky","value":1,"status":"watch"}]},{"label":"Address","parts":[{"label":"pass","value":130,"status":"ok"}]}]}
```

```chart
{"type":"hbar","title":"Bugs closed by area","data":[{"label":"Payment form","value":7},{"label":"Address lookup","value":4},{"label":"Cart totals","value":3}]}
```

## How a change ships

```flow
{"title":"Release path","steps":[{"label":"Branch","note":"one change"},{"label":"Review","note":"agent + human"},{"label":"Canary","note":"20% of users","status":"watch"},{"label":"Everyone","status":"open"}]}
```

```timeline
{"title":"This week","events":[{"date":"Mon","label":"Canary on for 5%","status":"ok"},{"date":"Wed","label":"Raised to 20%","status":"ok"},{"date":"Thu","label":"Payment page slow on old phones","status":"watch"},{"date":"Fri","label":"Fix merged","status":"done"}]}
```

```graph
{"title":"Who depends on what","nodes":[{"id":"ui","label":"Checkout UI"},{"id":"api","label":"Orders API"},{"id":"pay","label":"Payment provider","status":"watch"},{"id":"db","label":"Database","status":"ok"}],"edges":[["ui","api"],{"from":"api","to":"pay","label":"charge"},["api","db"]]}
```

## Progress and changes

```progress
{"items":[{"label":"Screens done","done":6,"total":7},{"label":"Tests written","done":31,"total":40,"status":"watch"}]}
```

```compare
{"rows":[{"label":"Load ms","before":900,"after":610,"better":"down"},{"label":"Conversion %","before":2.9,"after":3.4,"better":"up"}]}
```

## What needs you

> [!needs-you] Pick a rollout date below.

```decision
{"question":"Roll out to everyone now?","options":["Yes, today","Wait one week"],"recommended":"Wait one week","why":"One more week of canary data costs little."}
```

```checklist
{"items":["Fix the two flaky tests",{"text":"Speed up the payment page","done":true},"Write the release note"]}
```

> [!tip] Select any text on this page to leave a comment. Your agent reads them back.

<details><summary>Raw numbers</summary>

| Page | Before | After | Status |
|---|---|---|---|
| Cart | 520 | 420 | ok |
| Payment | 900 | 610 | watch |

</details>
