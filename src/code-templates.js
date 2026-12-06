export function buildCodeTemplates(context = {}, recommendations = [], options = {}) {
  if (!hasTemplateItems(context)) {
    return [];
  }

  const ids = new Set(recommendations.map((recommendation) => (
    typeof recommendation === "string" ? recommendation : recommendation.id
  )));
  const templateContext = normalizeTemplateContext(context, options);
  const ordinal = isOrdinalItems(templateContext, ids);
  const templates = [];

  if ((ids.has("ordinal_cfa") || ids.has("cfa")) && hasPossibleFactorModel(templateContext)) {
    templates.push(buildCfaTemplate(templateContext, ids.has("ordinal_cfa")));
  }

  if (ids.has("efa_dimensionality")) {
    templates.push(buildEfaTemplate(templateContext));
  }

  if (ids.has("irt_polytomous")) {
    templates.push(buildPolytomousIrtTemplate(templateContext));
  }

  if (ids.has("irt_binary")) {
    templates.push(buildBinaryIrtTemplate(templateContext));
  }

  if (ids.has("measurement_invariance") && templateContext.groupVariable && hasPossibleFactorModel(templateContext)) {
    templates.push(buildInvarianceTemplate(templateContext, ordinal));
  }

  if (ids.has("dif_screening") && templateContext.groupVariable) {
    templates.push(buildDifTemplate(templateContext));
  }

  if (ids.has("reliability_validity")) {
    templates.push(buildReliabilityTemplate(templateContext, ordinal));
  }

  return templates;
}

function normalizeTemplateContext(context, options) {
  const itemCount = positiveInteger(context.itemCount) ?? options.defaultItemCount;
  const itemIds = Array.isArray(context.itemIds) && context.itemIds.length > 0
    ? context.itemIds.map(String)
    : Array.from({ length: itemCount }, (_, index) => `item${index + 1}`);

  return {
    ...context,
    itemCount: itemIds.length,
    itemIds,
    expectedFactors: positiveInteger(context.expectedFactors) ?? 1,
    groupVariable: context.groupVariable ?? null
  };
}

function hasTemplateItems(context) {
  return (Array.isArray(context.itemIds) && context.itemIds.length > 0) || positiveInteger(context.itemCount);
}

function hasPossibleFactorModel(context) {
  return !context.expectedFactors || context.expectedFactors <= context.itemIds.length;
}

function isBinaryItems(context) {
  return context.itemType === "binary" || context.responseScale?.categories === 2;
}

function isContinuousItems(context) {
  return context.itemType === "continuous" || (
    context.responseScale?.categories > 7 &&
    context.itemType !== "ordinal" &&
    !/likert/i.test(String(context.itemType ?? ""))
  );
}

function isOrdinalItems(context, ids) {
  return ids.has("ordinal_cfa") || isBinaryItems(context) || !isContinuousItems(context);
}

function buildCfaTemplate(context, ordinal) {
  const items = rVector(context.itemIds);
  const model = factorModel(context);

  const lines = [
    "library(lavaan)",
    "",
    "# Replace dat with your cleaned item-level data frame.",
    `items <- ${items}`
  ];

  if (Array.isArray(context.reverseItems) && context.reverseItems.length > 0) {
    lines.push(`# Reverse-scored items from mapping: ${rVector(context.reverseItems)} — verify reverse coding is applied before modeling.`);
  }

  lines.push(
    "model <- '",
    model,
    "'"
  );

  if (ordinal) {
    lines.push(
      "# WLSMV uses pairwise deletion by default; review missingness patterns and inspect scaled/robust fit indices.",
      "fit <- cfa(model, data = dat, ordered = items, estimator = \"WLSMV\")",
      "summary(fit, fit.measures = TRUE, standardized = TRUE)",
      "fitMeasures(fit, c(\"chisq.scaled\", \"df.scaled\", \"cfi.scaled\", \"tli.scaled\", \"rmsea.scaled\", \"srmr\"))",
      "lavInspect(fit, \"cov.lv\")"
    );
  } else {
    lines.push(
      "# Robust ML with FIML handles non-normality and missing data for continuous indicators.",
      "fit <- cfa(model, data = dat, estimator = \"MLR\", missing = \"fiml\")",
      "summary(fit, fit.measures = TRUE, standardized = TRUE)",
      "lavInspect(fit, \"cov.lv\")"
    );
  }

  return {
    id: ordinal ? "lavaan_ordinal_cfa" : "lavaan_cfa",
    title: ordinal ? "Ordinal CFA with lavaan" : "CFA with lavaan",
    language: "r",
    packages: ["lavaan"],
    code: lines.join("\n")
  };
}

