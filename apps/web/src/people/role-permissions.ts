/** The permissions a role can hold, as docs/prd/permissions.md groups and explains them. */
export const areas: { name: string; permissions: Record<string, string> }[] = [
  {
    name: 'People and platform',
    permissions: {
      'user.view': 'See who is in the project and their roles',
      'email.send': 'Email a report, trial or review request from the platform',
      'model.view': 'See models, their limits and prices',
      'adapter.view': 'See adapters, their versions and what they support',
      'project.view': 'Open a project',
    },
  },
  {
    name: 'Building',
    permissions: {
      'profile.edit': 'Create and change skills and seed memory',
      'config.edit': 'Create and change model and harness configs',
      'config.view': 'See model and harness configs, skills, seed memory and their versions',
      'task.edit': 'Import, create and change tasks',
      'task.publish': 'Publish a new version of a task set',
      'task.view': 'See tasks and task sets, without the answers',
      'answer.view': 'See reference solutions, hidden tests and rubric examples',
      'rubric.edit': 'Write a rubric and test it on a few replies',
      'review.assign': 'Choose or change who reviews a task',
      'task.review': 'Review a task, and accept it or send it back',
      'rubric.view': 'See rubrics and how each task was reviewed',
    },
  },
  {
    name: 'Running',
    permissions: {
      'experiment.run': 'Set up, tune and start experiments',
      'experiment.control':
        'Pause, resume, cancel, raise the spending cap and change concurrent trials',
      'experiment.view': 'See experiments, verdicts, trials, reports and spend',
      'score.regrade': 'Rescore saved replies',
      'trial.label': 'Correct a failure category',
      'trial.diagnose': 'Inspect failed trials and assign or correct a diagnosis',
    },
  },
  {
    name: 'Results',
    permissions: {
      'report.edit': 'Write the hypothesis, notes and conclusion',
      'report.decide': 'Record the decision on a report',
      'result.export': 'Download results as JSON or CSV',
    },
  },
  {
    name: 'Chat and API',
    permissions: {
      'deployment.view': 'See deployments and their history',
      'chat.use': 'Use Chat and Playground',
      'chat.details': 'See how a reply was made: steps, memory, tools and cost',
      'config.live': 'Create, switch, restore, enable and disable deployments',
      'api.manage': 'Create and revoke API keys and set their limits',
    },
  },
  {
    name: 'Removing',
    permissions: {
      'item.archive':
        'Archive and restore project items, and disable or enable configs, skills, seed memory, tasks, task sets and saved setups',
    },
  },
];

/** What a role may hold for the person's own things alone. The others have no owner to ask about. */
export const ownable = new Set([
  'review.assign',
  'experiment.control',
  'score.regrade',
  'report.edit',
  'item.archive',
]);
