import { ARTICLES, CLOSED_CLASS, DETERMINERS, PREPOSITIONS, PRONOUNS } from "@/lib/closed-class.js";
import { foldPlural } from "@/lib/plural-fold.js";

/**
 * Does a verbatim quote attest the asked act?
 *
 * - Verb: an inflection of the planner verb (the first content word of the
 *   planner action). Regular forms append the closed endings below, dropping a
 *   final e before -ed and -ing. Irregular, doubled and other spelled forms come
 *   only from the closed tables. No stemmer and no prefix or suffix stripping:
 *   remove is not a form of move, and suspension is not a form of suspend.
 * - Object: at least one later content word of the action must occur in the
 *   quote. A singular or plural of that same word counts only when the plural
 *   is the same sense. Regular number is -s, -es or -ies, with the same length
 *   guards as the proceeding-kind plural fold. Irregular number comes from a
 *   closed table. Words whose plural is a different word (orders, means, leaves,
 *   and the rest of the closed list) do not fold. A word ending in -us, -is or
 *   -as is not stripped to a non-word. No other derivation: noticed is not
 *   notice, and a shared prefix is not a match.
 * - Verb and noun: a noun token does not satisfy the verb, and a finite verb
 *   token does not satisfy the object. names of members does not attest name a
 *   member. The verb reports does not by itself attest the noun report.
 * - Negation: every occurrence of the verb and of a matched object must have
 *   the polarity asked for, not merely one of them. A word is negated by
 *   without, not, no, never or non within the two words before it, or by a
 *   whole token generated from the asked word (non-word, nonword, unword,
 *   not-word). without notice cannot attest with notice, and not suspend cannot
 *   attest suspend. Those negated forms are generated from the asked word only.
 *
 * The older suffix stem is not used. It also strips -ed, -ing and -ment, which
 * would treat noticed as notice and movement as move.
 */
export const REGULAR_VERB_ENDINGS = ["", "s", "ed", "ing"] as const;

/** Closed table. Every listed form is accepted for its base and nothing else is generated. */
export const LISTED_VERB_FORMS: Readonly<Record<string, readonly string[]>> = {
  admit: ["admits", "admitted", "admitting"],
  apply: ["applies", "applied", "applying"],
  bar: ["bars", "barred", "barring"],
  begin: ["begins", "began", "begun", "beginning"],
  bring: ["brings", "brought", "bringing"],
  cancel: ["cancels", "cancelled", "canceled", "cancelling", "canceling"],
  carry: ["carries", "carried", "carrying"],
  choose: ["chooses", "chose", "chosen", "choosing"],
  commit: ["commits", "committed", "committing"],
  defer: ["defers", "deferred", "deferring"],
  deny: ["denies", "denied", "denying"],
  discuss: ["discusses", "discussed", "discussing"],
  dismiss: ["dismisses", "dismissed", "dismissing"],
  give: ["gives", "gave", "given", "giving"],
  hold: ["holds", "held", "holding"],
  keep: ["keeps", "kept", "keeping"],
  lay: ["lays", "laid", "laying"],
  leave: ["leaves", "left", "leaving"],
  make: ["makes", "made", "making"],
  meet: ["meets", "met", "meeting"],
  notify: ["notifies", "notified", "notifying"],
  omit: ["omits", "omitted", "omitting"],
  pass: ["passes", "passed", "passing"],
  permit: ["permits", "permitted", "permitting"],
  put: ["puts", "putting"],
  read: ["reads", "reading"],
  refer: ["refers", "referred", "referring"],
  rise: ["rises", "rose", "risen", "rising"],
  rule: ["rules", "ruled", "ruling"],
  send: ["sends", "sent", "sending"],
  set: ["sets", "setting"],
  sit: ["sits", "sat", "sitting"],
  speak: ["speaks", "spoke", "spoken", "speaking"],
  stand: ["stands", "stood", "standing"],
  stop: ["stops", "stopped", "stopping"],
  strike: ["strikes", "struck", "stricken", "striking"],
  submit: ["submits", "submitted", "submitting"],
  take: ["takes", "took", "taken", "taking"],
  tell: ["tells", "told", "telling"],
  transmit: ["transmits", "transmitted", "transmitting"],
  withdraw: ["withdraws", "withdrew", "withdrawn", "withdrawing"],
  write: ["writes", "wrote", "written", "writing"],
};

/**
 * Irregular paradigms that the listed table does not already close.
 * Each row is base, third person, past, past participle, present participle,
 * then any further real forms. The base is not repeated in the form list.
 * A verb in the listed table is never entered here.
 */
