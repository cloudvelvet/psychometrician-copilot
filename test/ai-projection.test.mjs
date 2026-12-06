import assert from "node:assert/strict";
import test from "node:test";
import { loadScale, projectForAI, scoreAssessment } from "../src/index.js";

test("projectForAI builds an immutable non-diagnostic DTO without raw responses", async () => {
  const scale = await loadScale(new URL("../scales/big-five-demo.json", import.meta.url));
  const result = scoreAssessment(scale, {
    bf_o_1: 5,
    bf_o_2: 1, // reversed -> 5
    bf_c_1: 4,
    bf_c_2: 2, // reversed -> 4
    bf_e_1: 3,
    bf_e_2: 3, // reversed -> 3
    bf_a_1: 2,
    bf_a_2: 4, // reversed -> 2
    bf_n_1: 1,
    bf_n_2: 5, // reversed -> 1
    bf_attention_1: 3
  });

  const dto = projectForAI(result, scale);

  assert.equal(dto.schemaVersion, "ai_projection_v1");
  assert.equal(dto.nonDiagnostic, true);
  assert.equal(dto.immutable, true);
  assert.equal(Object.isFrozen(dto), true);
  assert.equal(Object.isFrozen(dto.scores), true);
  assert.equal(Object.isFrozen(dto.scores.subscales), true);
  assert.equal(Object.isFrozen(dto.validity.checks), true);
  assert.equal(Object.hasOwn(dto, "responses"), false);
  assert.equal(Object.hasOwn(dto, "items"), false);

  assert.equal(dto.scores.highest[0].id, "openness");
  assert.equal(dto.scores.highest[0].score, 5);
  assert.equal(dto.scores.lowest[0].id, "neuroticism");
  assert.equal(dto.scores.lowest[0].score, 1);
  assert.deepEqual(dto.scores.incompleteSubscales, []);
});

test("projectForAI tracks incomplete subscales and filters out info-severity validity checks", () => {
  const fakeScale = {
    id: "mini_scale",
    name: "Mini Scale",
    measurementStatus: "prototype",
    notice: "Prototype notice"
  };
  const fakeResult = {
    scaleId: "mini_scale",
    scaleName: "Mini Scale",
    scaleVersion: "1.0.0",
    scoring: {
      overall: { score: 3 },
      subscales: {
        f1: { label: "Factor 1", score: 4, mean: 4, sum: 8, method: "mean", itemCount: 2, answeredItems: 2, complete: true },
        f2: { label: "Factor 2", score: null, mean: null, sum: null, method: "mean", itemCount: 2, answeredItems: 0, complete: false }
      }
    },
    validity: {
      flag: "caution",
      warnings: ["Low variance"],
      checks: [
        { id: "info_note", severity: "info", source: "generic", blocking: false, message: "Just info" },
        { id: "low_variance", severity: "flag", source: "generic", blocking: false, message: "Low variance" }
      ]
    }
  };

  const dto = projectForAI(fakeResult, fakeScale);
  assert.deepEqual(dto.scores.incompleteSubscales, ["f2"]);
  assert.equal(dto.validity.checks.length, 1);
  assert.equal(dto.validity.checks[0].id, "low_variance");
  assert.equal(dto.scale.measurementStatus, "prototype");
  assert.equal(dto.scale.notice, "Prototype notice");
});
