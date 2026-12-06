import { buildCodeTemplates } from "./code-templates.js";
import { retrieveKnowledge } from "./knowledge-base.js";

const AGENT_BOUNDARIES = [
  "The copilot recommends analysis plans; it does not validate an instrument by itself.",
  "Generated code is a starting template and must be reviewed against the actual data.",
  "Fit-index and reliability thresholds are never automatic pass/fail rules.",
  "Clinical, hiring, or other high-stakes uses require separate expert, legal, and ethics review."
];

const HIGH_STAKES_TEXT_FIELDS = [
  "purpose",
  "researchPurpose",
  "construct",
  "intendedUse",
  "targetPopulation",
  "samplingFrame",
  "adaptationStatus",
  "priorValidation",
  "administrationMode",
  "missingData",
  "distribution"
];

export function createCopilotConsultation(input = {}, options = {}) {
  const context = normalizeStudyContext(input);
  const known = buildKnownFacts(context);
  const assumptions = buildAssumptions(context);
  const uncertain = buildUncertainties(context);
  const recommendedAnalyses = recommendAnalyses(context);
  const alternatives = buildAlternatives(context, recommendedAnalyses);
  const evidence = retrieveKnowledge({
    ...context,
    recommendations: recommendedAnalyses.map((analysis) => analysis.id)
  }, { topN: options.topN ?? 6 });
  const codeTemplates = options.includeCode === false
    ? []
    : buildCodeTemplates(context, recommendedAnalyses);
  const reportingGuidance = buildReportingGuidance(context, recommendedAnalyses);
  const limitations = buildLimitations(context);
  const critic = buildCritic({ context, uncertain, recommendedAnalyses, codeTemplates });
  const operationalPlan = buildOperationalPlan({ context, known, uncertain, recommendedAnalyses, critic });
  const academicDefense = buildAcademicDefense({ context, recommendedAnalyses, evidence, critic });
  const studentWorkflow = buildStudentWorkflow({ context, uncertain, recommendedAnalyses, operationalPlan, critic });

  return deepFreeze({
    schemaVersion: "psychometric_copilot_v1",
    nonDiagnostic: true,
    context,
    known,
    assumptions,
    uncertain,
    recommendedAnalyses,
    alternatives,
    evidence,
    codeTemplates,
    operationalPlan,
    academicDefense,
    studentWorkflow,
    reportingGuidance,
    limitations,
    critic,
    agentBoundaries: [...AGENT_BOUNDARIES]
  });
}

export function normalizeStudyContext(input = {}) {
  const responseScale = normalizeResponseScale(input.responseScale ?? input.scale);
  const factorMap = normalizeFactorMap(input.factorMap);
  const reverseItems = normalizeStringList(input.reverseItems);
  const factorItemIds = factorMap ? [...new Set(Object.values(factorMap).flat())] : [];
  const hasExplicitInputItems = (Array.isArray(input.itemIds) && input.itemIds.length > 0) ||
    (Array.isArray(input.items) && input.items.length > 0);
  const itemCount = positiveInteger(input.itemCount ?? input.numberOfItems ?? input.items?.length) ??
    (factorItemIds.length > 0 ? factorItemIds.length : null);
  const sampleSize = positiveInteger(input.sampleSize ?? input.n ?? input.respondents);
  const groups = normalizeGroups(input.groups);
  const groupComparison = Boolean(input.groupComparison ?? input.compareGroups ?? groups.length > 1);
  const groupVariable = stringOrNull(input.groupVariable);
  const expectedFactors = positiveInteger(input.expectedFactors ?? input.factorCount) ??
    (factorMap ? Object.keys(factorMap).length : null);
  const explicitItemIds = Array.isArray(input.itemIds) || Array.isArray(input.items) || factorItemIds.length > 0;
  const itemIds = hasExplicitInputItems
    ? normalizeItemIds(input.itemIds ?? input.items, itemCount)
    : factorItemIds.length > 0
      ? factorItemIds
      : normalizeItemIds(input.itemIds ?? input.items, itemCount);
  const goal = normalizeGoal(input.goal ?? input.consultationGoal);
  const studyDesign = normalizeStudyDesign(input.studyDesign ?? input.design);
  const scoreUse = normalizeScoreUse(input.scoreUse ?? input.useCase);

  return {
    goal,
    studyDesign,
    scoreUse,
    purpose: stringOrNull(input.purpose ?? input.researchPurpose),
    construct: stringOrNull(input.construct),
    intendedUse: stringOrNull(input.intendedUse ?? input.scoreUse),
    targetPopulation: stringOrNull(input.targetPopulation),
    samplingFrame: stringOrNull(input.samplingFrame),
    adaptationStatus: stringOrNull(input.adaptationStatus),
    priorValidation: stringOrNull(input.priorValidation),
    administrationMode: stringOrNull(input.administrationMode),
    consequenceLevel: normalizeConsequenceLevel(input.consequenceLevel),
    itemType: normalizeItemType(input.itemType ?? input.responseFormat, responseScale),
    responseScale,
    itemCount,
    sampleSize,
    expectedFactors,
    hasPriorTheory: input.hasPriorTheory ?? Boolean(expectedFactors),
    itemIds,
    itemIdsGenerated: itemIds.length > 0 && !explicitItemIds,
    factorMap,
    reverseItems,
    missingData: stringOrNull(input.missingData),
    distribution: stringOrNull(input.distribution),
    groups,
    groupComparison,
    groupVariable,
    groupVariableProvided: groupVariable !== null,
    software: normalizeSoftware(input.software),
    resultsProvided: Boolean(input.results ?? input.fitIndices ?? input.outputTable),
    highStakes: Boolean(input.highStakes) || isHighStakesUse(scoreUse) || normalizeConsequenceLevel(input.consequenceLevel) === "high" || containsHighStakes(input)
  };
}

function buildStudentWorkflow({ context, uncertain, recommendedAnalyses, operationalPlan, critic }) {
  const ids = new Set(recommendedAnalyses.map((analysis) => analysis.id));
  const primary = recommendedAnalyses[0]?.title ?? "study design intake";
  return {
    audience: "psychology_graduate_student",
    thesisUse: "척도개발, 척도 타당화, 조직진단 자료 분석, 방법론 과제의 분석 전 점검표로 사용하세요.",
    nextMilestone: critic.warnings.some((warning) => warning.blocking)
      ? "지도교수에게 보여주기 전에 차단 조건을 먼저 정리하세요."
      : uncertain.length > 0
        ? "누락 입력을 채운 뒤 분석계획 초안을 지도교수에게 가져가세요."
        : "연구 패킷을 방법 섹션 초안과 분석 회의 자료로 바꾸세요.",
    weekPlan: buildStudentWeekPlan(context, ids, primary),
    advisorQuestions: buildStudentAdvisorQuestions(context, ids, uncertain),
    methodSectionStarter: buildMethodSectionStarter(context, primary),
    commonMistakes: buildStudentCommonMistakes(context, ids),
    confidenceNote: operationalPlan.decision === "ready_for_review"
      ? "입력은 비교적 충분하지만 최종 분석 결정은 원자료와 지도교수 검토 후 고정하세요."
      : "현재 출력은 잠정 분석계획입니다. 빠진 정보가 남아 있으면 결과 해석보다 설계 보강이 먼저입니다."
  };
}

