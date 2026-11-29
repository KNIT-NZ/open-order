// Constituent grammar. Every word is one token, so "am" cannot match inside "amend".
// Subject and object are NounPhrase positions. Negation is the verb group's own
// negative, or a negative subject ("no ruling"), not a "not" in another clause.
// options.classify reads only the verb-group span against RANK_VERBS and the
// ratified lexicon. No content keyword is added for a particular sentence.
// P-11, P-3/P-3a, R-6, R-5/P-10, F16, R-2.
{
  function clock(options) {
    if (options.forceException) throw new Error("forced");
    if (typeof options.now === "function" && typeof options.deadline === "number" && options.now() > options.deadline) {
      const error = new Error("timeout");
      error.name = "HierarchyParseTimeout";
      throw error;
    }
    return true;
  }

  function is(token, word) { return token === word; }
  function oneOf(token, words) { return words.indexOf(token) >= 0; }

  function done(value) {
    return { relation: value.relation, id: value.id, phrase: value.phrase, passive: value.passive === true, voice: "active", polarity: 1, modality: null };
  }

  function combinePol(neg, inner) {
    if (neg) return -1;
    return inner === -1 ? -1 : 1;
  }

  function tailMod(tail) {
    for (let index = 0; index < tail.length; index += 1) if (tail[index].modality) return tail[index].modality;
    return null;
  }

  function reading(subject, verb, object, extra) {
    return {
      structural: true,
      subjectType: subject.type,
      objectType: object.type,
      subjectText: subject.text || "",
      objectText: object.text || "",
      relation: verb.relation,
      id: verb.id,
      phrase: verb.phrase,
      passive: verb.passive === true,
      voice: verb.voice || "active",
      polarity: extra.polarity === undefined ? verb.polarity : extra.polarity,
      polarityIncluded: extra.polarityIncluded === true,
      modality: extra.modality || verb.modality || null,
      attribution: extra.attribution || "answer",
      exceptionFavours: extra.exceptionFavours === true,
      gapPartial: extra.gapPartial === true,
      qualified: extra.qualified === true,
      ambiguous: extra.ambiguous === true,
      at: 0,
      end: 0
    };
  }

  function expand(subject, object, item) {
    const subjects = subject.alts && subject.alts.length > 1 ? subject.alts : [subject.type];
    const objects = object.alts && object.alts.length > 1 ? object.alts : [object.type];
    const out = [];
    for (let s = 0; s < subjects.length; s += 1) {
      for (let o = 0; o < objects.length; o += 1) {
        const subjectType = item.passive ? objects[o] : subjects[s];
        const objectType = item.passive ? subjects[s] : objects[o];
        out.push(Object.assign({}, item, { subjectType: subjectType, objectType: objectType }));
      }
    }
    return out;
  }

  function favours(item) {
    if (!item) return false;
    const ruling = item.subjectType === "RULING" || item.subjectType === "SPEAKER";
    const order = item.objectType === "SO" || item.objectType === "PRONOUN";
    return (item.relation === "ABOVE" || item.relation === "MODIFIES") && ruling && order && item.polarity === 1;
  }

  function assemble(subject, verb, comp, tail) {
    let relation = verb.relation;
    let id = verb.id;
    let phrase = verb.phrase;
    let passive = verb.passive === true;
    let object = verb.agent || (comp && comp.kind === "np" ? comp.value : { type: "OTHER", text: "" });
    let polarity = verb.polarity;
    let polarityIncluded = false;
    let qualified = tail.some(function (part) { return part.purpose; });
    let gapPartial = tail.some(function (part) { return part.gap; });
    let ambiguous = false;
    if (comp && comp.kind === "comparative") {
      relation = comp.value.relation;
      id = comp.value.id;
      phrase = comp.value.phrase;
      passive = false;
      object = comp.value.obj || object;
      if (comp.value.polarityIncluded) { polarity = 1; polarityIncluded = true; }
      else if (comp.value.polarity === -1) polarity = -1;
      if (comp.value.qualified) qualified = true;
      if (comp.value.ambiguous) ambiguous = true;
    }
    if (comp && comp.kind === "positional") {
      relation = comp.value.relation;
      id = "comparative";
      phrase = "comparative";
      passive = false;
      object = comp.value.obj;
    }
    if (subject.negative && polarity === 1) polarity = -1;
    const item = reading(subject, { relation: relation, id: id, phrase: phrase, passive: passive, voice: verb.voice || (passive ? "passive" : "active"), polarity: polarity, modality: verb.modality }, object, {
      polarity: polarity, polarityIncluded: polarityIncluded, qualified: qualified, ambiguous: ambiguous, gapPartial: gapPartial,
      exceptionFavours: tail.some(function (part) { return part.favours; }),
      modality: tailMod(tail) || verb.modality || null
    });
    if (relation === "EQUAL" && polarity === -1 && String(phrase).indexOf("as ") === 0) {
      item.relation = "BELOW";
      item.polarity = 1;
      item.polarityIncluded = true;
    }
    return { readings: expand(subject, object, item) };
  }
}

