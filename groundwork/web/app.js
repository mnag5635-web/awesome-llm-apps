import { drawGraph } from "./graph.js";

const $ = (id) => document.getElementById(id);
// Text always goes in as text nodes, so nothing from a feed, file or model can run as code.
export function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k === "class" ? (n.className = v) : k.startsWith("aria") ? n.setAttribute(k, v) : (n[k] = v);
  n.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
  return n;
}
const link = (href, text) => el("a", { href: /^https?:/.test(href) ? href : "#", target: "_blank", rel: "noreferrer" }, text);
const money = (n) => (n < 0 ? "-$" : "$") + new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(Math.abs(n));
const ago = (h) => (h < 1 ? "less than an hour ago" : h < 48 ? `${Math.round(h)} h ago` : `${Math.round(h / 24)} days ago`);
const count = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const using = () => ({ provider: $("provider").value, model: $("model").value });

async function api(path, body) {
  const form = body instanceof FormData;
  let r;
  try {
    r = await fetch("/api/" + path, body === undefined ? {} : { method: "POST", body: form ? body : JSON.stringify(body), headers: form ? {} : { "Content-Type": "application/json" } });
  } catch { throw new Error("Groundwork has stopped. Start it again with run.py."); }
  if (!r.ok) {
    const d = (await r.json().catch(() => ({}))).detail;
    throw new Error(typeof d === "string" ? d : "Check the values you entered.");
  }
  return r;
}
const json = async (...a) => (await api(...a)).json();
async function busy(button, work) {
  button.disabled = true;
  try { return await work(); } finally { button.disabled = false; }
}

// Navigation
function route() {
  const id = ["radar", "venture", "evidence"].includes(location.hash.slice(1)) ? location.hash.slice(1) : null;
  if (!id && location.hash) return; // a source link such as #src3
  for (const s of document.querySelectorAll(".tool")) s.hidden = s.id !== (id || "radar");
  for (const a of document.querySelectorAll("nav a")) a.hash === "#" + (id || "radar") ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current");
  scrollTo(0, 0);
  if (id === "evidence") json("evidence").then(showEvidence, (e) => ($("docstatus").textContent = e.message));
}
addEventListener("hashchange", route);

// Models
async function loadModels() {
  const p = $("provider").value;
  $("model").replaceChildren(el("option", { value: "" }, "Loading"));
  $("modelnote").textContent = "";
  try {
    const { models } = await json("models?provider=" + p);
    if (p !== $("provider").value) return;
    $("model").replaceChildren(...models.map((m) => el("option", { value: m }, m)));
    if (!models.length) throw new Error("No models are installed. Run: ollama pull <model>");
    try { const s = localStorage.getItem("model:" + p); if (models.includes(s)) $("model").value = s; } catch {}
  } catch (e) {
    if (p !== $("provider").value) return;
    $("model").replaceChildren(el("option", { value: "" }, "None"));
    $("modelnote").textContent = e.message;
  }
}
$("provider").onchange = loadModels;
$("model").onchange = () => { try { localStorage.setItem("model:" + $("provider").value, $("model").value); } catch {} };

// Signal Radar
const PARTS = { fresh: ["Freshness", 35], traction: ["Traction", 25], coverage: ["Coverage", 20], fit: ["Topic fit", 20] };
const heading = (text) => el("h3", {}, text);
const list = (tag, rows) => el(tag, {}, rows.map((r) => el("li", {}, r)));