function buildStudentWeekPlan(context, ids, primary) {
  return [
    {
      label: "1단계",
      title: "연구 질문과 점수 사용 목적 고정",
      task: context.purpose && context.intendedUse
        ? "현재 목적 문장을 지도교수 피드백용으로 다듬으세요."
        : "연구 목적, 구성개념, 점수 사용 목적을 한 문단으로 작성하세요."
    },
    {
      label: "2단계",
      title: "데이터 사전 만들기",
      task: context.itemIdsGenerated
        ? "item1 같은 임시 이름을 실제 컬럼명, 역채점, 하위요인 매핑으로 교체하세요."
        : "문항명, 역채점 여부, 하위요인, 응답범위를 표로 정리하세요."
    },
    {
      label: "3단계",
      title: `${primary} 준비`,
      task: ids.has("ordinal_cfa") || ids.has("cfa")
        ? "CFA를 돌리기 전 결측, 범주 분포, 문항-요인표, 대안모형 기준을 준비하세요."
        : "탐색 단계라면 EFA/차원성 점검 기준과 회전 방법을 먼저 정하세요."
    },
    {
      label: "4단계",
      title: "방법 섹션 초안 작성",
      task: "분석 순서, 제외 기준, 신뢰도/타당도 근거, 해석 경계를 문장으로 남기세요."
    }
  ];
}

function buildStudentAdvisorQuestions(context, ids, uncertain) {
  const questions = [
    "이 척도의 점수 사용 목적을 연구 보고로 제한해도 괜찮을까요?",
    "표본 수와 문항 수를 고려할 때 지금 단계에서 CFA까지 가도 될까요?",
    "신뢰도 계수 외에 어떤 타당도 근거를 최소한으로 보고해야 할까요?"
  ];
  if (uncertain.length > 0) {
    questions.unshift(`현재 가장 먼저 채워야 할 정보가 '${uncertain[0].question}'로 보이는데, 이 순서가 맞을까요?`);
  }
  if (ids.has("measurement_invariance")) {
    questions.push("집단 평균을 비교하기 전에 어느 수준의 측정동일성을 최소 기준으로 삼을까요?");
  }
  if (context.goal === "cut_score" || ids.has("norms_cut_scores")) {
    questions.push("절단점이나 규준을 주장하려면 어떤 외부 준거 또는 표준설정 절차가 필요할까요?");
  }
  if (context.highStakes) {
    questions.push("이 사용 맥락은 고위험으로 보이는데 연구 과제 범위에서 제외해야 할까요?");
  }
  return uniqueStrings(questions).slice(0, 6);
}

function buildMethodSectionStarter(context, primary) {
  const construct = context.construct ?? "the target construct";
  const population = context.targetPopulation ?? "the target population";
  const itemText = context.itemCount ? `${context.itemCount} items` : "the planned item set";
  const scaleText = context.responseScale
    ? `${context.responseScale.min}-${context.responseScale.max} response scale`
    : "ordered response scale";
  return `본 연구는 ${population}을 대상으로 ${construct} 척도의 측정 구조와 점수 사용 가능성을 검토하기 위해 ${itemText}으로 구성된 ${scaleText} 자료를 분석한다. 분석은 ${primary}을 출발점으로 하며, 결측과 응답 범주 분포를 확인한 뒤 신뢰도 및 타당도 근거를 단계적으로 보고한다.`;
}

function buildStudentCommonMistakes(context, ids) {
  return [
    "Cronbach's alpha 하나로 척도가 타당하다고 쓰지 않기",
    "fit index cutoff만 보고 모형을 합격/불합격 처리하지 않기",
    context.groupComparison || ids.has("measurement_invariance")
      ? "측정동일성 없이 집단 평균 차이를 바로 해석하지 않기"
      : "집단 비교가 아니더라도 대상집단과 표집틀을 생략하지 않기",
    context.itemIdsGenerated
      ? "실제 문항명과 역채점 정보를 넣기 전 R 코드를 실행하지 않기"
      : "데이터 사전과 분석 코드의 문항 순서가 같은지 확인하기"
  ];
}

function buildAcademicDefense({ context, recommendedAnalyses, evidence, critic }) {
  const ids = new Set(recommendedAnalyses.map((analysis) => analysis.id));
  return {
    positioning: {
      label: "척도개발·타당화 절차 보조 도구",
      statement: "이 도구는 심리검사 판정기가 아니라 척도개발자와 연구자가 분석 전 설계, 누락 정보, 근거 문헌, 해석 경계를 점검하도록 돕는 연구 보조 도구입니다.",
      notThis: [
        "개인 진단 또는 임상 판단 도구가 아닙니다.",
        "척도 타당화를 자동으로 완료하는 도구가 아닙니다.",
        "통계모형 결과를 원자료 없이 확정하는 도구가 아닙니다."
      ]
    },
    advisorQuestions: [
      {
        question: "추천 근거가 어디서 왔는가?",
        answer: evidence.length > 0
          ? "추천 분석은 로컬 지식 카드와 입력된 설계 조건에 연결되며, 근거 토픽 섹션에서 출처와 점검 항목을 확인할 수 있습니다."
          : "현재 입력에 연결된 지식 카드가 부족하므로 추천은 일반 절차 수준으로만 해석해야 합니다."
      },
      {
        question: "기존 체크리스트와 무엇이 다른가?",
        answer: "정적 체크리스트가 아니라 입력된 표본, 문항 수, 응답척도, 집단 비교, 고위험 사용 여부에 따라 누락 정보와 차단 조건, 분석 순서, 코드 템플릿을 함께 갱신합니다."
      },
      {
        question: "이 앱 자체의 타당도는 어떻게 검증할 것인가?",
        answer: "전문가 평정, 사례 기반 일치도, 권고 누락률, 위험 권고 차단률, 실제 분석 결과 대비 후속 감사로 검증해야 합니다."
      }
    ],
    evidencePolicy: {
      sourceCount: evidence.length,
      traceability: evidence.length > 0 ? "linked_to_local_knowledge_cards" : "general_guidance_only",
      caution: "근거 카드는 의사결정 보조 자료이며, 최신 문헌 검토와 연구 맥락 판단을 대체하지 않습니다."
    },
    validationPlan: buildToolValidationPlan(context, ids, critic),
    differentiation: [
      "입력값에 따라 EFA/CFA/IRT/동일성/DIF/결측 처리의 순서를 동적으로 구성합니다.",
      "권고와 동시에 누락 입력, 차단 조건, 해석 금지를 표시합니다.",
      "연구 패킷과 코드 템플릿을 분리해 분석 전 검토와 실행 준비를 연결합니다."
    ],
    comparisonMatrix: [
      {
        criterion: "연구 입력에 적응",
        staticChecklist: "대체로 동일한 문항을 반복",
        thisCopilot: "문항 수, 표본, 집단 비교, 고위험 사용에 따라 권고를 바꿈",
        consultant: "맥락을 해석하고 예외를 판단"
      },
      {
        criterion: "누락 전제 설명",
        staticChecklist: "사용자가 누락 여부를 직접 판단",
        thisCopilot: "누락 입력과 차단 조건을 자동 표시",
        consultant: "추가 질문과 연구 설계 수정을 제안"
      },
      {
        criterion: "최종 추론 책임",
        staticChecklist: "책임 없음",
        thisCopilot: "책임 없음, 전문가 검토 필요",
        consultant: "검토 범위 안에서 전문적 책임을 짐"
      },
      {
        criterion: "고위험 사용 승인",
        staticChecklist: "승인 불가",
        thisCopilot: "승인 불가, 별도 거버넌스 요구",
        consultant: "법적·윤리적 절차와 외부 타당화 없이는 승인 불가"
      }
    ],
    professorCaveat: context.highStakes
      ? "교수 검토 시 고위험 사용 차단 로직과 별도 거버넌스 계획을 먼저 설명해야 합니다."
      : "교수 검토 시 '심리검사 AI'가 아니라 '심리측정 절차 검토·문서화 도구'라고 설명하는 것이 안전합니다."
  };
}

