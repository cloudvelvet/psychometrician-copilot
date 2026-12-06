import assert from "node:assert/strict";
import test from "node:test";
import { analyzeCohortDataset, classifyNumericCell, parseNumericCell } from "../src/index.js";

test("classifyNumericCell separates missing tokens from non-numeric invalid strings", () => {
  assert.deepEqual(classifyNumericCell(""), { kind: "missing", value: null });
  assert.deepEqual(classifyNumericCell("NA"), { kind: "missing", value: null });
  assert.deepEqual(classifyNumericCell("N/A"), { kind: "missing", value: null });
  assert.deepEqual(classifyNumericCell("결측"), { kind: "missing", value: null });
  assert.deepEqual(classifyNumericCell(null), { kind: "missing", value: null });

  assert.deepEqual(classifyNumericCell(" 1,234 "), { kind: "number", value: 1234 });
  assert.equal(parseNumericCell("4"), 4);

  assert.deepEqual(classifyNumericCell("abc"), { kind: "invalid", value: null });
  assert.deepEqual(classifyNumericCell("3점"), { kind: "invalid", value: null });
  assert.equal(parseNumericCell("3점"), null);
});

test("analyzeCohortDataset computes unbiased respondent-level overall, subscale, and group means under unbalanced missingness", () => {
  // Group A has two respondents:
  //   R1 answers all 4 items with 1 -> respondent mean = 1.0
  //   R2 answers only 1 item with 5 (3 missing) -> respondent mean = 5.0
  // Unbiased respondent-level mean = (1.0 + 5.0) / 2 = 3.0
  // (Old cell-level pooled mean would have been (1+1+1+1+5)/5 = 1.8)
  const rows = [
    { group: "A", q1: "1", q2: "1", q3: "1", q4: "1" },
    { group: "A", q1: "5", q2: "", q3: "NA", q4: "" },
    { group: "B", q1: "2", q2: "4", q3: "2", q4: "4" }
  ];
  const mappings = [
    { column: "q1", include: true, reverse: false, factor: "f1" },
    { column: "q2", include: true, reverse: false, factor: "f1" },
    { column: "q3", include: true, reverse: false, factor: "f2" },
    { column: "q4", include: true, reverse: false, factor: "f2" }
  ];

  const analysis = analyzeCohortDataset({
    fileName: "unbalanced.csv",
    headers: ["group", "q1", "q2", "q3", "q4"],
    rows,
    mappings,
    scale: { min: 1, max: 5 },
    method: "mean",
    groupColumn: "group"
  });

  // Overall respondent means: R1=1, R2=5, R3=3 -> mean = 3
  assert.equal(analysis.overallMean, 3);
  assert.equal(analysis.scoredRespondentCount, 3);

  // Subscale f1: R1=1, R2=5, R3=3 -> mean = 3
  const f1 = analysis.subscales.find((s) => s.id === "f1");
  assert.equal(f1.score, 3);
  assert.equal(f1.respondentCount, 2);
  assert.equal(f1.scoredRespondentCount, 3);

  // Subscale f2: R1=1, R2=missing, R3=3 -> mean = 2
  const f2 = analysis.subscales.find((s) => s.id === "f2");
  assert.equal(f2.score, 2);

  const groupA = analysis.groupSummaries.find((g) => g.group === "A");
  const groupB = analysis.groupSummaries.find((g) => g.group === "B");
  assert.equal(groupA.mean, 3);
  assert.equal(groupA.score, 3);
  assert.equal(groupA.completeCount, 1);
  assert.equal(groupB.mean, 3);
  assert.equal(analysis.missingCellCount, 3);
  assert.equal(analysis.invalidCellCount, 0);
});

test("analyzeCohortDataset supports sum scoring, reverse scoring, cronbachAlpha, and invalid cell breakdown", () => {
  const rows = [
    { group: "A", q1: "1", q2_r: "5" }, // scored: [1, 1], sum = 2
    { group: "A", q1: "2", q2_r: "4" }, // scored: [2, 2], sum = 4
    { group: "A", q1: "4", q2_r: "2" }, // scored: [4, 4], sum = 8
    { group: "B", q1: "abc", q2_r: "99" } // non-numeric invalid + out-of-range
  ];
  const mappings = [
    { column: "q1", include: true, reverse: false, factor: "total" },
    { column: "q2_r", include: true, reverse: true, factor: "total" }
  ];

  const analysis = analyzeCohortDataset({
    rows,
    mappings,
    scale: { min: 1, max: 5 },
    method: "sum",
    groupColumn: "group"
  });

  // Identical scored columns -> alpha = 1
  assert.equal(analysis.overallAlpha, 1);
  assert.equal(analysis.alphaRows, 3);
  assert.equal(analysis.subscales[0].score, 4.667);
  assert.equal(analysis.subscales[0].alpha, 1);

  const groupA = analysis.groupSummaries.find((g) => g.group === "A");
  const groupB = analysis.groupSummaries.find((g) => g.group === "B");
  assert.equal(groupA.score, 4.667);
  assert.equal(groupA.mean, 2.333);
  assert.equal(groupB.score, null);
  assert.equal(groupB.mean, null);

  assert.equal(analysis.missingCellCount, 0);
  assert.equal(analysis.nonNumericCellCount, 1);
  assert.equal(analysis.outOfRangeCellCount, 1);
  assert.equal(analysis.invalidCellCount, 2);
});