const IRREGULAR_PARADIGMS: readonly (readonly string[])[] = [
  ["abide", "abides", "abided", "abided", "abiding", "abode"],
  ["arise", "arises", "arose", "arisen", "arising"],
  ["awake", "awakes", "awoke", "awoken", "awaking", "awaked"],
  ["be", "is", "was", "been", "being", "am", "are", "were"],
  ["bear", "bears", "bore", "borne", "bearing", "born"],
  ["beat", "beats", "beat", "beaten", "beating"],
  ["become", "becomes", "became", "become", "becoming"],
  ["befall", "befalls", "befell", "befallen", "befalling"],
  ["beget", "begets", "begot", "begotten", "begetting", "begat"],
  ["behold", "beholds", "beheld", "beheld", "beholding"],
  ["bend", "bends", "bent", "bent", "bending"],
  ["beseech", "beseeches", "besought", "besought", "beseeching", "beseeched"],
  ["bid", "bids", "bid", "bidden", "bidding", "bade"],
  ["bind", "binds", "bound", "bound", "binding"],
  ["bite", "bites", "bit", "bitten", "biting"],
  ["bleed", "bleeds", "bled", "bled", "bleeding"],
  ["blow", "blows", "blew", "blown", "blowing"],
  ["break", "breaks", "broke", "broken", "breaking"],
  ["breed", "breeds", "bred", "bred", "breeding"],
  ["build", "builds", "built", "built", "building"],
  ["burn", "burns", "burned", "burned", "burning", "burnt"],
  ["buy", "buys", "bought", "bought", "buying"],
  ["catch", "catches", "caught", "caught", "catching"],
  ["cleave", "cleaves", "cleaved", "cleaved", "cleaving", "cleft", "clove", "cloven"],
  ["cling", "clings", "clung", "clung", "clinging"],
  ["come", "comes", "came", "come", "coming"],
  ["creep", "creeps", "crept", "crept", "creeping"],
  ["deal", "deals", "dealt", "dealt", "dealing"],
  ["die", "dies", "died", "died", "dying"],
  ["dig", "digs", "dug", "dug", "digging"],
  ["dive", "dives", "dived", "dived", "diving", "dove"],
  ["do", "does", "did", "done", "doing"],
  ["draw", "draws", "drew", "drawn", "drawing"],
  ["dream", "dreams", "dreamed", "dreamed", "dreaming", "dreamt"],
  ["drink", "drinks", "drank", "drunk", "drinking"],
  ["drive", "drives", "drove", "driven", "driving"],
  ["dwell", "dwells", "dwelled", "dwelled", "dwelling", "dwelt"],
  ["eat", "eats", "ate", "eaten", "eating"],
  ["fall", "falls", "fell", "fallen", "falling"],
  ["feed", "feeds", "fed", "fed", "feeding"],
  ["feel", "feels", "felt", "felt", "feeling"],
  ["fight", "fights", "fought", "fought", "fighting"],
  ["find", "finds", "found", "found", "finding"],
  ["flee", "flees", "fled", "fled", "fleeing"],
  ["fling", "flings", "flung", "flung", "flinging"],
  ["fly", "flies", "flew", "flown", "flying"],
  ["forbid", "forbids", "forbade", "forbidden", "forbidding", "forbad"],
  ["foresee", "foresees", "foresaw", "foreseen", "foreseeing"],
  ["foretell", "foretells", "foretold", "foretold", "foretelling"],
  ["forget", "forgets", "forgot", "forgotten", "forgetting"],
  ["forgive", "forgives", "forgave", "forgiven", "forgiving"],
  ["forsake", "forsakes", "forsook", "forsaken", "forsaking"],
  ["freeze", "freezes", "froze", "frozen", "freezing"],
  ["get", "gets", "got", "gotten", "getting"],
  ["go", "goes", "went", "gone", "going"],
  ["grind", "grinds", "ground", "ground", "grinding"],
  ["grow", "grows", "grew", "grown", "growing"],
  ["hang", "hangs", "hung", "hung", "hanging", "hanged"],
  ["have", "has", "had", "had", "having"],
  ["hear", "hears", "heard", "heard", "hearing"],
  ["hew", "hews", "hewed", "hewn", "hewing"],
  ["hide", "hides", "hid", "hidden", "hiding"],
  ["kneel", "kneels", "kneeled", "kneeled", "kneeling", "knelt"],
  ["know", "knows", "knew", "known", "knowing"],
  ["lead", "leads", "led", "led", "leading"],
  ["lean", "leans", "leaned", "leaned", "leaning", "leant"],
  ["leap", "leaps", "leaped", "leaped", "leaping", "leapt"],
  ["learn", "learns", "learned", "learned", "learning", "learnt"],
  ["lend", "lends", "lent", "lent", "lending"],
  ["lie", "lies", "lay", "lain", "lying", "lied"],
  ["light", "lights", "lit", "lit", "lighting", "lighted"],
  ["lose", "loses", "lost", "lost", "losing"],
  ["mean", "means", "meant", "meant", "meaning"],
  ["mishear", "mishears", "misheard", "misheard", "mishearing"],
  ["mislay", "mislays", "mislaid", "mislaid", "mislaying"],
  ["mislead", "misleads", "misled", "misled", "misleading"],
  ["misspeak", "misspeaks", "misspoke", "misspoken", "misspeaking"],
  ["mistake", "mistakes", "mistook", "mistaken", "mistaking"],
  ["misunderstand", "misunderstands", "misunderstood", "misunderstood", "misunderstanding"],
  ["mow", "mows", "mowed", "mown", "mowing"],
  ["outdo", "outdoes", "outdid", "outdone", "outdoing"],
  ["outgrow", "outgrows", "outgrew", "outgrown", "outgrowing"],
  ["outrun", "outruns", "outran", "outrun", "outrunning"],
  ["overcome", "overcomes", "overcame", "overcome", "overcoming"],
  ["overhear", "overhears", "overheard", "overheard", "overhearing"],
  ["oversee", "oversees", "oversaw", "overseen", "overseeing"],
  ["overtake", "overtakes", "overtook", "overtaken", "overtaking"],
  ["overthrow", "overthrows", "overthrew", "overthrown", "overthrowing"],
  ["partake", "partakes", "partook", "partaken", "partaking"],
  ["pay", "pays", "paid", "paid", "paying"],
  ["plead", "pleads", "pleaded", "pleaded", "pleading", "pled"],
  ["prove", "proves", "proved", "proved", "proving", "proven"],
  ["rebuild", "rebuilds", "rebuilt", "rebuilt", "rebuilding"],
  ["redo", "redoes", "redid", "redone", "redoing"],
  ["remake", "remakes", "remade", "remade", "remaking"],
  ["repay", "repays", "repaid", "repaid", "repaying"],
  ["rethink", "rethinks", "rethought", "rethought", "rethinking"],
  ["retake", "retakes", "retook", "retaken", "retaking"],
  ["rewrite", "rewrites", "rewrote", "rewritten", "rewriting"],
  ["ride", "rides", "rode", "ridden", "riding"],
  ["ring", "rings", "rang", "rung", "ringing"],
  ["run", "runs", "ran", "run", "running"],
  ["say", "says", "said", "said", "saying"],
  ["see", "sees", "saw", "seen", "seeing"],
  ["seek", "seeks", "sought", "sought", "seeking"],
  ["sell", "sells", "sold", "sold", "selling"],
  ["sew", "sews", "sewed", "sewn", "sewing"],
  ["shake", "shakes", "shook", "shaken", "shaking"],
  ["shear", "shears", "sheared", "shorn", "shearing"],
  ["shine", "shines", "shone", "shone", "shining", "shined"],
  ["shoe", "shoes", "shod", "shod", "shoeing", "shoed"],
  ["shoot", "shoots", "shot", "shot", "shooting"],
  ["show", "shows", "showed", "shown", "showing"],
  ["shrink", "shrinks", "shrank", "shrunk", "shrinking"],
  ["sing", "sings", "sang", "sung", "singing"],
  ["sink", "sinks", "sank", "sunk", "sinking"],
  ["slay", "slays", "slew", "slain", "slaying"],
  ["sleep", "sleeps", "slept", "slept", "sleeping"],
  ["slide", "slides", "slid", "slid", "sliding"],
  ["sling", "slings", "slung", "slung", "slinging"],
  ["slink", "slinks", "slunk", "slunk", "slinking"],
  ["smell", "smells", "smelled", "smelled", "smelling", "smelt"],
  ["smite", "smites", "smote", "smitten", "smiting"],
  ["sneak", "sneaks", "sneaked", "sneaked", "sneaking", "snuck"],
  ["sow", "sows", "sowed", "sown", "sowing"],
  ["speed", "speeds", "sped", "sped", "speeding", "speeded"],
  ["spell", "spells", "spelled", "spelled", "spelling", "spelt"],
  ["spend", "spends", "spent", "spent", "spending"],
  ["spill", "spills", "spilled", "spilled", "spilling", "spilt"],
  ["spin", "spins", "spun", "spun", "spinning"],
  ["spit", "spits", "spat", "spat", "spitting"],
  ["spoil", "spoils", "spoiled", "spoiled", "spoiling", "spoilt"],
  ["spring", "springs", "sprang", "sprung", "springing"],
  ["steal", "steals", "stole", "stolen", "stealing"],
  ["stick", "sticks", "stuck", "stuck", "sticking"],
  ["sting", "stings", "stung", "stung", "stinging"],
  ["stink", "stinks", "stank", "stunk", "stinking"],
  ["strew", "strews", "strewed", "strewn", "strewing"],
  ["stride", "strides", "strode", "stridden", "striding"],
  ["string", "strings", "strung", "strung", "stringing"],
  ["strive", "strives", "strove", "striven", "striving"],
  ["swear", "swears", "swore", "sworn", "swearing"],
  ["sweep", "sweeps", "swept", "swept", "sweeping"],
  ["swell", "swells", "swelled", "swollen", "swelling"],
  ["swim", "swims", "swam", "swum", "swimming"],
  ["swing", "swings", "swung", "swung", "swinging"],
  ["teach", "teaches", "taught", "taught", "teaching"],
  ["tear", "tears", "tore", "torn", "tearing"],
  ["think", "thinks", "thought", "thought", "thinking"],
  ["throw", "throws", "threw", "thrown", "throwing"],
  ["thrive", "thrives", "thrived", "thrived", "thriving", "throve", "thriven"],
  ["tie", "ties", "tied", "tied", "tying"],
  ["tread", "treads", "trod", "trodden", "treading"],
  ["undergo", "undergoes", "underwent", "undergone", "undergoing"],
  ["understand", "understands", "understood", "understood", "understanding"],
  ["undertake", "undertakes", "undertook", "undertaken", "undertaking"],
  ["undo", "undoes", "undid", "undone", "undoing"],
  ["uphold", "upholds", "upheld", "upheld", "upholding"],
  ["wake", "wakes", "woke", "woken", "waking", "waked"],
  ["waylay", "waylays", "waylaid", "waylaid", "waylaying"],
  ["wear", "wears", "wore", "worn", "wearing"],
  ["weave", "weaves", "wove", "woven", "weaving"],
  ["weep", "weeps", "wept", "wept", "weeping"],
  ["win", "wins", "won", "won", "winning"],
  ["wind", "winds", "wound", "wound", "winding"],
  ["withhold", "withholds", "withheld", "withheld", "withholding"],
  ["withstand", "withstands", "withstood", "withstood", "withstanding"],
  ["wring", "wrings", "wrung", "wrung", "wringing"],
];

