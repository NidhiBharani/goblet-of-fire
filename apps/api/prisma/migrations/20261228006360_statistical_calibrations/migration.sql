-- CreateEnum
CREATE TYPE "StatisticalCalibrationState" AS ENUM ('waiting', 'not_reachable', 'too_large', 'worked_out');

-- CreateTable
CREATE TABLE "StatisticalCalibration" (
    "experimentId" UUID NOT NULL,
    "state" "StatisticalCalibrationState" NOT NULL,
    "request" JSONB NOT NULL,
    "result" JSONB,
    "workedOutAt" TIMESTAMPTZ(3),

    CONSTRAINT "StatisticalCalibration_pkey" PRIMARY KEY ("experimentId")
);

-- CreateIndex
CREATE INDEX "StatisticalCalibration_state_idx" ON "StatisticalCalibration"("state");

-- AddForeignKey
ALTER TABLE "StatisticalCalibration" ADD CONSTRAINT "StatisticalCalibration_experimentId_fkey" FOREIGN KEY ("experimentId") REFERENCES "Experiment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The experiments that were locked before get one too, as `designOf` in
-- src/experiments/statistical-calibration.ts made it at the time of this migration.
INSERT INTO "StatisticalCalibration" ("experimentId", "state", "request")
SELECT
    "id",
    CASE
        WHEN "tasks" > 2000 OR "trials" > 1000 OR "plannedComparisons" > 100 THEN 'too_large'
        ELSE 'waiting'
    END::"StatisticalCalibrationState",
    jsonb_build_object(
        'tasks', "tasks",
        'trials', "trials",
        'comparisons', "plannedComparisons",
        'effects', '[
            {"baseline_pass_rate": 0.5, "config_pass_rate": 0.5},
            {"baseline_pass_rate": 0.2, "config_pass_rate": 0.8},
            {"baseline_pass_rate": 0.4, "config_pass_rate": 0.8},
            {"baseline_pass_rate": 0.5, "config_pass_rate": 0.75}
        ]'::jsonb,
        'variation', 0,
        'level', COALESCE(("plan" #>> '{analysis,confidenceLevel}')::numeric, 95) / 100,
        'runs', 1500,
        'seed', "seed"
    )
FROM (
    SELECT
        *,
        jsonb_array_length(jsonb_path_query_array("plan", '$.tasks[*] ? (@.main == true)')) AS "tasks",
        ("plan" #>> '{trialsPerTask,main}')::integer AS "trials"
    FROM "Experiment"
    WHERE "lockedAt" IS NOT NULL
) AS "Locked";