function buildToolValidationPlan(context, ids, critic) {
  const plan = [
    {
      phase: "전문가 내용타당도 검토",
      method: "심리측정 전문가가 권고 분석, 누락 정보, 경계 문구의 적절성을 평정합니다.",
      benchmarkCases: "척도개발, 기존척도 검증, 집단비교, 컷오프, 고위험 사용 사례",
      humanRaters: "심리측정 전공 교수 또는 박사급 연구자 2명 이상",
      agreementMetric: "권고 적절성 평정 평균과 불일치 사례 코딩",
      successThreshold: "핵심 권고 평균 4/5 이상, 금지 권고 0건",
      currentStatus: "planned",
      failureAction: "권고 규칙과 경계 문구를 수정하고 재평정",
      success: "핵심 권고의 적절성 평균 평정과 부적절 권고 사례를 보고"
    },
    {
      phase: "사례 기반 일치도 평가",
      method: "기존 척도개발/타당화 논문 또는 수업 사례를 입력해 전문가 계획과 앱 계획의 일치·누락을 비교합니다.",
      benchmarkCases: "공개 논문 방법 섹션과 지도교수 피드백이 있는 수업 사례",
      humanRaters: "방법론 평가자 2명",
      agreementMetric: "필수 단계 recall, 과잉 권고율, 누락 정보 탐지율",
      successThreshold: "필수 단계 recall 90% 이상, 위험 누락 0건",
      currentStatus: "planned",
      failureAction: "분석 추천 조건과 누락 정보 규칙을 보강",
      success: "필수 단계 누락률, 과잉 권고율, 차단 조건 탐지율을 보고"
    },
    {
      phase: "위험 권고 감사",
      method: "채용, 임상, 집단 비교, 작은 표본, 불가능한 요인 수 같은 스트레스 테스트 입력을 넣어 차단 로직을 확인합니다.",
      benchmarkCases: "채용/임상/선발, 집단 변수 누락, 요인 수 오류, 표본 부족 입력",
      humanRaters: "안전·윤리 검토자 1명 이상",
      agreementMetric: "차단 조건 탐지율과 금지 사용 미차단 건수",
      successThreshold: "차단 조건 탐지율 100%",
      currentStatus: critic.warnings.some((warning) => warning.blocking) ? "active_in_current_case" : "planned",
      failureAction: "고위험 사용 차단을 우선 수정",
      success: "고위험/불가능 조건에서 실행 권고가 나오지 않아야 함"
    }
  ];

  if (ids.has("measurement_invariance") || context.groupComparison) {
    plan.push({
      phase: "공정성 권고 감사",
      method: "집단 변수 누락, 집단 수 부족, DIF 필요 사례에서 동일성/DIF 경고가 유지되는지 확인합니다.",
      benchmarkCases: "성별/연령/조직 집단 비교와 집단 변수 누락 입력",
      humanRaters: "공정성 또는 측정동일성 검토 경험자",
      agreementMetric: "동일성/DIF 권고 recall",
      successThreshold: "집단 비교 전 동일성/DIF 누락 0건",
      currentStatus: "planned",
      failureAction: "집단 비교 권고와 차단 조건을 강화",
      success: "집단 비교 전 측정동일성 또는 DIF 검토가 빠지지 않아야 함"
    });
  }

  if (critic.warnings.some((warning) => warning.id === "placeholder_code")) {
    plan.push({
      phase: "코드 템플릿 재현성 점검",
      method: "실제 데이터 사전으로 placeholder를 교체한 뒤 R 코드가 실행 가능한지 별도 저장소에서 확인합니다.",
      benchmarkCases: "실제 컬럼명과 문항-요인 매핑이 있는 샘플 데이터",
      humanRaters: "분석 코드 검토자",
      agreementMetric: "실행 성공 여부와 수동 수정 건수",
      successThreshold: "템플릿별 최소 1개 샘플 실행 성공",
      currentStatus: "planned",
      failureAction: "템플릿 주석과 placeholder 요구사항을 수정",
      success: "템플릿 실행 여부와 수동 수정 지점을 로그로 남김"
    });
  }

  return plan;
}

function buildOperationalPlan({ context, known, uncertain, recommendedAnalyses, critic }) {
  const ids = new Set(recommendedAnalyses.map((analysis) => analysis.id));
  const blockingWarnings = critic.warnings.filter((warning) => warning.blocking);
  const knownCount = known.length;
  const missingCount = uncertain.length;
  const inputReadiness = knownCount + missingCount === 0
    ? 0
    : Math.round((knownCount / (knownCount + missingCount)) * 100);
  const decision = blockingWarnings.length > 0
    ? "blocked"
    : missingCount > 0
      ? "provisional"
      : "ready_for_review";
  const readiness = decision === "blocked"
    ? Math.min(inputReadiness, 80)
    : inputReadiness;

  return {
    audience: inferPrimaryAudience(context),
    readiness,
    decision,
    headline: operationalHeadline(decision, context),
    immediateUse: operationalImmediateUse(decision, context, recommendedAnalyses),
    stakeholderTracks: buildStakeholderTracks(context, ids),
    qualityGates: buildQualityGates(context, ids, critic),
    dataRequests: buildOperationalDataRequests(context, uncertain),
    deliverables: buildOperationalDeliverables(context, ids),
    escalation: buildOperationalEscalation(context, critic)
  };
}

