import assert from "node:assert/strict";
import test from "node:test";
import { assessCitations } from "../lib/citations/grammar";

type Case = {
  id: string;
  input: string;
  admitted: string[];
  tree: Record<string, string[]>;
  verdict: "yes" | "partial" | "no";
  cpk: string[];
  codes: string[];
};

const cases = [
  {
    "id": "mixed_bracket-001",
    "input": "The House may proceed [SO 39(2), 48/2].",
    "admitted": [
      "SO 39",
      "48/2"
    ],
    "tree": {
      "SO 39": [
        "SO 39(1)",
        "SO 39(1)(a)",
        "SO 39(1)(b)",
        "SO 39(1)(c)",
        "SO 39(2)"
      ]
    },
    "verdict": "yes",
    "cpk": [
      "R 48/2",
      "SO 39(2)"
    ],
    "codes": [
      "grounded-pinpoint",
      "grounded"
    ]
  },
  {
    "id": "mixed_bracket-002",
    "input": "The House may proceed [SO 39(2), 48/2].",
    "admitted": [
      "SO 39"
    ],
    "tree": {
      "SO 39": [
        "SO 39(1)",
        "SO 39(1)(a)",
        "SO 39(1)(b)",
        "SO 39(1)(c)",
        "SO 39(2)"
      ]
    },
    "verdict": "partial",
    "cpk": [
      "SO 39(2)"
    ],
    "codes": [
      "grounded-pinpoint",
      "ungrounded-not-admitted"
    ]
  },
  {
    "id": "mixed_bracket-003",
    "input": "The House may proceed [48/2, SO 39(2)].",
    "admitted": [
      "SO 39",
      "48/2"
    ],
    "tree": {
      "SO 39": [
        "SO 39(1)",
        "SO 39(1)(a)",
        "SO 39(1)(b)",
        "SO 39(1)(c)",
        "SO 39(2)"
      ]
    },
    "verdict": "yes",
    "cpk": [
      "R 48/2",
      "SO 39(2)"
    ],
    "codes": [
      "grounded",
      "grounded-pinpoint"
    ]
  },
  {
    "id": "mixed_bracket-004",
    "input": "The House may proceed [48/2, SO 39(2)].",
    "admitted": [
      "SO 39"
    ],
    "tree": {
      "SO 39": [
        "SO 39(1)",
        "SO 39(1)(a)",
        "SO 39(1)(b)",
        "SO 39(1)(c)",
        "SO 39(2)"
      ]
    },
    "verdict": "partial",
    "cpk": [
      "SO 39(2)"
    ],
    "codes": [
      "ungrounded-not-admitted",
      "grounded-pinpoint"
    ]
  },
  {
    "id": "mixed_bracket-005",
    "input": "The House may proceed [SO 39(2); 48/2].",
    "admitted": [
      "SO 39",
      "48/2"
    ],
    "tree": {
      "SO 39": [
        "SO 39(1)",
        "SO 39(1)(a)",
        "SO 39(1)(b)",
        "SO 39(1)(c)",
        "SO 39(2)"
      ]
    },
    "verdict": "yes",
    "cpk": [
      "R 48/2",
      "SO 39(2)"
    ],
    "codes": [
      "grounded-pinpoint",
      "grounded"
    ]
  },
  {
    "id": "mixed_bracket-006",
    "input": "The House may proceed [SO 39(2); 48/2].",
    "admitted": [
      "SO 39"
    ],
    "tree": {
      "SO 39": [
        "SO 39(1)",
        "SO 39(1)(a)",
        "SO 39(1)(b)",
        "SO 39(1)(c)",
        "SO 39(2)"
      ]
    },
    "verdict": "partial",
    "cpk": [
      "SO 39(2)"
    ],
    "codes": [
      "grounded-pinpoint",
      "ungrounded-not-admitted"
    ]
  },
  {
    "id": "mixed_bracket-007",
    "input": "The House may proceed [48/2; SO 39(2)].",
    "admitted": [
      "SO 39",
      "48/2"
    ],
    "tree": {
      "SO 39": [
        "SO 39(1)",
        "SO 39(1)(a)",
        "SO 39(1)(b)",
        "SO 39(1)(c)",
        "SO 39(2)"
      ]
    },
    "verdict": "yes",
    "cpk": [
      "R 48/2",
      "SO 39(2)"
    ],
    "codes": [
      "grounded",
      "grounded-pinpoint"
    ]
  },
  {
    "id": "mixed_bracket-008",
    "input": "The House may proceed [48/2; SO 39(2)].",
    "admitted": [
      "SO 39"
    ],
    "tree": {
      "SO 39": [
        "SO 39(1)",
        "SO 39(1)(a)",
        "SO 39(1)(b)",
        "SO 39(1)(c)",
        "SO 39(2)"
      ]
    },
    "verdict": "partial",
    "cpk": [
      "SO 39(2)"
    ],
    "codes": [
      "ungrounded-not-admitted",
      "grounded-pinpoint"
    ]
  },
  {
    "id": "mixed_bracket-009",
    "input": "The House may proceed [SO 39(2) and 48/2].",
    "admitted": [
      "SO 39",
      "48/2"
    ],
    "tree": {
      "SO 39": [
        "SO 39(1)",
        "SO 39(1)(a)",
        "SO 39(1)(b)",
        "SO 39(1)(c)",
        "SO 39(2)"
      ]
    },
    "verdict": "yes",
    "cpk": [
      "R 48/2",
      "SO 39(2)"
    ],
    "codes": [
      "grounded-pinpoint",
      "grounded"
    ]
  },
  {
    "id": "mixed_bracket-010",
    "input": "The House may proceed [SO 39(2) and 48/2].",
    "admitted": [
      "SO 39"
    ],
    "tree": {
      "SO 39": [
        "SO 39(1)",
        "SO 39(1)(a)",
        "SO 39(1)(b)",
        "SO 39(1)(c)",
        "SO 39(2)"
      ]
    },
    "verdict": "partial",
    "cpk": [
      "SO 39(2)"
    ],
    "codes": [
      "grounded-pinpoint",
      "ungrounded-not-admitted"
    ]
  },
  {
    "id": "mixed_bracket-011",
    "input": "The House may proceed [48/2 and SO 39(2)].",
    "admitted": [
      "SO 39",
      "48/2"
    ],
    "tree": {
      "SO 39": [
        "SO 39(1)",
        "SO 39(1)(a)",
        "SO 39(1)(b)",
        "SO 39(1)(c)",
        "SO 39(2)"
      ]
    },
    "verdict": "yes",
    "cpk": [
      "R 48/2",
      "SO 39(2)"
    ],
    "codes": [
      "grounded",
      "grounded-pinpoint"
    ]
  },
  {
    "id": "mixed_bracket-012",
    "input": "The House may proceed [48/2 and SO 39(2)].",
    "admitted": [
      "SO 39"
    ],
    "tree": {
      "SO 39": [
        "SO 39(1)",
        "SO 39(1)(a)",
        "SO 39(1)(b)",
        "SO 39(1)(c)",
        "SO 39(2)"
      ]
    },
    "verdict": "partial",
    "cpk": [
      "SO 39(2)"
    ],
    "codes": [
      "ungrounded-not-admitted",
      "grounded-pinpoint"
    ]
  },
  {
    "id": "mixed_bracket-013",
    "input": "The House may proceed [SO 39(2), 48/2].",
    "admitted": [
      "SO 39",
      "SO 48"
    ],
    "tree": {
      "SO 39": [
        "SO 39(1)",
        "SO 39(1)(a)",
        "SO 39(1)(b)",
        "SO 39(1)(c)",
        "SO 39(2)"
      ],
      "SO 48": []
    },
    "verdict": "partial",
    "cpk": [
      "SO 39(2)"
    ],
    "codes": [
      "grounded-pinpoint",
      "ungrounded-not-admitted"
    ]
  },
  {
    "id": "mixed_bracket-014",
    "input": "The House may proceed [SO 39(2), 48/2].",
    "admitted": [
      "SO 39",
      "SO 48",
      "48/2"
    ],
    "tree": {
      "SO 39": [
        "SO 39(1)",
        "SO 39(1)(a)",
        "SO 39(1)(b)",
        "SO 39(1)(c)",
        "SO 39(2)"
      ],
      "SO 48": []
    },
    "verdict": "yes",
    "cpk": [
      "R 48/2",
      "SO 39(2)"
    ],
    "codes": [
      "grounded-pinpoint",
      "grounded"
    ]
  },
  {
    "id": "mixed_bracket-015",
    "input": "The House may proceed [SO 39, 48/2].",
    "admitted": [
      "SO 39",
      "48/2"
    ],
    "tree": {
      "SO 39": [
        "SO 39(1)",
        "SO 39(1)(a)",
        "SO 39(1)(b)",
        "SO 39(1)(c)",
        "SO 39(2)"
      ]
    },
    "verdict": "yes",
    "cpk": [
      "R 48/2",
      "SO 39"
    ],
    "codes": [
      "grounded",
      "grounded"
    ]
  },
  {
    "id": "mixed_bracket-016",
    "input": "The House may proceed [SO 39-40, 48/2].",
    "admitted": [
      "SO 39",
      "SO 40",
      "48/2"
    ],
    "tree": {
      "SO 39": [
        "SO 39(1)",
        "SO 39(1)(a)",
        "SO 39(1)(b)",
        "SO 39(1)(c)",
        "SO 39(2)"
      ],
      "SO 40": []
    },
    "verdict": "yes",
    "cpk": [
      "R 48/2",
      "SO 39",
      "SO 40"
    ],
    "codes": [
      "grounded",
      "grounded",
      "grounded"
    ]
  },
  {
    "id": "mixed_bracket-017",
    "input": "The House may proceed [SO 39-40, 48/2].",
    "admitted": [
      "SO 39",
      "SO 40"
    ],
    "tree": {
      "SO 39": [
        "SO 39(1)",
        "SO 39(1)(a)",
        "SO 39(1)(b)",
        "SO 39(1)(c)",
        "SO 39(2)"
      ],
      "SO 40": []
    },
    "verdict": "partial",
    "cpk": [
      "SO 39",
      "SO 40"
    ],
    "codes": [
      "grounded",
      "grounded",
      "ungrounded-not-admitted"
    ]
  },
  {
    "id": "mixed_bracket-018",
    "input": "The House may proceed [48/2; SO 39-40].",
    "admitted": [
      "SO 39",
      "SO 40",
      "48/2"
    ],
    "tree": {
      "SO 39": [
        "SO 39(1)",
        "SO 39(1)(a)",
        "SO 39(1)(b)",
        "SO 39(1)(c)",
        "SO 39(2)"
      ],
      "SO 40": []
    },
    "verdict": "yes",
    "cpk": [
      "R 48/2",
      "SO 39",
      "SO 40"
    ],
    "codes": [
      "grounded",
      "grounded",
      "grounded"
    ]
  },
  {
    "id": "mixed_bracket-019",
    "input": "The House may proceed [SO 39, 40, 48/2].",
    "admitted": [
      "SO 39",
      "SO 40",
      "48/2"
    ],
    "tree": {
      "SO 39": [
        "SO 39(1)",
        "SO 39(1)(a)",
        "SO 39(1)(b)",
        "SO 39(1)(c)",
        "SO 39(2)"
      ],
      "SO 40": []
    },
    "verdict": "yes",
    "cpk": [
      "R 48/2",
      "SO 39",
      "SO 40"
    ],
    "codes": [
      "grounded",
      "grounded",
      "grounded"
    ]
  },
  {
    "id": "mixed_bracket-020",
    "input": "The House may proceed [Standing Orders 39 and 40, 48/2].",
    "admitted": [
      "SO 39",
      "SO 40",
      "48/2"
    ],
    "tree": {
      "SO 39": [
        "SO 39(1)",
        "SO 39(1)(a)",
        "SO 39(1)(b)",
        "SO 39(1)(c)",
        "SO 39(2)"
      ],
      "SO 40": []
    },
    "verdict": "yes",
    "cpk": [
      "R 48/2",
      "SO 39",
      "SO 40"
    ],
    "codes": [
      "grounded",
      "grounded",
      "grounded"
    ]
  },
  {
    "id": "mixed_bracket-021",
    "input": "The House may proceed [SO 39(1) and (2), 48/2].",
    "admitted": [
      "SO 39",
      "48/2"
    ],
    "tree": {
      "SO 39": [
        "SO 39(1)",
        "SO 39(1)(a)",
        "SO 39(1)(b)",
        "SO 39(1)(c)",
        "SO 39(2)"
      ]
    },
    "verdict": "yes",
    "cpk": [
      "R 48/2",
      "SO 39(1)",
      "SO 39(2)"
    ],
    "codes": [
      "grounded-pinpoint",
      "grounded-pinpoint",
      "grounded"
    ]
  },
  {
    "id": "mixed_bracket-022",
    "input": "The House may proceed [SO 39(2), 48/2(1)].",
    "admitted": [
      "SO 39",
      "48/2"
    ],
    "tree": {
      "SO 39": [
        "SO 39(1)",
        "SO 39(1)(a)",
        "SO 39(1)(b)",
        "SO 39(1)(c)",
        "SO 39(2)"
      ]
    },
    "verdict": "partial",
    "cpk": [
      "SO 39(2)"
    ],
    "codes": [
      "grounded-pinpoint",
      "deferred-ruling-index"
    ]
  },
  {
    "id": "mixed_bracket-023",
    "input": "The House may proceed [SO 39(2), SR 48/2].",
    "admitted": [
      "SO 39",
      "48/2"
    ],
    "tree": {
      "SO 39": [
        "SO 39(1)",
        "SO 39(1)(a)",
        "SO 39(1)(b)",
        "SO 39(1)(c)",
        "SO 39(2)"
      ]
    },
    "verdict": "yes",
    "cpk": [
      "R 48/2",
      "SO 39(2)"
    ],
    "codes": [
      "grounded-pinpoint",
      "grounded"
    ]
  },
  {
    "id": "mixed_bracket-024",
    "input": "The House may proceed [SO 39(2), SR 48/2].",
    "admitted": [
      "SO 39"
    ],
    "tree": {
      "SO 39": [
        "SO 39(1)",
        "SO 39(1)(a)",
        "SO 39(1)(b)",
        "SO 39(1)(c)",
        "SO 39(2)"
      ]
    },
    "verdict": "partial",
    "cpk": [
      "SO 39(2)"
    ],
    "codes": [
      "grounded-pinpoint",
      "ungrounded-not-admitted"
    ]
  },
  {
    "id": "mixed_bracket-025",
    "input": "The House may proceed [SR 48/2; SO 39(2)].",
    "admitted": [
      "SO 39",
      "48/2"
    ],
    "tree": {
      "SO 39": [
        "SO 39(1)",
        "SO 39(1)(a)",
        "SO 39(1)(b)",
        "SO 39(1)(c)",
        "SO 39(2)"
      ]
    },
    "verdict": "yes",
    "cpk": [
      "R 48/2",
      "SO 39(2)"
    ],
    "codes": [
      "grounded",
      "grounded-pinpoint"
    ]
  },
  {
    "id": "mixed_bracket-026",
    "input": "The House may proceed [SO 39(2), Speakers' ruling 48/2].",
    "admitted": [
      "SO 39",
      "48/2"
    ],
    "tree": {
      "SO 39": [
        "SO 39(1)",
        "SO 39(1)(a)",
        "SO 39(1)(b)",
        "SO 39(1)(c)",
        "SO 39(2)"
      ]
    },
    "verdict": "yes",
    "cpk": [
      "R 48/2",
      "SO 39(2)"
    ],
    "codes": [
      "grounded-pinpoint",
      "grounded"
    ]
  },
  {
    "id": "mixed_bracket-027",
    "input": "The House may proceed [SO 39(2), Speakers' ruling 48/2].",
    "admitted": [
      "SO 39"
    ],
    "tree": {
      "SO 39": [
        "SO 39(1)",
        "SO 39(1)(a)",
        "SO 39(1)(b)",
        "SO 39(1)(c)",
        "SO 39(2)"
      ]
    },
    "verdict": "partial",
    "cpk": [
      "SO 39(2)"
    ],
    "codes": [
      "grounded-pinpoint",
      "ungrounded-not-admitted"
    ]
  },
  {
    "id": "mixed_bracket-028",
    "input": "The House may proceed [Speakers' ruling 48/2; SO 39(2)].",
    "admitted": [
      "SO 39",
      "48/2"
    ],
    "tree": {
      "SO 39": [
        "SO 39(1)",
        "SO 39(1)(a)",
        "SO 39(1)(b)",
        "SO 39(1)(c)",
        "SO 39(2)"
      ]
    },
    "verdict": "yes",
    "cpk": [
      "R 48/2",
      "SO 39(2)"
    ],
    "codes": [
      "grounded",
      "grounded-pinpoint"
    ]
  },
  {
    "id": "mixed_bracket-029",
    "input": "The House may proceed [SO 39(2), 48/2, SO 40].",
    "admitted": [
      "SO 39",
      "SO 40",
      "48/2"
    ],
    "tree": {
      "SO 39": [
        "SO 39(1)",
        "SO 39(1)(a)",
        "SO 39(1)(b)",
        "SO 39(1)(c)",
        "SO 39(2)"
      ],
      "SO 40": []
    },
    "verdict": "yes",
    "cpk": [
      "R 48/2",
      "SO 39(2)",
      "SO 40"
    ],
    "codes": [
      "grounded-pinpoint",
      "grounded",
      "grounded"
    ]
  },
  {
    "id": "mixed_bracket-030",
    "input": "The House may proceed [SO 39(2), 48/2, SO 40].",
    "admitted": [
      "SO 39",
      "SO 40"
    ],
    "tree": {
      "SO 39": [
        "SO 39(1)",
        "SO 39(1)(a)",
        "SO 39(1)(b)",
        "SO 39(1)(c)",
        "SO 39(2)"
      ],
      "SO 40": []
    },
    "verdict": "partial",
    "cpk": [
      "SO 39(2)",
      "SO 40"
    ],
    "codes": [
      "grounded-pinpoint",
      "ungrounded-not-admitted",
      "grounded"
    ]
  },
  {
    "id": "mixed_bracket-031",
    "input": "The House may proceed [48/2; SO 39(2); 48/3].",
    "admitted": [
      "SO 39",
      "48/2",
      "48/3"
    ],
    "tree": {
      "SO 39": [
        "SO 39(1)",
        "SO 39(1)(a)",
        "SO 39(1)(b)",
        "SO 39(1)(c)",
        "SO 39(2)"
      ]
    },
    "verdict": "yes",
    "cpk": [
      "R 48/2",
      "R 48/3",
      "SO 39(2)"
    ],
    "codes": [
      "grounded",
      "grounded-pinpoint",
      "grounded"
    ]
  },
  {
    "id": "mixed_bracket-032",
    "input": "The House may proceed [48/2; SO 39(2); 48/3].",
    "admitted": [
      "SO 39",
      "48/2"
    ],
    "tree": {
      "SO 39": [
        "SO 39(1)",
        "SO 39(1)(a)",
        "SO 39(1)(b)",
        "SO 39(1)(c)",
        "SO 39(2)"
      ]
    },
    "verdict": "partial",
    "cpk": [
      "R 48/2",
      "SO 39(2)"
    ],
    "codes": [
      "grounded",
      "grounded-pinpoint",
      "ungrounded-not-admitted"
    ]
  },
  {
    "id": "mixed_bracket-033",
    "input": "The House may proceed [SO 39(2), 48/2 and 48/3].",
    "admitted": [
      "SO 39",
      "48/2",
      "48/3"
    ],
    "tree": {
      "SO 39": [
        "SO 39(1)",
        "SO 39(1)(a)",
        "SO 39(1)(b)",
        "SO 39(1)(c)",
        "SO 39(2)"
      ]
    },
    "verdict": "yes",
    "cpk": [
      "R 48/2",
      "R 48/3",
      "SO 39(2)"
    ],
    "codes": [
      "grounded-pinpoint",
      "grounded",
      "grounded"
    ]
  },
  {
    "id": "mixed_bracket-034",
    "input": "The House may proceed [SO 39(2), SR 48/2 and SO 40].",
    "admitted": [
      "SO 39",
      "SO 40",
      "48/2"
    ],
    "tree": {
      "SO 39": [
        "SO 39(1)",
        "SO 39(1)(a)",
        "SO 39(1)(b)",
        "SO 39(1)(c)",
        "SO 39(2)"
      ],
      "SO 40": []
    },
    "verdict": "yes",
    "cpk": [
      "R 48/2",
      "SO 39(2)",
      "SO 40"
    ],
    "codes": [
      "grounded-pinpoint",
      "grounded",
      "grounded"
    ]
  },
  {
    "id": "mixed_bracket-035",
    "input": "The House may proceed [SO 39(2), 48/2, SO 40].",
    "admitted": [
      "SO 39"
    ],
    "tree": {
      "SO 39": [
        "SO 39(1)",
        "SO 39(1)(a)",
        "SO 39(1)(b)",
        "SO 39(1)(c)",
        "SO 39(2)"
      ]
    },
    "verdict": "partial",
    "cpk": [
      "SO 39(2)"
    ],
    "codes": [
      "grounded-pinpoint",
      "ungrounded-not-admitted",
      "ungrounded-not-admitted"
    ]
  },
  {
    "id": "mixed_bracket-036",
    "input": "The House may proceed [48/2, SO 40].",
    "admitted": [
      "SO 39"
    ],
    "tree": {
      "SO 39": [
        "SO 39(1)",
        "SO 39(1)(a)",
        "SO 39(1)(b)",
        "SO 39(1)(c)",
        "SO 39(2)"
      ]
    },
    "verdict": "no",
    "cpk": [],
    "codes": [
      "ungrounded-not-admitted",
      "ungrounded-not-admitted"
    ]
  }
] as Case[];

test("G-MIXED grades every mixed standing-order and ruling bracket on its own parts", () => {
  assert.equal(cases.length, 36);
  for (const row of cases) {
    const assessed = assessCitations(row.input, row.admitted.map((citationLabel) => ({
      citationLabel,
      sectionContent: "",
    })), { provisionTree: row.tree });
    assert.equal(assessed.verdict, row.verdict, row.id);
    assert.deepEqual([...assessed.groundedCpk].sort(), [...row.cpk].sort(), row.id);
    assert.deepEqual(assessed.ruleCodes.parts, row.codes, row.id);
    assert.equal(assessed.mentions.some((item) => item.code === "ungrounded-misattributed"), false, row.id);
  }
});