Start
  = &{ return clock(options); } __ body:Unit __ !. { return body; }
  / __ Tok+ __ !. { return { readings: [], unparsed: true }; }

Unit
  = ItFrame
  / Report
  / Conditional
  / Ordinary

// "It is not true that S" refutes the embedded clause. The denial is not a negation inside S.
ItFrame
  = __ it:Tok &{ return is(it, "it"); } __ Copula __ nt:Tok &{ return is(nt, "not"); } __ word:Tok &{ return is(word, "true") || is(word, "so"); } __ That __ inner:Ordinary {
      return { readings: inner.readings.map(function (item) { return Object.assign({}, item, { attribution: "refuted" }); }) };
    }

// A reporting verb introduces one embedded clause. The attribution is that clause's alone.
Report
  = __ NP __ v:ReportVerb __ That? __ inner:Ordinary __ ref:Refute? {
      const kind = ref ? "refuted" : (v ? "reported" : "reported");
      return { readings: inner.readings.map(function (item) { return Object.assign({}, item, { attribution: kind }); }) };
    }

ReportVerb
  = t:Tok &{ return oneOf(t, ["say", "says", "said", "claim", "claims", "claimed", "argue", "argues", "argued", "write", "writes", "wrote"]); } { return t; }

That
  = t:Tok &{ return is(t, "that"); }

// "which is wrong" rejects the embedded clause.
Refute
  = __ Comma? __ Which __ Copula __ Reject
  / __ t:Tok &{ return is(t, "mistakenly"); }

Which
  = t:Tok &{ return is(t, "which"); }
Comma
  = t:Tok &{ return is(t, ","); }
Reject
  = t:Tok &{ return oneOf(t, ["wrong", "mistaken", "incorrect", "false"]); }

// F16. Silence qualifies the following claim. "unclear" does not.
Conditional
  = __ Wh __ sub:NP __ Copula __ pred:Tok __ main:Ordinary {
      const gap = pred === "silent" && sub.type === "SO";
      return { readings: main.readings.map(function (item) { return Object.assign({}, item, { gapPartial: gap || item.gapPartial }); }) };
    }

Wh
  = t:Tok &{ return oneOf(t, ["where", "when", "if"]); }

Ordinary
  = __ Lead? __ neg:FrontNeg? __ front:Front* __ body:ClauseBody __ CiteTail? {
      let readings = body.readings;
      if (neg) readings = readings.map(function (item) { return Object.assign({}, item, { polarity: -1 }); });
      if (front.some(function (item) { return item.purpose; })) readings = readings.map(function (item) { return Object.assign({}, item, { qualified: true }); });
      return { readings: readings };
    }

Lead
  = t:Tok &{ return is(t, "but") || is(t, "and") || is(t, "yet"); }