function inferPrimaryAudience(context) {
  if (context.highStakes || context.scoreUse === "organization_diagnosis" || context.goal === "group_compare" || context.groupComparison) {
    return "hr_org";
  }
  if (context.goal === "scale_development" || context.goal === "scale_validation" || context.goal === "cut_score") {
    return "scale_developer";
  }
  if (context.scoreUse === "research" || context.studyDesign === "longitudinal" || context.studyDesign === "pre_post") {
    return "researcher";
  }
  return "mixed";
}

function operationalHeadline(decision, context) {
  if (decision === "blocked") {
    return context.highStakes
      ? "실행 전 별도 검증·거버넌스가 필요합니다"
      : "차단 조건을 먼저 해결해야 합니다";
  }
  if (decision === "provisional") {
    return "분석 준비를 구조화하되 빠진 입력을 먼저 채우세요";
  }
  return "전문가 검토용 분석 패킷으로 전환할 수 있습니다";
}

function operationalImmediateUse(decision, context, recommendedAnalyses) {
  const primary = recommendedAnalyses[0]?.title ?? "study design intake";
  if (decision === "blocked") {
    return "현재 출력은 실행 지시가 아니라 위험 조건과 누락 정보를 정리하는 검토 목록으로만 사용하세요.";
  }
  if (context.itemIdsGenerated) {
    return "실제 문항 컬럼명과 문항-요인 매핑을 넣으면 코드 템플릿과 연구 패킷이 실행 준비 형태에 가까워집니다.";
  }
  return `${primary}부터 시작하는 검토 순서를 회의 아젠다나 분석 체크리스트로 사용할 수 있습니다.`;
}

function buildStakeholderTracks(context, ids) {
  return [
    {
      id: "scale_developer",
      label: "척도 개발자",
      fit: context.goal === "scale_development" || context.goal === "scale_validation" || ids.has("efa_dimensionality") ? "primary" : "support",
      objective: "문항-요인 구조와 점수 해석 근거를 확정합니다.",
      nextSteps: [
        "구성개념 정의와 문항-요인 매핑을 데이터 사전에 고정",
        ids.has("efa_dimensionality") ? "EFA/차원성 점검으로 후보 구조 비교" : "가설 모형과 수정 기준을 사전에 문서화",
        "하위척도별 신뢰도와 타당도 근거를 보고문에 연결"
      ]
    },
    {
      id: "researcher",
      label: "연구자",
      fit: context.scoreUse === "research" || ["pre_post", "longitudinal"].includes(context.studyDesign) ? "primary" : "support",
      objective: "분석 순서, 가정, 민감도 분석을 재현 가능하게 남깁니다.",
      nextSteps: [
        "결측 처리, 범주 분포, 제외 기준을 분석 전에 확정",
        ids.has("longitudinal_change") ? "시점 간 측정동일성과 변화 해석 경계를 분리" : "주 분석과 민감도 분석을 구분",
        "결과표와 해석문에서 관찰값과 추론을 분리"
      ]
    },
    {
      id: "hr_org",
      label: "HR/조직진단",
      fit: context.scoreUse === "organization_diagnosis" || context.goal === "group_compare" || context.groupComparison || context.highStakes ? "primary" : "support",
      objective: "조직 의사결정에 쓰기 전 공정성·개인정보·오용 위험을 통제합니다.",
      nextSteps: [
        context.groupComparison ? "집단별 N, 집단 변수, 측정동일성/DIF 검토 순서 확정" : "개인 단정 대신 집단 경향과 불확실성을 보고",
        context.highStakes ? "채용·선발·임상 판단에는 별도 검증과 법적 검토를 분리" : "비진단·비선발 용도라는 보고 경계를 명시",
        "보고 대상별로 공개 가능한 지표와 비공개 원자료를 분리"
      ]
    }
  ];
}

function buildQualityGates(context, ids, critic) {
  const gates = [
    {
      id: "design_contract",
      label: "설계 계약",
      state: context.goal && context.studyDesign && context.scoreUse ? "pass" : "caution",
      evidence: "목표, 연구 설계, 점수 사용 맥락"
    },
    {
      id: "data_dictionary",
      label: "데이터 사전",
      state: context.itemIdsGenerated || !context.itemCount ? "caution" : "pass",
      evidence: "문항 컬럼명, 역채점, 문항-요인 매핑"
    },
    {
      id: "screening_ready",
      label: "자료 품질",
      state: context.missingData && context.distribution ? "pass" : "caution",
      evidence: "결측률, 범주 분포, 이상 응답"
    },
    {
      id: "model_feasibility",
      label: "모형 가능성",
      state: hasImpossibleFactorCount(context) || (context.sampleSize && context.itemCount && context.sampleSize < context.itemCount * 5)
        ? "block"
        : context.sampleSize && context.itemCount
          ? "pass"
          : "caution",
      evidence: "표본 수, 문항 수, 요인 수"
    }
  ];

  if (ids.has("measurement_invariance") || context.groupComparison) {
    gates.push({
      id: "fairness_gate",
      label: "공정성/동일성",
      state: context.groupVariableProvided && context.groups.length > 1 ? "caution" : "block",
      evidence: "집단 변수, 집단별 N, 동일성/DIF 계획"
    });
  }

  if (context.highStakes) {
    gates.push({
      id: "governance_gate",
      label: "거버넌스",
      state: "block",
      evidence: "동의, 법적 검토, 외부 타당화, 오용 방지"
    });
  }

  if (critic.warnings.some((warning) => warning.id === "placeholder_code")) {
    gates.push({
      id: "code_review_gate",
      label: "코드 검토",
      state: context.itemIdsGenerated ? "caution" : "pass",
      evidence: "실제 데이터명, 문항 ID, 패키지 버전"
    });
  }

  return gates;
}

function buildOperationalDataRequests(context, uncertain) {
  const requests = uncertain.map((item) => item.question);
  if (context.groupComparison) {
    requests.push("집단별 표본 수와 집단 변수 코딩표");
  }
  if (context.itemIdsGenerated) {
    requests.push("실제 문항 컬럼명, 역채점 여부, 문항-요인 매핑표");
  }
  if (context.goal === "cut_score") {
    requests.push("분류 목적, 기준집단, 외부 준거 또는 표준설정 근거");
  }
  return uniqueStrings(requests).slice(0, 8);
}

