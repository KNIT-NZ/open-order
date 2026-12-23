/** Default off. Only the exact value "1" selects the bundled snapshot. */
export function bundledCorpusEnabled(env?: Record<string, string | undefined>): boolean {
  const source = env ?? process.env;
  return source.OPEN_ORDER_BUNDLED_CORPUS === "1";
}