FrontNeg
  = t:Tok &{ return is(t, "not"); } __ u:Tok &{ return is(u, "even"); }

Front
  = t:Tok &{ return oneOf(t, ["for", "in", "on", "under", "during", "after", "before"]); } __ NP { return { purpose: t === "for" }; }
  / o:Tok &{ return is(o, "on"); } __ Num { return { purpose: false }; }

ClauseBody
  = SetAside
  / sub:NP __ pre:Pre* __ g:Tok &{ return oneOf(g, ["give", "gives", "gave"]); } __ who:NP __ p:Tok &{ return is(p, "power"); } __ to:Tok &{ return is(to, "to"); } __ lex:Lexical __ obj:NP __ tail:Tail* {
      let polarity = lex.polarity === -1 ? -1 : 1;
      for (let index = 0; index < pre.length; index += 1) if (pre[index].neg) polarity = -1;
      const verb = Object.assign({}, lex, { polarity: polarity, voice: "active", agent: null });
      return assemble(who, verb, { kind: "np", value: obj }, tail);
    }
  / sub:NP __ preFlip:FlipNot* __ mid:Hedge* __ adv:Adv* __ verb:VerbGroup __ flips:FlipNot* __ inter:(Hedge / CiteGap)* __ comp:Complement? __ tail:Tail* __ more:Continuation* {
      const flipped = assemble(sub, verb, comp, mid.concat(inter).concat(tail));
      const extra = preFlip.length + flips.length + tail.filter(function (part) { return part.flip; }).length;
      if (extra % 2 === 1) flipped.readings = flipped.readings.map(function (item) { return Object.assign({}, item, { polarity: item.polarity === 1 ? -1 : 1 }); });
      for (let index = 0; index < more.length; index += 1) {
        const next = assemble(sub, more[index].verb, more[index].comp, []);
        flipped.readings = flipped.readings.concat(next.readings);
      }
      return flipped;
    }

// A coordinated predicate keeps the first clause's subject. "and did not alter SO 107".
Continuation
  = __ conj:Tok &{ return is(conj, "and") || is(conj, "but"); } __ aux:Aux? __ neg:Neg? __ lex:Lexical __ comp:Complement? {
      return { verb: Object.assign({}, lex, { polarity: combinePol(neg, lex.polarity), voice: lex.voice || "active", agent: null }), comp: comp };
    }

FlipNot
  = t:Tok &{ return is(t, "not"); }

SetAside
  = sub:NP __ Aux* __ neg:Neg? __ set:Tok &{ return is(set, "set") || is(set, "sets"); } __ obj:NP __ aside:Tok &{ return is(aside, "aside"); } __ tail:Tail* {
      const verb = { relation: "ABOVE", id: "set-aside", phrase: "set aside", passive: false, voice: "active", polarity: neg ? -1 : 1, modality: null };
      const item = reading(sub, verb, obj, { exceptionFavours: tail.some(function (part) { return part.favours; }), modality: tailMod(tail) });
      return { readings: expand(sub, obj, item) };
    }

Complement
  = comp:Comparative { return { kind: "comparative", value: comp }; }
  / pos:Positional { return { kind: "positional", value: pos }; }
  / prep:Tok &{ return oneOf(prep, ["with", "over", "to", "against", "upon"]); } __ np:NP { return { kind: "np", value: np }; }
  / than:Tok &{ return is(than, "than"); } __ np:NP { return { kind: "np", value: np }; }
  / np:NP &{ return !/^(?:save|except|unless)$/.test(np.text); } { return { kind: "np", value: np }; }

