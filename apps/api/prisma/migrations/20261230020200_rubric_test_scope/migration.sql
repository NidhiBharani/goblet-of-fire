-- Null keeps the test on the whole-task assessment.
ALTER TABLE "RubricTest" ADD COLUMN "step" INTEGER CHECK ("step" > 0);