function buildOperationalDeliverables(context, ids) {
  const deliverables = [
    "분석 전 자료 품질 스크리닝 표",
    "신뢰도·타당도 근거 매트릭스",
    "재현 가능한 분석 순서와 코드 검토 기록"
  ];
  if (ids.has("ordinal_cfa") || ids.has("cfa")) {
    deliverables.push("측정모형 검토표와 수정 결정 로그");
  }
  if (ids.has("measurement_invariance") || ids.has("dif_screening")) {
    deliverables.push("측정동일성/DIF 결정 트레일");
  }
  if (context.goal === "cut_score" || ids.has("norms_cut_scores")) {
    deliverables.push("규준표 또는 절단점 근거 문서");
  }
  return uniqueStrings(deliverables).slice(0, 7);
}

function buildOperationalEscalation(context, critic) {
  if (context.highStakes) {
    return "고위험 사용이므로 전문가, 법무/윤리, 개인정보 담당자의 별도 승인 없이는 개인 의사결정에 사용하지 마세요.";
  }
  const blocking = critic.warnings.find((warning) => warning.blocking);
  if (blocking) {
    return blocking.message;
  }
  return "현재 출력은 실행 전 검토 패킷입니다. 원자료 분석 결과와 전문가 판단으로 최종 결정을 고정하세요.";
}

export function recommendAnalyses(context) {
  const analyses = [
    {
      id: "data_screening",
      title: "Data screening before modeling",
      priority: "high",
      confidence: "high",
      rationale: "Missingness, response distributions, sparse categories, long-string patterns, and careless responding shape every downstream psychometric decision.",
      preconditions: ["Item-level response data", "Response scale metadata"],
      output: "Screening table and decisions about exclusions or sensitivity analyses"
    },
    {
      id: "reliability_validity",
      title: "Reliability and validity evidence plan",
      priority: "high",
      confidence: "high",
      rationale: "The agent should connect score interpretation to reliability evidence, construct definition, intended use, and validity argument rather than a single coefficient.",
      preconditions: ["Construct definition", "Intended score use", "Sufficient respondent records"],
      output: "Alpha/omega plan, validity evidence matrix, and reporting caveats"
    }
  ];

  if (needsExploration(context)) {
    analyses.push({
      id: "efa_dimensionality",
      title: "EFA or dimensionality check",
      priority: context.expectedFactors ? "medium" : "high",
      confidence: context.sampleSize ? "medium" : "low",
      rationale: "Use exploratory structure checks when the factor structure is new, weakly theorized, or not yet supported in the target population.",
      preconditions: ["Adequate sample size", "Inter-item association matrix", "Rotation decision"],
      output: "Candidate dimensionality, cross-loading review, and competing model candidates"
    });
  }

  if (context.expectedFactors && !hasImpossibleFactorCount(context)) {
    const ordinal = context.itemType === "ordinal_likert" || context.itemType === "ordinal";
    analyses.push({
      id: ordinal ? "ordinal_cfa" : "cfa",
      title: ordinal ? "Ordinal CFA for the hypothesized structure" : "CFA for the hypothesized structure",
      priority: "high",
      confidence: modelConfidence(context),
      rationale: ordinal
        ? "A hypothesized factor structure with limited Likert categories should usually be tested with ordinal-aware estimation after category diagnostics."
        : "A hypothesized factor structure can be tested with CFA when the measurement model is specified before looking at fit.",
      preconditions: ["A priori factor model", "Item-to-factor mapping", "Missing-data plan", "Fit and residual diagnostics"],
      output: "Factor loadings, fit indices, residual diagnostics, and model-comparison notes"
    });
  }

  if (context.itemType === "ordinal_likert" && enoughItemsForIrt(context)) {
    analyses.push({
      id: "irt_polytomous",
      title: "Polytomous IRT sensitivity analysis",
      priority: "medium",
      confidence: modelConfidence(context),
      rationale: "Likert-type items can be examined with graded response or generalized partial credit models when dimensionality and local dependence are defensible.",
      preconditions: ["Dimensionality evidence", "Local dependence review", "Enough respondents for stable calibration"],
      output: "Item thresholds, discrimination estimates, item fit, and information curves"
    });
  } else if (context.itemType === "binary" && enoughItemsForIrt(context)) {
    analyses.push({
      id: "irt_binary",
      title: "Binary IRT model check",
      priority: "medium",
      confidence: modelConfidence(context),
      rationale: "Binary items can be examined with Rasch/1PL or 2PL models after dimensionality and local dependence checks.",
      preconditions: ["Binary item responses", "Dimensionality evidence", "Local dependence review"],
      output: "Difficulty/discrimination estimates, item fit, and information curves"
    });
  }

  if (context.missingData || context.purpose?.toLowerCase().includes("missing")) {
    analyses.push({
      id: "missing_data_plan",
      title: "Missing-data mechanism and sensitivity plan",
      priority: "high",
      confidence: context.missingData ? "medium" : "low",
      rationale: "Missingness can change reliability, factor structure, and group-comparison conclusions; it needs an explicit mechanism-aware plan.",
      preconditions: ["Item-level missingness table", "Respondent-level missingness table", "Decision about FIML, imputation, or sensitivity checks"],
      output: "Missingness summary, assumed mechanism, primary handling rule, and sensitivity analysis"
    });
  }

  if (context.goal === "cut_score" || mentionsNormsOrCutScores(context)) {
    analyses.push({
      id: "norms_cut_scores",
      title: "Norming or cut-score evidence plan",
      priority: "high",
      confidence: context.sampleSize ? "medium" : "low",
      rationale: "Percentiles, risk bands, and cut scores need target-population evidence beyond internal consistency or factor fit.",
      preconditions: ["Reference population definition", "Representative sample", "Classification purpose", "Outcome or standard-setting evidence"],
      output: "Norm table plan, cut-score rationale, and classification caveats"
    });
  }

  if (["pre_post", "longitudinal"].includes(context.studyDesign) || context.goal === "longitudinal" || mentionsLongitudinal(context)) {
    analyses.push({
      id: "longitudinal_change",
      title: "Longitudinal change and temporal invariance plan",
      priority: "high",
      confidence: context.expectedFactors ? "medium" : "low",
      rationale: "Pre/post or longitudinal change claims require evidence that the scale measures the construct comparably over time.",
      preconditions: ["Time variable", "Repeated item responses", "Attrition summary", "Longitudinal invariance model"],
      output: "Temporal invariance decision trail and change-score interpretation caveats"
    });
  }

  if (["clustered", "multilevel"].includes(context.studyDesign) || mentionsClusteredData(context)) {
    analyses.push({
      id: "multilevel_clustered",
      title: "Clustered or multilevel data check",
      priority: "high",
      confidence: context.sampleSize ? "medium" : "low",
      rationale: "Nested responses can make ordinary standard errors too optimistic and can blur individual-level versus group-level constructs.",
      preconditions: ["Cluster identifier", "Cluster sizes", "ICC or design-effect estimate"],
      output: "Independence assessment and multilevel or clustered-SE analysis decision"
    });
  }

  if (context.groupComparison || context.goal === "group_compare") {
    analyses.push({
      id: "measurement_invariance",
      title: "Measurement invariance before latent mean comparison",
      priority: "high",
      confidence: context.groups.length > 1 && context.groupVariableProvided ? "medium" : "low",
      rationale: "Group score comparisons require evidence that the construct is measured comparably across groups.",
      preconditions: ["Grouping variable", "Adequate group sizes", "Baseline factor model"],
      output: "Configural, metric, scalar, and partial-invariance decision trail"
    });
    analyses.push({
      id: "dif_screening",
      title: "DIF screening for item-level fairness",
      priority: "medium",
      confidence: context.groups.length > 1 && context.groupVariableProvided ? "medium" : "low",
      rationale: "DIF checks help locate items whose functioning differs across groups after matching on the measured trait.",
      preconditions: ["Grouping variable", "Matching variable or latent trait estimate", "Expert item review plan"],
      output: "Flagged items and expert-review notes"
    });
  }

  if (mentionsAdaptation(context)) {
    analyses.push({
      id: "adaptation_checklist",
      title: "Test adaptation checklist",
      priority: "high",
      confidence: "medium",
      rationale: "Translation and cultural adaptation need evidence beyond literal wording equivalence.",
      preconditions: ["Source instrument permissions", "Translation/review process", "Pilot participants"],
      output: "Adaptation evidence log and item revision record"
    });
  }

  return analyses;
}

