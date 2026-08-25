/* ===========================================================
   render.js — canvas drawing, hit-testing, packet animation
   =========================================================== */

const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');
const canvasArea = document.getElementById('canvas-area');
const tooltipEl = document.getElementById('tooltip');
const hintEl = document.getElementById('canvas-hint');

const NODE_R = 20;
let dpr = window.devicePixelRatio || 1;

function resizeCanvas() {
  dpr = window.devicePixelRatio || 1;
  const w = canvasArea.clientWidth;
  const h = canvasArea.clientHeight;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  canvas.style.width = w + 'px';
  canvas.style.height = h + 'px';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  redraw();
}
window.addEventListener('resize', resizeCanvas);

function canvasSize() {
  return { w: canvasArea.clientWidth, h: canvasArea.clientHeight };
}

/* -------- colors -------- */
const COLORS = {
  grid: 'rgba(255,255,255,0.035)',
  link: '#2a3a4a',
  linkActiveDVR: '#2dd4bf',
  linkActiveLSA: '#5aa4f5',
  linkBroken: '#f6716b',
  linkCostBg: '#0f151d',
  nodeFill: '#182230',
  nodeBorder: '#3a4a5c',
  nodeBorderHover: '#e7edf4',
  nodeText: '#e7edf4',
  nodeGlow: '#2dd4bf',
  packet: '#f5b942',
  pathHighlight: '#f5b942',
};

function algoColor() {
  return state.algo === 'dvr' ? COLORS.linkActiveDVR : COLORS.linkActiveLSA;
}

/* -------- main draw -------- */
function redraw() {
  const { w, h } = canvasSize();
  ctx.clearRect(0, 0, w, h);
  drawGrid(w, h);

  const names = routerNames();
  hintEl.classList.toggle('hidden', names.length > 0);

  // links
  for (const l of state.links) drawLink(l);

  // packet path highlight (drawn under nodes, over links)
  if (state.packet) drawPacketPath();

  // nodes
  for (const name of names) drawNode(name);

  // packet dot (on top)
  if (state.packet) drawPacketDot();
}

function drawGrid(w, h) {
  const step = 28;
  ctx.strokeStyle = COLORS.grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = (w % step) / 2; x < w; x += step) {
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, h);
  }
  for (let y = (h % step) / 2; y < h; y += step) {
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(w, y + 0.5);
  }
  ctx.stroke();
}

function drawLink(l) {
  const a = state.routers[l.a], b = state.routers[l.b];
  if (!a || !b) return;
  const isHover = state.hoverLink === l.id;
  const isSelected = state.selectedLinkId === l.id;

  ctx.save();
  if (l.broken) {
    ctx.strokeStyle = COLORS.linkBroken;
    ctx.setLineDash([6, 5]);
    ctx.lineWidth = isHover ? 2.5 : 1.6;
  } else {
    ctx.strokeStyle = isHover || isSelected ? algoColor() : COLORS.link;
    ctx.setLineDash([]);
    ctx.lineWidth = isHover || isSelected ? 2.4 : 1.4;
  }
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

  // cost label at midpoint
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  ctx.save();
  ctx.font = '600 10.5px "IBM Plex Mono", monospace';
  const label = l.broken ? '✕' : String(l.cost);
  const tw = ctx.measureText(label).width;
  ctx.fillStyle = COLORS.linkCostBg;
  roundRect(mx - tw / 2 - 5, my - 9, tw + 10, 18, 5);
  ctx.fill();
  ctx.strokeStyle = l.broken ? COLORS.linkBroken : (isHover ? algoColor() : '#2a3a4a');
  ctx.lineWidth = 1;
  roundRect(mx - tw / 2 - 5, my - 9, tw + 10, 18, 5);
  ctx.stroke();
  ctx.fillStyle = l.broken ? COLORS.linkBroken : '#c7d3e0';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, mx, my + 0.5);
  ctx.restore();
}

