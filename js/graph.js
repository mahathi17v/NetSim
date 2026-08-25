/* ===========================================================
   graph.js — topology state + routing algorithms
   (Distance Vector / Bellman-Ford  &  Link State / Dijkstra)
   =========================================================== */

const INF = 32; // "practical infinity" — small enough that count-to-infinity
                // is visible within a handful of steps, matching RIP's use
                // of a low max metric (16) for the same reason.

const state = {
  algo: 'dvr',                 // 'dvr' | 'lsa'
  mode: 'view',                // 'view' | 'move'
  routers: {},                 // name -> { name, x, y }
  links: [],                   // { id, a, b, cost, broken }
  splitHorizon: false,
  poisonReverse: false,
  tables: {},                  // router -> { dest: { cost, nextHop } }
  step: 0,
  converged: false,
  running: false,              // true while an async converge run is in flight
  runToken: 0,                 // cancels stale async runs
  risingStreak: 0,             // consecutive steps where total cost rose (C2I signal)
  lastTotalCost: 0,
  selectedLink: null,
  selectedLinkId: null,
  dragging: null,              // router name currently being dragged
  hoverNode: null,
  hoverLink: null,
  packet: null,                // { path:[names], segIndex, t, speed, src, dst }
};

function uid() {
  return 'l' + Math.random().toString(36).slice(2, 9);
}

function routerNames() {
  return Object.keys(state.routers);
}

function activeLinks() {
  return state.links.filter(l => !l.broken);
}

function findLink(a, b) {
  return state.links.find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a));
}

function neighborsOf(name) {
  const out = [];
  for (const l of activeLinks()) {
    if (l.a === name) out.push({ neighbor: l.b, cost: l.cost, link: l });
    else if (l.b === name) out.push({ neighbor: l.a, cost: l.cost, link: l });
  }
  return out;
}

function degreeOf(name) {
  return state.links.filter(l => (l.a === name || l.b === name) && !l.broken).length;
}

function deepCloneTables(t) {
  const out = {};
  for (const r in t) {
    out[r] = {};
    for (const d in t[r]) out[r][d] = { cost: t[r][d].cost, nextHop: t[r][d].nextHop };
  }
  return out;
}

/* ---------- reset / (re)initialize tables when topology changes ---------- */
function resetConvergenceState() {
  const names = routerNames();
  const tables = {};
  for (const r of names) {
    tables[r] = {};
    tables[r][r] = { cost: 0, nextHop: r };
  }
  if (state.algo === 'dvr') {
    for (const r of names) {
      for (const { neighbor, cost } of neighborsOf(r)) {
        if (!tables[r][neighbor] || cost < tables[r][neighbor].cost) {
          tables[r][neighbor] = { cost, nextHop: neighbor };
        }
      }
      for (const dest of names) {
        if (!tables[r][dest]) tables[r][dest] = { cost: INF, nextHop: null };
      }
    }
    state.tables = tables;
    state.step = 0;
    state.converged = names.length <= 1;
  } else {
    // LSA has full topology knowledge from step 0, but we still require an
    // explicit Step/Converge press before it "knows" the network, mirroring
    // the DVR flow — it just resolves in a single pass once triggered.
    for (const r of names) {
      for (const dest of names) tables[r][dest] = { cost: dest === r ? 0 : INF, nextHop: dest === r ? r : null };
    }
    state.tables = tables;
    state.step = 0;
    state.converged = names.length <= 1;
  }
  state.risingStreak = 0;
  state.lastTotalCost = totalTableCost();
  state.packet = null;
}

function totalTableCost() {
  let sum = 0;
  for (const r in state.tables) {
    for (const d in state.tables[r]) {
      const c = state.tables[r][d].cost;
      sum += Math.min(c, INF);
    }
  }
  return sum;
}

/* ================= Distance Vector (Bellman-Ford) ================= */
/* Synchronous round: every router computes its next table from the
   *previous* round's advertised vectors (simultaneous exchange), which is
   what actually produces the classic count-to-infinity oscillation when a
   route's link fails and split horizon / poison reverse are both off. */
