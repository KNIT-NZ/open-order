/**
 * Condition data is off unless the flag is exactly "1".
 * Callers may pass an env object in tests. Nothing here writes the flag.
 */
export function conditionDataEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.OPEN_ORDER_CONDITION_DATA === "1";
}

/** In-memory call counts. Importing this module does not read a file or increment them. */
export const conditionDataCalls = {
  load: 0,
  verify: 0,
  render: 0,
  extract: 0,
};
