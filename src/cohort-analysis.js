import { cronbachAlpha } from "./reliability.js";

const MISSING_TOKENS = new Set(["", "na", "n/a", "nan", "null", ".", "-", "missing", "결측"]);

export function classifyNumericCell(value) {
  if (value === null || value === undefined) {
    return { kind: "missing", value: null };
  }
  const trimmed = String(value).trim();
  if (MISSING_TOKENS.has(trimmed.toLowerCase())) {
    return { kind: "missing", value: null };
  }
  const normalized = trimmed.replace(/,/g, "");
  const number = Number(normalized);
  if (Number.isFinite(number)) {
    return { kind: "number", value: number };
  }
  return { kind: "invalid", value: null };
}

export function parseNumericCell(value) {
  const classified = classifyNumericCell(value);
  return classified.kind === "number" ? classified.value : null;
}

export function numericValues(values) {
  return values
    .map(parseNumericCell)
    .filter((value) => value !== null);
}

export function analyzeCohortDataset({
  fileName = "uploaded data",
  headers = [],
  rows = [],
  mappings = [],
  scale,
  method = "mean",
  groupColumn = ""
} = {}) {
  const selected = mappings
    .filter((mapping) => mapping.include)
    .map((mapping) => ({
      ...mapping,
      factor: mapping.factor || "total"
    }));

  if (rows.length === 0) {
    throw new Error("먼저 데이터 파일을 올려주세요.");
  }
  if (selected.length === 0) {
    throw new Error("문항으로 사용할 컬럼을 하나 이상 선택하세요.");
  }
  if (!scale || !Number.isFinite(Number(scale.min)) || !Number.isFinite(Number(scale.max)) || Number(scale.min) >= Number(scale.max)) {
    throw new Error("응답 최솟값과 최댓값을 올바르게 입력하세요.");
  }

  const normalizedScale = { min: Number(scale.min), max: Number(scale.max) };
  const normalizedGroupColumn = groupColumn || "";
  const totalCells = rows.length * selected.length;

  const factors = new Map();
  for (const mapping of selected) {
    const factor = mapping.factor || "total";
    if (!factors.has(factor)) {
      factors.set(factor, {
        itemMappings: selected.filter((item) => (item.factor || "total") === factor),
        rows: [],
        respondentMeans: []
      });
    }
  }

  let missingCellCount = 0;
  let outOfRangeCellCount = 0;
  let nonNumericCellCount = 0;
  const respondentMeans = [];
  const allCompleteRows = [];
  const groupSummaries = new Map();
  const itemMissing = new Map(selected.map((mapping) => [mapping.column, 0]));

  for (const row of rows) {
    const scoredRow = [];
    let complete = true;
    const respondentValues = [];
    const factorValuesMap = new Map([...factors.keys()].map((factor) => [factor, []]));
    const group = normalizedGroupColumn
      ? String(row[normalizedGroupColumn] ?? "").trim() || "(blank)"
      : null;

    for (const mapping of selected) {
      const factor = mapping.factor || "total";
      const classified = classifyNumericCell(row[mapping.column]);

      if (classified.kind === "missing") {
        missingCellCount += 1;
        itemMissing.set(mapping.column, (itemMissing.get(mapping.column) ?? 0) + 1);
        complete = false;
        continue;
      }

      if (classified.kind === "invalid") {
        nonNumericCellCount += 1;
        complete = false;
        continue;
      }

      const raw = classified.value;
      if (raw < normalizedScale.min || raw > normalizedScale.max) {
        outOfRangeCellCount += 1;
        complete = false;
        continue;
      }

      const scored = mapping.reverse ? normalizedScale.min + normalizedScale.max - raw : raw;
      scoredRow.push(scored);
      respondentValues.push(scored);
      factorValuesMap.get(factor).push(scored);
    }

    if (respondentValues.length > 0) {
      respondentMeans.push(mean(respondentValues));
    }

    if (complete) {
      allCompleteRows.push(scoredRow);
    }

    for (const [factor, summary] of factors) {
      const values = factorValuesMap.get(factor);
      if (values.length > 0) {
        summary.respondentMeans.push(mean(values));
      }
      if (values.length === summary.itemMappings.length) {
        summary.rows.push(values);
      }
    }

    if (group !== null) {
      const current = groupSummaries.get(group) ?? {
        count: 0,
        respondentMeans: [],
        completeSums: []
      };
      current.count += 1;
      if (respondentValues.length > 0) {
        current.respondentMeans.push(mean(respondentValues));
      }
      if (complete) {
        current.completeSums.push(sum(scoredRow));
      }
      groupSummaries.set(group, current);
    }
  }

  const invalidCellCount = outOfRangeCellCount + nonNumericCellCount;

  const subscales = [...factors.entries()].map(([factor, summary]) => ({
    id: factor,
    label: factor,
    itemCount: summary.itemMappings.length,
    method,
    respondentCount: summary.rows.length,
    scoredRespondentCount: summary.respondentMeans.length,
    score: summarizeSubscaleScore(summary, method),
    alpha: summary.itemMappings.length >= 2 ? cronbachAlpha(summary.rows) : null
  }));

  const missingItems = [...itemMissing.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);

  return {
    fileName,
    respondentCount: rows.length,
    headers,
    itemCount: selected.length,
    scale: normalizedScale,
    method,
    groupColumn: normalizedGroupColumn,
    groupSummaries: [...groupSummaries.entries()].map(([group, summary]) => {
      const respondentLevelMean = summary.respondentMeans.length > 0
        ? round(mean(summary.respondentMeans))
        : null;
      const completeSumMean = summary.completeSums.length > 0
        ? round(mean(summary.completeSums))
        : null;
      return {
        group,
        count: summary.count,
        completeCount: summary.completeSums.length,
        mean: respondentLevelMean,
        score: method === "sum" ? completeSumMean : respondentLevelMean
      };
    }),
    missingCellCount,
    invalidCellCount,
    outOfRangeCellCount,
    nonNumericCellCount,
    totalCells,
    missingRate: totalCells === 0 ? 0 : missingCellCount / totalCells,
    overallMean: respondentMeans.length > 0 ? round(mean(respondentMeans)) : null,
    scoredRespondentCount: respondentMeans.length,
    overallAlpha: selected.length >= 2 ? cronbachAlpha(allCompleteRows) : null,
    alphaRows: allCompleteRows.length,
    subscales,
    missingItems
  };
}

function summarizeSubscaleScore(summary, method) {
  if (method === "sum") {
    const rowSums = summary.rows.map(sum);
    return rowSums.length > 0 ? round(mean(rowSums)) : null;
  }
  return summary.respondentMeans.length > 0 ? round(mean(summary.respondentMeans)) : null;
}

function sum(values) {
  return values.reduce((total, value) => total + value, 0);
}

function mean(values) {
  return sum(values) / values.length;
}

function round(value, digits = 3) {
  return Number(value.toFixed(digits));
}
