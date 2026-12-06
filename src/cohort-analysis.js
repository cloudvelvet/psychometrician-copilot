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
  const isDiscreteScale = Number.isInteger(normalizedScale.min) &&
    Number.isInteger(normalizedScale.max) &&
    (normalizedScale.max - normalizedScale.min + 1) <= 10;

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

  const itemStats = new Map(selected.map((mapping) => [
    mapping.column,
    {
      column: mapping.column,
      factor: mapping.factor || "total",
      reverse: Boolean(mapping.reverse),
      scoredValues: [],
      missingCount: 0,
      invalidCount: 0,
      categoryCounts: isDiscreteScale
        ? new Map(Array.from(
          { length: normalizedScale.max - normalizedScale.min + 1 },
          (_, offset) => [normalizedScale.min + offset, 0]
        ))
        : null
    }
  ]));

  let missingCellCount = 0;
  let outOfRangeCellCount = 0;
  let nonNumericCellCount = 0;
  let straightlineCount = 0;
  let highMissingRespondentCount = 0;
  const respondentMeans = [];
  const allCompleteRows = [];
  const groupSummaries = new Map();
  const itemMissing = new Map(selected.map((mapping) => [mapping.column, 0]));

  for (const row of rows) {
    const scoredRow = [];
    const rawValidRow = [];
    let complete = true;
    let rowMissingOrInvalidCount = 0;
    const respondentValues = [];
    const factorValuesMap = new Map([...factors.keys()].map((factor) => [factor, []]));
    const group = normalizedGroupColumn
      ? String(row[normalizedGroupColumn] ?? "").trim() || "(blank)"
      : null;

    for (const mapping of selected) {
      const factor = mapping.factor || "total";
      const stat = itemStats.get(mapping.column);
      const classified = classifyNumericCell(row[mapping.column]);

      if (classified.kind === "missing") {
        missingCellCount += 1;
        stat.missingCount += 1;
        rowMissingOrInvalidCount += 1;
        itemMissing.set(mapping.column, (itemMissing.get(mapping.column) ?? 0) + 1);
        complete = false;
        continue;
      }

      if (classified.kind === "invalid") {
        nonNumericCellCount += 1;
        stat.invalidCount += 1;
        rowMissingOrInvalidCount += 1;
        complete = false;
        continue;
      }

      const raw = classified.value;
      if (raw < normalizedScale.min || raw > normalizedScale.max) {
        outOfRangeCellCount += 1;
        stat.invalidCount += 1;
        rowMissingOrInvalidCount += 1;
        complete = false;
        continue;
      }

      rawValidRow.push(raw);
      if (stat.categoryCounts && Number.isInteger(raw)) {
        stat.categoryCounts.set(raw, (stat.categoryCounts.get(raw) ?? 0) + 1);
      }

      const scored = mapping.reverse ? normalizedScale.min + normalizedScale.max - raw : raw;
      stat.scoredValues.push(scored);
      scoredRow.push(scored);
      respondentValues.push(scored);
      factorValuesMap.get(factor).push(scored);
    }

    if (selected.length > 0 && rowMissingOrInvalidCount / selected.length > 0.2) {
      highMissingRespondentCount += 1;
    }

    if (selected.length >= 4 && rawValidRow.length >= 4) {
      const longestRun = calculateLongestRun(rawValidRow);
      const uniqueRawCount = new Set(rawValidRow).size;
      if (
        uniqueRawCount === 1 ||
        (selected.length >= 6 && longestRun >= Math.max(6, Math.ceil(selected.length * 0.75)))
      ) {
        straightlineCount += 1;
      }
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

  const itemDiagnostics = selected.map((mapping, selectedIndex) => {
    const stat = itemStats.get(mapping.column);
    const factorSummary = factors.get(stat.factor);
    const useFactorMatrix = factorSummary.itemMappings.length >= 2;
    const matrix = useFactorMatrix ? factorSummary.rows : (selected.length >= 2 ? allCompleteRows : []);
    const itemIndex = useFactorMatrix
      ? factorSummary.itemMappings.findIndex((item) => item.column === mapping.column)
      : selectedIndex;

    let correctedItemTotal = null;
    if (matrix.length >= 3 && itemIndex >= 0 && matrix[0].length >= 2) {
      const itemColumn = matrix.map((row) => row[itemIndex]);
      const restTotal = matrix.map((row) => sum(row) - row[itemIndex]);
      correctedItemTotal = pearsonCorrelation(itemColumn, restTotal);
    }

    const validCount = stat.scoredValues.length;
    const emptyCategories = [];
    const sparseCategories = [];
    if (stat.categoryCounts && validCount > 0) {
      for (const [category, count] of stat.categoryCounts) {
        if (count === 0) {
          emptyCategories.push(category);
        } else if (count / validCount < 0.05) {
          sparseCategories.push(category);
        }
      }
    }

    const flags = [];
    if (correctedItemTotal !== null && correctedItemTotal < 0) {
      flags.push("negative_citc");
    } else if (correctedItemTotal !== null && correctedItemTotal < 0.2) {
      flags.push("low_citc");
    }
    if (emptyCategories.length > 0) {
      flags.push("empty_category");
    }
    if (sparseCategories.length > 0) {
      flags.push("sparse_category");
    }

    return {
      column: stat.column,
      factor: stat.factor,
      reverse: stat.reverse,
      validCount,
      missingCount: stat.missingCount,
      invalidCount: stat.invalidCount,
      mean: validCount > 0 ? round(mean(stat.scoredValues)) : null,
      sd: sampleSd(stat.scoredValues),
      correctedItemTotal,
      emptyCategories,
      sparseCategories,
      flags
    };
  });

  const negativeCitcItems = itemDiagnostics
    .filter((item) => item.correctedItemTotal !== null && item.correctedItemTotal < 0)
    .map((item) => item.column);
  const lowCitcItems = itemDiagnostics
    .filter((item) => item.correctedItemTotal !== null && item.correctedItemTotal >= 0 && item.correctedItemTotal < 0.2)
    .map((item) => item.column);
  const sparseCategoryItems = itemDiagnostics
    .filter((item) => item.emptyCategories.length > 0 || item.sparseCategories.length > 0)
    .map((item) => ({
      column: item.column,
      emptyCategories: item.emptyCategories,
      sparseCategories: item.sparseCategories
    }));

  const respondentQuality = {
    straightlineCount,
    straightlineRate: rows.length === 0 ? 0 : round(straightlineCount / rows.length, 4),
    highMissingRespondentCount,
    highMissingRespondentRate: rows.length === 0 ? 0 : round(highMissingRespondentCount / rows.length, 4)
  };

  const factorMap = Object.fromEntries(
    [...factors.entries()].map(([factor, summary]) => [
      factor,
      summary.itemMappings.map((mapping) => mapping.column)
    ])
  );
  const reverseItems = selected
    .filter((mapping) => mapping.reverse)
    .map((mapping) => mapping.column);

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
    missingItems,
    itemDiagnostics,
    negativeCitcItems,
    lowCitcItems,
    sparseCategoryItems,
    respondentQuality,
    factorMap,
    reverseItems
  };
}