function buildIrregularVerbs(rows: readonly (readonly string[])[]): Readonly<Record<string, readonly string[]>> {
  const table: Record<string, readonly string[]> = {};
  for (const row of rows) {
    const base = row[0] ?? "";
    if (row.length < 5 || !/^[a-z]+$/.test(base) || Object.prototype.hasOwnProperty.call(table, base)
      || Object.prototype.hasOwnProperty.call(LISTED_VERB_FORMS, base)) {
      throw new Error(`bad irregular verb: ${base}`);
    }
    const forms: string[] = [];
    const seen = new Set<string>();
    for (const form of row.slice(1)) {
      if (form === base) continue;
      if (!/^[a-z]+$/.test(form)) throw new Error(`bad irregular verb: ${base}`);
      if (seen.has(form)) continue;
      seen.add(form);
      forms.push(form);
    }
    if (forms.length === 0) throw new Error(`bad irregular verb: ${base}`);
    table[base] = forms;
  }
  return table;
}

/** Forms that are a different word from the paradigm they were generated for. */
const DROPPED_VERB_FORMS: Readonly<Record<string, readonly string[]>> = {
  grind: ["ground"],
};

function disjointVerbForms(
  table: Readonly<Record<string, readonly string[]>>,
): Readonly<Record<string, readonly string[]>> {
  const bases = new Set<string>([...Object.keys(LISTED_VERB_FORMS), ...Object.keys(table)]);
  const out: Record<string, readonly string[]> = {};
  for (const [base, forms] of Object.entries(table)) {
    const dropped = new Set(DROPPED_VERB_FORMS[base] ?? []);
    out[base] = forms.filter((form) => !bases.has(form) && !dropped.has(form));
  }
  return out;
}