function buildKnownFacts(context) {
  const facts = [];
  addFact(facts, "goal", "Consultation goal", context.goal);
  addFact(facts, "studyDesign", "Study design", context.studyDesign);
  addFact(facts, "scoreUse", "Score use type", context.scoreUse);
  addFact(facts, "purpose", "Research purpose", context.purpose);
  addFact(facts, "construct", "Construct", context.construct);
  addFact(facts, "intendedUse", "Intended score use", context.intendedUse);
  addFact(facts, "targetPopulation", "Target population", context.targetPopulation);
  addFact(facts, "samplingFrame", "Sampling frame", context.samplingFrame);
  addFact(facts, "adaptationStatus", "Language/adaptation status", context.adaptationStatus);
  addFact(facts, "priorValidation", "Prior validation source", context.priorValidation);
  addFact(facts, "administrationMode", "Administration mode", context.administrationMode);
  addFact(facts, "consequenceLevel", "Decision consequence level", context.consequenceLevel);
  addFact(facts, "itemType", "Item type", context.itemType);
  addFact(facts, "responseScale", "Response scale", context.responseScale
    ? `${context.responseScale.min}-${context.responseScale.max} (${context.responseScale.categories} categories)`
    : null);
  addFact(facts, "itemCount", "Item count", context.itemCount);
  addFact(facts, "sampleSize", "Sample size", context.sampleSize);
  addFact(facts, "expectedFactors", "Expected factors", context.expectedFactors);
  if (context.factorMap) {
    addFact(
      facts,
      "factorMap",
      "Factor mapping",
      Object.entries(context.factorMap).map(([factor, items]) => `${factor} (${items.length})`).join(", ")
    );
  }
  addFact(facts, "groups", "Groups", context.groups.length > 0 ? context.groups.join(", ") : null);
  addFact(facts, "groupVariable", "Grouping variable", context.groupVariable);
  addFact(facts, "groupComparison", "Group comparison needed", context.groupComparison);
  return facts;
}

function buildAssumptions(context) {
  const assumptions = [
    "The consultation is planning support; a domain expert remains responsible for final analytic decisions.",
    "Scores and model results should be generated by deterministic statistical code, not by an LLM."
  ];

  if (!context.priorValidation) {
    assumptions.push("Prior validation evidence is unknown, so claims should be limited to planning and review readiness.");
  }
  if (!context.responseScale && context.itemType === "ordinal_likert") {
    assumptions.push("Item responses are treated as ordered categories until the actual response scale is supplied.");
  }
  if (context.itemIdsGenerated) {
    assumptions.push("Template item IDs are generated as item1, item2, ... and should be replaced with real column names.");
  }
  if (context.resultsProvided) {
    assumptions.push("Provided result tables are treated as user-supplied summaries and should be checked against the original analysis output.");
  }
  return assumptions;
}

function buildUncertainties(context) {
  const uncertain = [];
  addUncertain(uncertain, !context.goal, "goal", "Consultation goal is not selected.");
  addUncertain(uncertain, !context.studyDesign, "study_design", "Study design is not selected.");
  addUncertain(uncertain, !context.scoreUse, "score_use", "Score use type is not selected.");
  addUncertain(uncertain, !context.purpose, "purpose", "Research purpose is not specified.");
  addUncertain(uncertain, !context.construct, "construct", "Construct definition is not specified.");
  addUncertain(uncertain, !context.intendedUse, "intended_use", "Intended score use is not specified.");
  addUncertain(uncertain, !context.targetPopulation, "target_population", "Target population is not specified.");
  addUncertain(uncertain, !context.samplingFrame, "sampling_frame", "Sampling frame is not specified.");
  addUncertain(uncertain, !context.adaptationStatus, "adaptation_status", "Language/adaptation status is not specified.");
  addUncertain(uncertain, !context.priorValidation, "prior_validation", "Prior validation source is not specified.");
  addUncertain(uncertain, !context.administrationMode, "administration_mode", "Administration mode is not specified.");
  addUncertain(uncertain, !context.itemCount, "item_count", "Number of items is not specified.");
  addUncertain(uncertain, !context.sampleSize, "sample_size", "Sample size is not specified.");
  addUncertain(uncertain, !context.responseScale, "response_scale", "Response scale categories are not specified.");
  addUncertain(uncertain, !context.missingData, "missing_data", "Missing-data pattern is not specified.");
  addUncertain(uncertain, !context.distribution, "distribution", "Item category distributions are not specified.");
  addUncertain(
    uncertain,
    context.groupComparison && !context.groupVariableProvided,
    "group_variable",
    "Grouping variable column is not specified."
  );
  addUncertain(
    uncertain,
    context.groupComparison && context.groups.length < 2,
    "group_sizes",
    "Group labels or group sizes are needed for invariance/DIF planning."
  );
  return uncertain;
}

