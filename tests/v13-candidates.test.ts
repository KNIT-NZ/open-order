// Invented units and descriptions only. The expected orders were produced by
// the reference implementation of the ranker on this same invented corpus.
import assert from "node:assert/strict";
import test from "node:test";
import { buildIndex, findCandidates, MAX_CANDIDATES, MAX_TEXT_CHARS, MAX_WIDE_CHARS, type CorpusUnit, type Descriptions } from "../lib/v13/candidates";
import { REPLAY_WITHOUT_RULES } from "../lib/v13/unit-rules";

const FILLER = Array.from({ length: 30 }, (_, i) => "The gardener waters row " + i + " of the turnip beds before noon.").join(" ");
const LONG = FILLER + "\n\nThe zeppelin hangar opens only on foggy mornings.\n" + FILLER;

const UNITS: CorpusUnit[] = [
  {"label":"SO 1","corpus":"standing_orders","heading":"Lantern lighting","path":["Chapter 1","Grounds","GARDENS","SO 1","Lantern lighting"],"text":"The keeper lights the lanterns at dusk. See Standing Order 2.","ordinal":1,"metadata":{"partHeading":"GARDENS"}},
  {"label":"SO 2","corpus":"standing_orders","heading":"Lantern oil","path":["Chapter 1","Grounds","GARDENS","SO 2","Lantern oil"],"text":"Lantern oil is stored in the blue shed.","ordinal":2,"metadata":{"partHeading":"GARDENS"}},
  {"label":"SO 3","corpus":"standing_orders","heading":"Orchard harvest","path":["Chapter 1","Grounds","GARDENS","SO 3","Orchard harvest"],"text":"Apples are picked in autumn under Standing Orders 4–5.","ordinal":3,"metadata":{"partHeading":"GARDENS"}},
  {"label":"SO 4","corpus":"standing_orders","heading":"Cider pressing","path":["Chapter 1","Grounds","GARDENS","SO 4","Cider pressing"],"text":"The cider press is cleaned weekly.","ordinal":4,"metadata":{"partHeading":"GARDENS"}},
  {"label":"SO 5","corpus":"standing_orders","heading":"Barrel storage","path":["Chapter 1","Grounds","GARDENS","SO 5","Barrel storage"],"text":"Barrels rest in the cellar.","ordinal":5,"metadata":{"partHeading":"GARDENS"}},
  {"label":"SO 6","corpus":"standing_orders","heading":"Old rule","path":["Chapter 1","Grounds","GARDENS","SO 6","Old rule"],"text":"[Revoked] lantern rule","ordinal":6,"metadata":{"partHeading":"GARDENS"}},
  {"label":"SO 7","corpus":"standing_orders","heading":"Hangar","path":["Chapter 2","Grounds","AIRFIELD","SO 7","Hangar"],"text":LONG,"ordinal":7,"metadata":{"partHeading":"AIRFIELD"}},
  {"label":"SO 8","corpus":"standing_orders","heading":"Kite flying","path":["Chapter 2","Grounds","AIRFIELD","SO 8","Kite flying"],"text":"Kites fly over the meadow on windy days. See Appendix B.","ordinal":8,"metadata":{"partHeading":"AIRFIELD"}},
  {"label":"SO 9","corpus":"standing_orders","heading":"Café hours","path":["Chapter 3","Grounds","KITCHEN","SO 9","Café hours"],"text":"The café’s teapot is warmed at ten.","ordinal":9,"metadata":{"partHeading":"KITCHEN"}},
  {"label":"Appendix B cl 1","corpus":"standing_orders","heading":"String length","path":["Appendix B","Kites"],"text":"String may not exceed ninety metres, subject to clause 2.","ordinal":20,"metadata":{"appendix":"B"}},
  {"label":"Appendix B cl 2","corpus":"standing_orders","heading":"Reels","path":["Appendix B","Kites"],"text":"Reels are wooden.","ordinal":21,"metadata":{"appendix":"B"}},
  {"label":"1/1","corpus":"speakers_rulings","heading":"Lanterns","path":["Chapter 1","Grounds","LIGHTS (SOs 1–2)"],"text":"A keeper may delegate lighting to an apprentice.","ordinal":1,"metadata":{"chapterTitle":"Grounds","sectionHeading":"LIGHTS (SOs 1–2)","primaryHeading":"Lanterns","secondaryHeading":"Delegation"}},
  {"label":"1/2","corpus":"speakers_rulings","heading":"Lanterns","path":["Chapter 1","Grounds","LIGHTS (SOs 1–2)"],"text":"Candles are not lanterns.","ordinal":2,"metadata":{"chapterTitle":"Grounds","sectionHeading":"LIGHTS (SOs 1–2)","primaryHeading":"Lanterns","secondaryHeading":null}},
  {"label":"2/1","corpus":"speakers_rulings","heading":"Fruit","path":["Chapter 1","Grounds","HARVEST (SO 3)"],"text":"Pears count as orchard produce.","ordinal":3,"metadata":{"chapterTitle":"Grounds","sectionHeading":"HARVEST (SO 3)","primaryHeading":null,"secondaryHeading":null}},
  {"label":"3/1","corpus":"speakers_rulings","heading":"Gliders","path":["Chapter 1","Grounds","SKY (SO 8)"],"text":"Paper gliders are treated as kites.","ordinal":4,"metadata":{"chapterTitle":"Grounds","sectionHeading":"SKY (SO 8)","primaryHeading":"Gliders","secondaryHeading":null}},
];

