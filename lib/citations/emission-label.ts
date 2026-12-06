/**
 * The label an emitter shows. A Speaker's ruling carries the SR cue
 * ("SR 48/2", never bare "48/2"), and an internal CPK ("R 48/2", "APP D cl 1") is never shown.
 * The stored key stays "n/m". No imports, so client components can use it for display.
 */
export function emissionLabel(label: string | null | undefined): string {
  // A withheld entry arrives with a null label.
  const flat = String(label ?? "").replace(/\s+/g, " ").trim();
  const ruling = /^(?:SR |R |Speakers?['\u2019]?s?['\u2019]? rulings? )?(\d+\/\d+)$/i.exec(flat);
  if (ruling) return `SR ${ruling[1]}`;
  const appendix = /^APP ([A-F]) (cl \S+|note|table \d+(?: row \d+)?|part \d+(?: row \d+)?)$/.exec(flat);
  if (appendix) return `Appendix ${appendix[1]} ${appendix[2]}`;
  return flat;
}
