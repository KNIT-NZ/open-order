/**
 * Two lists of units bound to the pinned corpus. 'excluded' units stay in the index and are never offered
 * or served. 'quoteOnly' units are served only as a verbatim quotation. 'entryCounts' is the number of entries each
 * quote-only unit too long to quote whole must cut into.
 */
import rules from "@/data/v13/unit-rules.json";
import expected from "@/data/v13/expected.json";

export type UnitRules = { readonly corpusSha256: string; readonly excluded: ReadonlySet<string>; readonly quoteOnly: ReadonlySet<string>; readonly entryCounts: ReadonlyMap<string, number> };

/**
 * For replaying recordings made before these lists existed. It also keeps the narrower candidate text of that
 * time. Only an offline caller can pass it; the answer route never does. Any other value leaves both on.
 */
export const REPLAY_WITHOUT_RULES = "replay-without-unit-rules";
export type UnitRulesOption = typeof REPLAY_WITHOUT_RULES;
export const unitRulesOn = (option?: unknown): boolean => option !== REPLAY_WITHOUT_RULES;

const refuse = (why: string) => new Error("unit_rules_" + why);

function labels(v: unknown): ReadonlySet<string> {
  if (!Array.isArray(v) || v.length === 0) throw refuse("bad_shape");
  const set = new Set<string>();
  for (const l of v) {
    if (typeof l !== "string" || !l || l.trim() !== l || set.has(l)) throw refuse("bad_shape");
    set.add(l);
  }
  return set;
}

/** The lists, when they are well formed and belong to the corpus pinned by 'pin'. */
export function parseUnitRules(value: unknown, pin: string = expected.corpusSha256): UnitRules {
  const v = value as Record<string, unknown> | null;
  if (!v || typeof v !== "object" || Array.isArray(v) || Object.keys(v).sort().join() !== "corpusSha256,entryCounts,excluded,quoteOnly") throw refuse("bad_shape");
  if (typeof v.corpusSha256 !== "string" || !/^[0-9a-f]{64}$/.test(v.corpusSha256) || v.corpusSha256 !== pin) throw refuse("pin_mismatch");
  const excluded = labels(v.excluded), quoteOnly = labels(v.quoteOnly);
  for (const l of quoteOnly) if (excluded.has(l)) throw refuse("overlap");
  const counts = v.entryCounts;
  if (!counts || typeof counts !== "object" || Array.isArray(counts)) throw refuse("bad_shape");
  const entryCounts = new Map<string, number>();
  for (const [l, n] of Object.entries(counts)) {
    if (!quoteOnly.has(l) || typeof n !== "number" || !Number.isInteger(n) || n < 2) throw refuse("bad_shape");
    entryCounts.set(l, n);
  }
  return Object.freeze({ corpusSha256: v.corpusSha256, excluded, quoteOnly, entryCounts });
}

/** Throws when a listed unit is missing from the corpus. */
export function checkUnitRulesCover(r: UnitRules, units: readonly { label: string }[]): void {
  const have = new Set(units.map((u) => u.label));
  for (const l of [...r.excluded, ...r.quoteOnly]) if (!have.has(l)) throw refuse("unknown_unit");
}

let held: UnitRules | null = null;
/** The committed lists. Throws when they are invalid. */
export function unitRules(): UnitRules { return (held ??= parseUnitRules(rules)); }
