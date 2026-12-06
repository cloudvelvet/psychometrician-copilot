import assert from "node:assert/strict";
import test from "node:test";
import {
  analyzeCohortDataset,
  buildConsultationContextFromCohort,
  classifyNumericCell,
  parseNumericCell
} from "../src/index.js";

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

test("analyzeCohortDataset detects negative CITC, sparse/empty categories, raw straightlining, and high missingness", () => {
  const rows = [];
  // 23 varied respondents: q1, q2, q3 positively correlated; q4_unrev negatively correlated (un-reversed)
  const variedLevels = [1, 2, 4];
  for (let i = 0; i < 23; i += 1) {
    const level = variedLevels[i % variedLevels.length]; // 1, 2, 4 (never 3 so raw never matches 6 - level)
    rows.push({
      grp: i % 2 === 0 ? "G1" : "G2",
      q1: String(level),
      q2: String(level),
      q3_r: String(6 - level), // reverse-scored -> matches level (1, 2, 4)
      q4_unrev: String(6 - level) // NOT marked reverse -> negatively correlated with q1..q3
    });
  }
  // 1 raw straightliner: answers 5, 5, 5, 5 across mixed regular + reverse items
  rows.push({ grp: "G1", q1: "5", q2: "5", q3_r: "5", q4_unrev: "5" });
  // 1 high-missing respondent (>20% missing: 2/4 = 50% missing)
  rows.push({ grp: "G2", q1: "3", q2: "", q3_r: "", q4_unrev: "3" });

  const mappings = [
    { column: "q1", include: true, reverse: false, factor: "wellbeing" },
    { column: "q2", include: true, reverse: false, factor: "wellbeing" },
    { column: "q3_r", include: true, reverse: true, factor: "wellbeing" },
    { column: "q4_unrev", include: true, reverse: false, factor: "wellbeing" }
  ];

  const analysis = analyzeCohortDataset({
    fileName: "diagnostics.csv",
    headers: ["grp", "q1", "q2", "q3_r", "q4_unrev"],
    rows,
    mappings,
    scale: { min: 1, max: 5 },
    method: "mean",
    groupColumn: "grp"
  });

  // q1 has 25 valid responses; categories 3 and 5 each appear once (1/25 = 4% < 5%) -> sparseCategories: [3, 5]
  const q1Diag = analysis.itemDiagnostics.find((item) => item.column === "q1");
  assert.ok(q1Diag.correctedItemTotal > 0.5);
  assert.deepEqual(q1Diag.sparseCategories, [3, 5]);
  assert.deepEqual(q1Diag.emptyCategories, []);

  // q3_r has raw 1 and 3 never selected -> emptyCategories: [1, 3]
  const q3Diag = analysis.itemDiagnostics.find((item) => item.column === "q3_r");
  assert.deepEqual(q3Diag.emptyCategories, [1, 3]);

  // q4_unrev is un-reversed, so its CITC is negative
  const q4Diag = analysis.itemDiagnostics.find((item) => item.column === "q4_unrev");
  assert.ok(q4Diag.correctedItemTotal < 0);
  assert.ok(analysis.negativeCitcItems.includes("q4_unrev"));
  assert.ok(q4Diag.flags.includes("negative_citc"));

  assert.equal(analysis.respondentQuality.straightlineCount, 1);
  assert.equal(analysis.respondentQuality.highMissingRespondentCount, 1);
  assert.ok(analysis.sparseCategoryItems.some((item) => item.column === "q1"));
  assert.deepEqual(analysis.factorMap, { wellbeing: ["q1", "q2", "q3_r", "q4_unrev"] });
  assert.deepEqual(analysis.reverseItems, ["q3_r"]);

  const context = buildConsultationContextFromCohort(analysis);
  assert.equal(context.goal, "group_compare");
  assert.equal(context.itemType, "5-point Likert");
  assert.equal(context.sampleSize, 25);
  assert.equal(context.itemCount, 4);
  assert.equal(context.expectedFactors, 1);
  assert.deepEqual(context.itemIds, ["q1", "q2", "q3_r", "q4_unrev"]);
  assert.deepEqual(context.factorMap, { wellbeing: ["q1", "q2", "q3_r", "q4_unrev"] });
  assert.deepEqual(context.reverseItems, ["q3_r"]);
  assert.equal(context.groupVariable, "grp");
  assert.deepEqual(context.groups, ["G1", "G2"]);
  assert.match(context.missingData, /diagnostics\.csv/);
  assert.match(context.distribution, /q4_unrev/);
  assert.match(context.distribution, /straightlining/i);
});
