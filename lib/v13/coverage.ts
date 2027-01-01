/**
 * What the decision steps of one question actually approved. Kept in memory for that question only.
 * An answer may be served only when it is covered here.
 */
import { isRecord } from "./decision";
import type { EngineUnit } from "./types";

const suffix = (label: string) => " [" + (/^\d+\/\d+$/.test(label) ? "SR " : "") + label + "]";

/** The form in which engines treat two sentences as the same one: case, accents and punctuation aside. */
export function sameSentence(s: string): string {
  return s.normalize("NFKC").replace(/\p{Cf}/gu, "").replace(/[‘’ʼ]/g, "'").toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}%$<>+=]+/gu, " ").trim();
}
const ended = (s: string) => s.replace(/([^.!?"])$/, "$1.");

type Verdict = { answer: string; ok: boolean };

export class Coverage {
  private choices = 0;
  private unit: EngineUnit | null = null;
  private readonly accepted = new Set<string>();
  private readonly loose = new Set<string>();
  private readonly verdicts: Verdict[] = [];

  constructor(private readonly question: string, private readonly candidates: readonly EngineUnit[]) {}

  /** The label the choice step returned, when it was asked once about this question and these candidates. */
  get chosen(): string | null { return this.choices === 1 && this.unit ? this.unit.label : null; }

  private own(u: unknown): EngineUnit | null {
    if (!isRecord(u)) return null;
    const c = this.candidates.find((x) => x.label === u.label);
    return c && c.text === u.text ? c : null;
  }

  choice(arg: Record<string, unknown>, reply: Record<string, unknown> | null | undefined): void {
    this.choices++;
    if (!isRecord(arg) || arg.question !== this.question || !Array.isArray(arg.candidates) || !arg.candidates.every((c) => this.own(c))) return;
    if (!isRecord(reply) || reply.failed || typeof reply.label !== "string") return;
    const label = reply.label;
    if (arg.candidates.some((c: { label: string }) => c.label === label)) this.unit = this.candidates.find((c) => c.label === label) ?? null;
  }

  check(arg: Record<string, unknown>, reply: Record<string, unknown> | null | undefined): void {
    if (!this.chosen || !isRecord(arg) || !isRecord(reply) || reply.failed) return;
    if (arg.question !== this.question || this.own(arg.unit)?.label !== this.chosen) return;
    const claims = arg.claims, got = reply.claims;
    if (!Array.isArray(claims) || !Array.isArray(got) || got.length !== claims.length) return;
    claims.forEach((c, i) => {
      // An earlier acceptance stands: a recheck may show kept sentences again without using that verdict.
      if (isRecord(c) && typeof c.text === "string" && c.text.trim() && isRecord(got[i]) && got[i].band === "accept") {
        this.accepted.add(ended(c.text)); this.accepted.add(c.text);
        const k = sameSentence(c.text);
        if (k) this.loose.add(k);
      }
    });
    if (!arg.noResponds && typeof arg.answer === "string" && isRecord(reply.responds) && typeof reply.responds.ok === "boolean") {
      this.verdicts.push({ answer: arg.answer, ok: reply.responds.ok });
    }
  }

  /**
   * The label is the chosen one, the latest responsiveness verdict on exactly this text passed, and the
   * text is made up wholly of sentences that were accepted. Order of calls does not matter, so a rebuild
   * that keeps earlier verdicts for unchanged sentences is covered.
   */
  covers(label: unknown, answer: unknown): boolean {
    if (typeof label !== "string" || label !== this.chosen || typeof answer !== "string") return false;
    const tail = suffix(label);
    const body = answer.endsWith(tail) ? answer.slice(0, -tail.length) : answer;
    if (!body.trim()) return false;
    const last = [...this.verdicts].reverse().find((v) => v.answer === body);
    return !!last && last.ok && this.made(body);
  }

  /** The label is the chosen one and the latest responsiveness verdict on exactly this passage passed. */
  responded(label: unknown, passage: unknown): boolean {
    if (typeof label !== "string" || label !== this.chosen || typeof passage !== "string" || !passage.trim()) return false;
    const last = [...this.verdicts].reverse().find((v) => v.answer === passage);
    return !!last && last.ok;
  }

  private made(body: string): boolean {
    // Exact sentences joined by one space.
    const reach = new Set([0]);
    for (let at = 0; at < body.length; at++) {
      if (!reach.has(at)) continue;
      for (const s of this.accepted) {
        if (!body.startsWith(s, at)) continue;
        const end = at + s.length;
        if (end === body.length) return true;
        if (body[end] === " ") reach.add(end + 1);
      }
    }
    // The same sentences differing only in case, accents and punctuation.
    const words = body.split(" ");
    if (words.length > 2000) return false;
    const longest = Math.max(0, ...[...this.accepted].map((s) => s.split(" ").length)) + 4;
    const seen = new Set([0]);
    for (let at = 0; at < words.length; at++) {
      if (!seen.has(at)) continue;
      for (let end = at + 1; end <= Math.min(words.length, at + longest); end++) {
        if (seen.has(end)) continue;
        const k = sameSentence(words.slice(at, end).join(" "));
        if (k && this.loose.has(k)) seen.add(end);
      }
    }
    return seen.has(words.length);
  }
}