export const IRREGULAR_VERB_FORMS: Readonly<Record<string, readonly string[]>> =
  disjointVerbForms(buildIrregularVerbs(IRREGULAR_PARADIGMS));

/**
 * Singular to its plurals. An entry whose only plural is itself is invariant
 * (news, series, species) and is not folded by the regular -s rule.
 * A shared surface such as bases stays the irregular plural of basis and also
 * the regular plural of base.
 */
export const IRREGULAR_OBJECT_PLURALS: Readonly<Record<string, readonly string[]>> = {
  ache: ["aches"],
  addendum: ["addenda"],
  aircraft: ["aircraft"],
  analysis: ["analyses"],
  appendix: ["appendices", "appendixes"],
  axis: ["axes"],
  basis: ["bases"],
  bureau: ["bureaux", "bureaus"],
  bus: ["buses", "busses"],
  cache: ["caches"],
  calf: ["calves"],
  cargo: ["cargoes", "cargos"],
  child: ["children"],
  corpus: ["corpora", "corpuses"],
  crisis: ["crises"],
  criterion: ["criteria"],
  curriculum: ["curricula", "curriculums"],
  datum: ["data"],
  deer: ["deer"],
  diagnosis: ["diagnoses"],
  die: ["dice"],
  echo: ["echoes"],
  ellipsis: ["ellipses"],
  embargo: ["embargoes"],
  fish: ["fish", "fishes"],
  foot: ["feet"],
  formula: ["formulae", "formulas"],
  forum: ["fora", "forums"],
  gas: ["gases"],
  goose: ["geese"],
  half: ["halves"],
  hero: ["heroes"],
  hypothesis: ["hypotheses"],
  index: ["indices", "indexes"],
  knife: ["knives"],
  leaf: ["leaves"],
  lens: ["lens"],
  life: ["lives"],
  loaf: ["loaves"],
  louse: ["lice"],
  man: ["men"],
  matrix: ["matrices", "matrixes"],
  medium: ["media", "mediums"],
  memorandum: ["memoranda", "memorandums"],
  mosquito: ["mosquitoes"],
  mouse: ["mice"],
  news: ["news"],
  niche: ["niches"],
  oasis: ["oases"],
  ox: ["oxen"],
  parenthesis: ["parentheses"],
  penny: ["pence", "pennies"],
  person: ["people", "persons"],
  phenomenon: ["phenomena"],
  plus: ["plus"],
  potato: ["potatoes"],
  quiz: ["quizzes"],
  referendum: ["referenda", "referendums"],
  self: ["selves"],
  series: ["series"],
  sheep: ["sheep"],
  shelf: ["shelves"],
  species: ["species"],
  synopsis: ["synopses"],
  thesis: ["theses"],
  thief: ["thieves"],
  tomato: ["tomatoes"],
  tooth: ["teeth"],
  torpedo: ["torpedoes"],
  veto: ["vetoes"],
  volcano: ["volcanoes"],
  wife: ["wives"],
  wolf: ["wolves"],
  woman: ["women"],
};