const DESCRIPTIONS: Descriptions = {
  "SO 1": {
    "d": "When the garden lamps are switched on.",
    "q": [
      "Who turns on the lamps?",
      "What time do the lights come on?"
    ]
  },
  "SO 5": {
    "d": "Where casks of drink are kept.",
    "q": [
      "Where do the casks go?"
    ]
  },
  "2/1": {
    "d": "Whether pears are allowed in the harvest.",
    "q": [
      "Can I bring pears?"
    ]
  },
  "SO 8": {
    "d": "Rules for flying toys outdoors.",
    "q": [
      "Is flying a toy allowed?"
    ]
  }
};

// question, expected labels, start and length of the window into LONG before it is widened
const EXPECTED: [string, string[], number, number][] = [
  ["Who lights the lanterns?",["SO 1","SO 5","1/1","1/2","2/1","SO 2","SO 4","SO 7","SO 3","SO 8","SO 9","3/1","Appendix B cl 1","Appendix B cl 2"],0,1346],
  ["Where are the casks kept?",["SO 5","SO 1","2/1","Appendix B cl 2","1/2","3/1","SO 3","SO 8","SO 4","SO 2","SO 7","Appendix B cl 1","SO 9","1/1"],0,1346],
  ["apple harvest and cider",["2/1","SO 3","SO 4","SO 5","SO 2","SO 1","1/1","SO 8","1/2","3/1","SO 7","SO 9","Appendix B cl 1","Appendix B cl 2"],0,1346],
  ["Can I fly a kite or a glider?",["SO 8","2/1","3/1","Appendix B cl 1","Appendix B cl 2","1/1","SO 7","1/2","SO 1","SO 2","SO 3","SO 4","SO 5","SO 9"],0,1346],
  ["cafe teapot",["SO 9","1/1","1/2","2/1","3/1","SO 1","SO 2","SO 3","SO 4","SO 5","SO 7","SO 8","Appendix B cl 1","Appendix B cl 2"],0,1346],
  ["foggy zeppelin mornings",["SO 7","Appendix B cl 1","Appendix B cl 2","SO 8","1/1","1/2","2/1","3/1","SO 1","SO 2","SO 3","SO 4","SO 5","SO 9"],464,1346],
  ["nothing relevant xyzzy",["1/2","Appendix B cl 1","SO 8","Appendix B cl 2","1/1","2/1","3/1","SO 1","SO 2","SO 3","SO 4","SO 5","SO 7","SO 9"],0,1346],
  ["",["1/1","1/2","2/1","3/1","SO 1","SO 2","SO 3","SO 4","SO 5","SO 7","SO 8","SO 9","Appendix B cl 1","Appendix B cl 2"],0,1346],
];

const labels = (r: { label: string }[]) => r.map((c) => c.label);

test("matches the reference order and window", () => {
  const index = buildIndex(UNITS, DESCRIPTIONS);
  for (const [q, want, start, length] of EXPECTED) {
    const got = findCandidates(index, q);
    assert.deepEqual(labels(got), want, q);
    assert.equal(got.find((c) => c.label === "SO 7")?.text, LONG.slice(0, 2686), q);
    const narrow = findCandidates(index, q, REPLAY_WITHOUT_RULES);
    assert.deepEqual(labels(narrow), want, q);
    assert.equal(narrow.find((c) => c.label === "SO 7")?.text, LONG.slice(start, start + length), q);
  }
});