Comparative
  = pol:CompPol? __ deg:Degree __ auth:Authority __ than:Tok &{ return is(than, "than"); } __ obj:NP {
      return options.comparativeOf([pol || "", deg, auth, "than"].filter(function (item) { return item; }), obj);
    }
  / as1:Tok &{ return is(as1, "as"); } __ auth:Authority __ as2:Tok &{ return is(as2, "as"); } __ obj:NP { return options.comparativeOf(["as", auth, "as"], obj); }
  / nt:Tok &{ return is(nt, "not"); } __ as1:Tok &{ return is(as1, "as"); } __ auth:Authority __ as2:Tok &{ return is(as2, "as"); } __ obj:NP { return options.comparativeOf(["not", "as", auth, "as"], obj); }
  / on:Tok &{ return is(on, "on"); } __ a:Tok &{ return is(a, "a"); } __ par:Tok &{ return is(par, "par"); } __ prep:Tok &{ return is(prep, "with") || is(prep, "as"); } __ obj:NP { return { relation: "EQUAL", id: "on-a-par", phrase: "on a par", obj: obj, polarityIncluded: false, qualified: false, ambiguous: false }; }
  / eq:Tok &{ return is(eq, "equal"); } __ auth:Authority __ prep:Tok &{ return is(prep, "with") || is(prep, "as") || is(prep, "to"); } __ obj:NP { return { relation: "EQUAL", id: "equal-authority", phrase: "equal " + auth, obj: obj, polarityIncluded: false, qualified: false, ambiguous: false }; }
  / eq:Tok &{ return is(eq, "equal"); } __ prep:Tok &{ return is(prep, "to") || is(prep, "with"); } __ obj:NP { return { relation: "EQUAL", id: "equal-to", phrase: "equal to", obj: obj, polarityIncluded: false, qualified: false, ambiguous: false }; }
  / the:Tok? &{ return !the || is(the, "the"); } __ same:Tok &{ return is(same, "same"); } __ auth:Authority __ prep:Tok &{ return is(prep, "as") || is(prep, "with"); } __ obj:NP { return { relation: "EQUAL", id: "same-authority", phrase: "same " + auth, obj: obj, polarityIncluded: false, qualified: false, ambiguous: false }; }

CompPol
  = t:Tok &{ return is(t, "no") || is(t, "not"); } { return t; }

Degree
  = t:Tok &{ return oneOf(t, ["more", "less", "lesser", "greater", "higher", "lower", "weightier", "heavier", "lighter"]); } { return t; }

Authority
  = t:Tok &{ return options.isAuthority(t); } { return t; }

Positional
  = deg:Tok &{ return is(deg, "higher") || is(deg, "lower"); } __ than:Tok &{ return is(than, "than"); } __ obj:NP { return { relation: deg === "higher" ? "ABOVE" : "BELOW", obj: obj }; }

VerbGroup
  = pre:Pre* __ Copula __ neg:Neg? __ part:ByPhrase __ agent:NP {
      let polarity = combinePol(neg, part.polarity);
      for (let index = 0; index < pre.length; index += 1) if (pre[index].neg) polarity = -1;
      return Object.assign({}, part, { voice: "passive", polarity: polarity, agent: agent });
    }
  / a:Aux? __ n:Neg __ h:Tok &{ return oneOf(h, ["have", "has", "had"]); } __ to:Tok &{ return is(to, "to"); } __ lex:Lexical {
      return Object.assign({}, lex, { polarity: -1, voice: "active", agent: null });
    }
  / f:Tok &{ return oneOf(f, ["fail", "fails", "failed"]); } __ to:Tok &{ return is(to, "to"); } __ lex:Lexical {
      return Object.assign({}, lex, { polarity: -1, voice: "active", agent: null });
    }
  / aux:Aux? __ n1:Neg __ conj:Tok &{ return is(conj, "and") || is(conj, "or"); } __ n2:Neg __ lex:Lexical {
      return Object.assign({}, lex, { polarity: -1, voice: "active", agent: null });
    }
  / Copula __ neg:Neg? __ lex:Lexical {
      return Object.assign({}, lex, { polarity: combinePol(neg, lex.polarity), voice: lex.voice || "active", agent: null });
    }
  / pre:Pre* __ lex:Lexical {
      let polarity = lex.polarity === -1 ? -1 : 1;
      let modality = null;
      for (let index = 0; index < pre.length; index += 1) {
        if (pre[index].neg) polarity = -1;
        if (pre[index].modal) modality = pre[index].modal;
      }
      return Object.assign({}, lex, { polarity: polarity, modality: modality, voice: lex.voice || "active", agent: null });
    }
  / pre:Pre* __ cop:Copula {
      let polarity = 1;
      let modality = null;
      for (let index = 0; index < pre.length; index += 1) {
        if (pre[index].neg) polarity = -1;
        if (pre[index].modal) modality = pre[index].modal;
      }
      return { relation: "NONE", id: "copula", phrase: "be", passive: false, voice: "active", polarity: polarity, modality: modality, agent: null };
    }

