# Recording the demo

During the testing phase, run `pnpm --filter @goblet/api record:demo` on a machine prepared for the whole-platform suite. Commit the resulting `apps/api/demo/recording.json`. Setup reads it on the next start.

The recorder uses the whole-platform Compose fixture with the canned model, real Pi adapter and grading service. Only project pages read as an Engineer are exported. Credentials, accounts, settings outside the experiment and the setup log are excluded. The two configs use different scripted replies to the same ten recall tasks.