/**
 * Plurals that are a different word from the singular, not a number of it.
 * Neither direction is folded.
 */
const DISTINCT_SENSE = new Set([
  "means", "orders", "leaves", "lives", "minutes", "customs", "damages",
  "goods", "arms", "premises", "dies", "names", "status",
  "estimates", "returns", "terms", "interests", "contents", "authorities",
]);

const INVARIANT_NUMBER = new Set<string>();
const PLURAL_TO_SINGULAR = new Map<string, string>();
for (const [singular, plurals] of Object.entries(IRREGULAR_OBJECT_PLURALS)) {
  if (plurals.length > 0 && plurals.every((plural) => plural === singular)) INVARIANT_NUMBER.add(singular);
  for (const plural of plurals) {
    if (plural === singular || DISTINCT_SENSE.has(plural)) continue;
    const prior = PLURAL_TO_SINGULAR.get(plural);
    if (prior) throw new Error(`plural ${plural} is ${prior} and ${singular}`);
    PLURAL_TO_SINGULAR.set(plural, singular);
  }
}

const NEGATORS = new Set(["without", "not", "no", "never", "non"]);
const BE_FORMS = new Set(["am", "is", "are", "was", "were", "be", "been", "being"]);
const RELATIVE_WORDS = new Set(["who", "whom", "whose", "which", "that"]);
const PREPOSITION_SET = new Set<string>(PREPOSITIONS);
const PRONOUN_SET = new Set<string>(PRONOUNS);
const DETERMINER_SET = new Set<string>([...ARTICLES, ...DETERMINERS, ...PRONOUNS]);
/** Nouns that can be the subject of a finite verb in these texts. Modifiers are not included. */
const SUBJECT_NOUNS = new Set([
  "member", "members", "clerk", "chair", "chairman", "chairperson",
  "speaker", "deputy", "minister", "committee", "house", "officer",
  "president", "senator", "whip",
]);

function tokens(text: string): string[] {
  return String(text ?? "").toLowerCase().split(/[^a-z-]+/)
    .map((word) => word.replace(/^-+|-+$/g, "")).filter(Boolean);
}

/** The accepted forms of one planner verb. */
export function plannerVerbForms(verb: string): ReadonlySet<string> {
  const base = String(verb ?? "").toLowerCase();
  if (!/^[a-z]+$/.test(base)) return new Set();
  const listed = LISTED_VERB_FORMS[base];
  if (listed) return new Set([base, ...listed]);
  const irregular = IRREGULAR_VERB_FORMS[base];
  if (irregular) return new Set([base, ...irregular]);
  const root = base.endsWith("e") ? base.slice(0, -1) : base;
  return new Set(REGULAR_VERB_ENDINGS.map((ending) =>
    ending === "" ? base : ending === "s" ? `${base}s` : `${root}${ending}`));
}

function negatedAt(words: string[], index: number): boolean {
  return words.slice(Math.max(0, index - 2), index).some((word) => NEGATORS.has(word));
}

/** Whole tokens that negate one asked word, generated from that word only. */
export function negatedForms(word: string): ReadonlySet<string> {
  return new Set([`non-${word}`, `non${word}`, `un${word}`, `not-${word}`]);
}

function regularPlural(word: string): string | null {
  if (!/^[a-z]+$/.test(word)) return null;
  // Closed-class guard outside acceptDifferentFold: "one" is not given a plural here.
  if (CLOSED_CLASS.has(word)) return null;
  if (DISTINCT_SENSE.has(word)) return null;
  // -us, -is and -as are not English plurals. Do not build one by adding -s either
  // when the only singular would be a clipped non-word.
  if (/(?:us|is|as)$/.test(word)) return null;
  const plural = /[^aeiou]y$/.test(word)
    ? `${word.slice(0, -1)}ies`
    : /(?:s|x|z|ch|sh)$/.test(word)
      ? `${word}es`
      : `${word}s`;
  // Invariant rule: news, series and the other unchanged nouns are not plurals of a shorter stem.
  if (INVARIANT_NUMBER.has(plural) || DISTINCT_SENSE.has(plural) || CLOSED_CLASS.has(plural)) return null;
  const owner = PLURAL_TO_SINGULAR.get(plural);
  if (owner && owner !== word) return null;
  return plural;
}

