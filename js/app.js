/* ===========================================================
   app.js — UI wiring: buttons, mouse interaction, tables, logs
   =========================================================== */

const $ = id => document.getElementById(id);
const val = id => $(id).value;
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------------- init ---------------- */
window.addEventListener('DOMContentLoaded', () => {
  resizeCanvas();
  refreshSelectors();
  renderNodeList();
  renderRoutingTable();
  updateBadges();
  updateStatChips();
  updateStepUI();
  wireCanvasEvents();
  wireMiscEvents();
  appendLog('NetSim ready. Add routers or click "Load Example" to begin.', 'info');
});

/* ---------------- algorithm / mode switches ---------------- */
function setAlgo(algo) {
  if (state.algo === algo) return;
  state.algo = algo;
  $('tab-dvr').classList.toggle('active', algo === 'dvr');
  $('tab-lsa').classList.toggle('active', algo === 'lsa');
  resetConvergenceState();
  refreshRoutingUI();
  appendLog(`Switched to ${algo === 'dvr' ? 'Distance Vector (Bellman-Ford)' : 'Link State (Dijkstra)'}`, 'info');
}

function setMode(mode) {
  state.mode = mode;
  state.dragging = null;
  $('mode-view').classList.toggle('active', mode === 'view');
  $('mode-move').classList.toggle('active', mode === 'move');
  canvas.classList.toggle('mode-move', mode === 'move');
  canvas.classList.remove('dragging');
}

/* ---------------- routers ---------------- */
function nextRouterName() {
  let n = 1;
  while (state.routers['R' + n]) n++;
  return 'R' + n;
}

function findRandomPosition() {
  const { w, h } = canvasSize();
  const margin = 50;
  for (let attempt = 0; attempt < 40; attempt++) {
    const x = margin + Math.random() * Math.max(10, w - margin * 2);
    const y = margin + Math.random() * Math.max(10, h - margin * 2);
    let ok = true;
    for (const name of routerNames()) {
      const n = state.routers[name];
      if (Math.hypot(n.x - x, n.y - y) < 56) { ok = false; break; }
    }
    if (ok) return { x, y };
  }
  return { x: margin + Math.random() * Math.max(10, w - margin * 2), y: margin + Math.random() * Math.max(10, h - margin * 2) };
}

function addRouter() {
  let name = val('router-name').trim().toUpperCase();
  if (!name) name = nextRouterName();
  if (!/^[A-Z0-9]{1,4}$/.test(name)) {
    appendLog(`Invalid router name "${name}" — use up to 4 letters/digits`, 'err');
    return;
  }
  if (state.routers[name]) {
    appendLog(`Router ${name} already exists`, 'err');
    return;
  }
  const { x, y } = findRandomPosition();
  state.routers[name] = { name, x, y };
  $('router-name').value = '';
  resetConvergenceState();
  refreshSelectors();
  renderNodeList();
  refreshRoutingUI();
  appendLog(`Added router ${name}`, 'ok');
}

function removeRouter(name) {
  delete state.routers[name];
  state.links = state.links.filter(l => l.a !== name && l.b !== name);
  if (state.hoverNode === name) state.hoverNode = null;
  cancelPacketAnimation();
  resetConvergenceState();
  refreshSelectors();
  renderNodeList();
  refreshRoutingUI();
  appendLog(`Removed router ${name}`, 'warn');
}

/* ---------------- links ---------------- */
function addLink() {
  const from = val('link-from'), to = val('link-to');
  const cost = Math.max(1, Math.min(99, parseInt(val('link-cost'), 10) || 1));
  if (!from || !to) { appendLog('Select both routers to connect', 'err'); return; }
  if (from === to) { appendLog('Cannot connect a router to itself', 'err'); return; }
  if (findLink(from, to)) { appendLog(`${from} – ${to} is already connected`, 'err'); return; }
  state.links.push({ id: uid(), a: from, b: to, cost, broken: false });
  markTopologyDirty();
  refreshRoutingUI();
  appendLog(`Connected ${from} – ${to} (cost ${cost})`, 'ok');
}

function openModal(link) {
  state.selectedLink = link;
  state.selectedLinkId = link.id;
  $('modal-title').textContent = `Link: ${link.a} — ${link.b}`;
  $('modal-cost').value = link.cost;
  $('modal-break-btn').style.display = link.broken ? 'none' : 'block';
  $('modal-restore-btn').style.display = link.broken ? 'block' : 'none';
  $('modal').classList.add('show');
  redraw();
}

