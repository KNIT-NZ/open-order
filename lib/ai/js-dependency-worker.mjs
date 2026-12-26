import { parentPort } from "node:worker_threads";
import { fileURLToPath } from "node:url";
import { createUDPipe } from "udpipe-node/wasm";

const modelPath = fileURLToPath(new URL("../models/english-gum-ud-2.5-191206.udpipe", import.meta.resolve("udpipe-node/wasm")));
const parser = createUDPipe({ modelPath });

function tokensOf(sentences) {
  const tokens = [];
  for (const sentence of sentences) {
    const words = sentence.words ?? [];
    const indexed = words.map((word, offset) => ({ word, i: tokens.length + offset }));
    const byId = new Map(indexed.map((item) => [item.word.id, item.i]));
    for (const item of indexed) {
      const head = item.word.head === 0 ? item.i : byId.get(item.word.head);
      tokens.push({
        i: item.i,
        text: item.word.form,
        lemma: item.word.lemma,
        pos: item.word.upos,
        tag: item.word.xpos,
        dep: item.word.deprel,
        head,
        morph: item.word.feats || "",
      });
    }
  }
  return tokens;
}

parentPort.on("message", (message) => {
  const signal = message.signal;
  const bytes = message.bytes;
  let payload = "{\"tokens\":null}";
  try {
    const sentences = parser.parse(String(message.question ?? ""));
    payload = JSON.stringify({ tokens: tokensOf(sentences) });
  } catch {
    payload = "{\"tokens\":null}";
  }
  const encoded = Buffer.from(payload);
  const view = new Uint8Array(bytes);
  const header = new DataView(bytes);
  if (encoded.length > bytes.byteLength - 4) header.setInt32(0, -1, true);
  else {
    view.set(encoded, 4);
    header.setInt32(0, encoded.length, true);
  }
  Atomics.store(signal, 0, 1);
  Atomics.notify(signal, 0);
});
