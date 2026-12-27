CREATE TABLE "DemoPage" (path text PRIMARY KEY, answer json NOT NULL);
CREATE TRIGGER insert_only BEFORE UPDATE OR DELETE ON "DemoPage" FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE UNIQUE INDEX one_demo ON "Project"(demo) WHERE demo;