export function buildConsultationContextFromCohort(analysis, baseContext = {}) {
  const categories = analysis.scale.max - analysis.scale.min + 1;
  const itemType = categories === 2
    ? "Binary"
    : categories <= 7
      ? `${categories}-point Likert`
      : "Continuous";

  const missingPct = round((analysis.missingRate ?? 0) * 100, 1);
  const missingParts = [
    `Uploaded screening (${analysis.fileName}): ${missingPct}% item-level missing (${analysis.missingCellCount}/${analysis.totalCells} cells), ${analysis.alphaRows}/${analysis.respondentCount} complete rows.`
  ];
  if (analysis.invalidCellCount > 0) {
    missingParts.push(
      `Excluded ${analysis.invalidCellCount} invalid cells (out-of-range: ${analysis.outOfRangeCellCount}, non-numeric: ${analysis.nonNumericCellCount}).`
    );
  }

  const distributionParts = [
    `Observed scale bounds ${analysis.scale.min}-${analysis.scale.max}.`
  ];
  if (analysis.sparseCategoryItems?.length > 0) {
    const preview = analysis.sparseCategoryItems.slice(0, 4).map((item) => item.column).join(", ");
    distributionParts.push(
      `${analysis.sparseCategoryItems.length} item(s) have empty or sparse (<5%) categories (${preview}).`
    );
  } else {
    distributionParts.push("No empty or sparse (<5%) response categories detected.");
  }
  if (analysis.respondentQuality?.straightlineCount > 0) {
    const ratePct = round(analysis.respondentQuality.straightlineRate * 100, 1);
    distributionParts.push(
      `Raw straightlining flagged in ${analysis.respondentQuality.straightlineCount}/${analysis.respondentCount} rows (${ratePct}%).`
    );
  }
  if (analysis.negativeCitcItems?.length > 0) {
    distributionParts.push(
      `Negative corrected item-total correlation on: ${analysis.negativeCitcItems.join(", ")} (verify reverse coding).`
    );
  }

  return {
    ...baseContext,
    goal: analysis.groupColumn ? "group_compare" : (baseContext.goal || "scale_validation"),
    itemType,
    responseScale: { min: analysis.scale.min, max: analysis.scale.max },
    itemCount: analysis.itemCount,
    sampleSize: analysis.respondentCount,
    expectedFactors: analysis.subscales.length,
    itemIds: analysis.itemDiagnostics.map((item) => item.column),
    factorMap: analysis.factorMap,
    reverseItems: analysis.reverseItems,
    groupComparison: Boolean(analysis.groupColumn),
    groupVariable: analysis.groupColumn || "",
    groups: analysis.groupSummaries.map((group) => group.group),
    missingData: missingParts.join(" "),
    distribution: distributionParts.join(" ")
  };
}

function summarizeSubscaleScore(summary, method) {
  if (method === "sum") {
    const rowSums = summary.rows.map(sum);
    return rowSums.length > 0 ? round(mean(rowSums)) : null;
  }
  return summary.respondentMeans.length > 0 ? round(mean(summary.respondentMeans)) : null;
}

function calculateLongestRun(values) {
  let maxRun = 0;
  let currentRun = 0;
  let previous = null;
  for (const value of values) {
    if (value === previous) {
      currentRun += 1;
    } else {
      currentRun = 1;
      previous = value;
    }
    if (currentRun > maxRun) {
      maxRun = currentRun;
    }
  }
  return maxRun;
}

function sampleSd(values) {
  if (values.length < 2) {
    return null;
  }
  const avg = mean(values);
  const variance = values.reduce((total, value) => total + (value - avg) ** 2, 0) / (values.length - 1);
  return round(Math.sqrt(variance));
}

function pearsonCorrelation(xs, ys) {
  if (xs.length < 3 || xs.length !== ys.length) {
    return null;
  }
  const meanX = mean(xs);
  const meanY = mean(ys);
  let cov = 0;
  let varX = 0;
  let varY = 0;
  for (let index = 0; index < xs.length; index += 1) {
    const dx = xs[index] - meanX;
    const dy = ys[index] - meanY;
    cov += dx * dy;
    varX += dx * dx;
    varY += dy * dy;
  }
  if (varX === 0 || varY === 0) {
    return null;
  }
  return round(cov / Math.sqrt(varX * varY));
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