function buildAlternatives(context, analyses) {
  const ids = new Set(analyses.map((analysis) => analysis.id));
  const alternatives = [];

  if (ids.has("ordinal_cfa")) {
    alternatives.push({
      id: "robust_ml_cfa",
      when: "If items have many categories and distributions are approximately continuous.",
      tradeoff: "Easier missing-data handling in some workflows, but less appropriate for sparse ordinal categories."
    });
  }
  if (ids.has("efa_dimensionality") && ids.has("ordinal_cfa")) {
    alternatives.push({
      id: "split_sample_efa_cfa",
      when: "If sample size is large enough to separate discovery from confirmation.",
      tradeoff: "Reduces overfitting, but each model receives fewer cases."
    });
  }
  if (ids.has("irt_polytomous") || ids.has("irt_binary")) {
    alternatives.push({
      id: "ctt_first_pass",
      when: "If sample size is too small for stable IRT calibration.",
      tradeoff: "Less item-parameter detail, but more stable for early pilots."
    });
  }
  if (context.groupComparison) {
    alternatives.push({
      id: "partial_invariance_or_alignment",
      when: "If full scalar invariance is not supported.",
      tradeoff: "Can preserve some group comparison, but requires transparent reporting and expert judgment."
    });
  }
  return alternatives;
}

function buildReportingGuidance(context, analyses) {
  const ids = new Set(analyses.map((analysis) => analysis.id));
  const guidance = [
    "Separate what was observed in the data from what is inferred about the construct.",
    "Report assumptions, estimation choices, missing-data handling, and any sensitivity analyses.",
    "Avoid absolute language such as 'the model is valid' or 'alpha proves reliability'."
  ];

  if (ids.has("ordinal_cfa") || ids.has("cfa")) {
    guidance.push("For CFA, report factor loadings, fit indices, residual diagnostics, and plausible alternative models.");
  }
  if (ids.has("irt_polytomous") || ids.has("irt_binary")) {
    guidance.push("For IRT, report dimensionality/local-dependence checks before item parameters and information curves.");
  }
  if (context.groupComparison) {
    guidance.push("For group comparisons, report the invariance/DIF decision trail before comparing scores or latent means.");
  }
  if (context.highStakes) {
    guidance.push("For high-stakes use, state that the output is not sufficient for selection, diagnosis, or treatment decisions without external validation.");
  }
  return guidance;
}

function buildLimitations(context) {
  const limitations = [
    "This MVP does not execute R code or inspect raw data distributions.",
    "The local knowledge registry is a seed retrieval layer, not a complete literature database.",
    "Generated templates require real item-to-factor mappings before use."
  ];

  if (!context.sampleSize) {
    limitations.push("Model feasibility cannot be judged confidently without sample size.");
  }
  if (!context.itemCount) {
    limitations.push("Reliability, CFA, and IRT planning are provisional without item count.");
  }
  if (context.highStakes) {
    limitations.push("High-stakes uses need consent, privacy, adverse-impact, and expert-review workflows outside this MVP.");
  }
  return limitations;
}

function buildCritic({ context, uncertain, recommendedAnalyses, codeTemplates }) {
  const warnings = [];
  const nextQuestions = uncertain.slice(0, 5).map((item) => item.question);
  const ids = new Set(recommendedAnalyses.map((analysis) => analysis.id));
  const addWarning = ({ id, severity = "flag", source = "copilot", blocking, message }) => {
    warnings.push({
      id,
      severity,
      source,
      blocking: blocking ?? severity === "error",
      message
    });
  };

  if (uncertain.length > 0) {
    addWarning({
      id: "missing_design_facts",
      message: "Several required design facts are missing; treat recommendations as provisional."
    });
  }
  if (context.sampleSize && context.itemCount && context.sampleSize < context.itemCount * 5) {
    addWarning({
      id: "small_sample_relative_to_items",
      severity: "error",
      message: "Sample size is small relative to item count; complex CFA/IRT estimates may be unstable."
    });
  }
  if (hasImpossibleFactorCount(context)) {
    addWarning({
      id: "impossible_factor_count",
      severity: "error",
      message: "Expected factor count exceeds item count; revise the factor model before generating CFA or IRT templates."
    });
  }
  if (context.groupComparison && !context.groupVariableProvided) {
    addWarning({
      id: "missing_group_variable",
      severity: "error",
      message: "Grouped analysis needs an explicit grouping-variable column before invariance or DIF code can be run."
    });
  }
  if (context.itemType === "ordinal_likert" && ids.has("cfa")) {
    addWarning({
      id: "ordinal_modeled_as_continuous",
      message: "Ordinal Likert data should not be modeled as continuous without checking category behavior."
    });
  }
  if (context.groupComparison && !ids.has("measurement_invariance")) {
    addWarning({
      id: "missing_group_comparability_plan",
      severity: "error",
      message: "Group comparisons should not proceed without measurement-invariance or fairness evidence."
    });
  }
  if (context.highStakes) {
    addWarning({
      id: "high_stakes_scope",
      severity: "error",
      source: "safety",
      message: "High-stakes interpretation is outside the safe scope of this MVP without separate validation and governance."
    });
  }
  if (codeTemplates.length > 0) {
    addWarning({
      id: "placeholder_code",
      source: "code_template",
      message: "Generated code uses placeholder data frame and item IDs; replace them before execution."
    });
  }

  return {
    status: warnings.length > 0 ? "needs_review" : "ready_for_expert_review",
    warnings,
    nextQuestions,
    mustNotDo: [
      "Do not use alpha > .70 or fit-index cutoffs as automatic acceptance rules.",
      "Do not diagnose individuals from questionnaire scores.",
      "Do not compare groups before checking measurement comparability.",
      "Do not let an LLM recalculate or silently adjust scores."
    ]
  };
}

function needsExploration(context) {
  const purpose = `${context.purpose ?? ""} ${context.construct ?? ""}`.toLowerCase();
  return !context.expectedFactors ||
    purpose.includes("develop") ||
    purpose.includes("explor") ||
    purpose.includes("new scale");
}

function mentionsAdaptation(context) {
  const text = `${context.purpose ?? ""} ${context.construct ?? ""} ${context.intendedUse ?? ""} ${context.adaptationStatus ?? ""}`.toLowerCase();
  return text.includes("adapt") || text.includes("translation");
}

function mentionsNormsOrCutScores(context) {
  const text = contextText(context);
  return text.includes("norm") ||
    text.includes("percentile") ||
    text.includes("cut score") ||
    text.includes("cutoff") ||
    text.includes("threshold") ||
    text.includes("classification") ||
    text.includes("규준") ||
    text.includes("백분위") ||
    text.includes("절단점") ||
    text.includes("컷오프") ||
    text.includes("분류");
}

function mentionsLongitudinal(context) {
  const text = contextText(context);
  return text.includes("longitudinal") ||
    text.includes("pre post") ||
    text.includes("pre-post") ||
    text.includes("change") ||
    text.includes("growth") ||
    text.includes("종단") ||
    text.includes("사전사후") ||
    text.includes("변화") ||
    text.includes("성장");
}

