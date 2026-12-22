// Byte pins for every reader-visible string on the corrections page, the correction record, the issue form and the copy button.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as W from "../lib/open-order/corrections-wording";

// The component imports a CSS module; stub it so the page renders under node.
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
const { CorrectionsContent } = nodeRequire("../components/open-order/LaunchNotice") as {
  CorrectionsContent: () => ReactNode;
};

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const digest = (value: string) => createHash("sha256").update(Buffer.from(value, "utf8")).digest("hex");
const CONTACT = "admin@knit.nz";
const FORM_PATH = ".github/ISSUE_TEMPLATE/correction.yml";
const CONFIG_PATH = ".github/ISSUE_TEMPLATE/config.yml";

const PINS: ReadonlyArray<readonly [string, string, number, string]> = [
  ["CORRECTIONS_OPENING", W.CORRECTIONS_OPENING, 132, "818aff045e6172d7dfd1b464cbc4cd95dfcdbbc051e07564c799b0f8bf1277d1"],
  ["CORRECTIONS_PRIVACY", W.CORRECTIONS_PRIVACY, 216, "679bd8d9ee0c760e84b07b04138e2216f6756e2278b0d734e94bdc05ce56c2fa"],
  ["EMAIL_LINK_TEXT", W.EMAIL_LINK_TEXT, 18, "e7ff35086fe4ad8bb92ccfa5d75177b090f3f6854611566e07463d348ca8d3d0"],
  ["EMAIL_SUBJECT", W.EMAIL_SUBJECT, 21, "e6e9c219d8f86b0d60cd0851d9b9735c340236f60758c4dab10cc0965b5d47e3"],
  ["EMAIL_BODY_TEMPLATE", W.EMAIL_BODY_TEMPLATE, 204, "bbe48c79e4b6630b762683934b52f83da7b8d7aa9aeaa035c1ee664cab75a45a"],
  ["CREDIT_LINE", W.CREDIT_LINE, 73, "2708fdc8b06cd2ed122f21c83be936d03a74efd73104ccdbb14f7ea1009789af"],
  ["ISSUE_LINK_TEXT", W.ISSUE_LINK_TEXT, 71, "808ad71978ae6765d070ab82757411683998103ada45a5c7b418f871caee6fd0"],
  ["TRIAGE_LINE", W.TRIAGE_LINE, 54, "8927ca89b79fb4283ac50e6dbd2ab62510c6fe884624da11ca32169ff92d7ef7"],
  ["RESPONSE_BAND", W.RESPONSE_BAND, 68, "a41680c4c8a85b7d977c55aea39308447bb3459f3dae3cf7b4d50d1f88ddaa03"],
  ["RECORD_INTRO", W.RECORD_INTRO, 267, "295ab541f187febfc0c03361b6fa1b785a8a0773c027183ab5fc1b7044839a3d"],
  ["RECORD_EMPTY", W.RECORD_EMPTY, 28, "cd8edfd9c2b3ac433ca7c95d039cb18ba92324c8cc99b712e9b3cbd76672e30b"],
  ["COPY_ANSWER_LABEL", W.COPY_ANSWER_LABEL, 16, "cccb733b54e362f65a6633aabd38b015dff3a3a85b71a58ba261861f81edac4f"],
];

test("corrections wording: each approved string is byte-exact", () => {
  for (const [name, value, bytes, sha] of PINS) {
    assert.equal(Buffer.byteLength(value, "utf8"), bytes, name);
    assert.equal(digest(value), sha, name);
  }
});

const COVERAGE_PINS: ReadonlyArray<readonly [number, string]> = [
  [141, "ba133312866d0d49a6387bd8961a7a2a09a453f8f75ef18fd922174d4ab53528"],
  [257, "3e99baa63675de2c4eaba0ca2fc6365805a2d041acec8c009ee1d316f691da98"],
  [152, "87a16ca7c4059239682f404aca20d1260a8caa1c8fb21b8bfc66f84b9e34f235"],
  [161, "e612ca12f71294aec0149a00166f87e7eab02f5800cc5417d488e73a34b50380"],
  [165, "19d8b2a7dc6e831507c5c9006338563809647de5756fbe1b3fc7a0b2517f3071"],
  [155, "a1f6b0a59a83f7ac6caa5142816075f1bad52d272cf93cae325edd6a7861a6b2"],
];

test("corrections wording: the coverage statement is byte-exact, line by line and in full", () => {
  assert.equal(W.COVERAGE_STATEMENT_LINES.length, COVERAGE_PINS.length);
  W.COVERAGE_STATEMENT_LINES.forEach((line, index) => {
    assert.equal(Buffer.byteLength(line, "utf8"), COVERAGE_PINS[index][0], `line ${index + 1}`);
    assert.equal(digest(line), COVERAGE_PINS[index][1], `line ${index + 1}`);
  });
  const full = W.COVERAGE_STATEMENT_LINES.join("\n");
  assert.equal(Buffer.byteLength(full, "utf8"), 1036);
  assert.equal(digest(full), "87cdfdd4ce8b7ebbf6724adfb678a6f3b42135c84bad42e070e2c29b72b55089");
});