$("scan").onsubmit = (ev) => {
  ev.preventDefault();
  busy(ev.submitter, async () => {
    $("scanstatus").textContent = "Reading live sources";
    try {
      const d = await json("radar/scan", { lens: document.querySelector("[name=lens]:checked").value, extra: $("extra").value });
      const failed = d.status.filter((s) => !s.ok);
      $("scanstatus").replaceChildren(
        `Fetched ${new Date(d.fetched_at).toLocaleString()}. ${d.items.length} stories from ${d.status.length - failed.length} of ${d.status.length} searches.`,
        failed.length ? el("div", { class: "bad" }, "Could not read: " + failed.map((s) => `${s.source} “${s.query}” (${s.error})`).join(", ")) : "");
      $("stories").replaceChildren(...d.items.map((s) => {
        const b = el("button", { type: "button", class: "story", "aria-pressed": "false" },
          el("span", { class: "score", title: "Score out of 100" }, String(s.score)),
          el("span", {}, el("h3", {}, s.title), el("small", {}, `${s.publishers.slice(0, 3).join(", ")}, ${ago(s.age_hours)}`)));
        b.onclick = () => {
          document.querySelectorAll(".story").forEach((x) => x.setAttribute("aria-pressed", x === b));
          showStory(s);
          if (innerWidth <= 1000) $("brief").scrollIntoView();
        };
        return el("li", {}, b);
      }));
    } catch (e) { $("scanstatus").replaceChildren(el("span", { class: "bad" }, e.message)); }
  });
};

function showStory(s) {
  const out = el("div", { class: "stack" });
  const lang = el("select", {}, ["English", "Telugu", "Hindi", "Tamil"].map((l) => el("option", {}, l)));
  const len = el("select", {}, [[30, "30 seconds"], [60, "1 minute"], [150, "2.5 minutes"]].map(([v, t]) => el("option", { value: v, selected: v === 60 }, t)));
  const go = el("button", { type: "button" }, "Write video plan");
  go.onclick = () => busy(go, async () => {
    out.replaceChildren(el("p", { class: "empty" }, "Writing the plan"));
    try {
      const b = await json("radar/brief", { story: s, language: lang.value, seconds: +len.value, ...using() });
      out.replaceChildren(el("p", { class: "hook" }, b.hook), el("p", {}, b.angle), heading("Titles"), list("ol", b.titles), heading("Script"),
        el("div", {}, b.beats.map((x) => el("div", { class: "beat" }, el("span", {}, x.seconds), el("span", {}, x.voiceover), el("small", {}, x.visual)))),
        heading("Check before publishing"), b.verify.length ? list("ul", b.verify) : el("p", {}, "The model listed nothing. Read the article yourself first."),
        heading("Caption"), el("p", {}, b.caption));
    } catch (e) { out.replaceChildren(el("p", { class: "bad" }, e.message)); }
  });
  const parts = el("div", { class: "parts" });
  for (const [k, [name, max]] of Object.entries(PARTS)) {
    const bar = el("i"); bar.style.width = (100 * s.parts[k]) / max + "%";
    parts.append(el("span", {}, name), el("span", { class: "track" }, bar), el("span", {}, `${s.parts[k]} of ${max}`));
  }
  $("brief").replaceChildren(el("div", { class: "stack" }, el("h2", {}, s.title), s.summary && el("p", {}, s.summary), parts,
    s.matched.length > 0 && el("p", { class: "empty" }, "Matched: " + s.matched.join(", ")),
    el("ul", { class: "plain" }, s.links.map((l) => el("li", {}, link(l.url, l.publisher), " ", l.title))),
    s.thread && el("p", {}, link(s.thread, `Discussion with ${s.comments} comments`)),
    el("div", { class: "row" }, el("label", {}, "Language ", lang), el("label", {}, "Length ", len), go), out));
}

// Venture Scout
const FIELDS = [["customers", "Customers today", 10], ["price_usd", "Price per month ($)", 99], ["growth_pct", "New customers per month (%)", 15], ["churn_pct", "Lost per month (%)", 3],
  ["margin_pct", "Gross margin (%)", 75], ["cac_usd", "Cost to win one ($)", 300], ["fixed_costs_usd", "Fixed costs per month ($)", 25000], ["raise_usd", "Money raised ($)", 1000000]];