function stepDVR() {
  const names = routerNames();
  const prev = deepCloneTables(state.tables);
  const next = {};
  let changed = false;

  for (const r of names) {
    next[r] = { [r]: { cost: 0, nextHop: r } };
  }

  for (const r of names) {
    const neigh = neighborsOf(r);

    // direct-link costs first
    for (const { neighbor, cost } of neigh) {
      if (!next[r][neighbor] || cost < next[r][neighbor].cost) {
        next[r][neighbor] = { cost, nextHop: neighbor };
      }
    }

    // learn from each neighbor's previously-advertised vector
    for (const { neighbor, cost: linkCost } of neigh) {
      const advertised = prev[neighbor] || {};
      for (const dest of names) {
        if (dest === r) continue;
        const entry = advertised[dest];
        let d = entry ? entry.cost : INF;

        // split horizon / poison reverse: suppress or poison routes that
        // this neighbor originally learned from us (via us)
        if (entry && entry.nextHop === r) {
          if (state.poisonReverse) d = INF;
          else if (state.splitHorizon) continue; // not advertised at all
        }

        const total = Math.min(INF, linkCost + d);
        if (!next[r][dest] || total < next[r][dest].cost) {
          next[r][dest] = { cost: total, nextHop: total >= INF ? next[r][dest]?.nextHop ?? neighbor : neighbor };
        }
      }
    }

    for (const dest of names) {
      if (!next[r][dest]) next[r][dest] = { cost: INF, nextHop: null };
    }
  }

  for (const r of names) {
    for (const dest of names) {
      const a = prev[r] && prev[r][dest];
      const b = next[r][dest];
      if (!a || a.cost !== b.cost || a.nextHop !== b.nextHop) changed = true;
    }
  }

  state.tables = next;
  state.step++;

  const total = totalTableCost();
  if (total > state.lastTotalCost) state.risingStreak++;
  else state.risingStreak = 0;
  state.lastTotalCost = total;

  state.converged = !changed;
  return changed;
}

/* ================= Link State (Dijkstra) ================= */
function dijkstraFrom(src) {
  const names = routerNames();
  const dist = {};
  const prevHop = {};   // dest -> predecessor on shortest path
  const visited = new Set();
  for (const n of names) dist[n] = n === src ? 0 : Infinity;

  while (visited.size < names.length) {
    let u = null, best = Infinity;
    for (const n of names) {
      if (!visited.has(n) && dist[n] < best) { best = dist[n]; u = n; }
    }
    if (u === null) break;
    visited.add(u);
    for (const { neighbor, cost } of neighborsOf(u)) {
      const alt = dist[u] + cost;
      if (alt < dist[neighbor]) {
        dist[neighbor] = alt;
        prevHop[neighbor] = u;
      }
    }
  }

  // reconstruct first hop from src towards each dest
  const table = { [src]: { cost: 0, nextHop: src } };
  for (const dest of names) {
    if (dest === src) continue;
    if (!isFinite(dist[dest])) { table[dest] = { cost: INF, nextHop: null }; continue; }
    let hop = dest;
    while (prevHop[hop] !== undefined && prevHop[hop] !== src) hop = prevHop[hop];
    const nextHop = prevHop[dest] === undefined ? (hop === dest ? dest : hop) : hop;
    table[dest] = { cost: Math.min(dist[dest], INF), nextHop: dist[dest] === 0 ? src : nextHop };
  }
  return table;
}

function computeLSA() {
  const names = routerNames();
  const tables = {};
  for (const r of names) tables[r] = dijkstraFrom(r);
  const changed = JSON.stringify(tables) !== JSON.stringify(state.tables);
  state.tables = tables;
  state.step = Math.max(1, state.step + 1);
  state.converged = true; // Dijkstra resolves the full network in one pass
  state.risingStreak = 0;
  return changed;
}

/* Called on link add/break/restore/delete/cost-edit: keeps existing table
   values (so stale routes can linger and produce count-to-infinity) but
   flags the network as unconverged so stepping resumes. Adding/removing a
   router instead goes through the full resetConvergenceState(). */
function markTopologyDirty() {
  const names = routerNames();
  for (const r of names) {
    if (!state.tables[r]) state.tables[r] = { [r]: { cost: 0, nextHop: r } };
    for (const d of names) {
      if (!state.tables[r][d]) state.tables[r][d] = { cost: r === d ? 0 : INF, nextHop: r === d ? r : null };
    }
  }
  state.converged = names.length <= 1;
  state.risingStreak = 0;
  state.lastTotalCost = totalTableCost();
  state.packet = null;
}

/* one round of whichever protocol is active */
function stepAlgorithm() {
  if (routerNames().length === 0) return false;
  if (state.algo === 'dvr') return stepDVR();
  return computeLSA();
}

/* ---------- path tracing for packet simulation ---------- */
function tracePath(src, dst) {
  if (!state.tables[src]) return null;
  const path = [src];
  let cur = src;
  const seen = new Set([src]);
  let guard = routerNames().length + 2;
  while (cur !== dst && guard-- > 0) {
    const entry = state.tables[cur] && state.tables[cur][dst];
    if (!entry || entry.nextHop === null || entry.cost >= INF) return null;
    cur = entry.nextHop;
    if (seen.has(cur)) return null; // routing loop (mid-convergence)
    seen.add(cur);
    path.push(cur);
  }
  return cur === dst ? path : null;
}
