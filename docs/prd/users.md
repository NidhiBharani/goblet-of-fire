# Users

Exported from Agent-Evals-PRD.xlsx. The workbook is the source; do not edit here.

| Users |  |  |  |
|---|---|---|---|
| User | Role | Key question | Workflow |
| Platform maintainer | Admin | Is everything connected, and does everyone have the right access? | Sign in to the account made at setup > set up email > connect the LiteLLM link > approve models > calibrate the judge > set up adapters > create a project > invite people > set the starting review and the limits > follow every change in the trail |
| Task and rubric author | Author | Do my tasks measure the right thing fairly? | Write or import the task > add graders and a reference solution > pass validation > write and test the rubric > choose the review > fix what comes back > publish the task set > improve it version by version |
| Task reviewer | Reviewer | Is this task clear, and is it scored fairly? | Open the review from an email > check the prompt, the scoring and how well they match > decide on what the AI found > accept it or send it back > check only what changed next time |
| Agent engineer | Engineer | Did my change make the agent better, worse, or can't we tell? | Pick a baseline > choose the configs to compare > choose the agents, main tasks and hypothesis > tune anything else > check cost and time > run > read the verdict and the split by agent > open failed trials > publish the report, or plan a follow-up > start the next version from the one that worked |
| Decision maker | Decision maker | Should we ship this, and what does it cost? | Open the report from an email or the dashboard > read the verdict, cost and limitations > open the trials behind it > record the decision > try the config in a chat > make it live > watch the pass rate from run to run |
