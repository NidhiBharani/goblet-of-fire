# TaskVersion owns an ordered sequence of TaskStep records

The old list of session prompts tied every instruction to a fresh conversation and a clean workspace. TaskStep is the only new model. Each TaskStep belongs to one TaskVersion and identifies a session. Starting a new session clears conversation history. Authors control workspace resets independently, except that memory tasks always reset the workspace between sessions so files cannot carry the answer across.

Each step can introduce files alongside the task's starting files and have its own limits within the shared trial budget. The runner writes inputs to the workspace and leaves the prompt unchanged. If `report.csv` already exists, the incoming copy becomes `report.1.csv`, then `report.2.csv` and so on. Files without an extension use `name.1`. The runner skips reserved names and never writes through a symlink. If a file or symlink blocks a parent directory, the numbered copy goes in the nearest safe ancestor. The trace records the actual paths in input order. The harness decides which files to use.

## Authoring

The editor, folder import and Excel upload and download use the same task definition. Authors can order and duplicate TaskStep records and configure each assessment. Excel uses four sheets, `Tasks`, `Steps`, `Checks` and `Criteria`, linked by task key and step number. Uploads preview changes and validation errors before confirmation saves drafts. Uploads never publish tasks.

## Evidence and scoring

Save each step's reply and workspace changes before advancing. A later step can overwrite a correct file or repair a mistake, so the final workspace alone cannot establish what happened at an earlier step. Keep intermediate grading feedback hidden from the harness.

Each TaskStep requires at least one check or rubric, a reference answer and validation. Its judge sees the conversation through that TaskStep. The task judge sees the entire trajectory. Neither sees future instructions or other judges' assessments.

TaskStep scores have equal weight by default. Authors can change weights, require passes and include an optional assessment on TaskVersion. TrialScore combines these assessments into one result per Trial for each scoring version. The [task remains the unit of analysis](0005-tasks-are-the-unit-of-analysis.md).

Execution continues after a failed assessment unless the author enables stopping on failure for that TaskStep. Such a stop or exhaustion of a TaskStep budget fails the Trial, preserves the evidence collected and marks remaining steps as skipped. If revised scoring would require a skipped TaskStep, require a new run. This applies to both manual rescoring and automatic refresh of checks.

## Compatibility

We are making this change during local development. The step format replaces the session list without a legacy data migration or compatibility layer.