// The "by" belongs to the verb group, so classify sees "bound by" rather than "bound".
ByPhrase
  = a:Tok b:Tok c:Tok by:Tok &{ return is(by, "by") && options.classify([a, b, c, by]); } { return done(options.classify([a, b, c, by])); }
  / a:Tok b:Tok by:Tok &{ return is(by, "by") && options.classify([a, b, by]); } { return done(options.classify([a, b, by])); }
  / a:Tok by:Tok &{ return is(by, "by") && options.classify([a, by]); } { return done(options.classify([a, by])); }

Pre
  = t:Aux { return { aux: t }; }
  / t:Neg { return { neg: t }; }
  / t:Modal { return { modal: t }; }
  / t:Adv { return { adv: t }; }

Adv
  = t:Tok &{ return oneOf(t, ["clearly", "really", "directly", "formally", "generally", "strictly", "truly", "actually", "simply", "just", "still", "quite", "very", "also", "necessarily", "always", "often", "only"]); } { return t; }

Aux
  = t:Tok &{ return oneOf(t, ["do", "does", "did", "need", "needs"]); }

Copula
  = t:Tok &{ return oneOf(t, ["is", "are", "was", "were", "be", "been", "being", "am"]); }

Neg
  = t:Tok &{ return oneOf(t, ["not", "never", "cannot", "can't", "won't", "don't", "doesn't", "isn't", "aren't", "wasn't", "weren't"]); } { return t; }

Modal
  = t:Tok &{ return oneOf(t, ["may", "might", "can", "could", "must", "should", "will", "would", "shall"]); } { return t; }

Lexical
  = a:Tok b:Tok c:Tok d:Tok e:Tok &{ return options.classify([a, b, c, d, e]); } { return done(options.classify([a, b, c, d, e])); }
  / a:Tok b:Tok c:Tok d:Tok &{ return options.classify([a, b, c, d]); } { return done(options.classify([a, b, c, d])); }
  / a:Tok b:Tok c:Tok &{ return options.classify([a, b, c]); } { return done(options.classify([a, b, c])); }
  / a:Tok b:Tok &{ return options.classify([a, b]); } { return done(options.classify([a, b])); }
  / a:Tok &{ return options.classify([a]); } { return done(options.classify([a])); }

NP
  = first:NounCore rest:(__ coord:Tok &{ return is(coord, "and") || is(coord, "or"); } __ NounCore)* {
      const cores = [first].concat(rest.map(function (item) { return item[item.length - 1]; }));
      const types = [];
      for (let index = 0; index < cores.length; index += 1) if (types.indexOf(cores[index].type) < 0) types.push(cores[index].type);
      return { type: first.type, text: cores.map(function (item) { return item.text; }).join(" "), negative: cores.some(function (item) { return item.negative; }), alts: types.length > 1 ? types : [first.type] };
    }

NounCore
  = det:Det? __ extra:Tok &{ return options.isOpenNoun(extra); } __ head:MemberNoun {
      return { type: head.type, text: [det || "", extra, head.text].join(" ").replace(/\s+/g, " ").trim(), negative: det === "no" };
    }
  / det:Det? __ adjs:Adj* __ head:Head __ posts:Post* {
      return { type: head.type, text: [det || ""].concat(adjs).concat([head.text]).concat(posts).join(" ").replace(/\s+/g, " ").trim(), negative: det === "no" };
    }

