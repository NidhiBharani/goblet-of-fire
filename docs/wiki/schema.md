[Goblet of Fire](../../README.md) / [Design](../design/design-document.md) / **Database**

# Database relationships

[Open the index at full size](../assets/schema.svg) · [Go to the ER diagram](#entity-relationship-diagram) · [Prisma schema](../../apps/api/prisma/schema.prisma) · [SQL migrations](../../apps/api/prisma/migrations)

**86 tables · 166 foreign keys.** The database includes 85 Prisma models and [`DeletedSpend`](../../apps/api/prisma/migrations/20261230000000_baseline/migration.sql#L662), a SQL table that [preserves budget totals](../../apps/api/src/experiments/project-budget.ts#L185) after deletion.

| Follow | Start here | What to look for |
| --- | --- | --- |
| The task | [`TaskSet`](../../apps/api/prisma/schema.prisma#L869) → [`Task`](../../apps/api/prisma/schema.prisma#L333) → [`TaskVersion`](../../apps/api/prisma/schema.prisma#L369) → [`TaskStep`](../../apps/api/prisma/schema.prisma#L412) | A published [`TaskSetVersion`](../../apps/api/prisma/schema.prisma#L884) stores its selected versions in an ID array. |
| The configuration | [`ModelConfigVersion`](../../apps/api/prisma/schema.prisma#L209) + [`HarnessConfigVersion`](../../apps/api/prisma/schema.prisma#L251) → [`ConfigVersion`](../../apps/api/prisma/schema.prisma#L290) | Every snapshot names both component versions. |
| A result | [`Experiment`](../../apps/api/prisma/schema.prisma#L457) → [`Run`](../../apps/api/prisma/schema.prisma#L613) → [`Trial`](../../apps/api/prisma/schema.prisma#L643) → [`Attempt`](../../apps/api/prisma/schema.prisma#L721) | A standalone trial can have no run. Retries add attempts. |
| A charge | [`Attempt`](../../apps/api/prisma/schema.prisma#L721) → [`TraceEvent`](../../apps/api/prisma/schema.prisma#L751) → [`ModelCall`](../../apps/api/prisma/schema.prisma#L789) | The pair `attemptId, position` identifies the event. Each event has at most one call. |
| A decision | [`Experiment`](../../apps/api/prisma/schema.prisma#L457) → [`ReportVersion`](../../apps/api/prisma/schema.prisma#L1396) → [`ReportDecision`](../../apps/api/prisma/schema.prisma#L1538) | A decision references a specific published version by experiment and number. |

## Foreign key index

Read **across** from the table holding the key. For example, at the intersection of **Trial** and **Run**, the hollow circle means that a trial can omit its run and many trials can share one run.

[![Foreign key index by area. Filled marks show required references, hollow marks optional. Squares mean at most one referencing row and circles allow many.](../assets/schema.svg)](../assets/schema.svg)

## Entity relationship diagram

Each edge names the foreign key columns. A bar means one, a circle allows zero and a fork allows many. A solid line means the reference forms part of the primary key. A dashed line means it does not.

Only PostgreSQL foreign keys are drawn. The [locked plan](../../apps/api/src/experiments/plan.ts), version ID arrays and other values stored in JSON or scalar columns can express additional links.

<details>
<summary><strong>Open the full Mermaid diagram</strong> · Zoom in to read the field names</summary>

```mermaid
erDiagram
    direction LR

    %% Tasks and review
    TaskSet
    TaskSetVersion
    Task
    TaskVersion
    TaskStep
    TaskVersionState
    TaskValidation
    TaskDraft
    TaskReview
    TestReply
    RubricTest

    %% Model registry
    ModelEntry
    ModelEntryVersion
    ModelAssignment
    ModelSync
    CapabilityEntry
    CapabilityTest
    HarnessBuild
    HarnessBuildStatus
    ProxyLink

    %% Configurations
    ModelConfig
    ModelConfigVersion
    HarnessConfig
    HarnessConfigVersion
    Config
    ConfigVersion
    SavedSetup
    VersionDraft

    %% Skills and memory
    Skill
    SkillVersion
    SeedMemory
    SeedMemoryVersion

    %% Experiments
    Experiment
    ExperimentLimitsVersion
    StatisticalCalibration
    ExperimentResults
    Run
    RunEvent

    %% Trials and traces
    Trial
    Attempt
    TraceEvent
    ModelCall
    TrialScore
    ScoreVersion
    OracleAssessment

    %% Diagnostics
    CrossCheck
    CrossCheckEstimate
    SuggestionResponse
    Diagnosis
    FailureLabel
    RevisedResults
    AddedReply

    %% Reports and calibration
    ReportDraft
    ReportVersion
    ReportDecision
    CalibrationLabel
    JudgeCalibration

    %% Deployments
    Deployment
    DeploymentChange
    ApiKey

    %% Conversations
    Chat
    ChatSession
    ChatReply
    ChatTraceEvent
    ChatModelCall

    %% Spend and usage
    TracePrice
    PlatformModelCall
    ProjectBudget
    BudgetAlert
    DeletedSpend

    %% Accounts and access
    Account
    AccountSettings
    PasswordLink
    Session
    SignInTries
    Project
    ProjectRole
    CustomRole
    AccessRequest
    Invitation
    InvitationLink

    %% Administration
    ActivityEntry
    Email
    EmailOptOut
    MailServer
    DemoPage

    %% Tasks and review
    Account |o..o{ TaskSet : "archivedById"
    Project ||..o{ TaskSet : "projectId"
    TaskSet ||..o{ TaskSetVersion : "setId"
    TaskSet ||..o{ Task : "taskSetId, projectId"
    Account |o..o{ Task : "archivedById"
    Account ||..o{ Task : "createdById"
    Account ||..o{ Task : "ownerId"
    Project ||..o{ Task : "projectId"
    Task ||..o{ TaskVersion : "taskId"
    Account ||..o{ TaskVersion : "authorId"
    TaskVersion ||--o{ TaskStep : "taskVersionId"
    TaskVersion ||--o| TaskVersionState : "versionId"
    TaskVersion ||--o| TaskValidation : "versionId"
    Task ||--o{ TaskDraft : "taskId"
    TaskVersion |o..o{ TaskDraft : "basedOnVersionId"
    Account ||--o{ TaskDraft : "accountId"
    Task ||..o{ TaskReview : "taskId"
    TaskVersion |o..o{ TaskReview : "previousId"
    TaskVersion ||..o{ TaskReview : "versionId"
    Account ||..o{ TaskReview : "authorId"
    Account |o..o{ TaskReview : "reviewerId"
    Project ||..o{ TaskReview : "projectId"
    Task ||..o{ TestReply : "taskId"
    Trial |o..o{ TestReply : "trialId"
    TaskVersion ||..o{ RubricTest : "versionId"
    ModelEntry ||..o{ RubricTest : "modelEntryId"

    %% Model registry
    ModelEntryVersion |o..o| ModelEntry : "currentVersionId"
    ModelEntry ||..o{ ModelEntryVersion : "modelEntryId"
    Account |o..o{ ModelEntryVersion : "savedById"
    ModelEntry ||..o{ ModelAssignment : "modelEntryId"
    Account ||..o{ ModelAssignment : "savedById"
    Account |o..o{ CapabilityEntry : "savedById"
    ModelEntryVersion ||..o{ CapabilityTest : "versionId"
    Account ||..o{ CapabilityTest : "testedById"
    Project ||..o{ CapabilityTest : "projectId"
    HarnessBuild ||--o| HarnessBuildStatus : "harnessBuildId"

    %% Configurations
    Account ||..o{ ModelConfig : "createdById"
    Account ||..o{ ModelConfig : "ownerId"
    Project ||..o{ ModelConfig : "projectId"
    ModelEntryVersion ||..o{ ModelConfigVersion : "modelEntryVersionId"
    ModelConfig ||..o{ ModelConfigVersion : "configId"
    ModelConfigVersion |o..o{ ModelConfigVersion : "startedFromId"
    Account ||..o{ ModelConfigVersion : "savedById"
    Account ||..o{ HarnessConfig : "createdById"
    Account ||..o{ HarnessConfig : "ownerId"
    Project ||..o{ HarnessConfig : "projectId"
    HarnessBuild ||..o{ HarnessConfigVersion : "harnessBuildId"
    HarnessConfig ||..o{ HarnessConfigVersion : "configId"
    HarnessConfigVersion |o..o{ HarnessConfigVersion : "startedFromId"
    Account ||..o{ HarnessConfigVersion : "savedById"
    Account ||..o{ Config : "createdById"
    Account ||..o{ Config : "ownerId"
    Project ||..o{ Config : "projectId"
    ModelEntry ||..o{ ConfigVersion : "modelEntryId"
    ModelEntryVersion ||..o{ ConfigVersion : "modelEntryVersionId"
    HarnessBuild ||..o{ ConfigVersion : "harnessBuildId"
    ModelConfigVersion ||..o{ ConfigVersion : "modelConfigVersionId"
    HarnessConfigVersion ||..o{ ConfigVersion : "harnessConfigVersionId"
    Config ||..o{ ConfigVersion : "configId"
    Account |o..o{ ConfigVersion : "savedById"
    Account |o..o{ SavedSetup : "archivedById"
    Account ||..o{ SavedSetup : "ownerId"
    Project ||..o{ SavedSetup : "projectId"
    Account ||..o{ VersionDraft : "accountId"
    Project ||..o{ VersionDraft : "projectId"

    %% Skills and memory
    Project ||..o{ Skill : "projectId"
    Skill ||..o{ SkillVersion : "skillId"
    SkillVersion |o..o{ SkillVersion : "startedFromId"
    Account |o..o{ SkillVersion : "savedById"
    Project ||..o{ SeedMemory : "projectId"
    SeedMemory ||..o{ SeedMemoryVersion : "seedMemoryId"
    SeedMemoryVersion |o..o{ SeedMemoryVersion : "startedFromId"
    Account |o..o{ SeedMemoryVersion : "savedById"

    %% Experiments
    Experiment |o..o{ Experiment : "copiedFromId"
    Experiment |o..o{ Experiment : "followsId"
    Experiment |o..o{ Experiment : "repeatedFromId"
    Account |o..o{ Experiment : "archivedById"
    Account ||..o{ Experiment : "createdById"
    Account ||..o{ Experiment : "ownerId"
    Project ||..o{ Experiment : "projectId"
    Account |o..o{ ExperimentLimitsVersion : "savedById"
    Experiment ||--o| StatisticalCalibration : "experimentId"
    Experiment ||--o| ExperimentResults : "experimentId"
    ConfigVersion ||..o{ Run : "configVersionId"
    Experiment ||..o{ Run : "experimentId"
    Project ||..o{ Run : "projectId"
    Experiment ||..o{ RunEvent : "experimentId"
    Trial |o..o{ RunEvent : "trialId"
    Account |o..o{ RunEvent : "byId"

    %% Trials and traces
    TaskVersion ||..o{ Trial : "taskVersionId"
    ModelEntryVersion |o..o{ Trial : "modelEntryVersionId"
    CapabilityEntry |o..o{ Trial : "adapterEntryId"
    CapabilityEntry |o..o{ Trial : "pairEntryId"
    ConfigVersion ||..o{ Trial : "configVersionId"
    Run |o..o{ Trial : "runId"
    CrossCheck |o..o{ Trial : "crossCheckId"
    Account ||..o{ Trial : "createdById"
    Project ||..o{ Trial : "projectId"
    Trial ||..o{ Attempt : "trialId"
    Attempt ||--o{ TraceEvent : "attemptId"
    Attempt ||--o{ ModelCall : "attemptId"
    TraceEvent ||--o| ModelCall : "attemptId, position"
    TaskVersion ||..o{ TrialScore : "taskVersionId"
    ModelEntry |o..o{ TrialScore : "judgeModelEntryId"
    Trial ||--o{ TrialScore : "trialId"
    ScoreVersion |o..o{ TrialScore : "scoreVersionId"
    ModelEntry |o..o{ ScoreVersion : "judgeModelEntryId"
    Experiment ||..o{ ScoreVersion : "experimentId"
    Trial ||..o{ OracleAssessment : "trialId"
    ScoreVersion ||..o{ OracleAssessment : "scoreVersionId"
    Account |o..o{ OracleAssessment : "submittedById"

    %% Diagnostics
    Trial ||..o{ CrossCheck : "trialId"
    Account ||..o{ CrossCheck : "startedById"
    Trial ||--o{ CrossCheckEstimate : "trialId"
    Account ||--o{ CrossCheckEstimate : "byId"
    Trial ||--o{ SuggestionResponse : "trialId"
    Account ||..o{ SuggestionResponse : "byId"
    TaskVersion ||..o{ Diagnosis : "taskVersionId"
    Trial ||..o{ Diagnosis : "trialId"
    CrossCheck |o..o{ Diagnosis : "crossCheckId"
    SuggestionResponse |o..o{ Diagnosis : "trialId, suggestionId"
    Account ||..o{ Diagnosis : "byId"
    Trial ||..o{ FailureLabel : "trialId"
    Account |o..o{ FailureLabel : "byId"
    Experiment ||..o{ RevisedResults : "experimentId"
    Diagnosis ||..o{ RevisedResults : "diagnosisId"
    Trial ||..o| AddedReply : "trialId"
    Account ||..o{ AddedReply : "accountId"

    %% Reports and calibration
    Experiment ||--o| ReportDraft : "experimentId"
    Experiment ||--o{ ReportVersion : "experimentId"
    Account ||..o{ ReportVersion : "publishedById"
    ReportVersion ||..o{ ReportDecision : "experimentId, number"
    Account ||..o{ ReportDecision : "accountId"
    Account ||..o{ CalibrationLabel : "accountId"
    ModelEntry ||..o{ JudgeCalibration : "modelEntryId"
    Project |o..o{ JudgeCalibration : "projectId"

    %% Deployments
    ConfigVersion ||..o{ Deployment : "configVersionId"
    Account |o..o{ Deployment : "archivedById"
    Project ||..o{ Deployment : "projectId"
    ConfigVersion ||..o{ DeploymentChange : "configVersionId"
    Deployment ||..o{ DeploymentChange : "deploymentId"
    Account ||..o{ DeploymentChange : "changedById"
    Deployment ||..o{ ApiKey : "deploymentId"

    %% Conversations
    Deployment |o..o{ Chat : "deploymentId"
    Chat ||..o{ ChatSession : "chatId"
    ChatSession ||..o{ ChatReply : "sessionId"
    ChatReply ||--o{ ChatTraceEvent : "replyId"
    ChatReply ||--o{ ChatModelCall : "replyId"
    ChatTraceEvent ||--o| ChatModelCall : "replyId, position"

    %% Spend and usage
    ModelEntryVersion ||--o{ TracePrice : "modelEntryVersionId"
    Experiment ||--o{ TracePrice : "experimentId"
    ModelEntry ||..o{ PlatformModelCall : "modelEntryId"
    Trial |o..o{ PlatformModelCall : "trialId"
    Project |o..o{ PlatformModelCall : "projectId"
    Account ||..o{ ProjectBudget : "savedBy"
    Project ||..o{ ProjectBudget : "projectId"
    Project ||--o{ BudgetAlert : "projectId"
    Project ||--o{ DeletedSpend : "projectId"

    %% Accounts and access
    Account ||--o| PasswordLink : "accountId"
    Account ||..o{ Session : "accountId"
    Account |o..o{ Project : "archivedById"
    Account ||..o{ Project : "createdById"
    Account ||--o{ ProjectRole : "accountId"
    Project ||--o{ ProjectRole : "projectId"
    Invitation ||..o{ InvitationLink : "invitationId"

    %% Administration
    Account ||--o{ EmailOptOut : "accountId"
```

</details>

[Back to design](../design/design-document.md) · [Grading and statistics](./methods.md) · [Known limits](../known-limits.md)
