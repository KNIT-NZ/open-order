import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { answerCitePlainText, type AnswerCiteAuthority } from "../lib/open-order/answer-citations";
import { answerDraft, askRoute, authority, QUOTE } from "./answer-route-harness";

// B-1 / P-99(2): unconfirmed pills are distinct at a glance, accessible, not colour-only (Q2: unresolved too). Mocks only.
const nodeRequire = createRequire(import.meta.url);
const nodeModule = nodeRequire("module") as { prototype: { require: (id: string) => unknown } };
const originalRequire = nodeModule.prototype.require;
nodeModule.prototype.require = function (this: unknown, id: string) {
  if (typeof id === "string" && (id.endsWith(".css") || id.includes(".module.css"))) {
    const styles = new Proxy(
      { __esModule: true } as Record<string, unknown>,
      { get: (target, key) => (key in target ? target[key as string] : String(key)) },
    );
    styles.default = styles;
    return styles;
  }
  return originalRequire.apply(this, [id]);
};

const so1 = { citationLabel: "SO 1", documentCorpus: "standing_orders", sectionKey: "s1", sectionId: "s1" };
const sr = { citationLabel: "12/3", documentCorpus: "speakers_rulings", sectionKey: "sr-12-3", sectionId: "sr-12-3" };
const count = (text: string, part: string) => text.split(part).length - 1;
const STATE = '<span class="answerCitePillState"> · unconfirmed</span>';

async function render(text: string, authorities: AnswerCiteAuthority[]): Promise<string> {
  const { renderLinkedAnswer } = await import("../components/open-order/LinkedAnswer");
  return renderToStaticMarkup(createElement("div", null, ...(renderLinkedAnswer(text, authorities) as ReactNode[])));
}

test("pill state: a missing flag renders as unconfirmed (fail closed)", async () => {
  const html = await render("Sit [SO 1].", [so1]);
  assert.equal(count(html, 'data-state="unconfirmed"'), 1);
  assert.equal(count(html, STATE), 1);
});

test("pill state: every citing line is marked, including the third and later", async () => {
  const text = ["Bottom line:", "One [SO 1].", "", "What this means:", "Two [SO 1].", "Three [SO 1(2)].", "Four [SO 1]."].join("\n");
  const html = await render(text, [{ ...so1, unconfirmed: true }]);
  assert.equal(count(html, 'data-state="unconfirmed"'), 4);
  assert.equal(count(html, STATE), 4);
  assert.equal(count(html, "has not been confirmed"), count(text, "has not been confirmed"));
  assert.equal(answerCitePlainText(text, [{ ...so1, unconfirmed: true }]), text);
});

test("pill state: a confirmed pill has no marker and no positive confirmed marker (Q3)", async () => {
  const html = await render("Sit [SO 1].", [{ ...so1, unconfirmed: false }]);
  assert.equal(/confirmed/i.test(html), false);
  assert.equal(html.includes("answerCitePillUnconfirmed"), false);
});

test("pill state: a ruling pill uses its corpus name in the accessible name", async () => {
  const html = await render("Noted [12/3].", [{ ...sr, unconfirmed: true }]);
  assert.ok(html.includes("aria-label=\"Speakers&#x27; Rulings 12/3, unconfirmed: not confirmed to apply to your question. Check it before relying on it.\""));
  assert.equal(count(html, STATE), 1);
});

test("pill state: every pill is marked after an adjudication outage", async () => {
  const two = [authority("SO 1", "s1"), authority("SO 2", "s2")];
  const draft = answerDraft([
    ["Bottom line:", [`${QUOTE} [SO 1]`]],
    ["What this means:", [`${QUOTE} [SO 1]`, `${QUOTE} [SO 2]`]],
  ]);
  const { done } = await askRoute({ draft, authorities: two, incident: true, adjudicator: "throw" });
  const listed = (done.authorities as Array<AnswerCiteAuthority>);
  assert.ok(listed.length >= 2);
  const html = await render(String(done.answerText), listed);
  assert.equal(count(html, "<a "), 3);
  assert.equal(count(html, 'data-state="unconfirmed"'), 3);
  assert.equal(html.includes('class="answerCitePill"'), false);
});

test("pill state: an unresolved cite is a marked non-link span, even with no listed authority (Q2)", async () => {
  const text = "Read [SO 9] and [SO 1, SO 8(2)] and [sic].";
  const html = await render(text, [{ ...so1, unconfirmed: false }]);
  assert.equal(count(html, 'data-state="unresolved"'), 2);
  assert.ok(html.includes('<span class="answerCitePill answerCitePillUnconfirmed" data-state="unresolved" data-original="SO 9"><span class="aiAuthorityCitation">SO 9</span><span class="answerCitePillState"> · unconfirmed</span></span>'));
  assert.equal(count(html, "<a "), 1);
  assert.ok(html.includes("[sic]"));
  const none = await render("Read [SO 9].", []);
  assert.equal(count(none, 'data-state="unresolved"'), 1);
  const ruling = await render("Noted [49/9].", [{ ...so1, unconfirmed: false }]);
  assert.equal(count(ruling, 'data-state="unresolved"'), 1);
  assert.equal(answerCitePlainText(text, [so1]), text);
});

test("pill state: the unconfirmed style is a dashed outline, not colour alone", () => {
  const css = readFileSync(new URL("../components/open-order/openOrder.module.css", import.meta.url), "utf8");
  const rule = /\.answerCitePillUnconfirmed\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
  assert.match(rule, /border:\s*1px dashed currentColor;/);
  assert.equal(/(?:^|[^-])color\s*:/.test(rule), false);
});

test("card marker: Unconfirmed with hidden text replaces Qualified (B-1)", async () => {
  const { UnconfirmedCardMarker } = await import("../components/open-order/AuthorityCiteLink");
  const html = renderToStaticMarkup(createElement(UnconfirmedCardMarker));
  assert.equal(html, '<span class="aiAuthorityHeading">Unconfirmed<span class="visuallyHidden"> source: not confirmed to apply to your question</span></span>');
  const panel = readFileSync(new URL("../components/open-order/AssistantPanel.tsx", import.meta.url), "utf8");
  assert.equal(panel.includes("Qualified"), false);
  assert.match(panel, /authority\.unconfirmed \? <UnconfirmedCardMarker \/> : null/);
});
