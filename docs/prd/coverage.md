# Coverage

Exported from Agent-Evals-PRD.xlsx. The workbook is the source; do not edit here.

| Coverage |  |  |  |
|---|---|---|---|
| Source | Requirement | Features | Status |
| Brief: Stack | NestJS for the API, Vue 3 and TypeScript for the UI, Python allowed for harness workers | PLT-07 | Covered |
| Brief: Harnesses | Hermes Agent as the required harness | HAR-02 | Covered |
| Brief: Harnesses | A second harness that proves the abstraction holds | HAR-01, HAR-02 | Covered |
| Brief: Harnesses | Two models from different providers through a common interface | MOD-01, MOD-02 | Covered |
| Brief: Harnesses | A new harness or model means an adapter, not a core change | HAR-01, HAR-05, MOD-04 | Covered |
| Brief 1 | Task set with deterministic and model-based graders | TSK-01, TSK-02, GRD-01, GRD-02, GRD-03 | Covered |
| Brief 2 | Evidence that the judge can be trusted | GRD-04, GRD-06 | Covered |
| Brief 3 | Configs as harness x model x settings, versioned and reproducible | CFG-01, CFG-02, CFG-03, PLT-03, VER-01 | Covered |
| Brief 4 | Every task under every config with N trials | RUN-01 | Covered |
| Brief 4 | Isolated runs, no leaks unless memory says so | RUN-04, RUN-11, CFG-02 | Covered |
| Brief 4 | Timeouts, rate limits, retries and partial failures | RUN-05, RUN-06, RUN-07 | Covered |
| Brief 5 | Intervals and a suitable paired test | CMP-02 | Covered |
| Brief 5 | Per-task differences | CMP-03 | Covered |
| Brief 5 | Clear when a difference is noise | CMP-01, CMP-07, CMP-08 | Covered |
| Brief 5 | Cost, latency and tokens next to quality | CMP-05 | Covered |
| Brief 6 | Full trajectory with memory, skills and grader reasoning | INS-01, INS-02, INS-03 | Covered |
| Brief 7 (stretch) | Failures grouped into categories | FAL-01, FAL-02 | Covered |
| Brief: Requirements | One command, keys through .env | PLT-01 | Covered |
| Brief: Requirements | 20 or more sample tasks, some that tell configs apart | TSK-03, TSK-04, TSK-06 | Covered |
| Brief: Requirements | Results saved and exported as JSON or CSV | PLT-02, REP-02 | Covered |
| Brief: Requirements | Every assumption documented | This workbook | Done |
| Brief: Deliverable 1 | Tested code with setup and how-to guides | PLT-04, PLT-05 | Covered |
| Brief: Deliverable 2 | Design document: the architecture | Document | Separate document |
| Brief: Deliverable 2 | Design document: the harness and model adapter interfaces | Document | Separate document |
| Brief: Deliverable 2 | Design document: the data model for tasks, configs, experiments, trials and traces | Document | Separate document |
| Brief: Deliverable 2 | Design document: how runs are isolated and reproduced | Document | Separate document |
| Brief: Deliverable 2 | Design document: grader design and how graders were validated | Document | Separate document |
| Brief: Deliverable 2 | Design document: the statistical method and how N was chosen | Document | Separate document |
| Brief: Deliverable 3 | Known limits: task-set size, judge bias, contamination and harness-specific quirks | Document | Separate document |
| Brief: Deliverable 4 | Cost formula and actual spend | RUN-08, REP-03 | Covered |
| Brief: Deliverable 4 | Ways to reduce cost: caching, early stopping and sampling | GRD-05, RUN-02, RUN-10, CMP-06 | Covered |
| Brief: Deliverable 5 | One real experiment on two configs that differ on one axis: memory on against memory off | RUN-02, CFG-04, REP-01 | Covered |
| Brief: Deliverable 6 | What the video must show: define a config, run, compare, drill into a failure | CFG-01, RUN-01, CMP-01, INS-04 | Covered |
| Brief: Problem | We swap models: did the agent get better? | MOD-05, RUN-02 | Covered |
| Brief: Problem | We upgrade harnesses: did the agent get better? | HAR-06, RUN-02 | Covered |
| Brief: Problem | We add skills: did the agent get better? | PRJ-05, RUN-02 | Covered |
| Brief: Problem | We turn on memory: did the agent get better? | CFG-02, RUN-02 | Covered |
| Brief: Problem | How sure are we? | CMP-01, CMP-02, CMP-06 | Covered |
| Whiteboard | Any harness (Hermes, OpenCode) x any model (OpenAI Luna, Mistral 5 Nano) x setting | HAR-02, MOD-02, CFG-01, CMP-04 | Covered |
| Whiteboard | Settings apply to the harness, the model and the task set | CFG-01, RUN-01, AUD-04, RUN-15 | Covered |
| Whiteboard | Task set as another dimension | TSK-01 | Covered |
| Whiteboard | Deterministic graders and rubric | GRD-01, GRD-02 | Covered |
| Whiteboard | Three alignment checks: prompt, rubric, prompt and rubric | AUD-01, AUD-02, AUD-03 | Covered |
| Whiteboard | N trials, then execution run | RUN-01, RUN-04 | Covered |
| Whiteboard | Analytical reporting, with run inspection leading back to the runs | REP-01, REP-04, INS-04 | Covered |
| Whiteboard | Storyboard | Storyboard | Done |
| Whiteboard | Users and user stories | This workbook | Done |
| Decision | Each task sets its own review: AI + human, AI only, human only or none | AUD-04, AUD-05, AUD-06 | Covered |
| Decision | Every axis can be compared | RUN-02, CMP-04 | Covered |
| Decision | One project, tuned by memory to different kinds of work | PRJ-01, PRJ-02, PRJ-03, AGT-01 | Covered |
| Decision | One LiteLLM proxy link, with discovery and configuration management | MOD-01, MOD-03, MOD-05 | Covered |
| Decision | A map of what each adapter and model supports, as JSON in the database, edited from the UI | HAR-04, CFG-06, CFG-07 | Covered |
| Decision | Hermes and OpenCode under one adapter section with one set of settings | HAR-02, HAR-03, HAR-04 | Covered |
| Decision | Prebuilt validation JSON, a template for new models, and web lookup to draft it | MOD-02, MOD-04, MOD-06 | Covered |
| Decision | Memory on by default, and each harness compared on its own defaults | CFG-02, RUN-02 | Covered |
| Decision | One machine, with a temporary container per trial | RUN-04, PLT-01 | Covered |
| Decision | The reviewer checks the task, never the replies, and accepts it once | AUD-06, AUD-07, AUD-08 | Covered |
| Decision | Everyone signs in, can sign up, and can send email from the platform | ACC-02, ACC-05, ACC-06 | Covered |
| Decision | The platform maintainer's admin account is created on setup | ACC-01 | Covered |
| Decision | Role-based permissions | ACC-03, ACC-04 | Covered |
| Decision | Everything about an experiment can be tuned every time | RUN-15, RUN-16, CFG-09, CMP-10, INS-07 | Covered |
| Decision | Results for every harness x model x setting, overall and split by agent | CMP-09, RUN-17, AGT-01 | Covered |
| Decision | The judge is checked separately, against replies that people have labelled | GRD-06, GRD-07 | Covered |
| Decision | Chat with any config, and call the same one through an API | CHT-01, CHT-03, CHT-04, CHT-05 | Covered |
| Decision | Only people with permission see how a reply was made | CHT-02 | Covered |
| Decision | Models, harnesses, settings, rubrics and checks keep versions, with a trail | VER-01, VER-02, VER-03, VER-04 | Covered |
| Decision | Every run is kept, and all runs open in the same view | VER-06, VER-07, VER-08 | Covered |
| Decision | Each user can improve their own part, step by step | VER-05, AUD-10, REP-04 | Covered |