$("assume").append(...FIELDS.map(([id, name, v]) => el("label", {}, name, el("input", { type: "number", id: "a_" + id, value: v, min: 0, step: "any", required: true, max: id.endsWith("pct") ? 100 : 1e10 }))));
const IDEAS = [
  ["Land title check for India", "India", "Banks and property buyers", "AI that reads Indian sale deeds, encumbrance certificates and revenue records, then flags ownership gaps and area mismatches before a buyer or bank commits."],
  ["Closing risk for US homes", "US", "Title companies and lenders", "AI that reviews title commitments, HOA documents and permits for US home sales and lists what could delay or kill the closing."],
  ["Upkeep for AI agents", "US", "Platform teams at large companies", "A service that watches AI agents in production, detects when behavior drifts, and rolls back prompts, tools and models automatically."]];
$("starters").append(...IDEAS.map(([name, market, who, text]) => el("button", { type: "button", class: "quiet", onclick: () => { $("idea").value = text; $("market").value = market; $("customer").value = who; } }, name)));
const assumptions = () => Object.fromEntries(FIELDS.map(([id]) => [id, +$("a_" + id).value]));

let finance, record;
function showFinance(d) {
  finance = d;
  const g = $("chart"), dpr = devicePixelRatio || 1, w = g.clientWidth, h = 260;
  if (!w) return;
  g.width = w * dpr; g.height = h * dpr;
  const c = g.getContext("2d"); c.scale(dpr, dpr); c.font = "13px Archivo"; c.textBaseline = "middle";
  const all = Object.values(d).flatMap((s) => s.rows.map((r) => r.cash));
  const lo = Math.min(0, ...all), hi = Math.max(1, ...all), X = (m) => 62 + ((w - 122) * (m - 1)) / 35, Y = (v) => 12 + (h - 46) * (1 - (v - lo) / (hi - lo));
  for (const v of [...new Set([lo, 0, hi])]) { c.strokeStyle = v === 0 ? "#12324a" : "#d3e0e7"; c.beginPath(); c.moveTo(62, Y(v)); c.lineTo(w - 60, Y(v)); c.stroke(); c.fillStyle = "#4b6577"; c.textAlign = "right"; c.fillText(money(v), 54, Y(v)); }
  c.textAlign = "center"; for (const m of [1, 12, 24, 36]) c.fillText("Month " + m, X(m), h - 10);
  const ends = Object.entries(d).map(([k, s]) => ({ k, y: Y(s.rows[35].cash) })).sort((a, b) => a.y - b.y);
  ends.forEach((e, i) => { if (i) e.y = Math.max(e.y, ends[i - 1].y + 16); });
  const over = Math.max(0, ends[2].y - (h - 34)); ends.forEach((e) => (e.y -= over));
  const color = { bear: "#b3125f", base: "#12324a", bull: "#47752a" };
  for (const [k, s] of Object.entries(d)) { c.strokeStyle = color[k]; c.lineWidth = k === "base" ? 3 : 2; c.beginPath(); s.rows.forEach((r) => c.lineTo(X(r.month), Y(r.cash))); c.stroke(); }
  c.textAlign = "left"; for (const e of ends) { c.fillStyle = color[e.k]; c.fillText(e.k[0].toUpperCase() + e.k.slice(1), w - 52, e.y); }
  $("finance").querySelector("figcaption").textContent = d.base.cash_out_month ? `On your assumptions, cash runs out in month ${d.base.cash_out_month}` : "On your assumptions, cash lasts all 36 months";
  g.setAttribute("aria-label", "Cash balance over 36 months for bear, base and bull cases");
  $("figures").replaceChildren(el("table", {}, el("thead", {}, el("tr", {}, ["Case", "Yearly revenue at month 36", "Cash runs out", "Lowest cash", "Lifetime value / cost to win"].map((t) => el("th", {}, t)))),
    el("tbody", {}, Object.entries(d).map(([k, s]) => el("tr", {}, el("th", {}, k[0].toUpperCase() + k.slice(1)), [money(s.arr), s.cash_out_month ? "Month " + s.cash_out_month : "No", money(s.lowest_cash), s.ltv_cac ?? "n/a"].map((t) => el("td", {}, String(t))))))));
}
let timer;
$("assume").oninput = () => { clearTimeout(timer); timer = setTimeout(() => $("scout").checkValidity() || FIELDS.every(([i]) => $("a_" + i).validity.valid) ? json("venture/numbers", assumptions()).then(showFinance, () => {}) : 0, 250); };
addEventListener("resize", () => finance && showFinance(finance));

