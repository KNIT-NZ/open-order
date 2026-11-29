// Hand-written clause grammar. Peggy compiles it; the runtime never imports peggy.
// Relation phrases are the frozen table passed in options.relations (the existing
// lexicon, longest first). No word is added here.
// Rules cited by the extractor that consumes this parse: R-5, P-10, P-3, P-3a, R-6, P-11, R-2, F16, D10.
{
  function checkClock(options) {
    if (options.forceException) {
      throw new Error("forced");
    }
    if (typeof options.now === "function" && typeof options.deadline === "number" && options.now() > options.deadline) {
      const error = new Error("timeout");
      error.name = "HierarchyParseTimeout";
      throw error;
    }
  }

  // Leftmost longest match. Equal lengths keep the earlier hit (fixed tie-break).
  function lexiconHits(words, relations, options) {
    const hits = [];
    for (let at = 0; at < words.length; at += 1) {
      checkClock(options);
      for (let index = 0; index < relations.length; index += 1) {
        const rel = relations[index];
        let matched = true;
        for (let offset = 0; offset < rel.parts.length; offset += 1) {
          if (words[at + offset] !== rel.parts[offset]) {
            matched = false;
            break;
          }
        }
        if (!matched) continue;
        hits.push({
          at: at,
          end: at + rel.parts.length,
          id: rel.id,
          relation: rel.relation,
          passive: rel.passive,
          phrase: rel.phrase
        });
        break;
      }
    }
    return hits;
  }

  function polarityOf(words) {
    for (let index = 0; index < words.length; index += 1) {
      const word = words[index];
      if (word === "never") return -1;
      if (word === "not") return -1;
      if (word === "no" && words[index + 1] !== "one" && words[index + 1] !== "doubt" && words[index + 1] !== "question") return -1;
    }
    return 1;
  }

  function modalityOf(words) {
    const modals = ["may", "might", "could", "should", "must", "can"];
    for (let index = 0; index < words.length; index += 1) {
      if (modals.indexOf(words[index]) >= 0) return words[index];
    }
    if (words.indexOf("theory") >= 0 || words.indexOf("paper") >= 0) return "hedge";
    return null;
  }

  function attributionOf(words) {
    const reports = ["say", "says", "said", "saying", "claim", "claims", "claimed", "write", "writes", "wrote", "argue", "argues", "argued"];
    const rejects = ["wrong", "mistaken", "mistakenly", "incorrect", "incorrectly", "false", "error", "myth"];
    let reportAt = -1;
    for (let index = 0; index < words.length; index += 1) {
      if (reports.indexOf(words[index]) >= 0) reportAt = index;
    }
    if (reportAt < 0) return "answer";
    for (let index = reportAt + 1; index < words.length; index += 1) {
      if (rejects.indexOf(words[index]) >= 0) return "refuted";
    }
    return "reported";
  }
}

Start
  = words:Word+ {
      checkClock(options);
      return {
        words: words,
        hits: lexiconHits(words, options.relations || [], options),
        polarity: polarityOf(words),
        modality: modalityOf(words),
        attribution: attributionOf(words)
      };
    }

Word
  = token:$[^ \t\n\r]+ _ { return token.toLowerCase(); }

_ "space"
  = [ \t\n\r]*
