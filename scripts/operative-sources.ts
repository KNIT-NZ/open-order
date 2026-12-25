import { readFileSync, readdirSync } from "node:fs";
import type { ProvisionSources } from "../lib/ai/provision-derivation";

/** The committed corpus the builder and the recovery test read. Runtime recovery does not. */
export function readOperativeSources(): ProvisionSources {
  const pack = JSON.parse(readFileSync(new URL("../tests/fixtures/so-pack.json", import.meta.url), "utf8")) as {
    sections: ProvisionSources["sections"];
  };
  const rulings = JSON.parse(readFileSync(new URL("../tests/fixtures/sr-operative-corpus.json", import.meta.url), "utf8")) as Record<string, string>;
  const fixtureDir = new URL("../tests/fixtures/", import.meta.url);
  const extras: { label: string; text: string }[] = [];
  const seen = new Set<string>();
  const walk = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    const row = node as { authority_label?: unknown; unit_text?: unknown; provision_excerpt?: unknown };
    const label = typeof row.authority_label === "string" ? row.authority_label : "";
    const text = typeof row.unit_text === "string" ? row.unit_text : typeof row.provision_excerpt === "string" ? row.provision_excerpt : "";
    if (/^\d+\/\d+$/.test(label) && text.trim() && !seen.has(label)) {
      seen.add(label);
      extras.push({ label, text });
    }
    for (const value of Object.values(row)) walk(value);
  };
  for (const name of readdirSync(fixtureDir)) {
    if (!name.endsWith(".json") || name === "sr-operative-corpus.json") continue;
    walk(JSON.parse(readFileSync(new URL(name, fixtureDir), "utf8")));
  }
  return { sections: pack.sections, rulings, extras };
}
