// A small force layout on canvas. Drag points, scroll to zoom, arrow keys to step through points.
const COLOR = { subject: "#12324a", value: "#1f6fa8", document: "#47752a" };

export function drawGraph(canvas, data, clashing, onPick) {
  const c = canvas.getContext("2d"), stopper = new AbortController(), on = (t, f, o = {}) => canvas.addEventListener(t, f, { signal: stopper.signal, ...o });
  const nodes = data.nodes.map((n, i) => {
    const ring = { subject: 60, value: 170, document: 270 }[n.kind], a = i * 2.4;
    return { ...n, x: ring * Math.cos(a), y: ring * Math.sin(a), vx: 0, vy: 0, clash: n.kind === "value" && n.facts.some((f) => clashing.has(f)) };
  });
  const by = new Map(nodes.map((n) => [n.id, n])), edges = data.edges.map((e) => ({ ...e, a: by.get(e.from), b: by.get(e.to) }));
  let zoom = 1, px = 0, py = 0, heat = 1, frame = 0, drag = null, picked = null, lit = null, moved = false, touched = false;
  const size = (n) => (n.kind === "subject" ? 13 : n.kind === "document" ? 10 : 7);

  function step() {
    for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i], b = nodes[j], dx = a.x - b.x || 0.1, dy = a.y - b.y || 0.1, d2 = Math.max(200, dx * dx + dy * dy), f = (5200 * heat) / d2 / Math.sqrt(d2);
      a.vx += dx * f; a.vy += dy * f; b.vx -= dx * f; b.vy -= dy * f;
    }
    for (const { a, b } of edges) {
      const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, f = ((d - 105) / d) * 0.035 * heat;
      a.vx += dx * f; a.vy += dy * f; b.vx -= dx * f; b.vy -= dy * f;
    }
    for (const n of nodes) { if (n === drag) continue; n.vx = (n.vx - n.x * 0.004 * heat) * 0.82; n.vy = (n.vy - n.y * 0.006 * heat) * 0.82; n.x += n.vx; n.y += n.vy; }
    heat *= 0.985;
  }
  function fit() {
    if (touched || !nodes.length) return;
    const xs = nodes.map((n) => n.x), ys = nodes.map((n) => n.y), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    zoom = Math.min(1.6, (canvas.clientWidth - 150) / (x1 - x0 + 1), (canvas.clientHeight - 110) / (y1 - y0 + 1)); px = (-(x0 + x1) / 2) * zoom; py = (-(y0 + y1) / 2) * zoom - 12;
  }
  function paint() {
    const w = canvas.clientWidth, h = canvas.clientHeight, dpr = devicePixelRatio || 1;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, w, h);
    const X = (n) => w / 2 + px + n.x * zoom, Y = (n) => h / 2 + py + n.y * zoom, on = (n) => !lit || lit.has(n.id);
    for (const e of edges) {
      const strong = e.b.clash && e.a.kind === "subject";
      c.globalAlpha = on(e.a) && on(e.b) ? 1 : 0.12; c.strokeStyle = strong ? "#b3125f" : "#a9c0cc"; c.lineWidth = strong ? 2.5 : 1.2;
      c.beginPath(); c.moveTo(X(e.a), Y(e.a)); c.lineTo(X(e.b), Y(e.b)); c.stroke();
    }
    c.textAlign = "center"; c.lineJoin = "round";
    for (const n of nodes) {
      c.globalAlpha = on(n) ? 1 : 0.15; const r = size(n), x = X(n), y = Y(n);
      c.fillStyle = n.clash ? "#b3125f" : COLOR[n.kind];
      if (n.kind === "document") c.fillRect(x - r * 0.8, y - r, r * 1.6, r * 2); else { c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); }
      if (n === picked) { c.strokeStyle = "#b3125f"; c.lineWidth = 3; c.beginPath(); c.arc(x, y, r + 6, 0, 7); c.stroke(); }
      c.font = `${n.kind === "subject" ? "700 15px" : "13px"} Archivo`; c.lineWidth = 4; c.strokeStyle = "#fff"; c.fillStyle = n.clash ? "#b3125f" : "#12324a";
      if (n.kind === "value" && w < 600 && !lit && zoom < 1.4) continue; // too crowded on a phone until something is picked
      const label = n.label.length > 28 ? n.label.slice(0, 27) + "…" : n.label; c.strokeText(label, x, y + r + 15); c.fillText(label, x, y + r + 15);
    }
    c.globalAlpha = 1;
  }
  function tick() { if (heat > 0.02) { step(); fit(); } paint(); frame = heat > 0.02 || drag ? requestAnimationFrame(tick) : 0; }
  const wake = (h = 0) => { heat = Math.max(heat, h); if (!frame) frame = requestAnimationFrame(tick); };
  const at = (e) => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left - r.width / 2 - px) / zoom, (e.clientY - r.top - r.height / 2 - py) / zoom]; };
  const hit = ([x, y]) => nodes.findLast((n) => Math.hypot(n.x - x, n.y - y) < (size(n) + 8) / Math.min(zoom, 1.5));
  function pick(n) { picked = n; lit = new Set([n.id, ...edges.flatMap((e) => (e.a === n ? [e.b.id] : e.b === n ? [e.a.id] : []))]); onPick(n); wake(); }

  let pan = null;
  on("pointerdown", (e) => { canvas.setPointerCapture(e.pointerId); moved = false; drag = hit(at(e)) || null; pan = drag ? null : [e.clientX - px, e.clientY - py]; });
  on("pointermove", (e) => {
    if (drag) { const [x, y] = at(e); if (moved || Math.hypot(x - drag.x, y - drag.y) * zoom > 4) { moved = touched = true; drag.x = x; drag.y = y; wake(0.25); } }
    else if (pan) { moved = touched = true; px = e.clientX - pan[0]; py = e.clientY - pan[1]; wake(); }
    else canvas.style.cursor = hit(at(e)) ? "pointer" : "grab";
  });
  on("pointerup", () => { if (!moved) { if (drag) pick(drag); else { lit = picked = null; wake(); } } drag = pan = null; });
  on("pointercancel", () => { drag = pan = null; });
  on("wheel", (e) => { e.preventDefault(); touched = true; zoom = Math.min(4, Math.max(0.2, zoom * Math.exp(-e.deltaY * 0.0012))); wake(); }, { passive: false });
  on("keydown", (e) => {
    const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (d && nodes.length) { e.preventDefault(); pick(nodes[(nodes.indexOf(picked) + d + nodes.length) % nodes.length]); }
  });
  addEventListener("resize", () => { fit(); wake(); }, { signal: stopper.signal });
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) { while (heat > 0.02) step(); fit(); paint(); } else wake();

  return {
    stop() { cancelAnimationFrame(frame); stopper.abort(); },
    focus(ids) { picked = null; const s = new Set(ids); lit = new Set(nodes.filter((n) => n.facts.some((f) => s.has(f))).map((n) => n.id)); wake(); },
  };
}
