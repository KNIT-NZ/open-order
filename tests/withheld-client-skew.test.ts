// Version skew: a browser tab still running an earlier client receives this server stream. Each earlier client
// (byte-for-byte copies under tests/fixtures/client-skew/) is fed a withheld answer one event at a time. It must
// not throw at any step, must draw no authority heading, card, chip, cite link, separator or source link, must
// not show the previous answer's authorities, and must format its debug snapshot. Synthetic labels; mocks only.
import assert from "node:assert/strict";
import test from "node:test";
import { FALLBACK_NOTICE, OUTAGE_NOTICE_SECTION } from "../lib/open-order/status-line";
import { answerDraft, askRoute, authority, eventPayloads, QUOTE, type AskInput } from "./answer-route-harness";
import { AUTHORITY_MARKUP, SKEW_CLIENTS, blockEvent, mountClient, streamBlocks, withoutRetrievalCards } from "./withheld-skew-harness";

const SO = authority("SO 990", "s990");
const SR = authority("SR 990/1", "r990", "speakers_rulings");
const DRAFT = answerDraft([
  ["Bottom line:", [`${QUOTE} [SO 990]`]],
  ["What this means:", [`${QUOTE} [SR 990/1]`]],
]);
const LABEL = /SO 99\d|99\d\/\d/;
const QUESTION = "May the House suspend the sitting?";

const WITHHELD: Array<[string, AskInput, string]> = [
  ["claim check rejected", { draft: DRAFT, authorities: [SO, SR], reject: ["claim-1", "claim-2"] }, FALLBACK_NOTICE],
  ["claim check unavailable", { draft: DRAFT, authorities: [SO, SR], validator: "throw" }, FALLBACK_NOTICE],
  ["drafting failed", { draft: DRAFT, authorities: [SO, SR], drafter: "throw" }, FALLBACK_NOTICE],
  ["adjudication outage", { draft: DRAFT, authorities: [SO, SR], incident: true, adjudicator: "throw", validator: "throw" }, OUTAGE_NOTICE_SECTION],
];

function assertNoAuthorityMarkup(html: string, where: string): void {
  const rest = withoutRetrievalCards(html);
  for (const piece of AUTHORITY_MARKUP) assert.equal(rest.includes(piece), false, `${where}: ${piece}`);
  assert.equal(LABEL.test(html), false, `${where}: a unit label`);
}

function assertSnapshot(snapshot: string, where: string): void {
  assert.equal(typeof snapshot, "string", where);
  assert.ok(snapshot.startsWith("OPEN ORDER AI DEBUG SNAPSHOT"), where);
  assert.equal(snapshot.includes("NaN"), false, `${where}: a coverage figure is not a number`);
  assert.equal(/coverage[^\n]*undefined/i.test(snapshot), false, `${where}: a coverage figure is missing`);
}

test("the withheld stream sends no authorities event and an empty done list", async () => {
  for (const [name, input] of WITHHELD) {
    const result = await askRoute(input);
    assert.equal(result.events.includes("authorities"), false, name);
    const done = eventPayloads(result.text, "done") as Array<Record<string, unknown>>;
    assert.equal(done.length, 1, name);
    assert.deepEqual(done[0].authorities, [], name);
    assert.equal(done[0].withheldAuthorityCount, result.serverAuthoritiesLength, name);
  }
});