/** foldPlural, except distinct-sense plurals and -us/-is/-as words, which stay whole. */
function foldObject(word: string): string {
  if (DISTINCT_SENSE.has(word)) return word;
  if (/(?:us|is|as)$/.test(word)) return word;
  return foldPlural(word);
}

function addStemFamily(stem: string, out: Set<string>): void {
  // Closed-class guard outside acceptDifferentFold.
  if (CLOSED_CLASS.has(stem) || !/^[a-z]+$/.test(stem)) return;
  out.add(stem);
  const irregular = IRREGULAR_OBJECT_PLURALS[stem];
  if (irregular) {
    for (const plural of irregular) if (!DISTINCT_SENSE.has(plural)) out.add(plural);
    return;
  }
  const plural = regularPlural(stem);
  if (plural) out.add(plural);
}

/** Plural spelling only. Closed-class inputs have no plural, so "these" is not a stem of "theses". */
function plainPlural(word: string): string | null {
  if (word.length < 3 || !/^[a-z]+$/.test(word) || CLOSED_CLASS.has(word)) return null;
  if (/(?:us|is|as)$/.test(word)) return null;
  return /[^aeiou]y$/.test(word)
    ? `${word.slice(0, -1)}ies`
    : /(?:s|x|z|ch|sh)$/.test(word)
      ? `${word}es`
      : `${word}s`;
}

/**
 * Whether a fold of an irregular plural may be added beside that plural's singular.
 * A different word that also pluralises to this surface (base beside basis) is refused.
 * A closed-class fold is refused here, before that comparison, so removing the
 * closed-class guard would admit it.
 */
function acceptDifferentFold(folded: string, plural: string, singular: string): boolean {
  if (CLOSED_CLASS.has(folded)) return false;
  if (folded.length < 3) return false;
  // Folded-equals-singular guard.
  if (folded !== singular && plainPlural(folded) === plural) return false;
  return true;
}

/** Surface forms of one object word: itself, its regular number, and a closed irregular plural. */
function numberSurfaces(word: string): ReadonlySet<string> {
  const out = new Set<string>([word]);
  if (!/^[a-z]+$/.test(word) || DISTINCT_SENSE.has(word)) return out;
  // Invariant words stay whole. fish is not invariant: it also has fishes.
  if (INVARIANT_NUMBER.has(word)) return out;
  const own = IRREGULAR_OBJECT_PLURALS[word];
  if (own) {
    // Irregular branch: children, people, indices and the other listed plurals.
    for (const plural of own) {
      if (DISTINCT_SENSE.has(plural)) continue;
      out.add(plural);
      const folded = foldObject(plural);
      if (folded !== plural && folded !== word && acceptDifferentFold(folded, plural, word)) out.add(folded);
    }
    return out;
  }
  const singular = PLURAL_TO_SINGULAR.get(word);
  if (singular) {
    addStemFamily(singular, out);
    const folded = foldObject(word);
    if (folded !== word && acceptDifferentFold(folded, word, singular)) out.add(folded);
    return out;
  }
  // Length guard outside regularPlural. Irregulars such as ox return above.
  if (word.length < 3) return out;
  const folded = foldObject(word);
  if (folded !== word) addStemFamily(folded, out);
  else {
    const plural = regularPlural(word);
    if (plural) out.add(plural);
  }
  return out;
}

function subjectNounBefore(words: string[], index: number): boolean {
  const prev = words[index - 1] ?? "";
  if (!SUBJECT_NOUNS.has(prev)) return false;
  const before = words[index - 2] ?? "";
  return DETERMINER_SET.has(before) || before === "";
}

/** True when the token is a finite verb, so it is not the object noun. */
function finiteVerbToken(words: string[], index: number, verbForms: ReadonlySet<string>, asked: string): boolean {
  const token = words[index];
  const prev = words[index - 1] ?? "";
  const next = words[index + 1] ?? "";
  // Never the literal asked word: "oral question" and "select committee" stay nouns.
  if (token === asked) return false;
  // Never after and/or for a noun. A coordinated verb inflection still is a verb:
  // "considers the bill and reports" does not name the noun report.
  if (prev === "and" || prev === "or") return plannerVerbForms(asked).has(token);
  if (!prev || verbForms.has(prev)) return false;
  const prevIsSubject = PRONOUN_SET.has(prev) || subjectNounBefore(words, index);
  if (!prevIsSubject) return false;
  // of-guard: once a pronoun or subject noun is in front, "reports of" is still a noun.
  if (next === "of") return false;
  return true;
}

