// Head D output identity, levels 1, 2 and 4. Digests were generated at base
// 7fcf6a7f by tests/headD/identity-capture.ts (the same code run here).
// Offline: mocked search over frozen in-repo corpora, mocked models.
// Speakers Rulings rows are CONSTRUCTED (see tests/headD/identity-mock.ts).
// HEADD_IDENTITY_FULL=1 checks every case; the default checks a fixed stride.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { captureL1, captureL2, L2_STRIDE, questions, sha, stride, type L1Case, type L2Case } from "./headD/identity-capture";

type Manifest = {
  base: string;
  corpora: Record<string, string>;
  l1: L1Case[];
  l2: L2Case[];
};

const manifest = JSON.parse(readFileSync(new URL("./fixtures/headD-identity-digests.json", import.meta.url), "utf8")) as Manifest;
const L1_EVERY = process.env.HEADD_IDENTITY_FULL === "1" ? 1 : 16;
// Rows withheld at base: a withheld answer now sends its lead notices only, so their stream digests are
// pinned here. Served rows still compare with the base manifest above.
const withheldManifest = JSON.parse(
  readFileSync(new URL("./fixtures/headD-identity-withheld-digests.json", import.meta.url), "utf8"),
) as { l2: Array<{ id: string; variant: "A" | "B"; streamSha: string }> };
const withheldAtBase = (outcome: string) => outcome.split("/")[1] === "not_answered";

function expected<T extends { id: string; variant: string }>(list: T[], item: T): T {
  const found = list.find((entry) => entry.id === item.id && entry.variant === item.variant);
  assert.ok(found, `manifest has ${item.variant} case ${item.id}`);
  return found;
}

test("identity corpora are the frozen in-repo files the manifest was built from", () => {
  for (const [path, digest] of Object.entries(manifest.corpora)) {
    assert.equal(sha(readFileSync(new URL(`../${path}`, import.meta.url), "utf8")), digest, path);
  }
  assert.equal(manifest.base, "7fcf6a7f4e86249abc9ca020224ee2c8eab2fdf1");
});

test("L1: selector output bytes and search sequence match base (variant A, microtask)", async () => {
  const cases = await captureL1(stride(questions(), L1_EVERY), "A");
  assert.ok(cases.length >= 20);
  for (const item of cases) {
    const base = expected(manifest.l1, item);
    assert.equal(item.outSha, base.outSha, `selector output ${item.id}`);
    assert.equal(item.callSeqSha, base.callSeqSha, `search start order ${item.id}`);
    assert.equal(item.uniqueSetSha, base.uniqueSetSha, `unique search set ${item.id}`);
  }
});

test("L1: selector output bytes match base when completion order is shuffled (variant B, seeded delays)", async () => {
  const cases = await captureL1(stride(stride(questions(), L1_EVERY), 4), "B");
  assert.ok(cases.length >= 5);
  for (const item of cases) {
    const base = expected(manifest.l1, item);
    assert.equal(item.outSha, base.outSha, `selector output ${item.id}`);
    assert.equal(item.callSeqSha, base.callSeqSha, `search start order ${item.id}`);
  }
});

async function checkL2(variant: "A" | "B") {
  const subset = stride(questions(), L2_STRIDE * L1_EVERY);
  const cases = await captureL2(variant === "A" ? subset : stride(subset, 2), variant);
  assert.ok(cases.length >= 2);
  let deduplicated = 0;
  for (const item of cases) {
    const base = expected(manifest.l2, item);
    const pinned = withheldAtBase(base.outcome) ? expected(withheldManifest.l2, item).streamSha : base.streamSha;
    assert.equal(item.streamSha, pinned, `masked stream bytes ${item.id}`);
    assert.equal(item.outcome, base.outcome, `outcome ${item.id}`);
    // L4: the same unique searches, each issued once, in first-occurrence order.
    assert.equal(item.uniqueSetSha, base.uniqueSetSha, `unique search set ${item.id}`);
    assert.equal(item.rawSeqSha, base.firstSeqSha, `underlying searches are base first occurrences ${item.id}`);
    assert.equal(item.rawCalls, base.uniqueCalls, `one underlying call per unique search ${item.id}`);
    if (base.rawCalls > base.uniqueCalls) deduplicated += 1;
  }
  assert.ok(deduplicated > 0, "at least one case repeated a search at base");
}

test("L2 + L4: route stream bytes and the unique-search call set match base (variant A)", async () => {
  await checkL2("A");
});

test("L2 + L4: route stream bytes match base under seeded delays (variant B)", async () => {
  await checkL2("B");
});
