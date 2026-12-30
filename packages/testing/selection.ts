// One vocabulary across all seams. A file with several tags runs once in a full check.
export const modules = [
  'experiments',
  'results',
  'configs',
  'models',
  'tasks',
  'reviews',
  'reports',
  'chat',
  'accounts',
  'platform',
];
export const roles = ['admin', 'engineer', 'author', 'reviewer', 'decision-maker'];

// First matching rule wins. More specific entries precede shared directories.
const sources: [RegExp, string][] = [
  [/^apps\/api\/src\/mcp\//, 'platform reviews tasks results reports'],
  [/^apps\/api\/src\/orchestrator\/chat-worker\./, 'chat'],
  [/^apps\/api\/src\/orchestrator\/task-work\./, 'tasks reviews'],
  [/^apps\/api\/src\/orchestrator\/(rescore|trial-grader)\./, 'results reviews tasks'],
  [/^apps\/api\/src\/orchestrator\/(statistical-calibrator|results-worker)\./, 'results'],
  [
    /^apps\/api\/src\/orchestrator\/(model-gateway|internal-call|dispatcher|orchestrator-settings|heartbeat)\./,
    'models experiments results tasks reviews chat',
  ],
  [
    /^apps\/api\/src\/orchestrator\/(attempt-|trial-|workspace-|docker-|egress-|ending)/,
    'experiments results tasks reviews models',
  ],
  [/^apps\/api\/src\/trials\/memory-pilots/, 'tasks results'],
  [/^apps\/api\/src\/judge\/score-versions/, 'reviews results reports'],
  [/^apps\/api\/src\/models\/assignments/, 'models reviews results'],
  [/^apps\/api\/src\/experiments\/project-budget\./, 'experiments results reviews chat reports'],
  [/^apps\/api\/src\/experiments\/(experiment-trials|follow-up|grid)\./, 'experiments results'],
  [
    /^apps\/web\/src\/experiments\/(AnalysisConditions|JudgeReliabilityCard|SettingsAppliedCard|settings-applied-words|RescoreJudge)/,
    'results',
  ],
  [/^apps\/web\/src\/experiments\/(SpendingCapField|ExperimentFailure)/, 'experiments'],
  [
    /^apps\/web\/src\/experiments\/(ExperimentHead|ExperimentTabs|EarlierExperiments|RepeatPreview)/,
    'experiments results reports',
  ],
  [/^apps\/web\/src\/tasks\/(AddedReplies|may-send|modes)/, 'reviews'],
  [/^apps\/web\/src\/access\/ExampleResult/, 'platform'],
  [/^apps\/(api|web)\/src\/experiments\/(Report|RunMatrix)/, 'reports'],
  [
    /^apps\/web\/src\/experiments\/(TaskMatrix|TaskFigures|EvaluatedSettings|SaveEvaluated)/,
    'results reports',
  ],
  [
    /^apps\/(api|web)\/src\/experiments\/(.*(result|verdict|failure|validity|calibration|diagnosis)|trial|comparison-request|insight|spend|task-groups|CostAndSpend|ScoreVersions|TaskChanges|GroupResults|RateComparison|LowSignalTasks|ExploratoryComparison)/i,
    'results',
  ],
  [/^apps\/(api|web)\/src\/(experiments|experiment-limits)\//, 'experiments'],
  [/^apps\/(api|web)\/src\/trials\//, 'results'],
  [/^apps\/api\/src\/orchestrator\//, 'results experiments'],
  [/^apps\/(api|web)\/src\/(configs|profiles)\//, 'configs'],
  [/^apps\/(api|web)\/src\/(adapters|capabilities|models)\//, 'models'],
  [
    /^apps\/web\/src\/tasks\/(Judge|judges|Calibration|Rubric|ReplyMarks|Disagreement|SendReview)/,
    'reviews',
  ],
  [/^apps\/(api|web)\/src\/tasks\/|^tasks\/|^eval\/run_checks.py$/, 'tasks'],
  [/^apps\/(api|web)\/src\/(reviews|judge)\//, 'reviews'],
  [/^apps\/(api|web)\/src\/(reports|trail)\//, 'reports'],
  [/^apps\/(api|web)\/src\/chat\//, 'chat'],
  [/^apps\/(api|web)\/src\/(accounts|people|email|sharing)\//, 'accounts'],
  [
    /^apps\/web\/src\/access\/(AccountPage|SignInPage|SetPasswordPage|EmailChoices|RequestPage)/,
    'accounts',
  ],
  [/^apps\/(api|web)\/src\/(platform|projects|status|project-settings|setup)\//, 'platform'],
  [
    /^apps\/(api|web)\/src\/(database|redis|secrets|api|access|ui|shell)\/|^apps\/(api|web)\/src\/[^/]+$/,
    '*',
  ],
  [/^apps\/gateway\//, 'models results reviews chat experiments'],
  [/^apps\/egress-proxy\//, 'results platform experiments'],
  [/^apps\/canned-model\//, '*'],
  [/^eval\/grading\/src\/grading\/checks\.py$/, 'tasks'],
  [/^eval\/grading\/src\/grading\/judge\.py$/, 'reviews tasks'],
  [/^eval\/grading\/src\/grading\/planner\.py$/, 'experiments results'],
  [
    /^eval\/grading\/src\/grading\/(comparison|permutation|simulation|secondary_figures|statistical_calibration)/,
    'results',
  ],
  [/^eval\/grading\//, 'experiments results tasks reviews'],
  [/^eval\/(adapter_kit|harnesses)\//, 'models experiments results tasks chat platform'],
  [
    /^(eval\/(runner|contracts)\/|packages\/contracts\/|apps\/api\/prisma\/|apps\/api\/test\/|e2e\/|packages\/testing\/|.*compose[^/]*\.ya?ml$)/,
    '*',
  ],
  [
    /^(package\.json|pnpm-.*|Dockerfile|eval\/(Dockerfile|pyproject.toml|uv.lock)|tsconfig.base.json|apps\/api\/vitest.config.ts)$/,
    '*',
  ],
];

// Part, module tags, files. Names are relative to the seam's directory, without extensions.
const rows: [string, string, string][] = [
  [
    'api',
    'experiments',
    'control-experiment copy-experiment execution-settings experiment-limits experiment-options experiments matrix presets start-experiment',
  ],
  ['api-size', 'experiments', 'sample-size'],
  ['api', 'results', 'trial-progress trials judge-fault'],
  ['api', 'configs', 'building config-components library'],
  ['api', 'models', 'adapters models proxy-link'],
  ['api', 'tasks', 'task-imports task-sets'],
  ['api', 'experiments tasks', 'test-tasks'],
  ['api', 'chat', 'deployments playground'],
  ['api', 'reviews', 'reviewed oracle-reviews mcp-rubrics mcp-analysis mcp-concurrency mcp'],
  ['api', 'reports', 'trail mcp-report-decision'],
  ['api', 'reports results', 'run-usage trace-times'],
  ['api', 'accounts', 'access people registration session sign-in-pause email first-admin'],
  [
    'api',
    'platform',
    'projects demo health remove-legacy sample-project seeded-project start-up status',
  ],
  ['trials-1', 'experiments', 'experiment-run'],
  ['trials-10', 'results', 'run-calibration'],
  ['trials-11', 'experiments', 'run-control'],
  ['trials-12', 'experiments', 'run-provider run-budget'],
  ['trials-13', 'experiments', 'run-memory'],
  ['trials-2', 'results', 'experiment-results'],
  ['trials-6', 'reports', 'report-history report-sharing report-decisions'],
  ['trials-7', 'results', 'result-grid'],
  ['trials-8', 'results', 'result-figures result-corrections'],
  ['trials-9', 'results', 'failure-diagnosis'],
  ['trials-3', 'results', 'orchestrator'],
  ['trials-16', 'results', 'trial-recovery'],
  ['trials-4', 'tasks', 'samples task-validation'],
  ['trials-15', 'reviews', 'reviews judge'],
  ['trials-5', 'chat', 'chat'],
  ['trials-5', 'results', 'network-policies model-calls'],
  ['trials-14', 'platform', 'interrupted record-demo'],
  [
    'browser-1',
    'experiments',
    'recall-plan experiment-controls experiment-limits experiment-plan experiment-presets experiment-run experiment-settings experiments-copy sample-size',
  ],
  ['browser-2', 'results', 'experiment-results'],
  ['browser-6', 'reports', 'run-history reports'],
  ['browser-7', 'results', 'failure-analysis'],
  ['browser-7', 'experiments', 'experiment-grid'],
  ['browser-3', 'results', 'recall-results trial statistical-calibration'],
  ['browser-4', 'reviews', 'reviews judge'],
  ['browser-4', 'tasks', 'tasks'],
  ['browser-5', 'accounts', 'accounts refusals'],
  ['browser-5', 'configs', 'configs house-config'],
  ['browser-4', 'tasks', 'order-total'],
  ['browser-5', 'models', 'models runner-images'],
  ['browser-5', 'chat', 'chat deployments'],
  ['browser-5', 'platform', 'navigation platform project-defaults projects status left-behind'],
  ['eval', 'experiments', 'sample_size'],
  ['eval', 'results', 'compare pass_rates secondary_figures statistical_calibration'],
  ['eval', 'reviews', 'judge'],
  ['eval', 'tasks', 'grade health'],
];
type Inventory = Map<string, { file: string; part: string; tags: string[] }>;

export function inventory(files: string[]) {
  const tests: Inventory = new Map();
  function add(file: string, part: string, tags: string) {
    if (tests.has(file)) throw Error('Duplicate test file ' + file);
    tests.set(file, { file, part, tags: tags.split(' ') });
  }
  for (const [part, tags, names] of rows)
    for (const name of names.split(' ')) {
      const file = part.startsWith('browser')
        ? 'e2e/tests/' + name + '.spec.ts'
        : part === 'eval'
          ? 'eval/grading/tests/test_' + name + '.py'
          : 'apps/api/test/' + name + '.test.ts';
      add(file, part, tags);
    }
  for (const role of roles) add('e2e/tests/' + role + '-journey.spec.ts', 'journeys', role);
  add('e2e/clean-clone/first-start.spec.ts', 'browser-clean', 'platform');
  for (const file of files) {
    if (/^packages\/testing\/tests\/.*\.test\.ts$/.test(file)) add(file, 'checks', '*');
    if (/^eval\/adapter_kit\/tests\/test_.*\.py$/.test(file))
      add(file, isAdapterKit(file) ? 'harness' : 'harness-kit', 'models');
    const specific = /^eval\/harnesses\/([^/]+)\/tests\/test_.*\.py$/.exec(file);
    if (specific?.[1]) add(file, 'harness-' + specific[1], 'models');
    if (/^(eval\/harnesses\/[^/]+\/tests|apps\/api\/test)\/trial-api.test.ts$/.test(file))
      add(file, 'trials-5', 'models');
    if (/^apps\/(gateway|canned-model)\/test\/.*\.test.ts$/.test(file)) add(file, 'node', 'models');
    if (file === 'packages/contracts/test/contracts.test.ts') add(file, 'node', 'platform');
    if (file === 'eval/contracts/tests/test_contracts.py') add(file, 'eval', 'platform');
  }
  return tests;
}
/** The test files of every part. The kit's shared checks run once for each installed harness. */
export function testsOfParts(tests: Inventory, harnesses: string[]) {
  return [...tests.values()].flatMap((test) =>
    test.part === 'harness' ? harnesses.map((part) => ({ ...test, part })) : [test],
  );
}
export function affected(file: string, tests: Inventory) {
  return tests.get(file)?.tags ?? sources.find(([pattern]) => pattern.test(file))?.[1].split(' ');
}
export function isTest(file: string) {
  // A process harness can be in any language, so its image build runs its source's own tests.
  if (/^eval\/harnesses\/[^/]+\/process\//.test(file)) return false;
  return /^(apps|packages|eval|e2e)\/.*(\.(test|spec)\.[cm]?[jt]sx?$|\/(test_[^/]+|[^/]+_test)\.py$)/.test(
    file,
  );
}
export function isSource(file: string) {
  return /^(apps|packages)\/[^/]+\/src\/|^eval\/[^/]+\/src\/|^eval\/harnesses\/[^/]+\//.test(file);
}

export function selectChanges(
  paths: Iterable<string>,
  tests: Inventory,
  explain: (...args: string[]) => void = () => {},
) {
  const tags = new Set<string>();
  let checks = false;
  for (const file of paths) {
    if (!file) continue;
    const hit = affected(file, tests);
    explain(
      file,
      '→',
      hit?.includes('*')
        ? 'shared across ' + modules.join(', ')
        : (hit?.join(', ') ?? 'unknown, run everything'),
    );
    if (!hit || hit.includes('*')) {
      checks = true;
      for (const name of modules) tags.add(name);
    } else for (const name of hit) tags.add(name);
  }
  if (modules.filter((name) => tags.has(name)).length > 1) {
    explain('Crosses modules, include all role journeys');
    for (const name of roles) tags.add(name);
  }

  return { tags: [...tags], checks };
}

// The kit parametrizes these cases over every release of the chosen harness.
// The install check adds its own real folder and runs separately.
export function isAdapterKit(file: string) {
  return file === 'eval/adapter_kit/tests/test_adapters.py';
}
export function isEvalPart(part: string) {
  return part === 'eval' || part.startsWith('harness-');
}
export function harnessParts(files: string[]) {
  return files
    .filter((file) => /^eval\/harnesses\/[^/]+\/manifest\.json$/.test(file))
    .map((file) => 'harness-' + file.slice('eval/harnesses/'.length, -'/manifest.json'.length))
    .sort();
}