function cited(text, bad, href) {
  const p = el("p", { class: "prose" });
  let at = 0;
  for (const m of text.matchAll(/\[(\d+(?:\s*,\s*\d+)*)\]/g)) {
    p.append(text.slice(at, m.index).replaceAll("**", ""));
    for (const n of m[1].split(",").map(Number)) p.append(bad.includes(n) ? el("span", { class: "cite fake", title: "This source does not exist" }, `[${n}]`) : href(n));
    at = m.index + m[0].length;
  }
  p.append(text.slice(at).replaceAll("**", ""));
  return p;
}
const sourceLink = (n) => { const a = el("a", { class: "cite", href: "#src" + n }, `[${n}]`); return a; };

function onEvent(e) {
  if (e.type === "stage") $("progress").textContent = e.text;
  if (e.type === "finance") showFinance(e.data);
  if (e.type === "error") $("progress").replaceChildren(el("span", { class: "bad" }, e.text));
  if (e.type === "evidence") {
    record.evidence = e.data;
    const failed = e.status.filter((s) => !s.ok);
    $("sources").replaceChildren(heading(`Evidence: ${e.data.length} headlines`), el("p", { class: "audit" }, `Fetched ${new Date(e.fetched_at).toLocaleString()} for: ${e.queries.join(", ")}. The memo sees these headlines, not the full articles.`),
      failed.length ? el("p", { class: "bad" }, `${failed.length} of ${e.status.length} searches failed (${[...new Set(failed.map((s) => s.source + " " + s.error))].join(", ")}).`) : "",
      el("ol", {}, e.data.map((s) => el("li", { id: "src" + s.n }, `[${s.n}] `, link(s.url, s.title), " ", el("small", {}, `${s.publisher}, ${s.published.slice(0, 10)}`)))));
  }
  if (e.type === "section") {
    record.sections.push(e);
    const a = e.audit, notes = [`${count(a.cited.length, "source")} cited`];
    if (a.invalid.length) notes.push(`${count(a.invalid.length, "made-up citation")} struck out`);
    $("memo").append(el("article", {}, heading(e.title), cited(e.text, a.invalid, sourceLink), el("p", { class: "audit" }, notes.join(", ") + "."),
      a.unsourced.length > 0 && el("details", { class: "audit" }, el("summary", {}, `${count(a.unsourced.length, "figure")} without a source`), list("ul", a.unsourced))));
  }
  if (e.type === "verdict") {
    record.verdict = e.data; const v = e.data;
    const names = { problem: "Problem", market: "Market", timing: "Timing", advantage: "Advantage", distribution: "Distribution", capital_fit: "Fit for venture money" };
    $("verdict").replaceChildren(el("p", { class: "total" }, `${v.total} out of 100`), el("p", {}, el("b", {}, "Fatal flaw: "), v.fatal_flaw), el("p", {}, el("b", {}, "Do next: "), v.next_step),
      el("table", {}, el("tbody", {}, Object.entries(v.scores).map(([k, s]) => el("tr", {}, el("th", {}, names[k]), el("td", {}, `${s.score} of 5`), el("td", {}, s.reason))))));
  }
}
$("scout").onsubmit = (ev) => {
  ev.preventDefault();
  busy(ev.submitter, async () => {
    for (const id of ["memo", "sources", "verdict"]) $(id).replaceChildren();
    $("save").hidden = true;
    record = { idea: $("idea").value, market: $("market").value, sections: [], evidence: [] };
    let failed = false;
    try {
      const r = await api("venture/run", { idea: record.idea, market: record.market, customer: $("customer").value, assumptions: assumptions(), ...using() });
      const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
      for (let buf = ""; ;) {
        const { value, done } = await reader.read();
        if (done) break;
        const lines = (buf + value).split("\n"); buf = lines.pop();
        for (const l of lines) { const e = JSON.parse(l); failed ||= e.type === "error"; onEvent(e); }
      }
      if (!failed) $("progress").textContent = "Done";
    } catch (e) { $("progress").replaceChildren(el("span", { class: "bad" }, e.message)); }
    $("save").hidden = !record.evidence.length && !record.sections.length;
  });
};
$("save").onclick = () => {
  const lines = [`# Idea test`, "", record.idea, "", `Market: ${record.market}`, `Created: ${new Date().toLocaleString()}`, ""];
  if (record.verdict) lines.push(`## Score: ${record.verdict.total} out of 100`, "", `Fatal flaw: ${record.verdict.fatal_flaw}`, "", `Do next: ${record.verdict.next_step}`, "");
  if (finance) lines.push("## 36-month numbers", "", ...Object.entries(finance).map(([k, s]) => `- ${k}: ${money(s.arr)} yearly revenue, cash ${s.cash_out_month ? "runs out in month " + s.cash_out_month : "lasts"}`), "");
  for (const s of record.sections) {
    lines.push(`## ${s.title}`, "", s.text, "");
    if (s.audit.invalid.length) lines.push(`Citations that do not exist: ${s.audit.invalid.join(", ")}`, "");
  }
  lines.push("## Sources", "", ...record.evidence.map((e) => `${e.n}. ${e.title} (${e.publisher}, ${e.published.slice(0, 10)}) ${e.url}`));
  const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/markdown" }));
  el("a", { href: url, download: "idea-test.md" }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

// Evidence Graph
let state;
function factCard(f) {
  const text = state.docs[f.doc] || "", a = Math.max(0, f.start - 50), b = Math.min(text.length, f.end + 50);
  return el("div", { class: "fact" }, el("b", {}, f.predicate === "mentioned in" ? f.subject : `${f.predicate[0].toUpperCase() + f.predicate.slice(1)}: ${f.value}`),
    el("span", {}, `[${f.id}] ${f.doc}`), el("blockquote", {}, a > 0 && "…", text.slice(a, f.start), el("mark", {}, text.slice(f.start, f.end)), text.slice(f.end, b), b < text.length && "…"));
}
function showFacts(title, ids) {
  const facts = state.facts.filter((f) => ids.includes(f.id));
  $("detail").replaceChildren(heading(title), ...facts.map(factCard));
  $("detail").scrollTop = 0;
}
let mapView;
function showEvidence(d) {
  state = d;
  const n = Object.keys(d.docs).length, facts = d.facts.filter((f) => f.predicate !== "mentioned in").length;
  const notes = [];
  if (d.added !== undefined) notes.push(`Added ${count(d.added, "fact")}. Rejected ${d.rejected} that did not match the document.`);
  if (n) notes.push(`${count(n, "document")}, ${count(facts, "fact")}`);
  $("docstatus").replaceChildren(notes.join(" "), ...(d.problems || []).map((p) => el("div", { class: "bad" }, p)));
  $("deepen").disabled = $("clear").disabled = !n;
  $("conflicts").replaceChildren(heading(!n ? "Start here" : d.conflicts.length ? `${count(d.conflicts.length, "thing")} to resolve` : "No disagreements found"),
    n ? "" : el("p", { class: "empty" }, "Add deeds, revenue records or any PDF or text file. Files stay on this computer unless you choose a cloud model."),
    ...d.conflicts.map((c) => {
      const values = [...new Set(d.facts.filter((f) => c.facts.includes(f.id)).map((f) => f.value))];
      return el("button", { type: "button", class: "clash " + c.level, onclick: () => { showFacts(`${c.subject}: ${c.predicate}`, c.facts); mapView?.focus(c.facts); } },
        el("b", {}, `${c.subject}: ${c.predicate}`), el("span", {}, values.join(" / ")), el("br"), el("span", {}, c.note));
    }));
  $("detail").replaceChildren(n ? el("p", { class: "empty" }, "Select a point on the map or a disagreement to read the exact words behind it.") : "");
  mapView?.stop();
  mapView = drawGraph($("graph"), d.graph, new Set(d.conflicts.flatMap((c) => c.facts)), (node) => showFacts(node.label, node.facts));
}
const act = (id, path, wait, body = () => ({})) => ($(id).onclick = (ev) => busy(ev.currentTarget, async () => {
  $("docstatus").textContent = wait;
  try { showEvidence(await json(path, body())); $("answer").replaceChildren(); } catch (e) { $("docstatus").replaceChildren(el("span", { class: "bad" }, e.message)); }
}).then(() => { $("deepen").disabled = $("clear").disabled = !Object.keys(state?.docs || {}).length; }));
act("samples", "evidence/samples", "Loading samples");
act("deepen", "evidence/deepen", "Reading every document with the model. This can take minutes.", using);
const clear = act("clear", "evidence/clear", "Removing");
let armed;
$("clear").onclick = (ev) => {
  if (armed) { clearTimeout(armed); armed = null; ev.currentTarget.textContent = "Remove all documents"; return clear(ev); }
  const b = ev.currentTarget; b.textContent = "Select again to remove";
  armed = setTimeout(() => { armed = null; b.textContent = "Remove all documents"; }, 4000);
};
$("uploadlabel").onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); $("files").click(); } };
$("files").tabIndex = -1;
$("files").onchange = async (ev) => {
  const form = new FormData(); for (const f of ev.target.files) form.append("files", f);
  ev.target.value = ""; $("docstatus").textContent = "Reading files";
  try { showEvidence(await json("evidence/upload", form)); } catch (e) { $("docstatus").textContent = e.message; }
};
$("ask").onsubmit = (ev) => {
  ev.preventDefault();
  busy(ev.submitter, async () => {
    $("answer").replaceChildren(el("p", { class: "empty" }, "Looking through the facts"));
    try {
      const a = await json("evidence/ask", { question: $("question").value, ...using() });
      const facts = state.facts.filter((f) => a.facts.includes(f.id));
      $("answer").replaceChildren(
        a.model_error ? el("p", {}, el("span", { class: "bad" }, a.model_error), facts.length ? " These facts match your question:" : " No facts match your question either.")
          : cited(a.text, a.invalid, (n) => el("a", { class: "cite", href: "#evidence", onclick: (e) => { e.preventDefault(); showFacts("Fact " + n, [n]); $("detail").scrollIntoView({ block: "nearest" }); } }, `[${n}]`)),
        ...facts.map(factCard));
    } catch (e) { $("answer").replaceChildren(el("p", { class: "bad" }, e.message)); }
  });
};

// Start
const s = await json("settings");
const NAMES = { ollama: "Ollama (this computer)", openai: "OpenAI", gemini: "Gemini", anthropic: "Anthropic" };
$("provider").append(...s.providers.map((p) => el("option", { value: p }, NAMES[p])));
if (s.providers.includes(s.provider)) $("provider").value = s.provider;
$("lenses").append(...s.lenses.map((l, i) => el("label", {}, el("input", { type: "radio", name: "lens", value: l.id, checked: !i }), el("b", {}, l.name), l.about)));
route(); loadModels();
document.fonts.ready.then(() => json("venture/numbers", assumptions()).then((d) => { finance = d; if (!$("venture").hidden) showFinance(d); }));
addEventListener("hashchange", () => finance && !$("venture").hidden && showFinance(finance));