function drawNode(name) {
  const n = state.routers[name];
  const isHover = state.hoverNode === name;
  const isDragging = state.dragging === name;

  ctx.save();
  if (isHover || isDragging) {
    ctx.shadowColor = COLORS.nodeGlow;
    ctx.shadowBlur = 16;
  }
  ctx.beginPath();
  ctx.arc(n.x, n.y, NODE_R, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.nodeFill;
  ctx.fill();
  ctx.lineWidth = isHover || isDragging ? 2.2 : 1.6;
  ctx.strokeStyle = isHover || isDragging ? COLORS.nodeBorderHover : COLORS.nodeBorder;
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.font = '700 11.5px "IBM Plex Mono", monospace';
  ctx.fillStyle = COLORS.nodeText;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(name, n.x, n.y + 0.5);
  ctx.restore();
}

function drawPacketPath() {
  const { path } = state.packet;
  ctx.save();
  ctx.strokeStyle = COLORS.pathHighlight;
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 4;
  ctx.beginPath();
  for (let i = 0; i < path.length - 1; i++) {
    const a = state.routers[path[i]], b = state.routers[path[i + 1]];
    if (!a || !b) continue;
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
  }
  ctx.stroke();
  ctx.restore();
}

function drawPacketDot() {
  const p = state.packet;
  const a = state.routers[p.path[p.segIndex]];
  const b = state.routers[p.path[p.segIndex + 1]];
  if (!a || !b) return;
  const x = a.x + (b.x - a.x) * p.t;
  const y = a.y + (b.y - a.y) * p.t;
  ctx.save();
  ctx.shadowColor = COLORS.packet;
  ctx.shadowBlur = 14;
  ctx.beginPath();
  ctx.arc(x, y, 6, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.packet;
  ctx.fill();
  ctx.restore();
}

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/* -------- hit testing -------- */
function hitTestNode(x, y) {
  const names = routerNames();
  for (let i = names.length - 1; i >= 0; i--) {
    const n = state.routers[names[i]];
    if (Math.hypot(n.x - x, n.y - y) <= NODE_R + 2) return names[i];
  }
  return null;
}

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx, cy = ay + t * dy;
  return Math.hypot(px - cx, py - cy);
}

function hitTestLink(x, y) {
  let best = null, bestDist = 9;
  for (const l of state.links) {
    const a = state.routers[l.a], b = state.routers[l.b];
    if (!a || !b) continue;
    const d = distToSegment(x, y, a.x, a.y, b.x, b.y);
    if (d < bestDist) { bestDist = d; best = l; }
  }
  return best;
}

/* -------- packet animation loop -------- */
let packetRAF = null;
function startPacketAnimation(path) {
  cancelPacketAnimation();
  state.packet = { path, segIndex: 0, t: 0, speed: 0.02 };
  const step = () => {
    const p = state.packet;
    if (!p) return;
    p.t += p.speed;
    if (p.t >= 1) {
      p.t = 0;
      p.segIndex++;
      const arrivedAt = p.path[p.segIndex];
      if (p.segIndex >= p.path.length - 1) {
        redraw();
        appendLog(`Packet arrived at ${p.path[p.path.length - 1]}`, 'ok');
        state.packet = null;
        packetRAF = null;
        return;
      } else {
        appendLog(`Packet hop → ${arrivedAt}`, 'info');
      }
    }
    redraw();
    packetRAF = requestAnimationFrame(step);
  };
  packetRAF = requestAnimationFrame(step);
}
function cancelPacketAnimation() {
  if (packetRAF) cancelAnimationFrame(packetRAF);
  packetRAF = null;
  state.packet = null;
}

/* -------- tooltip -------- */
function showTooltip(x, y, html) {
  tooltipEl.innerHTML = html;
  const areaRect = canvasArea.getBoundingClientRect();
  let left = x + 16, top = y + 12;
  if (left + 200 > areaRect.width) left = x - 210;
  tooltipEl.style.left = left + 'px';
  tooltipEl.style.top = top + 'px';
  tooltipEl.classList.add('show');
}
function hideTooltip() {
  tooltipEl.classList.remove('show');
}
