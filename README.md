# Psychometrician Copilot

**English** | [한국어](./README.ko.md)

A deterministic psychometric study-design copilot, R template generator, and browser-only cohort screener for psychometricians and psychology researchers.

Given study-design inputs, the app produces a structured analysis plan covering EFA, CFA, IRT, DIF, measurement invariance, reliability, and validity evidence before any modeling runs. It also includes a deterministic demo-scale scorer and a client-side dataset uploader so an LLM never invents or recalculates scores.

> Note: The web UI is currently written in Korean for psychology graduate students and researchers, while engine contracts, core psychometric recommendations, knowledge cards, and generated R code templates are in English.

## Live Demo

Deployed via GitHub Pages:

```text
https://cloudvelvet.github.io/psychometrician-copilot/
```

## What It Shows

- **Study-design psychometric consultation** tailored to explicit research context
- **Intake Coach**: live checks on the current study design and guidance on the next input to fill
- **Briefing Console**: executive briefing, Now/Next/Watch decision board, analysis pipeline, and task queue in one view
- **Study Packet Builder**: deterministic research packet containing the design summary, variable manifest, provisional item-factor mapping table, analysis sequence, missing inputs, reporting checklist, R code templates, and next-step prompts
- **Analysis roadmap** for EFA, CFA (ordinal/continuous), IRT (polytomous/binary), DIF, and measurement invariance
- **Missing-fact & critic warnings** (including high-stakes blocking gates)
- **R code templates** for `lavaan`, `semTools` (`measEq.syntax` / `compareFit`), `mirt` (including `multipleGroup` / `DIF`), and `psych`
- **Demo scale scoring** and subscale score reports with response-quality checks
- **Browser-only cohort dataset screening** for CSV, TSV, TXT, and XLSX (first sheet) uploads
- **Interactive column mapping** for item inclusion, reverse scoring, factor assignment, and grouping variables
- **Cohort summary**: missing rate, out-of-range and non-numeric cell counts, respondent-level subscale/group means or complete-case sums, and Cronbach's alpha
- **Dataset Readiness Agent**: cleanup readiness (`Ready`, `Needs cleanup`, `Not ready`), blocking conditions, next 3 steps, and method-readiness hints
- **Response validity warnings**: missingness, long-string runs, low variance, attention checks, and consistency pairs

## Why This Exists

General-purpose LLMs often answer psychometric questions with mechanical cutoff rules:

- `"alpha > .70 means good reliability"`
- `"CFI > .90 means good model fit"`
- `"Just run CFA on 5-point Likert items"`

Instead of jumping straight to thresholds, this app surfaces prerequisite design and data conditions first:

- Research purpose and construct definition
- Item count and response scale categories
- Sample size relative to items and groups
- Hypothesized factor structure
- Missingness and category distributions
- Group-comparison / fairness requirements (invariance & DIF)
- Intended score use and non-diagnostic boundaries

## How To Teach It

This project does not fine-tune a model. Instead, domain expertise is stored as small, auditable knowledge cards and retrieved deterministically from the study context and recommended analyses.

Knowledge sources live in:

```text
psychometrics_kb/
knowledge/topics.js
knowledge/standards-2014.js
```

The preferred workflow is adding topic-organized Markdown notes under `psychometrics_kb/`, which compile into browser-readable cards during the build step.

Each card follows this structure:

```js
{
  id: "missing_data",
  title: "Missing data needs a stated handling plan",
  relatedAnalyses: ["data_screening", "ordinal_cfa"],
  keywords: ["missing", "결측", "fiml"],
  summary: "Short expert summary",
  checks: ["Checklist items surfaced in the report"],
  useWhen: ["Conditions under which this card should be retrieved"]
}
```

Verify changes after editing knowledge cards or source modules:

```powershell
npm run kb:build
npm test
npm run build
```

Push to `main` to publish updates to GitHub Pages.

- **AERA, APA, & NCME (2014) *Standards***: chapter-level principles are summarized into original short knowledge cards with explicit citations rather than reproducing source text.
- **Kim, S.-Y. (2016) *Fundamentals and Extensions of Structural Equation Modeling***: SEM consultation notes are authored as structured topic summaries with chapter-aligned citations.

## Screens

### Consultation

Enter study-design parameters to inspect the recommended analysis sequence, supporting knowledge cards, R code templates, and critic warnings. The **Intake Coach** monitors item column names, missingness notes, category distributions, grouping variables, and high-stakes flags as you type.

The **Study Packet Builder** assembles a single deterministic planning packet directly in the browser without API calls. When real column names are not supplied, placeholders (`item1`, `item2`, ...) are generated as templates to be replaced with your actual survey codebook before running R scripts.

### Demo Scale Scoring

Respond to included prototype scales to inspect subscale scores, overall averages, and response-validity diagnostics.

### Data Upload

Reads CSV, TSV, TXT, and the first worksheet of `.xlsx` files entirely inside the browser—no raw data leaves your machine.

Select item columns, reverse-scoring flags, factor labels, and an optional grouping variable, then generate a cohort summary covering:

- Respondent count and selected item count
- Missingness rate plus out-of-range and non-numeric cell counts
- Overall and subscale Cronbach's alpha (complete rows per target item set)
- Respondent-level subscale/group means (or complete-case sum means)
- Top items by missing count
- Dataset readiness status (`Ready`, `Needs cleanup`, `Not ready`), next 3 actions, and method-readiness hints for CFA/IRT/DIF/group comparisons

For legacy `.xls` workbooks, password-protected spreadsheets, or complex formulas/formatting, export to CSV before uploading.

## Local Preview

```powershell
npm run web
```

Open in your browser:

```text
http://localhost:4173
```

## Deploy

This repository includes GitHub Actions workflows for PR CI (`ci.yml`) and GitHub Pages deployment (`pages.yml`).

1. Open repository **Settings -> Pages**
2. Set **Source** to **GitHub Actions**
3. Confirm the **Deploy GitHub Pages** workflow runs in the **Actions** tab

Manual static build:

```powershell
npm run build
```

Build output is written to `public/`.

## Architecture & Contracts

Engine contracts and DTO boundaries are documented in [docs/contracts.md](./docs/contracts.md).

## Important Boundary

**This app is not a diagnostic instrument.**

Included scale items are prototypes for demonstration only. Any real research, counseling, clinical, hiring, or assessment deployment requires validated/licensed instruments, target-population reliability and validity evidence, privacy safeguards, and domain-expert review.

The Study Packet Builder creates planning artifacts—it does not execute R code or verify CFA/IRT/DIF model results. Researchers must finalize item-factor mappings, reverse coding, and exclusion rules against their actual data dictionary.

## Tech

- Static HTML, CSS, and ES-module JavaScript
- No backend or database
- Zero third-party runtime dependencies
- Node 22 CI (`node --test` + syntax check across all JS/MJS sources)
- GitHub Pages ready