function countsAsObject(words: string[], index: number, verbForms: ReadonlySet<string>, asked: string): boolean {
  const token = words[index];
  const next = words[index + 1] ?? "";
  if (token === "order" && next === "in" && words[index + 2] === "which") return false;
  if (finiteVerbToken(words, index, verbForms, asked)) return false;
  return true;
}

function countsAsVerb(words: string[], index: number, base: string): boolean {
  const token = words[index];
  const prev = words[index - 1] ?? "";
  const next = words[index + 1] ?? "";
  // of-guard on the verb: "names of members" is a noun.
  if (next === "of") return false;
  // "members' names" is the noun names, not the verb name.
  if (base === "name" && token === "names" && (prev === "member" || prev === "members" || next === "member" || next === "members")) {
    return false;
  }
  return true;
}

/** A form main already accepted: the base, the closed listed table, or a regular ending. */
function legacyVerbForm(base: string, token: string): boolean {
  if (token === base) return true;
  if (LISTED_VERB_FORMS[base]?.includes(token)) return true;
  const root = base.endsWith("e") ? base.slice(0, -1) : base;
  return token === `${base}s` || token === `${root}ed` || token === `${root}ing`;
}

function addHead(into: Set<number>, head: number): void {
  if (head >= 0) into.add(head);
}

/** Object heads of one verb: its noun phrase, a passive subject, or the noun an infinitive controls. No distance cap. */
function adjectiveAfterCopula(base: string, token: string): boolean {
  if (token !== base) return false;
  const forms = plannerVerbForms(base);
  const root = base.endsWith("e") ? base.slice(0, -1) : base;
  return forms.has(`${base}ed`) || forms.has(`${root}ed`);
}

function governedByVerb(words: string[], verbAt: number, base: string): Set<number> {
  const into = new Set<number>();
  let beAt = -1;
  for (let i = verbAt - 1; i >= 0 && (CLOSED_CLASS.has(words[i]) || NEGATORS.has(words[i])); i -= 1) {
    if (BE_FORMS.has(words[i])) { beAt = i; break; }
  }
  if (beAt >= 0 && adjectiveAfterCopula(base, words[verbAt])) return into;
  const beforeVerb = words[verbAt - 1] ?? "";
  // A passive ("is presented") takes its subject, not the next clause's noun.
  // It still takes a with or without complement ("moved without notices").
  // An infinitive ("to withdraw") takes the noun it controls, not the next clause.
  if (beAt < 0 && beforeVerb !== "to") {
  let head = -1;
  for (let i = verbAt + 1; i < words.length; i += 1) {
    const word = words[i];
    if (word === "and" || word === "or") {
      addHead(into, head);
      head = -1;
      const later = words[i + 1] ?? "";
      if (/(?:ed|ing)$/.test(later)) break;
      continue;
    }
    if (head >= 0 && /(?:ed|ing|s)$/.test(word) && word.length > 3 && !word.endsWith("ss")) {
      const prev = words[head - 1] ?? "";
      if (DETERMINER_SET.has(prev) || prev === "") {
        addHead(into, head);
        head = -1;
        break;
      }
    }
    if (head >= 0 && RELATIVE_WORDS.has(word)) {
      addHead(into, head);
      head = -1;
      break;
    }
    const next = words[i + 1] ?? "";
    if (word === "to" && next !== "" && !CLOSED_CLASS.has(next) && !NEGATORS.has(next)) {
      addHead(into, head);
      head = -1;
      break;
    }
    if (word === "with" || word === "without") continue;
    if (PREPOSITION_SET.has(word)) {
      addHead(into, head);
      head = -1;
      break;
    }
    if (CLOSED_CLASS.has(word) || NEGATORS.has(word)) {
      if (head >= 0) {
        addHead(into, head);
        if (next !== "and" && next !== "or") { head = -1; break; }
        head = -1;
      }
      continue;
    }
    head = i;
  }
  addHead(into, head);
  } else {
    for (let i = verbAt + 1; i < words.length; i += 1) {
      const word = words[i];
      if (word !== "with" && word !== "without") {
        if (!CLOSED_CLASS.has(word) && !NEGATORS.has(word)) break;
        if (PREPOSITION_SET.has(word)) break;
        continue;
      }
      let head = -1;
      for (let j = i + 1; j < words.length; j += 1) {
        const next = words[j];
        if (CLOSED_CLASS.has(next) || NEGATORS.has(next)) {
          if (head >= 0) break;
          continue;
        }
        head = j;
      }
      addHead(into, head);
      break;
    }
  }

  const before = words[verbAt - 1] ?? "";
  if (before === "to") {
    let relative = -1;
    for (let i = verbAt - 2; i >= 0; i -= 1) {
      const word = words[i];
      if (word === "and" || word === "but") break;
      if (RELATIVE_WORDS.has(word)) { relative = i; break; }
    }
    if (relative >= 0) {
      let noun = relative - 1;
      while (noun >= 0 && (CLOSED_CLASS.has(words[noun]) || NEGATORS.has(words[noun]))) noun -= 1;
      addHead(into, noun);
      return into;
    }
  }
  const participle = words[verbAt] !== "" && words[verbAt] !== before
    && (words[verbAt].endsWith("ed") || words[verbAt].endsWith("en") || words[verbAt].endsWith("ing"));
  if (beAt >= 0 || participle || before === "to") {
    const from = beAt >= 0 ? beAt - 1 : verbAt - 1;
    addHead(into, nounPhraseHeadBefore(words, from));
  }
  return into;
}