Det
  = t:Tok &{ return oneOf(t, ["the", "a", "an", "this", "these", "those", "any", "no"]); } { return t; }

Adj
  = t:Tok &{ return oneOf(t, ["previous", "earlier", "later", "new", "such", "other", "further", "past", "current", "own", "single"]); } { return t; }

Head
  = SpeakerNominal
  / Committee
  / StandingOrder
  / SoNumber
  / RulingWord
  / SpeakerPerson
  / Mechanism
  / HouseNoun
  / MemberNoun
  / Pronoun
  / t:Tok &{ return is(t, "order") || is(t, "orders"); } { return { type: "OTHER", text: t }; }
  / OpenNoun

SpeakerNominal
  = a:Tok b:Tok &{ return oneOf(a, ["speaker's", "speakers'", "chair's", "speaker", "speakers", "chair"]) && oneOf(b, ["ruling", "rulings", "decision", "decisions"]); } { return { type: "RULING", text: a + " " + b }; }

Committee
  = a:Tok b:Tok c:Tok &{ return is(a, "standing") && is(b, "orders") && is(c, "committee"); } { return { type: "MECHANISM", text: "standing orders committee" }; }
  / a:Tok b:Tok &{ return is(a, "business") && is(b, "committee"); } { return { type: "MECHANISM", text: "business committee" }; }

StandingOrder
  = a:Tok b:Tok &{ return is(a, "standing") && (is(b, "order") || is(b, "orders")); } { return { type: "SO", text: a + " " + b }; }

SoNumber
  = a:Tok n:Num &{ return is(a, "so"); } { return { type: "SO", text: "so " + n }; }

RulingWord
  = t:Tok &{ return oneOf(t, ["ruling", "rulings", "precedent", "precedents", "decision", "decisions"]); } { return { type: "RULING", text: t }; }

SpeakerPerson
  = a:Tok b:Tok &{ return is(a, "the") && (is(b, "speaker") || is(b, "chair")); } { return { type: "SPEAKER", text: a + " " + b }; }
  / t:Tok &{ return is(t, "speaker") || is(t, "chair"); } { return { type: "SPEAKER", text: t }; }

Mechanism
  = t:Tok &{ return oneOf(t, ["practice", "custom", "convention"]); } { return { type: "MECHANISM", text: t }; }
  / a:Tok b:Tok &{ return (is(a, "the") || is(a, "an")) && is(b, "act"); } { return { type: "MECHANISM", text: a + " " + b }; }

HouseNoun
  = a:Tok b:Tok &{ return is(a, "the") && is(b, "house"); } { return { type: "HOUSE", text: "the house" }; }
  / t:Tok &{ return is(t, "house"); } { return { type: "HOUSE", text: "house" }; }

MemberNoun
  = a:Tok b:Tok &{ return (is(a, "a") || is(a, "the")) && (is(b, "member") || is(b, "members")); } { return { type: "MEMBER", text: a + " " + b }; }
  / t:Tok &{ return is(t, "member") || is(t, "members"); } { return { type: "MEMBER", text: t }; }

Pronoun
  = t:Tok &{ return oneOf(t, ["they", "them", "it", "he", "she", "one"]); } { return { type: "PRONOUN", text: t }; }

OpenNoun
  = n:Tok &{ return options.isOpenNoun(n); } { return { type: "OTHER", text: n }; }

Post
  = of:Tok &{ return is(of, "of"); } __ np:NounCore { return "of " + np.text; }
  / n:Num { return n; }

Num
  = n:Tok &{ return /^[0-9]/.test(n); } { return n; }