for (const client of SKEW_CLIENTS) {
  test(`skew ${client}: a withheld stream never throws mid-stream, draws no authority markup and formats its snapshot`, async () => {
    for (const [name, input, notice] of WITHHELD) {
      const result = await askRoute(input);
      const mounted = await mountClient(client);
      const steps: string[] = [];
      const { state, html } = await mounted.ask(QUESTION, result.text, (step) => {
        steps.push(step.event);
        assertNoAuthorityMarkup(step.html, `${client} ${name} after ${step.event || "comment"}`);
        assert.equal(step.state.authorities.length, 0, `${client} ${name} after ${step.event}: no authority entry`);
        assertSnapshot(step.state.debugSnapshot, `${client} ${name} after ${step.event}`);
      });
      assert.ok(steps.includes("done"), `${client} ${name}: the done event was read`);
      assert.equal(state.error, null, `${client} ${name}: no client error`);
      assert.equal(state.isLoading, false);
      assert.deepEqual(state.authorities, []);
      assertNoAuthorityMarkup(html, `${client} ${name} final`);
      assertSnapshot(state.debugSnapshot, `${client} ${name} final`);
      if (client === "b693d4a3") assert.equal(state.answerText, notice, `${client} ${name}: the lead notice only`);
    }
  });

  test(`skew ${client}: a withheld answer after a served one shows none of the earlier authorities`, async () => {
    const served = await askRoute({ draft: DRAFT, authorities: [SO, SR] });
    assert.equal(served.done.abstained, false);
    const mounted = await mountClient(client);
    const first = await mounted.ask(QUESTION, served.text);
    assert.ok(first.state.authorities.length > 0, `${client}: the served answer listed its authorities`);
    assert.ok(first.html.includes("SO 990"), `${client}: the served answer shows its labels`);
    for (const [name, input] of WITHHELD) {
      const again = await mounted.ask(QUESTION, served.text);
      assert.ok(again.html.includes("SO 990"), `${client} ${name}: served again`);
      const withheld = await askRoute(input);
      const next = await mounted.ask(QUESTION, withheld.text, (step) => {
        assertNoAuthorityMarkup(step.html, `${client} ${name} after ${step.event || "comment"}`);
      });
      assert.deepEqual(next.state.authorities, [], `${client} ${name}: no earlier authority is kept`);
      assertNoAuthorityMarkup(next.html, `${client} ${name} final`);
      assertSnapshot(next.state.debugSnapshot, `${client} ${name}`);
    }
  });

  test(`skew ${client}: a withheld retrieval with no discovery record formats its snapshot`, async () => {
    const result = await askRoute({ draft: DRAFT, authorities: [SO, SR], validator: "throw" });
    const diagnostics = eventPayloads(result.text, "diagnostics") as Array<{ retrievals: Array<Record<string, unknown>> }>;
    assert.ok(diagnostics[0].retrievals.length > 0);
    for (const retrieval of diagnostics[0].retrievals) {
      assert.equal(retrieval.discovery, null);
      assert.equal(typeof retrieval.discoveryPresent, "boolean");
    }
    // A withheld retrieval whose server copy had a discovery record: null in the browser copy, flag true.
    const text = result.text.replace(/"discoveryPresent":false/g, "\"discoveryPresent\":true");
    const mounted = await mountClient(client);
    const { state } = await mounted.ask(QUESTION, text);
    assertSnapshot(state.debugSnapshot, client);
    assert.ok(state.debugSnapshot.includes("Discovery status: not evaluated"), `${client}: a null record reads as not evaluated`);
  });
}

test("control: an authorities event with null labels breaks the b693d4a3 client mid-stream", async () => {
  // Why no authorities event is sent: this is the event shape an earlier server round sent for a withheld answer.
  const result = await askRoute({ draft: DRAFT, authorities: [SO, SR], validator: "throw" });
  const blocks = streamBlocks(result.text);
  const at = blocks.findIndex((block) => blockEvent(block) === "done");
  const nulled = { authorities: [{ sectionId: null, sectionKey: null, citationLabel: null, heading: null, path: [null], documentCorpus: "standing_orders", rank: 1, unconfirmed: false }] };
  const injected = [...blocks.slice(0, at), `event: authorities\ndata: ${JSON.stringify(nulled)}\n\n`, ...blocks.slice(at)].join("");
  const mounted = await mountClient("b693d4a3");
  let broke = false;
  try {
    await mounted.ask(QUESTION, injected, () => {});
  } catch {
    broke = true;
  }
  if (!broke) broke = mounted.state().error !== null;
  assert.equal(broke, true, "the earlier client fails on a null-label authorities event");
});
