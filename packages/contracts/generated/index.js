// Generated from contracts.schema.json by `pnpm contracts:generate`. Do not edit.
import { Ajv2020 } from 'ajv/dist/2020.js';
import schema from '../schema/contracts.schema.json' with { type: 'json' };

const ajv = new Ajv2020({
  allErrors: true,
  allowUnionTypes: true,
  discriminator: true,
  keywords: ['tsType', 'x-enum-varnames'],
});
ajv.addSchema(schema, 'contracts');

export class ContractError extends Error {
  name = 'ContractError';
}

/** Names each field at fault, never its value: a refused trial spec must not print its token. */
function describe({ instancePath, message, params }) {
  const field = params.additionalProperty ?? params.missingProperty ?? params.tag;
  return `${instancePath}${field ? `/${field}` : ''}: ${message}`;
}

function definition(name) {
  // Compiled when first used: no caller needs them all.
  let compiled;
  const validate = () => (compiled ??= ajv.compile({ $ref: `contracts#/$defs/${name}` }));
  const is = (value) => validate()(value);
  const parse = (value) => {
    if (is(value)) return value;
    throw new ContractError(`Not a valid ${name}. ${validate().errors.map(describe).join('; ')}`);
  };
  return [is, parse];
}

export const ExitCode = Object.freeze({ finished: 0, budget_reached: 10, harness_error: 20, cancelled: 143 });
export const [isWorkspacePath, parseWorkspacePath] = definition('WorkspacePath');
export const [isTrialSpec, parseTrialSpec] = definition('TrialSpec');
export const [isStartingFile, parseStartingFile] = definition('StartingFile');
export const [isSettings, parseSettings] = definition('Settings');
export const [isTraceEvent, parseTraceEvent] = definition('TraceEvent');
export const [isTime, parseTime] = definition('Time');
export const [isSkill, parseSkill] = definition('Skill');
export const [isSessionStarted, parseSessionStarted] = definition('SessionStarted');
export const [isSessionEnded, parseSessionEnded] = definition('SessionEnded');
export const [isMessageEvent, parseMessageEvent] = definition('MessageEvent');
export const [isModelCall, parseModelCall] = definition('ModelCall');
export const [isToolCall, parseToolCall] = definition('ToolCall');
export const [isToolResult, parseToolResult] = definition('ToolResult');
export const [isMemoryLoaded, parseMemoryLoaded] = definition('MemoryLoaded');
export const [isMemoryWritten, parseMemoryWritten] = definition('MemoryWritten');
export const [isSkillOffered, parseSkillOffered] = definition('SkillOffered');
export const [isSkillUsed, parseSkillUsed] = definition('SkillUsed');
export const [isLimitReached, parseLimitReached] = definition('LimitReached');
export const [isErrorEvent, parseErrorEvent] = definition('ErrorEvent');
export const [isExitCode, parseExitCode] = definition('ExitCode');
export const [isCheck, parseCheck] = definition('Check');
export const [isFileExists, parseFileExists] = definition('FileExists');
export const [isFileContentEquals, parseFileContentEquals] = definition('FileContentEquals');
export const [isFileContentContains, parseFileContentContains] = definition('FileContentContains');
export const [isFinalAnswerEquals, parseFinalAnswerEquals] = definition('FinalAnswerEquals');
export const [isFinalAnswerContains, parseFinalAnswerContains] = definition('FinalAnswerContains');
export const [isFinalAnswerMatches, parseFinalAnswerMatches] = definition('FinalAnswerMatches');
export const [isGradeRequest, parseGradeRequest] = definition('GradeRequest');
export const [isOutputFile, parseOutputFile] = definition('OutputFile');
export const [isAggregateRequest, parseAggregateRequest] = definition('AggregateRequest');
export const [isAssessmentResult, parseAssessmentResult] = definition('AssessmentResult');
export const [isGradeResult, parseGradeResult] = definition('GradeResult');
export const [isCheckResult, parseCheckResult] = definition('CheckResult');
export const [isComparisonRequest, parseComparisonRequest] = definition('ComparisonRequest');
export const [isPlannedComparison, parsePlannedComparison] = definition('PlannedComparison');
export const [isTaskGroup, parseTaskGroup] = definition('TaskGroup');
export const [isComparedTask, parseComparedTask] = definition('ComparedTask');
export const [isConfigTrials, parseConfigTrials] = definition('ConfigTrials');
export const [isComparedTrial, parseComparedTrial] = definition('ComparedTrial');
export const [isComparisonResult, parseComparisonResult] = definition('ComparisonResult');
export const [isComparisonOutcome, parseComparisonOutcome] = definition('ComparisonOutcome');
export const [isGroupOutcome, parseGroupOutcome] = definition('GroupOutcome');
export const [isStoppingRule, parseStoppingRule] = definition('StoppingRule');
export const [isTooFewMainTasks, parseTooFewMainTasks] = definition('TooFewMainTasks');
export const [isTooManyUnscored, parseTooManyUnscored] = definition('TooManyUnscored');
export const [isFlipsIfMissingFailed, parseFlipsIfMissingFailed] = definition('FlipsIfMissingFailed');
export const [isExperimentCancelled, parseExperimentCancelled] = definition('ExperimentCancelled');
export const [isGroupNotPlanned, parseGroupNotPlanned] = definition('GroupNotPlanned');
export const [isMainTasksResult, parseMainTasksResult] = definition('MainTasksResult');
export const [isFailedTrials, parseFailedTrials] = definition('FailedTrials');
export const [isFailedCount, parseFailedCount] = definition('FailedCount');
export const [isInterval, parseInterval] = definition('Interval');
export const [isOtherTasksResult, parseOtherTasksResult] = definition('OtherTasksResult');
export const [isTaskDifference, parseTaskDifference] = definition('TaskDifference');
export const [isTaskPassRate, parseTaskPassRate] = definition('TaskPassRate');
export const [isTaskLeftOut, parseTaskLeftOut] = definition('TaskLeftOut');
export const [isScoredCount, parseScoredCount] = definition('ScoredCount');
export const [isConfigFigures, parseConfigFigures] = definition('ConfigFigures');
export const [isChangesFromBaseline, parseChangesFromBaseline] = definition('ChangesFromBaseline');
export const [isGroupFigures, parseGroupFigures] = definition('GroupFigures');
export const [isMeanPassRate, parseMeanPassRate] = definition('MeanPassRate');
export const [isKnownPassRate, parseKnownPassRate] = definition('KnownPassRate');
export const [isPassRateInterval, parsePassRateInterval] = definition('PassRateInterval');
export const [isMissingPassRate, parseMissingPassRate] = definition('MissingPassRate');
export const [isSecondaryFigures, parseSecondaryFigures] = definition('SecondaryFigures');
export const [isSecondaryFigure, parseSecondaryFigure] = definition('SecondaryFigure');
export const [isKnownFigure, parseKnownFigure] = definition('KnownFigure');
export const [isFigureInterval, parseFigureInterval] = definition('FigureInterval');
export const [isMissingFigure, parseMissingFigure] = definition('MissingFigure');
export const [isGroupVariation, parseGroupVariation] = definition('GroupVariation');
export const [isGroupPassRate, parseGroupPassRate] = definition('GroupPassRate');
export const [isComparisonMethod, parseComparisonMethod] = definition('ComparisonMethod');
export const [isSampleSizeRequest, parseSampleSizeRequest] = definition('SampleSizeRequest');
export const [isSampleSizeResult, parseSampleSizeResult] = definition('SampleSizeResult');
export const [isSimulatedSampleSize, parseSimulatedSampleSize] = definition('SimulatedSampleSize');
export const [isDetectableGap, parseDetectableGap] = definition('DetectableGap');
export const [isSampleSizeApproximation, parseSampleSizeApproximation] = definition('SampleSizeApproximation');
export const [isSampleSizeMethod, parseSampleSizeMethod] = definition('SampleSizeMethod');
export const [isCalibrationPair, parseCalibrationPair] = definition('CalibrationPair');
export const [isStatisticalCalibrationRequest, parseStatisticalCalibrationRequest] = definition('StatisticalCalibrationRequest');
export const [isTrueEffect, parseTrueEffect] = definition('TrueEffect');
export const [isStatisticalCalibrationResult, parseStatisticalCalibrationResult] = definition('StatisticalCalibrationResult');
export const [isCalibratedEffect, parseCalibratedEffect] = definition('CalibratedEffect');
export const [isVerdictShares, parseVerdictShares] = definition('VerdictShares');
export const [isIntervalCoverage, parseIntervalCoverage] = definition('IntervalCoverage');
export const [isTrialOutput, parseTrialOutput] = definition('TrialOutput');
export const [isGatewayError, parseGatewayError] = definition('GatewayError');
export const [isHarnessManifest, parseHarnessManifest] = definition('HarnessManifest');
export const [isTrialMemory, parseTrialMemory] = definition('TrialMemory');
export const [isProfileSkill, parseProfileSkill] = definition('ProfileSkill');
export const [isTrialSkills, parseTrialSkills] = definition('TrialSkills');
export const [isSharedMemory, parseSharedMemory] = definition('SharedMemory');
export const [isFileAbsent, parseFileAbsent] = definition('FileAbsent');
export const [isFileJsonEquals, parseFileJsonEquals] = definition('FileJsonEquals');
export const [isOnlyChanged, parseOnlyChanged] = definition('OnlyChanged');
export const [isUnitTests, parseUnitTests] = definition('UnitTests');
export const [isTestRun, parseTestRun] = definition('TestRun');
export const [isAllMustPass, parseAllMustPass] = definition('AllMustPass');
export const [isWeighted, parseWeighted] = definition('Weighted');
export const [isScoring, parseScoring] = definition('Scoring');
export const [isScorePart, parseScorePart] = definition('ScorePart');
export const [isCriterion, parseCriterion] = definition('Criterion');
export const [isSubmittedMark, parseSubmittedMark] = definition('SubmittedMark');
export const [isJudgeMark, parseJudgeMark] = definition('JudgeMark');
export const [isRubricResult, parseRubricResult] = definition('RubricResult');
export const [isJudgeTurn, parseJudgeTurn] = definition('JudgeTurn');
export const [isJudgeRequest, parseJudgeRequest] = definition('JudgeRequest');
export const [isJudgeMarksRequest, parseJudgeMarksRequest] = definition('JudgeMarksRequest');
export const [isJudgeResult, parseJudgeResult] = definition('JudgeResult');
export const [isLabelledMark, parseLabelledMark] = definition('LabelledMark');
export const [isMarkedReply, parseMarkedReply] = definition('MarkedReply');
export const [isJudgeAgreementRequest, parseJudgeAgreementRequest] = definition('JudgeAgreementRequest');
export const [isDisagreement, parseDisagreement] = definition('Disagreement');
export const [isJudgeAgreementResult, parseJudgeAgreementResult] = definition('JudgeAgreementResult');
export const [isRunTask, parseRunTask] = definition('RunTask');
export const [isRunFiguresRequest, parseRunFiguresRequest] = definition('RunFiguresRequest');
export const [isRunMeasures, parseRunMeasures] = definition('RunMeasures');
export const [isRunReliability, parseRunReliability] = definition('RunReliability');
export const [isRunFiguresResult, parseRunFiguresResult] = definition('RunFiguresResult');
export const [isTaskStepInput, parseTaskStepInput] = definition('TaskStepInput');
export const [isStepDecision, parseStepDecision] = definition('StepDecision');
export const [isStepOutput, parseStepOutput] = definition('StepOutput');
export const [isTaskStepStarted, parseTaskStepStarted] = definition('TaskStepStarted');
export const [isTaskStepEnded, parseTaskStepEnded] = definition('TaskStepEnded');
export const [isTaskStepSkipped, parseTaskStepSkipped] = definition('TaskStepSkipped');
