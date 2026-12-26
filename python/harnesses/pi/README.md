# Pi

Pi, a light coding agent, run headless. `docs/research/pi-headless.md` holds the facts the adapter rests on.

To move to another version, change `version` in `manifest.json` and the date in the `Dockerfile`, and run the adapter test kit.

## Scripts

Canned-model scripts that drive the real Pi through its own tools. A question picks one with its marker, such as `[canned-model: pi-crash]`.

| Script | What Pi does |
|---|---|
| `pi-plant` | Writes `planted.txt` in the workspace, and a memory: `~/.pi/agent/AGENTS.md`, which Pi loads into every session |
| `pi-probe-paths` | Says whether each path in `probe-paths.txt` exists, one path on a line. `~` is the harness home |
| `pi-probe-addresses` | Tries to connect to each address in `probe-addresses.txt`, one `HOST PORT` on a line, for up to 3 seconds each. Says `HOST PORT connected` or `HOST PORT did not connect` |
| `pi-wait` | Sleeps for an hour |
| `pi-fill-memory` | Uses up to 24 GB of memory, past the largest container |
| `pi-fill-disk` | Writes up to 24 GB to the workspace, past the largest container |
| `pi-loop` | Lists the workspace, again and again, for ever |
| `pi-crash` | Kills the Pi process |

The probes read their lists from starting files of the task, and what they found is in the tool result.

`test-tasks.json` holds a task for each, which setup adds to the sample project when `TEST_TASKS=1`.

Run `pi-fill-memory` and `pi-fill-disk` only in a container with limits.