function buildEfaTemplate(context) {
  const corLine = isBinaryItems(context)
    ? "cor_mat <- tetrachoric(dat[items])$rho"
    : isContinuousItems(context)
      ? "cor_mat <- cor(dat[items], use = \"pairwise.complete.obs\")"
      : "cor_mat <- polychoric(dat[items])$rho";

  return {
    id: "psych_efa_dimensionality",
    title: "Ordinal-aware EFA and dimensionality check",
    language: "r",
    packages: ["psych"],
    code: [
      "library(psych)",
      "",
      "# Replace dat with your cleaned item-level data frame.",
      `items <- ${rVector(context.itemIds)}`,
      corLine,
      "fa.parallel(cor_mat, n.obs = nrow(dat), fm = \"minres\")",
      `efa_fit <- fa(cor_mat, nfactors = ${context.expectedFactors}, n.obs = nrow(dat), fm = "minres", rotate = "oblimin")`,
      "print(efa_fit$loadings, cutoff = .30)",
      "efa_fit"
    ].join("\n")
  };
}

function buildPolytomousIrtTemplate(context) {
  const multidimensional = context.expectedFactors > 1;
  const lines = [
    "library(mirt)",
    "",
    "# Ordered Likert-type items are modeled here with a graded response model.",
    `items <- ${rVector(context.itemIds)}`,
    `irt_fit <- mirt(dat[items], model = ${context.expectedFactors}, itemtype = "graded")`
  ];

  if (multidimensional) {
    lines.push(
      "# IRTpars = TRUE only supports unidimensional models; fit unidimensional models per subscale if subscale scores are used.",
      "coef(irt_fit, simplify = TRUE)",
      "# Check local dependence and overall fit: residuals(irt_fit, type = \"LD\"); M2(irt_fit)",
      "# Note: default itemfit() S_X2 requires complete data or imputation.",
      "itemfit(irt_fit)"
    );
  } else {
    lines.push(
      "coef(irt_fit, IRTpars = TRUE, simplify = TRUE)",
      "itemfit(irt_fit)"
    );
  }

  return {
    id: "mirt_graded_response",
    title: "Polytomous IRT with mirt graded response model",
    language: "r",
    packages: ["mirt"],
    code: lines.join("\n")
  };
}

function buildBinaryIrtTemplate(context) {
  const multidimensional = context.expectedFactors > 1;
  const lines = [
    "library(mirt)",
    "",
    "# Use Rasch/1PL instead of 2PL if the measurement argument requires equal discrimination.",
    `items <- ${rVector(context.itemIds)}`,
    `irt_fit <- mirt(dat[items], model = ${context.expectedFactors}, itemtype = "2PL")`
  ];

  if (multidimensional) {
    lines.push(
      "# IRTpars = TRUE only supports unidimensional models; fit unidimensional models per subscale if subscale scores are used.",
      "coef(irt_fit, simplify = TRUE)",
      "# Check local dependence and overall fit: residuals(irt_fit, type = \"LD\"); M2(irt_fit)",
      "# Note: default itemfit() S_X2 requires complete data or imputation.",
      "itemfit(irt_fit)"
    );
  } else {
    lines.push(
      "coef(irt_fit, IRTpars = TRUE, simplify = TRUE)",
      "itemfit(irt_fit)"
    );
  }

  return {
    id: "mirt_binary_2pl",
    title: "Binary IRT with mirt 2PL model",
    language: "r",
    packages: ["mirt"],
    code: lines.join("\n")
  };
}