function closeModalNow() {
  $('modal').classList.remove('show');
  state.selectedLink = null;
  state.selectedLinkId = null;
  redraw();
}

function closeModal(event) {
  if (event.target.id === 'modal') closeModalNow();
}

function saveModal() {
  const l = state.selectedLink;
  if (!l) return;
  const cost = Math.max(1, Math.min(99, parseInt(val('modal-cost'), 10) || 1));
  l.cost = cost;
  markTopologyDirty();
  refreshRoutingUI();
  appendLog(`Updated ${l.a} – ${l.b} cost to ${cost}`, 'ok');
  closeModalNow();
}

function deleteModalLink() {
  const l = state.selectedLink;
  if (!l) return;
  state.links = state.links.filter(x => x.id !== l.id);
  markTopologyDirty();
  refreshRoutingUI();
  appendLog(`Deleted link ${l.a} – ${l.b}`, 'warn');
  closeModalNow();
}

function breakModalLink() {
  const l = state.selectedLink;
  if (!l) return;
  l.broken = true;
  markTopologyDirty();
  refreshRoutingUI();
  appendLog(`Link ${l.a} – ${l.b} FAILED — simulating outage`, 'warn');
  closeModalNow();
}

function restoreModalLink() {
  const l = state.selectedLink;
  if (!l) return;
  l.broken = false;
  markTopologyDirty();
  refreshRoutingUI();
  appendLog(`Link ${l.a} – ${l.b} restored`, 'ok');
  closeModalNow();
}

/* ---------------- algorithm controls ---------------- */
function stepAlgo() {
  if (routerNames().length === 0) { appendLog('Add routers first', 'err'); return; }
  setLed('busy');
  const changed = stepAlgorithm();
  refreshRoutingUI();
  if (state.algo === 'dvr' && !state.converged && state.risingStreak === 4) {
    appendLog(`Step ${state.step}: costs still rising toward ${INF} — classic count-to-infinity pattern (try Split Horizon / Poison Reverse)`, 'warn');
  }
  appendLog(`Step ${state.step}: ${changed ? 'tables updated' : 'no change'} — ${state.converged ? 'converged' : 'not converged'}`, changed ? 'info' : 'ok');
  setLed(state.converged ? 'ok' : '');
}

async function runToConverge() {
  if (routerNames().length === 0) { appendLog('Add routers first', 'err'); return; }
  const token = ++state.runToken;
  state.running = true;
  setLed('busy');
  const t0 = performance.now();

  const snapshots = [];
  let guard = state.algo === 'dvr' ? 80 : 3;
  let changed = true;
  while (changed && guard-- > 0) {
    changed = stepAlgorithm();
    snapshots.push({
      tables: deepCloneTables(state.tables),
      step: state.step,
      converged: state.converged,
      rising: state.risingStreak,
    });
    if (state.converged) break;
  }
  const elapsedMs = performance.now() - t0;

  for (const snap of snapshots) {
    if (token !== state.runToken) return; // superseded by a reset/new run
    state.tables = snap.tables;
    state.step = snap.step;
    state.converged = snap.converged;
    state.risingStreak = snap.rising;
    refreshRoutingUI();
    if (!snap.converged && state.algo === 'dvr' && snap.rising === 4) {
      appendLog(`Step ${snap.step}: costs still rising — classic count-to-infinity pattern`, 'warn');
    }
    await sleep(85);
  }
  if (token !== state.runToken) return;

  appendLog(
    `${state.algo.toUpperCase()} ${state.converged ? 'converged' : 'hit safety cap'} in ${snapshots.length} step${snapshots.length === 1 ? '' : 's'} — ${elapsedMs.toFixed(2)}ms of actual compute`,
    state.converged ? 'ok' : 'warn'
  );
  state.running = false;
  setLed(state.converged ? 'ok' : '');
}

function resetAll() {
  cancelPacketAnimation();
  state.runToken++;
  state.routers = {};
  state.links = [];
  state.tables = {};
  state.step = 0;
  state.converged = false;
  state.risingStreak = 0;
  state.lastTotalCost = 0;
  state.selectedLink = null;
  state.selectedLinkId = null;
  state.hoverNode = null;
  state.hoverLink = null;
  state.dragging = null;
  state.running = false;
  closeModalNow();
  $('log-area').innerHTML = '';
  refreshSelectors();
  renderNodeList();
  refreshRoutingUI();
  setLed('');
  appendLog('Topology reset', 'info');
}