const decode = (text: string) =>
  text
    .replace(/&#x27;/g, "\u0027")
    .replace(/&quot;/g, "\u0022")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
const page = () => renderToStaticMarkup(createElement(CorrectionsContent));
const paragraphs = (html: string) =>
  [...html.matchAll(/<p>([\s\S]*?)<\/p>/g)].map((match) => decode(match[1].replace(/<[^>]*>/g, "")));
const hrefs = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map((match) => decode(match[1]));

test("corrections page: the visible text is exactly the approved wording, in order", () => {
  assert.deepEqual(paragraphs(page()), [
    W.CORRECTIONS_OPENING,
    W.CORRECTIONS_PRIVACY,
    `${W.EMAIL_LINK_TEXT} (${CONTACT})`,
    W.CREDIT_LINE,
    W.ISSUE_LINK_TEXT,
    `${W.TRIAGE_LINE} ${W.RESPONSE_BAND}`,
    W.RECORD_INTRO,
    ...W.COVERAGE_STATEMENT_LINES,
  ]);
  assert.equal(W.RECORD_INTRO_LEAD + W.RECORD_INTRO_REST, W.RECORD_INTRO);
  assert.ok(W.RECORD_INTRO_LEAD.endsWith("."));
});

test("corrections page: links are the fixed mail link, the issue chooser and the record only", () => {
  const links = hrefs(page());
  assert.deepEqual(links, [W.correctionMailto(CONTACT), W.ISSUE_CHOOSER_URL, W.CORRECTIONS_RECORD_URL]);
  const [address, query] = links[0].slice("mailto:".length).split("?");
  assert.ok(links[0].startsWith("mailto:"));
  assert.equal(address, CONTACT);
  const params = query.split("&").map((pair) => pair.split("="));
  assert.deepEqual(params.map(([key]) => key), ["subject", "body"]);
  assert.equal(decodeURIComponent(params[0][1]), W.EMAIL_SUBJECT);
  assert.equal(decodeURIComponent(params[1][1]), W.EMAIL_BODY_TEMPLATE);
  assert.ok(params[1][1].includes("%0A"));
  assert.equal(/[\n ]/.test(links[0]), false);
  assert.equal(new URL(W.ISSUE_CHOOSER_URL).search, "");
  assert.equal(new URL(W.CORRECTIONS_RECORD_URL).search, "");
});

test("no prefill: the mail link takes only an address, and no source builds a prefilled issue link", () => {
  assert.equal(W.correctionMailto.length, 1);
  const wording = read("lib/open-order/corrections-wording.ts");
  assert.ok(
    wording.includes(
      "  return `mailto:${address}?subject=${encodeURIComponent(EMAIL_SUBJECT)}&body=${encodeURIComponent(EMAIL_BODY_TEMPLATE)}`;\n",
    ),
  );
  for (const path of ["lib/open-order/corrections-wording.ts", "components/open-order/LaunchNotice.tsx", "components/open-order/AssistantPanel.tsx", "lib/open-order/copy-answer.ts"]) {
    const source = read(path);
    assert.doesNotMatch(source, /issues\/new\?|[?&](?:title|labels|template)=/, path);
    assert.doesNotMatch(source, /\b(?:fetch|sendBeacon|XMLHttpRequest|localStorage|sessionStorage|indexedDB)\b|console\./, path);
  }
});

const yamlStrings = (path: string) =>
  [...read(path).matchAll(/^\s*(?:-\s+)?(?:name|description|label|about): (".*")$/gm)].map((match) => JSON.parse(match[1]) as string);

const FORM_PINS: ReadonlyArray<readonly [number, string]> = [
  [26, "b0c78146f7e8d77d4c14e9e04710b56a25c1530de61081d310fbfa66ca753ba4"],
  [83, "79d37b7f8edfbdde54ebb62d2ecc0af4e73e45b4688b513977da13dc7f12c8d2"],
  [15, "3c430b082fcad819f1e3ec5250ee86824626c8f27f8640487d7a6b92c616d3ab"],
  [101, "8695e34e700e3e60afdbd5b8181d20d7c60f23c2a6687304d7a3ffa5939fb431"],
  [97, "716a895b1e4469cf1d7b3b14523e2063f72da4efee5e20d1d9ef1dab6e61b503"],
  [39, "fcef535806be503f3a312e83fab320fe497ba15264818b35b8aeb86c7d488441"],
  [64, "3dd4809c7491cc47fc029039080167e924efa2d7d2cbae88ab74e9590d371903"],
  [64, "3dd4809c7491cc47fc029039080167e924efa2d7d2cbae88ab74e9590d371903"],
  [52, "b98ecd0baf6dd620ee19889cf0fb751891e4cea49b3d8db8518aec2db83472d1"],
  [52, "b98ecd0baf6dd620ee19889cf0fb751891e4cea49b3d8db8518aec2db83472d1"],
];
const CONFIG_PINS: ReadonlyArray<readonly [number, string]> = [
  [44, "830f1597a0c8e1632c0362267566c37dad20096b1da91e09be536a224dd55ad7"],
  [18, "e7ff35086fe4ad8bb92ccfa5d75177b090f3f6854611566e07463d348ca8d3d0"],
];

test("correction record and issue form: the approved wording is byte-exact", () => {
  const record = read("CORRECTIONS.md").split("\n");
  assert.equal(record[0], "# Corrections");
  assert.equal(record[2], W.RECORD_INTRO);
  assert.equal(record.filter((line) => line === W.RECORD_EMPTY).length, 1);
  for (const [path, pins] of [[FORM_PATH, FORM_PINS], [CONFIG_PATH, CONFIG_PINS]] as const) {
    const values = yamlStrings(path);
    assert.equal(values.length, pins.length, path);
    values.forEach((value, index) => {
      assert.equal(Buffer.byteLength(value, "utf8"), pins[index][0], `${path} string ${index + 1}`);
      assert.equal(digest(value), pins[index][1], `${path} string ${index + 1}`);
    });
  }
  assert.ok(read(CONFIG_PATH).split("\n").includes(`    url: "https://openorder.knit.nz/corrections"`));
});

const TOUCHED = [
  "CORRECTIONS.md",
  FORM_PATH,
  CONFIG_PATH,
  "lib/open-order/corrections-wording.ts",
  "lib/open-order/copy-answer.ts",
  "components/open-order/LaunchNotice.tsx",
  "components/open-order/AssistantPanel.tsx",
];

test("corrections path: no placeholder or draft marker remains", () => {
  for (const path of TOUCHED) {
    assert.doesNotMatch(read(path), /PLACEHOLDER|pending approved wording|DRAFT|TODO|TBD|\[N\]/, path);
  }
  assert.doesNotMatch(page(), /PLACEHOLDER|DRAFT|\[N\]/);
});

test("corrections path: the only email address is the public contact, with no alias", () => {
  for (const path of TOUCHED) {
    for (const match of read(path).matchAll(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g)) assert.equal(match[0], CONTACT, path);
  }
  for (const match of decode(page()).matchAll(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g)) assert.equal(match[0], CONTACT);
});

// The privacy page keeps both outside links that the corrections page no longer repeats.
const { PrivacyContent } = nodeRequire("../components/open-order/LaunchNotice") as { PrivacyContent: () => ReactNode };
const SECURITY_PATHWAY_URL = "https://github.com/KNIT-NZ/open-order/blob/main/SECURITY.md";
const PRIVACY_COMMISSIONER_URL = "https://www.privacy.org.nz/your-rights/complaint-or-privacy-breach/";

test("privacy page: keeps the security pathway and the Privacy Commissioner links", () => {
  const html = renderToStaticMarkup(createElement(PrivacyContent));
  const anchors = [...html.matchAll(/<a href="([^"]*)">([^<]*)<\/a>/g)].map((match) => [decode(match[1]), decode(match[2])]);
  assert.deepEqual(anchors.filter(([href]) => href === SECURITY_PATHWAY_URL), [[SECURITY_PATHWAY_URL, "security disclosure pathway"]]);
  assert.deepEqual(anchors.filter(([href]) => href === PRIVACY_COMMISSIONER_URL), [[PRIVACY_COMMISSIONER_URL, "Office of the Privacy Commissioner"]]);
});

// The privacy page asks for a description or a public source only, with no request reference.
const PRIVACY_START_LINE = "Start with a non-sensitive description or relevant public source if available; please do not send confidential details.";

test("privacy page: asks for a description or public source only, with no request reference", () => {
  const html = renderToStaticMarkup(createElement(PrivacyContent));
  assert.equal(Buffer.byteLength(PRIVACY_START_LINE, "utf8"), 119);
  assert.equal(digest(PRIVACY_START_LINE), "0ea8060fa4a345e3e144be9f37366fa05f70eaf02170a47eaa97776835f80264");
  assert.equal(html.split(PRIVACY_START_LINE).length - 1, 1);
  assert.equal(/request reference/i.test(html), false);
  assert.equal(/retained trace/i.test(html), false);
});

const PRIVACY_OPENING = "Answers can be wrong or incomplete. Do not submit confidential, privileged or identifying information. AI requests are processed by external providers.";

test("privacy page: the opening paragraph does not link to this page", () => {
  const html = renderToStaticMarkup(createElement(PrivacyContent));
  const opening = html.slice(0, html.indexOf("</p>"));
  assert.equal(/href\s*=\s*["']\/privacy["']/.test(opening), false);
  assert.equal(opening.includes("Read the privacy notice"), false);
  assert.equal(decode(opening.replace(/<[^>]*>/g, "")), PRIVACY_OPENING);
  assert.equal(html.split(PRIVACY_OPENING).length - 1, 1);
});
