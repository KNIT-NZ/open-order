import { readFileSync, writeFileSync } from "node:fs";
import peggy from "peggy";

const grammarPath = "lib/guard/grammar/hierarchy.peggy";
const outputPath = "lib/guard/grammar/hierarchy-parser.ts";
const grammar = readFileSync(grammarPath, "utf8");
const source = peggy.generate(grammar, { output: "source", format: "es" });
writeFileSync(outputPath, `// @ts-nocheck\n${source}`);