function toggleSplitHorizon() {
  state.splitHorizon = !state.splitHorizon;
  $('btn-split-horizon').textContent = `Split Horizon: ${state.splitHorizon ? 'On' : 'Off'}`;
  $('btn-split-horizon').classList.toggle('toggle-on', state.splitHorizon);
  markTopologyDirty();
  refreshRoutingUI();
  appendLog(`Split Horizon ${state.splitHorizon ? 'enabled' : 'disabled'}`, 'info');
}

function togglePoisonReverse() {
  state.poisonReverse = !state.poisonReverse;
  $('btn-poison-reverse').textContent = `Poison Reverse: ${state.poisonReverse ? 'On' : 'Off'}`;
  $('btn-poison-reverse').classList.toggle('toggle-on', state.poisonReverse);
  markTopologyDirty();
  refreshRoutingUI();
  appendLog(`Poison Reverse ${state.poisonReverse ? 'enabled' : 'disabled'}`, 'info');
}

/* ---------------- packet simulation ---------------- */
function simulatePacket() {
  const src = val('pkt-src'), dst = val('pkt-dst');
  if (!src || !dst) { appendLog('Pick a source and destination', 'err'); return; }
  if (src === dst) { appendLog('Source and destination must differ', 'err'); return; }
  if (!state.converged) { appendLog('Run the algorithm to convergence first (Step / Converge)', 'err'); return; }
  const path = tracePath(src, dst);
  if (!path) { appendLog(`No route from ${src} to ${dst} — unreachable`, 'err'); return; }
  appendLog(`Sending packet ${src} → ${dst} via ${path.join(' → ')}`, 'info');
  startPacketAnimation(path);
}

/* ---------------- topology generation ---------------- */
function placeOnCircle(names, cx, cy, radius) {
  names.forEach((name, i) => {
    const angle = (i / names.length) * Math.PI * 2 - Math.PI / 2;
    state.routers[name] = { name, x: cx + Math.cos(angle) * radius, y: cy + Math.sin(angle) * radius };
  });
}

function loadExampleTopology() {
  cancelPacketAnimation();
  state.routers = {};
  state.links = [];
  const { w, h } = canvasSize();
  const nx = f => f * w, ny = f => f * h;
  const layout = {
    A: [0.14, 0.5], B: [0.35, 0.25], C: [0.35, 0.75],
    D: [0.62, 0.5], E: [0.86, 0.5],
  };
  for (const name in layout) state.routers[name] = { name, x: nx(layout[name][0]), y: ny(layout[name][1]) };
  // A-B-C-A forms a small redundant cluster (rerouting works fine if a link
  // inside it fails); D-E is a single bridge link with no alternate path,
  // so breaking it fully isolates E and reliably reproduces count-to-infinity.
  const edges = [['A', 'B', 1], ['B', 'C', 1], ['A', 'C', 3], ['C', 'D', 1], ['D', 'E', 1]];
  for (const [a, b, cost] of edges) state.links.push({ id: uid(), a, b, cost, broken: false });

  resetConvergenceState();
  refreshSelectors();
  renderNodeList();
  refreshRoutingUI();
  appendLog('Loaded example topology — Converge, then break D–E (no alternate path) to trigger real count-to-infinity. Breaking A–B instead just reroutes via A–C.', 'info');
}

function generateLargeTopology() {
  cancelPacketAnimation();
  state.routers = {};
  state.links = [];
  const N = 32;
  const names = Array.from({ length: N }, (_, i) => 'R' + (i + 1));
  const { w, h } = canvasSize();
  const cx = w / 2, cy = h / 2, radius = Math.max(80, Math.min(w, h) * 0.42);
  placeOnCircle(names, cx, cy, radius);

  // random spanning tree guarantees full connectivity
  const shuffled = [...names].sort(() => Math.random() - 0.5);
  for (let i = 1; i < shuffled.length; i++) {
    const a = shuffled[i];
    const b = shuffled[Math.floor(Math.random() * i)];
    state.links.push({ id: uid(), a, b, cost: 1 + Math.floor(Math.random() * 9), broken: false });
  }
  // pad with random extra edges until we clear 100
  let tries = 0;
  while (state.links.length < 110 && tries < 4000) {
    tries++;
    const a = names[Math.floor(Math.random() * N)];
    const b = names[Math.floor(Math.random() * N)];
    if (a === b || findLink(a, b)) continue;
    state.links.push({ id: uid(), a, b, cost: 1 + Math.floor(Math.random() * 9), broken: false });
  }

  resetConvergenceState();
  refreshSelectors();
  renderNodeList();
  refreshRoutingUI();
  appendLog(`Generated ${names.length} routers / ${state.links.length} links — try Converge to see performance at scale`, 'info');
}