test("input order does not matter", () => {
  const a = buildIndex(UNITS, DESCRIPTIONS);
  const b = buildIndex([...UNITS].reverse(), DESCRIPTIONS);
  assert.deepEqual(findCandidates(a, "lantern oil"), findCandidates(b, "lantern oil"));
});

test("returns at most 40 distinct units with exact source text", () => {
  const many: CorpusUnit[] = Array.from({ length: 90 }, (_, i) => ({
    label: "SO " + (i + 1),
    corpus: "standing_orders",
    heading: "Topic " + i,
    path: ["Chapter 1", "Grounds"],
    text: i % 10 === 0 ? LONG : "The gardener counts " + i + " turnips.",
    ordinal: i,
  }));
  const got = findCandidates(buildIndex(many, {}), "turnips");
  assert.equal(got.length, MAX_CANDIDATES);
  assert.equal(new Set(labels(got)).size, MAX_CANDIDATES);
  const byLabel = new Map(many.map((u) => [u.label, u.text]));
  for (const c of got) {
    assert.ok(c.text.length <= MAX_WIDE_CHARS);
    assert.ok(byLabel.get(c.label)?.includes(c.text));
  }
});

test("revoked units are never returned", () => {
  const index = buildIndex(UNITS, DESCRIPTIONS);
  assert.ok(!labels(findCandidates(index, "revoked lantern rule")).includes("SO 6"));
});

test("descriptions bring in units that share no words with the question", () => {
  assert.equal(findCandidates(buildIndex(UNITS, DESCRIPTIONS), "casks")[0].label, "SO 5");
});

test("missing and orphaned descriptions are tolerated", () => {
  const none = buildIndex(UNITS, {});
  assert.equal(none.stats.described, 0);
  assert.equal(none.stats.undescribed, 14);
  assert.equal(findCandidates(none, "cider press")[0].label, "SO 4");

  const orphan = buildIndex(UNITS, { ...DESCRIPTIONS, "SO 999": { d: "cider press", q: ["cider?"] } });
  assert.equal(orphan.stats.orphanDescriptions, 1);
  assert.deepEqual(findCandidates(orphan, "cider press"), findCandidates(buildIndex(UNITS, DESCRIPTIONS), "cider press"));

  const broken = { "SO 1": null, "SO 2": { d: 5 }, "SO 3": { q: ["apples", 7] }, "SO 4": "text" } as unknown as Descriptions;
  assert.equal(findCandidates(buildIndex(UNITS, broken), "apples").length, 14);
  assert.equal(findCandidates(buildIndex(UNITS, null as unknown as Descriptions), "apples").length, 14);
});

test("units without optional fields and unusable units are tolerated", () => {
  const bare: CorpusUnit[] = [
    { label: "constructor", corpus: "speakers_rulings", heading: "", path: [], text: "Marmalade is boiled slowly." },
    { label: "7", corpus: "standing_orders", heading: "Jam", path: [], text: "Jam is kept cool." },
    { label: "", corpus: "standing_orders", heading: "x", path: [], text: "No label." },
    { label: "SO 50", corpus: "standing_orders", heading: "x", path: [], text: "   " },
  ];
  const index = buildIndex(bare, {});
  assert.equal(index.stats.units, 2);
  assert.equal(index.stats.skipped, 2);
  assert.equal(findCandidates(index, "marmalade")[0].label, "constructor");
});

test("an empty corpus gives no candidates", () => {
  assert.deepEqual(findCandidates(buildIndex([], DESCRIPTIONS), "anything"), []);
});

test("narrow text stays within the limit in UTF-16 units", () => {
  const text = "Kites \u{1F388} fly high. ".repeat(120);
  const got = findCandidates(buildIndex([{ label: "SO 1", corpus: "standing_orders", heading: "", path: [], text }], {}), "kites", REPLAY_WITHOUT_RULES);
  assert.ok(got[0].text.length <= MAX_TEXT_CHARS);
  assert.ok(text.includes(got[0].text));
  assert.ok(!/[\uD800-\uDBFF]$/.test(got[0].text));
});

test("widened text stays within the limit in code points", () => {
  const text = "Kites \u{1F388} fly high. ".repeat(300);
  const got = findCandidates(buildIndex([{ label: "SO 1", corpus: "standing_orders", heading: "", path: [], text }], {}), "kites");
  const n = Array.from(got[0].text).length;
  assert.ok(n > MAX_TEXT_CHARS && n <= MAX_WIDE_CHARS);
  assert.ok(text.includes(got[0].text));
  assert.ok(!/[\uD800-\uDBFF]$/.test(got[0].text));
});