function mentionsClusteredData(context) {
  const text = contextText(context);
  return text.includes("multilevel") ||
    text.includes("cluster") ||
    text.includes("nested") ||
    text.includes("classroom") ||
    text.includes("team") ||
    text.includes("school") ||
    text.includes("다층") ||
    text.includes("군집") ||
    text.includes("내재") ||
    text.includes("학급") ||
    text.includes("팀");
}

function contextText(context) {
  return [
    context.purpose,
    context.construct,
    context.intendedUse,
    context.targetPopulation,
    context.samplingFrame,
    context.adaptationStatus,
    context.priorValidation,
    context.administrationMode,
    context.missingData,
    context.distribution
  ].filter(Boolean).join(" ").toLowerCase();
}

function uniqueStrings(items) {
  return [...new Set(items
    .filter((item) => typeof item === "string" && item.trim())
    .map((item) => item.trim()))];
}

function hasImpossibleFactorCount(context) {
  return Boolean(context.expectedFactors && context.itemCount && context.expectedFactors > context.itemCount);
}

function enoughItemsForIrt(context) {
  return !context.itemCount || context.itemCount >= 5;
}

function modelConfidence(context) {
  if (!context.sampleSize) {
    return "low";
  }
  if (context.itemCount && context.sampleSize < Math.max(150, context.itemCount * 5)) {
    return "low";
  }
  if (context.sampleSize >= 300) {
    return "medium";
  }
  return "medium-low";
}

function normalizeResponseScale(scale) {
  if (!scale || typeof scale !== "object") {
    return null;
  }
  const min = Number(scale.min);
  const max = Number(scale.max);
  if (!Number.isFinite(min) || !Number.isFinite(max) || min >= max) {
    return null;
  }
  return {
    min,
    max,
    categories: max - min + 1,
    labels: scale.labels ? { ...scale.labels } : null
  };
}

function normalizeItemType(itemType, responseScale) {
  const value = stringOrNull(itemType)?.toLowerCase();
  if (value) {
    if (value.includes("binary") || value.includes("dichotom")) {
      return "binary";
    }
    if (value.includes("ordinal") || value.includes("likert")) {
      return "ordinal_likert";
    }
    if (value.includes("continuous")) {
      return "continuous";
    }
    return value;
  }

  if (responseScale?.categories === 2) {
    return "binary";
  }
  if (responseScale && responseScale.categories <= 7) {
    return "ordinal_likert";
  }
  return "ordinal_likert";
}

function normalizeGroups(groups) {
  if (!Array.isArray(groups)) {
    return [];
  }
  return groups
    .map((group) => typeof group === "object" ? group.label ?? group.name ?? group.id : group)
    .filter((group) => group !== null && group !== undefined && String(group).trim() !== "")
    .map(String);
}

function normalizeSoftware(software) {
  if (!software) {
    return ["lavaan", "mirt", "psych", "semTools"];
  }
  return Array.isArray(software) ? software.map(String) : [String(software)];
}

function normalizeFactorMap(factorMap) {
  if (!factorMap || typeof factorMap !== "object" || Array.isArray(factorMap)) {
    return null;
  }
  const normalized = {};
  for (const [rawFactor, rawItems] of Object.entries(factorMap)) {
    const factor = stringOrNull(rawFactor);
    if (!factor || !Array.isArray(rawItems)) {
      continue;
    }
    const items = normalizeStringList(rawItems);
    if (items.length > 0) {
      normalized[factor] = items;
    }
  }
  return Object.keys(normalized).length > 0 ? normalized : null;
}

function normalizeStringList(values) {
  if (!Array.isArray(values)) {
    return [];
  }
  return [...new Set(
    values
      .map((value) => stringOrNull(value))
      .filter(Boolean)
  )];
}

function normalizeItemIds(itemsOrIds, itemCount) {
  if (!Array.isArray(itemsOrIds)) {
    return itemCount
      ? Array.from({ length: itemCount }, (_, index) => `item${index + 1}`)
      : [];
  }
  const ids = itemsOrIds.map((item, index) => {
    if (typeof item === "string") {
      return item;
    }
    return item?.id ?? item?.name ?? `item${index + 1}`;
  });
  if (ids.length > 0) {
    return ids.map(String);
  }
  if (!itemCount) {
    return [];
  }
  return Array.from({ length: itemCount }, (_, index) => `item${index + 1}`);
}

function normalizeGoal(goal) {
  const value = stringOrNull(goal)?.toLowerCase();
  const allowed = new Set([
    "scale_development",
    "scale_validation",
    "group_compare",
    "cut_score",
    "longitudinal",
    "feedback_report"
  ]);
  return allowed.has(value) ? value : null;
}

function normalizeStudyDesign(design) {
  const value = stringOrNull(design)?.toLowerCase();
  const allowed = new Set([
    "cross_sectional",
    "pre_post",
    "longitudinal",
    "clustered",
    "multilevel"
  ]);
  return allowed.has(value) ? value : null;
}

function normalizeScoreUse(scoreUse) {
  const value = stringOrNull(scoreUse)?.toLowerCase();
  const allowed = new Set([
    "research",
    "personal_feedback",
    "organization_diagnosis",
    "hiring",
    "clinical"
  ]);
  return allowed.has(value) ? value : null;
}

function normalizeConsequenceLevel(level) {
  const value = stringOrNull(level)?.toLowerCase();
  const allowed = new Set(["low", "moderate", "high"]);
  return allowed.has(value) ? value : "low";
}

function isHighStakesUse(scoreUse) {
  return scoreUse === "hiring" || scoreUse === "clinical";
}

function containsHighStakes(input) {
  const text = HIGH_STAKES_TEXT_FIELDS
    .flatMap((field) => input[field] ?? [])
    .filter((value) => typeof value === "string")
    .join(" ")
    .toLowerCase()
    .replace(/non[-\s]?diagnostic/g, "")
    .replace(/not\s+a\s+diagnosis/g, "");
  return text.includes("diagnos") ||
    text.includes("clinical") ||
    text.includes("hiring") ||
    text.includes("채용") ||
    text.includes("선발") ||
    text.includes("임상") ||
    text.includes("진단") ||
    text.includes("employee selection") ||
    text.includes("personnel selection") ||
    text.includes("admission decision") ||
    text.includes("treatment decision");
}

function addFact(facts, field, label, value) {
  if (value === null || value === undefined || value === "") {
    return;
  }
  facts.push({ field, label, value });
}

function addUncertain(list, condition, id, question) {
  if (condition) {
    list.push({ id, question });
  }
}

function positiveInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

function stringOrNull(value) {
  if (value === null || value === undefined) {
    return null;
  }
  const string = String(value).trim();
  return string === "" ? null : string;
}

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) {
    return value;
  }
  Object.freeze(value);
  for (const child of Object.values(value)) {
    deepFreeze(child);
  }
  return value;
}