function buildInvarianceTemplate(context, ordinal) {
  const group = rString(context.groupVariable);
  const lines = [
    "library(lavaan)",
    "library(semTools)",
    "",
    `items <- ${rVector(context.itemIds)}`,
    "model <- '",
    factorModel(context),
    "'"
  ];

  if (ordinal && isBinaryItems(context)) {
    lines.push(
      "# Binary indicators: thresholds-only invariance is not separately identified from configural (Wu & Estabrook, 2016).",
      `syn_config <- measEq.syntax(configural.model = model, data = dat, ordered = items, parameterization = "theta", ID.fac = "std.lv", ID.cat = "Wu.Estabrook.2016", group = ${group})`,
      `fit_config <- cfa(as.character(syn_config), data = dat, group = ${group}, ordered = items, parameterization = "theta", estimator = "WLSMV")`,
      `syn_scalar <- measEq.syntax(configural.model = model, data = dat, ordered = items, parameterization = "theta", ID.fac = "std.lv", ID.cat = "Wu.Estabrook.2016", group = ${group}, group.equal = c("thresholds", "loadings"))`,
      `fit_scalar <- cfa(as.character(syn_scalar), data = dat, group = ${group}, ordered = items, parameterization = "theta", estimator = "WLSMV")`,
      "summary(compareFit(fit_config, fit_scalar))"
    );
  } else if (ordinal) {
    lines.push(
      "# Ordinal indicators: Wu & Estabrook (2016) identification with theta parameterization and WLSMV.",
      `syn_config <- measEq.syntax(configural.model = model, data = dat, ordered = items, parameterization = "theta", ID.fac = "std.lv", ID.cat = "Wu.Estabrook.2016", group = ${group})`,
      `fit_config <- cfa(as.character(syn_config), data = dat, group = ${group}, ordered = items, parameterization = "theta", estimator = "WLSMV")`,
      `syn_thresh <- measEq.syntax(configural.model = model, data = dat, ordered = items, parameterization = "theta", ID.fac = "std.lv", ID.cat = "Wu.Estabrook.2016", group = ${group}, group.equal = c("thresholds"))`,
      `fit_thresh <- cfa(as.character(syn_thresh), data = dat, group = ${group}, ordered = items, parameterization = "theta", estimator = "WLSMV")`,
      `syn_metric <- measEq.syntax(configural.model = model, data = dat, ordered = items, parameterization = "theta", ID.fac = "std.lv", ID.cat = "Wu.Estabrook.2016", group = ${group}, group.equal = c("thresholds", "loadings"))`,
      `fit_metric <- cfa(as.character(syn_metric), data = dat, group = ${group}, ordered = items, parameterization = "theta", estimator = "WLSMV")`,
      `syn_scalar <- measEq.syntax(configural.model = model, data = dat, ordered = items, parameterization = "theta", ID.fac = "std.lv", ID.cat = "Wu.Estabrook.2016", group = ${group}, group.equal = c("thresholds", "loadings", "intercepts"))`,
      `fit_scalar <- cfa(as.character(syn_scalar), data = dat, group = ${group}, ordered = items, parameterization = "theta", estimator = "WLSMV")`,
      "summary(compareFit(fit_config, fit_thresh, fit_metric, fit_scalar))"
    );
  } else {
    lines.push(
      `fit_config <- cfa(model, data = dat, group = ${group}, estimator = "MLR", missing = "fiml")`,
      `fit_metric <- cfa(model, data = dat, group = ${group}, group.equal = c("loadings"), estimator = "MLR", missing = "fiml")`,
      `fit_scalar <- cfa(model, data = dat, group = ${group}, group.equal = c("loadings", "intercepts"), estimator = "MLR", missing = "fiml")`,
      "summary(compareFit(fit_config, fit_metric, fit_scalar))"
    );
  }

  return {
    id: "semtools_measurement_invariance",
    title: "Measurement invariance sequence",
    language: "r",
    packages: ["lavaan", "semTools"],
    code: lines.join("\n")
  };
}

