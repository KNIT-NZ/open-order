import { CLOSED_CLASS } from "@/lib/closed-class.js";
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
 *   quote. A singular or plural of that same word counts. Regular number is
 *   -s, -es or -ies, with the same length guards as the proceeding-kind plural
 *   fold. Irregular number comes from a closed table. No other derivation:
 *   noticed is not notice, and a shared prefix is not a match.
 * - Negation: an object word that the quote negates (without, not, no, never, non
 *   within the two words before it, or a whole token generated from the asked word:
 *   non-word, nonword, unword, not-word) and the action does not, or the reverse,
 *   never attests, so without notice cannot attest with notice. These negated forms are
 *   generated from the action only and compared as whole tokens.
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

export const IRREGULAR_VERB_FORMS: Readonly<Record<string, readonly string[]>> = buildIrregularVerbs(IRREGULAR_PARADIGMS);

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

const INVARIANT_NUMBER = new Set<string>();
const PLURAL_TO_SINGULAR = new Map<string, string>();
for (const [singular, plurals] of Object.entries(IRREGULAR_OBJECT_PLURALS)) {
  if (plurals.length > 0 && plurals.every((plural) => plural === singular)) INVARIANT_NUMBER.add(singular);
  for (const plural of plurals) {
    if (plural === singular) continue;
    const prior = PLURAL_TO_SINGULAR.get(plural);
    if (prior) throw new Error(`plural ${plural} is ${prior} and ${singular}`);
    PLURAL_TO_SINGULAR.set(plural, singular);
  }
}

const NEGATORS = new Set(["without", "not", "no", "never", "non"]);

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
  if (word.length < 3 || !/^[a-z]+$/.test(word) || CLOSED_CLASS.has(word)) return null;
  const plural = /[^aeiou]y$/.test(word)
    ? `${word.slice(0, -1)}ies`
    : /(?:s|x|z|ch|sh)$/.test(word)
      ? `${word}es`
      : `${word}s`;
  if (INVARIANT_NUMBER.has(plural) || CLOSED_CLASS.has(plural)) return null;
  return plural;
}

function addStemFamily(stem: string, out: Set<string>): void {
  if (stem.length < 3 || !/^[a-z]+$/.test(stem) || CLOSED_CLASS.has(stem)) return;
  out.add(stem);
  const irregular = IRREGULAR_OBJECT_PLURALS[stem];
  if (irregular) {
    for (const plural of irregular) out.add(plural);
    return;
  }
  const plural = regularPlural(stem);
  if (plural) out.add(plural);
}

/** Surface forms of one object word: itself, its regular number, and a closed irregular plural. */
function numberSurfaces(word: string): ReadonlySet<string> {
  const out = new Set<string>([word]);
  if (!/^[a-z]+$/.test(word)) return out;
  const own = IRREGULAR_OBJECT_PLURALS[word];
  if (own) {
    for (const plural of own) out.add(plural);
    return out;
  }
  const singular = PLURAL_TO_SINGULAR.get(word);
  if (singular) {
    addStemFamily(singular, out);
    const folded = foldPlural(word);
    if (folded !== singular && regularPlural(folded) === word) addStemFamily(folded, out);
    return out;
  }
  if (word.length < 3) return out;
  const folded = foldPlural(word);
  if (folded !== word) addStemFamily(folded, out);
  else {
    const plural = regularPlural(word);
    if (plural) out.add(plural);
  }
  return out;
}

/** Per object word: the polarities it occurs with (true = negated). */
function polarities(words: string[], word: string): Set<boolean> {
  const out = new Set<boolean>();
  const negated = negatedForms(word);
  const surfaces = numberSurfaces(word);
  words.forEach((item, index) => {
    if (surfaces.has(item)) out.add(negatedAt(words, index));
    else if (negated.has(item)) out.add(true);
  });
  return out;
}

export function quoteAttestsPlannerAct(quote: string, action: string | undefined): boolean {
  const actionWords = tokens(action ?? "");
  const content = actionWords.filter((word) => !CLOSED_CLASS.has(word) && !NEGATORS.has(word));
  if (content.length === 0) return true;
  if (content.length < 2) return false;
  const [verb, ...objects] = content;
  const quoteWords = tokens(quote);
  const forms = plannerVerbForms(verb);
  if (!quoteWords.some((word) => forms.has(word))) return false;
  let objectOk = false;
  for (const object of new Set(objects)) {
    const inQuote = polarities(quoteWords, object);
    if (inQuote.size === 0) continue;
    const asked = polarities(actionWords, object);
    if (![...inQuote].some((value) => asked.has(value))) return false;
    objectOk = true;
  }
  return objectOk;
}
