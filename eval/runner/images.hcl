# One image per version.
# The fields come from one manifest.json. Paths start at eval/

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
  tags     = ["${image}-${regex_replace(release, "[^a-z0-9.]", "-")}:${TAG}"]
  output   = ["type=docker"]
}
