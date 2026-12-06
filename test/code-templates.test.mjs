import assert from "node:assert/strict";
import test from "node:test";
import { buildCodeTemplates } from "../src/index.js";

test("CFA template uses WLSMV and scaled fit measures for ordinal items and MLR+FIML for continuous items", () => {
  const ordinal = buildCodeTemplates(
    { itemType: "ordinal_likert", itemCount: 6, expectedFactors: 2 },
    ["ordinal_cfa"]
  );
  assert.equal(ordinal[0].id, "lavaan_ordinal_cfa");
  assert.match(ordinal[0].code, /ordered = items, estimator = "WLSMV"/);
  assert.match(ordinal[0].code, /cfi\.scaled/);

  const continuous = buildCodeTemplates(
    { itemType: "continuous", responseScale: { min: 0, max: 100, categories: 101 }, itemCount: 6, expectedFactors: 2 },
    ["cfa"]
  );
  assert.equal(continuous[0].id, "lavaan_cfa");
  assert.match(continuous[0].code, /estimator = "MLR", missing = "fiml"/);
  assert.doesNotMatch(continuous[0].code, /WLSMV/);
});

test("measurement invariance uses measEq.syntax and compareFit without deprecated measurementInvariance()", () => {
  const ordinalTemplates = buildCodeTemplates(
    {
      itemType: "ordinal_likert",
      responseScale: { min: 1, max: 5, categories: 5 },
      itemCount: 6,
      expectedFactors: 2,
      groupVariable: 'group"test'
    },
    ["ordinal_cfa", "measurement_invariance"]
  );
  const ordinalInv = ordinalTemplates.find((t) => t.id === "semtools_measurement_invariance");
  assert.ok(ordinalInv);
  assert.doesNotMatch(ordinalInv.code, /measurementInvariance\(/);
  assert.match(ordinalInv.code, /measEq\.syntax\(/);
  assert.match(ordinalInv.code, /Wu\.Estabrook\.2016/);
  assert.match(ordinalInv.code, /parameterization = "theta"/);
  assert.match(ordinalInv.code, /compareFit\(fit_config, fit_thresh, fit_metric, fit_scalar\)/);
  assert.match(ordinalInv.code, /group = "group\\"test"/);

  const binaryTemplates = buildCodeTemplates(
    {
      itemType: "binary",
      responseScale: { min: 0, max: 1, categories: 2 },
      itemCount: 6,
      expectedFactors: 1,
      groupVariable: "gender"
    },
    ["ordinal_cfa", "measurement_invariance"]
  );
  const binaryInv = binaryTemplates.find((t) => t.id === "semtools_measurement_invariance");
  assert.ok(binaryInv);
  assert.match(binaryInv.code, /compareFit\(fit_config, fit_scalar\)/);
  assert.doesNotMatch(binaryInv.code, /fit_thresh/);

  const continuousTemplates = buildCodeTemplates(
    {
      itemType: "continuous",
      responseScale: { min: 0, max: 100, categories: 101 },
      itemCount: 6,
      expectedFactors: 2,
      groupVariable: "site"
    },
    ["cfa", "measurement_invariance"]
  );
  const continuousInv = continuousTemplates.find((t) => t.id === "semtools_measurement_invariance");
  assert.ok(continuousInv);
  assert.doesNotMatch(continuousInv.code, /measurementInvariance\(/);
  assert.match(continuousInv.code, /group\.equal = c\("loadings"\)/);
  assert.match(continuousInv.code, /compareFit\(fit_config, fit_metric, fit_scalar\)/);
});

test("IRT templates omit IRTpars = TRUE for multidimensional models and keep it for unidimensional models", () => {
  const uniPoly = buildCodeTemplates(
    { itemType: "ordinal_likert", itemCount: 6, expectedFactors: 1 },
    ["irt_polytomous"]
  )[0];
  assert.match(uniPoly.code, /coef\(irt_fit, IRTpars = TRUE, simplify = TRUE\)/);

  const multiPoly = buildCodeTemplates(
    { itemType: "ordinal_likert", itemCount: 12, expectedFactors: 3 },
    ["irt_polytomous"]
  )[0];
  assert.doesNotMatch(multiPoly.code, /coef\(irt_fit,\s*IRTpars = TRUE/);
  assert.match(multiPoly.code, /coef\(irt_fit, simplify = TRUE\)/);

  const uniBin = buildCodeTemplates(
    { itemType: "binary", itemCount: 8, expectedFactors: 1 },
    ["irt_binary"]
  )[0];
  assert.match(uniBin.code, /coef\(irt_fit, IRTpars = TRUE, simplify = TRUE\)/);

  const multiBin = buildCodeTemplates(
    { itemType: "binary", itemCount: 12, expectedFactors: 2 },
    ["irt_binary"]
  )[0];
  assert.doesNotMatch(multiBin.code, /coef\(irt_fit,\s*IRTpars = TRUE/);
  assert.match(multiBin.code, /coef\(irt_fit, simplify = TRUE\)/);
});

test("DIF screening template is emitted when dif_screening and groupVariable are present", () => {
  const withGroup = buildCodeTemplates(
    {
      itemType: "ordinal_likert",
      itemCount: 10,
      expectedFactors: 2,
      groupVariable: "gender"
    },
    ["dif_screening"]
  );
  const dif = withGroup.find((t) => t.id === "mirt_dif_screening");
  assert.ok(dif);
  assert.match(dif.code, /multipleGroup\(dat\[items\]/);
  assert.match(dif.code, /itemtype = "graded"/);
  assert.match(dif.code, /DIF\(mg_fit,/);
  assert.match(dif.code, /unidimensional subscale/);

  const binaryDif = buildCodeTemplates(
    { itemType: "binary", itemCount: 10, expectedFactors: 1, groupVariable: "form" },
    ["dif_screening"]
  )[0];
  assert.match(binaryDif.code, /itemtype = "2PL"/);

  const withoutGroup = buildCodeTemplates(
    { itemType: "ordinal_likert", itemCount: 10, expectedFactors: 1 },
    ["dif_screening"]
  );
  assert.equal(withoutGroup.length, 0);
});

test("EFA and reliability templates adapt correlation and poly options to item type", () => {
  const binaryEfa = buildCodeTemplates({ itemType: "binary", itemCount: 8, expectedFactors: 2 }, ["efa_dimensionality"])[0];
  assert.match(binaryEfa.code, /tetrachoric\(dat\[items\]\)\$rho/);

  const ordinalEfa = buildCodeTemplates({ itemType: "ordinal_likert", itemCount: 8, expectedFactors: 2 }, ["efa_dimensionality"])[0];
  assert.match(ordinalEfa.code, /polychoric\(dat\[items\]\)\$rho/);

  const continuousEfa = buildCodeTemplates(
    { itemType: "continuous", responseScale: { min: 0, max: 100, categories: 101 }, itemCount: 8, expectedFactors: 2 },
    ["efa_dimensionality"]
  )[0];
  assert.match(continuousEfa.code, /cor\(dat\[items\], use = "pairwise\.complete\.obs"\)/);

  const continuousRel = buildCodeTemplates(
    { itemType: "continuous", responseScale: { min: 0, max: 100, categories: 101 }, itemCount: 8, expectedFactors: 2 },
    ["reliability_validity"]
  )[0];
  assert.doesNotMatch(continuousRel.code, /poly = TRUE/);
  assert.match(continuousRel.code, /per subscale/);

  const ordinalRel = buildCodeTemplates(
    { itemType: "ordinal_likert", itemCount: 8, expectedFactors: 1 },
    ["reliability_validity"]
  )[0];
  assert.match(ordinalRel.code, /omega\(dat\[items\], poly = TRUE\)/);
});

test("CFA and invariance templates use explicit factorMap equations, sanitize names, and note reverseItems", () => {
  const templates = buildCodeTemplates(
    {
      itemType: "ordinal_likert",
      responseScale: { min: 1, max: 5, categories: 5 },
      expectedFactors: 2,
      itemIds: ["wb_1", "wb_2", "wb_3_r", "stress_1", "stress_2_r", "stress_3"],
      factorMap: {
        "1st factor": ["wb_1", "wb_2", "wb_3_r"],
        stress: ["stress_1", "stress_2_r", "stress_3"]
      },
      reverseItems: ["wb_3_r", "stress_2_r"],
      groupVariable: "dept"
    },
    ["ordinal_cfa", "measurement_invariance", "reliability_validity"]
  );

  const cfa = templates.find((t) => t.id === "lavaan_ordinal_cfa");
  const inv = templates.find((t) => t.id === "semtools_measurement_invariance");
  const rel = templates.find((t) => t.id === "psych_reliability");

  assert.match(cfa.code, /f_1st_factor =~ wb_1 \+ wb_2 \+ wb_3_r/);
  assert.match(cfa.code, /stress =~ stress_1 \+ stress_2_r \+ stress_3/);
  assert.match(cfa.code, /Reverse-scored items from mapping: c\("wb_3_r", "stress_2_r"\)/);
  assert.match(inv.code, /f_1st_factor =~ wb_1 \+ wb_2 \+ wb_3_r/);
  assert.match(inv.code, /stress =~ stress_1 \+ stress_2_r \+ stress_3/);
  assert.match(rel.code, /Reverse-scored items from mapping/);
});