/* ---------------- selectors / lists / tables / logs ---------------- */
function refreshSelectors() {
  const names = routerNames().sort();
  const ids = ['link-from', 'link-to', 'pkt-src', 'pkt-dst'];
  for (const id of ids) {
    const el = $(id);
    const prev = el.value;
    el.innerHTML = '<option value="">—</option>' + names.map(n => `<option value="${n}">${n}</option>`).join('');
    if (names.includes(prev)) el.value = prev;
  }
  const rt = $('rt-select');
  const prevRt = rt.value;
  rt.innerHTML = '<option value="">All Routers</option>' + names.map(n => `<option value="${n}">${n}</option>`).join('');
  if (names.includes(prevRt)) rt.value = prevRt;
}

function renderNodeList() {
  const list = $('node-list');
  const names = routerNames().sort();
  if (names.length === 0) {
    list.innerHTML = '<div class="node-list-empty">No routers yet</div>';
    return;
  }
  list.innerHTML = names.map(n =>
    `<div class="node-chip"><span class="dot"></span>${n} · deg ${degreeOf(n)}<span class="rm" onclick="removeRouter('${n}')" title="Remove ${n}">✕</span></div>`
  ).join('');
}

function fmtCost(c) {
  return c >= INF ? '∞' : String(c);
}

function renderRoutingTable() {
  const sel = val('rt-select');
  const names = routerNames().sort();
  const container = $('rt-container');
  if (names.length === 0) {
    container.innerHTML = '<div class="rt-empty">No routers yet.</div>';
    return;
  }
  const targets = sel ? [sel] : names;
  container.innerHTML = targets.map(r => {
    const table = state.tables[r];
    if (!table) return '';
    const rows = names
      .filter(d => d !== r)
      .sort()
      .map(d => {
        const e = table[d] || { cost: INF, nextHop: null };
        const unreach = e.cost >= INF;
        return `<tr><td class="dest">${d}</td><td class="${unreach ? 'unreach' : ''}">${fmtCost(e.cost)}</td><td>${unreach ? '—' : (e.nextHop || '—')}</td></tr>`;
      }).join('');
    return `<div class="rt-card">
      <div class="rt-card-title"><span>${r}</span><span style="color:var(--text-dim);font-weight:400;">${degreeOf(r)} link${degreeOf(r) === 1 ? '' : 's'}</span></div>
      <table class="rt-table"><thead><tr><th>Dest</th><th>Cost</th><th>Next Hop</th></tr></thead><tbody>${rows || '<tr><td colspan="3" class="rt-empty">No other routers</td></tr>'}</tbody></table>
    </div>`;
  }).join('');
}

function updateBadges() {
  const algoBadge = $('algo-badge');
  algoBadge.textContent = state.algo === 'dvr' ? 'DVR' : 'LSA';
  algoBadge.className = 'badge ' + (state.algo === 'dvr' ? 'badge-teal' : 'badge-blue');

  const convBadge = $('conv-badge');
  if (routerNames().length === 0) {
    convBadge.textContent = 'Idle';
    convBadge.className = 'badge badge-amber';
  } else if (state.converged) {
    convBadge.textContent = 'Converged';
    convBadge.className = 'badge badge-green';
  } else if (state.algo === 'dvr' && state.risingStreak >= 4) {
    convBadge.textContent = 'Count-to-Infinity';
    convBadge.className = 'badge badge-coral';
  } else {
    convBadge.textContent = 'Not Converged';
    convBadge.className = 'badge badge-amber';
  }
}

function updateStatChips() {
  $('node-count').textContent = routerNames().length;
  $('edge-count').textContent = state.links.length;
}

