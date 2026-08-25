# NetSim — Network Routing Protocol & Topology Simulator

An interactive, in-browser simulator for two classic routing protocol families —
**Distance Vector (Bellman-Ford)** and **Link State (Dijkstra)** — built with
vanilla JavaScript and the Canvas API. No frameworks, no build step: open
`index.html` and it runs.

## Features

- **Two routing algorithms**
  - *Distance Vector*: synchronous Bellman-Ford exchange between neighbors,
    stepped or run to convergence.
  - *Link State*: each router runs Dijkstra over the full topology.
- **Split Horizon & Poison Reverse** — toggle either mechanism on or off and
  watch their effect on convergence speed after a link failure.
- **Count-to-infinity demonstration** — break a bridge link with both
  mechanisms disabled and watch routing costs climb step by step before
  settling on "unreachable"; the "Load Example" topology is specifically
  shaped so breaking the D–E link reproduces the classic failure mode, while
  breaking a redundant link (A–B) just reroutes cleanly.
- **Live packet simulation** — pick a source and destination and watch a
  packet animate hop-by-hop along the current shortest path.
- **Custom canvas controls** — drag routers around in Move mode, click any
  link in View mode to edit its cost or break/restore it (simulating a real
  outage), all with hover tooltips and hit-testing done by hand (no charting
  library).
- **Scale test** — "Generate 30+ Nodes" builds a random, fully-connected
  topology with 32 routers and 100+ edges to demonstrate real-time rendering
  and convergence at scale (both reported directly in the log, including
  actual measured compute time in milliseconds).

## Files

```
index.html      structure
style.css       dark technical-console theme
js/graph.js     topology state + both routing algorithms (pure logic)
js/render.js    canvas drawing, hit-testing, tooltips, packet animation
js/app.js       UI wiring: buttons, mouse events, tables, logs, modal
```

## Running it

Just open `index.html` in a browser — everything runs client-side.

## Notes

This project's original zip export had a corruption issue where `script.js`
and `style.css` had been overwritten with a duplicate copy of `index.html`'s
markup, leaving no working application. This version is a full rebuild from
the original HTML skeleton and structure, reimplementing the CSS and all
application logic to match.
