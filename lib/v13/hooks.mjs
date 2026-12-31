// Claim request in the shape the thresholds were measured on.
const CORPUS = { standing_orders: "Standing Orders", speakers_rulings: "Speakers' Rulings" };
const clone = (o) => JSON.parse(JSON.stringify(o));
const pathText = (u) => (Array.isArray(u.path) ? u.path.join(" > ") : u.path || "");
const src = (u) => ({ citation: u.label, corpus: CORPUS[u.corpus] ?? u.corpus ?? "", heading: u.heading || "", path: pathText(u), text: u.text });
const fill = (t, s) => { const q = clone(t); q.instructions = q.instructions.split("{s}").join(s); return q; };

/** Text of the answer before this sentence. On a recheck only some sentences are passed, so read it from the answer. */
function before(claims, i, answer) {
  const t = claims[i].text;
  if (typeof claims[i].before === "string") return claims[i].before;
  const at = typeof answer === "string" ? answer.indexOf(t) : -1;
  if (at >= 0) return answer.slice(0, at).trim();
  return claims.slice(0, i).map((c) => c.text).join(" ");
}

export function claimRequest(cfg, { question, unit, claims, answer }) {
  const k = cfg.claim, st = {}, qs = {};
  claims.forEach((c, i) => {
    const d = {};
    if (k.preceding_text) { const b = before(claims, i, answer); if (b) d.preceding_text = b; }
    d.text = c.text; d.cites = ["U1"];
    st["S" + (i + 1)] = d;
    for (const [n, q] of Object.entries(k.questions)) qs[n + i] = fill(q, "S" + (i + 1));
  });
  return { input: JSON.stringify({ task: k.context, question, sources: { U1: src(unit) }, statements: st }), questions: qs };
}