function updateStepUI() {
  const info = $('step-info');
  if (routerNames().length === 0) {
    info.textContent = 'Step 0 — add routers to begin';
    $('step-fill').style.width = '0%';
    return;
  }
  info.textContent = `Step ${state.step} — ${state.converged ? 'Converged' : 'Not converged'}`;
  const pct = state.converged ? 100 : Math.min(90, state.step * 12);
  $('step-fill').style.width = pct + '%';
}

function setLed(mode) {
  const led = $('status-led');
  led.className = 'status-led' + (mode ? ' ' + mode : '');
  $('status-text').textContent = mode === 'busy' ? 'Computing…' : (mode === 'ok' ? 'Converged' : 'Ready');
}

function appendLog(text, type = 'info') {
  const area = $('log-area');
  const line = document.createElement('div');
  line.className = 'log-line ' + type;
  const t = new Date().toLocaleTimeString([], { hour12: false });
  line.innerHTML = `<span class="t">${t}</span>${escapeHtml(text)}`;
  area.appendChild(line);
  while (area.children.length > 250) area.removeChild(area.firstChild);
  area.scrollTop = area.scrollHeight;
}

function escapeHtml(s) {
  return s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
}

function refreshRoutingUI() {
  renderNodeList();
  renderRoutingTable();
  updateBadges();
  updateStatChips();
  updateStepUI();
  redraw();
}

/* ---------------- canvas mouse interaction ---------------- */
function relPos(e) {
  const rect = canvas.getBoundingClientRect();
  return { x: e.clientX - rect.left, y: e.clientY - rect.top };
}

function nodeTooltipHtml(name) {
  const deg = degreeOf(name);
  const entry = state.tables[name];
  return `<b>${name}</b><br>${deg} connection${deg === 1 ? '' : 's'}<br>${state.mode === 'move' ? 'Drag to reposition' : 'Switch to Move to drag'}`;
}

function linkTooltipHtml(link) {
  const status = link.broken ? '<span class="warn">FAILED</span>' : 'active';
  return `<b>${link.a} — ${link.b}</b><br>cost ${link.cost} · ${status}<br>Click to edit`;
}

function wireCanvasEvents() {
  canvas.addEventListener('mousedown', e => {
    const { x, y } = relPos(e);
    if (state.mode === 'move') {
      const hit = hitTestNode(x, y);
      if (hit) {
        state.dragging = hit;
        canvas.classList.add('dragging');
      }
    }
  });

  canvas.addEventListener('mousemove', e => {
    const { x, y } = relPos(e);
    if (state.dragging) {
      const { w, h } = canvasSize();
      const n = state.routers[state.dragging];
      n.x = Math.max(NODE_R + 4, Math.min(w - NODE_R - 4, x));
      n.y = Math.max(NODE_R + 4, Math.min(h - NODE_R - 4, y));
      redraw();
      return;
    }
    const nodeHit = hitTestNode(x, y);
    const linkHit = nodeHit ? null : hitTestLink(x, y);
    let dirty = false;
    if (nodeHit !== state.hoverNode) { state.hoverNode = nodeHit; dirty = true; }
    const linkId = linkHit ? linkHit.id : null;
    if (linkId !== state.hoverLink) { state.hoverLink = linkId; dirty = true; }
    if (dirty) redraw();
    canvas.classList.toggle('hover-link', !!linkHit && state.mode === 'view');

    if (nodeHit) showTooltip(x, y, nodeTooltipHtml(nodeHit));
    else if (linkHit) showTooltip(x, y, linkTooltipHtml(linkHit));
    else hideTooltip();
  });

  canvas.addEventListener('mouseup', () => {
    if (state.dragging) {
      state.dragging = null;
      canvas.classList.remove('dragging');
    }
  });

  canvas.addEventListener('mouseleave', () => {
    if (state.dragging) { state.dragging = null; canvas.classList.remove('dragging'); }
    state.hoverNode = null;
    state.hoverLink = null;
    hideTooltip();
    redraw();
  });

  canvas.addEventListener('click', e => {
    if (state.mode !== 'view') return;
    const { x, y } = relPos(e);
    const linkHit = hitTestLink(x, y);
    if (linkHit) openModal(linkHit);
  });
}

function wireMiscEvents() {
  $('router-name').addEventListener('keydown', e => { if (e.key === 'Enter') addRouter(); });
  $('link-cost').addEventListener('keydown', e => { if (e.key === 'Enter') addLink(); });
}
