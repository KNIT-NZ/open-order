/** Typed entry to the drafting engine. A revised engine replaces the files under ./engine. */
import { runVariant } from "./engine/challenger.mjs";
import type { EngineRun } from "./types";

export const runEngine: EngineRun = runVariant;
