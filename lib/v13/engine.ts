/** Typed entry to the drafting engine. A revised engine replaces the files under ./engine. */
import { RELATIONS, runVariant } from "./engine/challenger.mjs";
import type { EngineRun } from "./types";

export const runEngine: EngineRun = runVariant;

/** A relation under which the engine goes on with a chosen unit. */
export const usableRelation = (r: unknown): r is string => typeof r === "string" && Object.hasOwn(RELATIONS, r) && r !== "does_not_decide";