Tail
  = Except
  / Hedge
  / FlipNot { return { favours: false, modality: null, purpose: false, flip: true }; }
  / a:Tok b:Tok c:Tok d:Tok &{ return is(a, "not") && is(b, "otherwise") && is(c, "provided") && is(d, "for"); } { return { favours: false, modality: null, purpose: false, gap: true }; }
  / prep:Tok &{ return oneOf(prep, ["for", "in", "on", "under", "during", "at", "with", "from", "by", "after", "before", "when", "while"]); } __ NP { return { favours: false, modality: null, purpose: prep === "for" }; }
  / a:Tok b:Tok &{ return is(a, "as") && is(b, "in"); } { return { favours: false, modality: null, purpose: false }; }
  / r:Tok &{ return is(r, "it") || is(r, "which") || is(r, "that"); } __ v:Tok &{ return oneOf(v, ["apply", "applies", "applied", "interpret", "interprets", "interpreted"]); } { return { favours: false, modality: null, purpose: false }; }
  / t:Tok &{ return oneOf(t, ["itself", "themselves", "himself", "herself"]); } { return { favours: false, modality: null, purpose: false }; }

Except
  = w:Tok &{ return oneOf(w, ["except", "unless", "save"]); } __ rest:Tok* { return { favours: options.exceptionFavours(rest), modality: null, purpose: false }; }
  / w:Tok &{ return oneOf(w, ["except", "unless", "save"]); } __ inner:ClauseBody { return { favours: (inner.readings || []).some(favours), modality: null, purpose: false }; }
  / a:Tok b:Tok &{ return is(a, "apart") && is(b, "from"); } __ NP { return { favours: false, modality: null, purpose: false }; }
  / a:Tok b:Tok &{ return is(a, "other") && is(b, "than"); } __ NP { return { favours: false, modality: null, purpose: false }; }
  / a:Tok b:Tok &{ return is(a, "other") && is(b, "than"); } __ rest:Tok* { return { favours: options.exceptionFavours(rest), modality: null, purpose: false }; }

Hedge
  = a:Tok b:Tok c:Tok d:Tok &{ return is(a, "only") && (is(b, "in") || is(b, "on")) && oneOf(c, ["theory", "paper", "name"]) && is(d, "only"); } { return { favours: false, modality: "hedge", purpose: false }; }
  / a:Tok b:Tok c:Tok &{ return (is(a, "in") || is(a, "on")) && oneOf(b, ["theory", "paper", "name"]) && is(c, "only"); } { return { favours: false, modality: "hedge", purpose: false }; }
  / a:Tok b:Tok c:Tok &{ return is(a, "only") && (is(b, "in") || is(b, "on")) && oneOf(c, ["theory", "paper", "name"]); } { return { favours: false, modality: "hedge", purpose: false }; }
  / a:Tok b:Tok c:Tok d:Tok &{ return is(a, "at") && is(b, "least") && (is(c, "in") || is(c, "on")) && oneOf(d, ["theory", "paper", "name"]); } { return { favours: false, modality: "hedge", purpose: false }; }
  / a:Tok b:Tok &{ return (is(a, "in") || is(a, "on")) && oneOf(b, ["theory", "paper", "name"]); } { return { favours: false, modality: "hedge", purpose: false }; }
  / t:Tok &{ return is(t, "nominally") || is(t, "allegedly"); } { return { favours: false, modality: "hedge", purpose: false }; }

Tok
  = &{ return clock(options); } token:$[^ \t\n\r]+ __ { return token.toLowerCase(); }

__
  = (Space / Punct / Cite)*

Cite
  = "[" (Space / $[^ \t\n\r\[\]]+)* "]"

CiteTail
  = t:Tok &{ return is(t, "so"); } __ Num

CiteGap
  = CiteTail { return { favours: false, modality: null, purpose: false }; }

Space
  = [ \t\n\r]+

Punct
  = "," / "." / ";" / ":" / "!" / "?" / "(" / ")" / "\"" / "'" / "“" / "”" / "‘" / "’" / "—" / "–" / "-"