function buildDifTemplate(context) {
  const itemtype = isBinaryItems(context) ? "2PL" : "graded";
  const group = rString(context.groupVariable);
  const lines = [
    "library(mirt)",
    ""
  ];

  if (context.expectedFactors > 1) {
    lines.push("# Run DIF screening separately for each unidimensional subscale (replace items with one subscale at a time).");
  }

  lines.push(
    "# Inspect effect sizes and expert item content alongside BH-adjusted p-values; consider Mantel-Haenszel or logistic regression as a sensitivity check.",
    `items <- ${rVector(context.itemIds)}`,
    `group_vec <- dat[[${group}]]`,
    `mg_fit <- multipleGroup(dat[items], model = 1, group = group_vec, itemtype = "${itemtype}", invariance = c("free_means", "free_var", "slopes", "intercepts"))`,
    "dif_results <- DIF(mg_fit, which.par = c(\"a1\", \"d\"), scheme = \"drop\", p.adjust = \"BH\")",
    "dif_results"
  );

  return {
    id: "mirt_dif_screening",
    title: "DIF screening with mirt",
    language: "r",
    packages: ["mirt"],
    code: lines.join("\n")
  };
}

function buildReliabilityTemplate(context, ordinal) {
  const lines = [
    "library(psych)",
    "",
    `items <- ${rVector(context.itemIds)}`,
    "# Interpret alpha and omega with item count, construct breadth, and score use in mind."
  ];

  if (context.expectedFactors > 1) {
    lines.push("# Compute alpha and omega per subscale rather than only across pooled multidimensional items.");
  }

  if (Array.isArray(context.reverseItems) && context.reverseItems.length > 0) {
    lines.push(`# Reverse-scored items from mapping: ${rVector(context.reverseItems)} — verify reverse coding is applied before modeling.`);
  }

  lines.push(
    "alpha(dat[items])",
    ordinal ? "omega(dat[items], poly = TRUE)" : "omega(dat[items])"
  );

  return {
    id: "psych_reliability",
    title: "Internal consistency checks",
    language: "r",
    packages: ["psych"],
    code: lines.join("\n")
  };
}

function factorModel(context) {
  const factorEntries = context.factorMap && typeof context.factorMap === "object"
    ? Object.entries(context.factorMap).filter(([, items]) => Array.isArray(items) && items.length > 0)
    : [];

  if (factorEntries.length > 0) {
    return factorEntries
      .map(([factorName, items], index) => `  ${sanitizeRIdentifier(factorName, index)} =~ ${items.join(" + ")}`)
      .join("\n");
  }

  const factorCount = Math.max(1, context.expectedFactors);
  const buckets = Array.from({ length: factorCount }, () => []);

  context.itemIds.forEach((itemId, index) => {
    const bucketIndex = Math.min(factorCount - 1, Math.floor(index * factorCount / context.itemIds.length));
    buckets[bucketIndex].push(itemId);
  });

  return buckets
    .map((items, index) => `  f${index + 1} =~ ${items.join(" + ")}`)
    .join("\n");
}

function sanitizeRIdentifier(name, index) {
  let cleaned = String(name ?? "")
    .trim()
    .replace(/[^A-Za-z0-9._\uAC00-\uD7A3]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");

  if (!cleaned) {
    return `f${index + 1}`;
  }
  if (/^(?:\d|\.\d)/.test(cleaned)) {
    cleaned = `f_${cleaned}`;
  }
  return cleaned;
}

function rString(value) {
  return JSON.stringify(String(value));
}

function rVector(values) {
  return `c(${values.map((value) => JSON.stringify(value)).join(", ")})`;
}

function positiveInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}
