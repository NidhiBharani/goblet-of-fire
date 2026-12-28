-- Whole-version readers need the ordered snapshot in one query. Generate searchable
-- TaskStep rows in the same insert, never from a second write by the application.
ALTER TABLE "TaskVersion" ADD CONSTRAINT "steps_present"
  CHECK (jsonb_typeof("stepData") = 'array' AND jsonb_array_length("stepData") > 0);

CREATE FUNCTION index_task_steps() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "TaskStep"
  SELECT (jsonb_populate_record(NULL::"TaskStep", step || jsonb_build_object(
    'taskVersionId', NEW.id, 'position', ordinal
  ))).*
  FROM jsonb_array_elements(NEW."stepData") WITH ORDINALITY AS instructions(step, ordinal);
  RETURN NEW;
END $$;
CREATE TRIGGER index_steps AFTER INSERT ON "TaskVersion"
  FOR EACH ROW EXECUTE FUNCTION index_task_steps();

-- The existing version trigger permits deletion only by the item removal flow.
ALTER TABLE "TaskStep" DROP CONSTRAINT "TaskStep_taskVersionId_fkey",
  ADD CONSTRAINT "TaskStep_taskVersionId_fkey" FOREIGN KEY ("taskVersionId")
  REFERENCES "TaskVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE TRIGGER insert_only BEFORE INSERT OR UPDATE OR DELETE ON "TaskStep"
  FOR EACH ROW WHEN (pg_trigger_depth() = 0) EXECUTE FUNCTION refuse_change();
