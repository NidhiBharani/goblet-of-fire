# One image per version. The newest also keeps the original name for existing configs.
# The fields come from one manifest.json. Paths start at python/

variable "TAG" {}

# What every runner image starts from: `FROM runner`.
target "runner" {
  context = "."
  target  = "runner"
}

target "harness" {
  matrix = { release = concat([version], try(other_versions, [])) }
  name = "build-${regex_replace(release, "[^a-z0-9]", "-")}"
  args = { HARNESS_VERSION = release }
  context  = "harnesses/${name}"
  contexts = { runner = "target:runner" }
  tags     = concat(["${image}-${regex_replace(release, "[^a-z0-9.]", "-")}:${TAG}"], release == version ? ["${image}:${TAG}"] : [])
  output   = ["type=docker"]
}
