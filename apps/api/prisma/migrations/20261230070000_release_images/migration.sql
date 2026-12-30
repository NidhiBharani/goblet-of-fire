-- Every release has an image of its own. The first builds named the image without its release,
-- and that name is no longer built.
BEGIN;

ALTER TABLE "HarnessBuild" DISABLE TRIGGER insert_only;
UPDATE "HarnessBuild" SET image = image || '-' || regexp_replace(version, '[^a-z0-9.]', '-', 'g')
  WHERE NOT starts_with(reverse(image), reverse('-' || regexp_replace(version, '[^a-z0-9.]', '-', 'g')));
ALTER TABLE "HarnessBuild" ENABLE TRIGGER insert_only;

COMMIT;
