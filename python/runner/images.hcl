# How a runner image is built. build-images reads this together with one harness's manifest.json,
# whose fields become the variables `name` and `image`. Paths start at python/.

variable "TAG" {}

# What every runner image starts from: `FROM runner`.
target "runner" {
  context = "."
  target  = "runner"
}

target "harness" {
  context  = "harnesses/${name}"
  contexts = { runner = "target:runner" }
  tags     = ["${image}:${TAG}"]
  output   = ["type=docker"]
}