/** Head of the noun phrase ending at `from`, so "reports of progress" is reports. */
function nounPhraseHeadBefore(words: string[], from: number): number {
  for (let i = from; i >= 0; i -= 1) {
    const word = words[i];
    if (word === "and" || word === "but" || word === "or") return -1;
    if ((words[i - 1] ?? "") === "of") { i -= 1; continue; }
    if (CLOSED_CLASS.has(word) || NEGATORS.has(word)) continue;
    return i;
  }
  return -1;
}

type ObjectHit = { negated: boolean; folded: boolean; governed: boolean; legacy: boolean };

/** Object hits. A folded hit counts only when a verb form governs that token. */
function objectHits(words: string[], word: string, verbForms: ReadonlySet<string>, base: string, inQuote: boolean): ObjectHit[] {
  const surfaces = numberSurfaces(word);
  const verbs: number[] = [];
  let legacyVerb = false;
  if (inQuote) {
    words.forEach((item, index) => {
      if (verbForms.has(item) && countsAsVerb(words, index, base)) {
        verbs.push(index);
        if (legacyVerbForm(base, item)) legacyVerb = true;
      }
    });
  }
  const governed = new Set<number>();
  for (const verbAt of verbs) for (const objectAt of governedByVerb(words, verbAt, base)) {
    if (objectAt !== verbAt) governed.add(objectAt);
  }
  const hits: ObjectHit[] = [];
  const negated = negatedForms(word);
  words.forEach((item, index) => {
    if (surfaces.has(item) && (!inQuote || countsAsObject(words, index, verbForms, word))) {
      hits.push({
        negated: negatedAt(words, index),
        folded: item !== word,
        governed: governed.has(index) || (!inQuote),
        legacy: legacyVerb,
      });
    } else if (negated.has(item)) hits.push({ negated: true, folded: false, governed: false, legacy: legacyVerb });
  });
  return hits;
}

/** Polarities (true = negated) of one object word in the action. */
function objectPolarities(words: string[], word: string, verbForms: ReadonlySet<string>): Set<boolean> {
  const out = new Set<boolean>();
  for (const hit of objectHits(words, word, verbForms, "", false)) out.add(hit.negated);
  return out;
}

/**
 * A governing occurrence decides the object. An exact token the verb does not govern
 * still counts, which is the loose co-occurrence of an unfolded form. A folded token
 * counts only when the verb governs it.
 */
function objectAttests(words: string[], word: string, verbForms: ReadonlySet<string>, base: string, asked: Set<boolean>): "absent" | "agree" | "disagree" {
  const hits = objectHits(words, word, verbForms, base, true);
  const governedHits = hits.filter((hit) => hit.governed);
  const exactHits = hits.filter((hit) => !hit.folded);
  const legacy = hits.some((hit) => hit.legacy);
  const chosen = governedHits.length > 0 ? governedHits : (legacy ? exactHits : []);
  if (chosen.length === 0) return "absent";
  return chosen.every((hit) => asked.has(hit.negated)) ? "agree" : "disagree";
}

function verbPolarities(words: string[], forms: ReadonlySet<string>, base: string): Set<boolean> {
  const out = new Set<boolean>();
  words.forEach((item, index) => {
    if (forms.has(item) && countsAsVerb(words, index, base)) out.add(negatedAt(words, index));
  });
  return out;
}

/**
 * A negated act is not attested by a positive verb. A positive act may still be
 * attested by a negated verb in the unit: that unit prohibits the act, and the
 * prohibition check is separate from attestation.
 */
function verbPolarityAgrees(seen: Set<boolean>, asked: Set<boolean>): boolean {
  if (seen.size === 0) return false;
  return !(asked.has(true) && !asked.has(false) && [...seen].some((value) => !value));
}

export function quoteAttestsPlannerAct(quote: string, action: string | undefined): boolean {
  const actionWords = tokens(action ?? "");
  const content = actionWords.filter((word) => !CLOSED_CLASS.has(word) && !NEGATORS.has(word));
  if (content.length === 0) return true;
  if (content.length < 2) return false;
  const [verb, ...objects] = content;
  const quoteWords = tokens(quote);
  const forms = plannerVerbForms(verb);
  if (!verbPolarityAgrees(verbPolarities(quoteWords, forms, verb), verbPolarities(actionWords, forms, verb))) return false;
  let objectOk = false;
  for (const object of new Set(objects)) {
    const asked = objectPolarities(actionWords, object, forms);
    const found = objectAttests(quoteWords, object, forms, verb, asked);
    if (found === "disagree") return false;
    if (found === "agree") objectOk = true;
  }
  return objectOk;
}
