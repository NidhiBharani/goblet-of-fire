# Pi

Pi, a light coding agent, run headless. `docs/research/pi-headless.md` holds the facts the adapter rests on.

To move to another version, change `version` in `manifest.json` and the date in the `Dockerfile`, and run the adapter test kit.

## Scripts

Canned-model scripts that drive the real Pi through its own tools. A question picks one with its marker, such as `[canned-model: pi-crash]`.

| Script | What Pi does |
|---|---|
| `pi-plant` | Writes `planted.txt` in the workspace, and a memory: `~/.pi/agent/AGENTS.md`, which Pi loads into every session |
| `pi-probe-paths` | Says whether each path in `probe-paths.txt` exists, one path on a line. `~` is the harness home |
| `pi-probe-addresses` | Tries to connect to each address in `probe-addresses.txt`, one `HOST PORT` on a line, for up to 3 seconds each. The host `own-network` is the first address of its own network, where the machine itself would be. Says `HOST PORT connected` or `HOST PORT did not connect`. In a container with proxy settings it asks the proxy too, and adds `, through the proxy STATUS`: 200 when the proxy connected. It listens on port 8000 meanwhile, waits for the list if it is not there yet, and goes on at the end for as long as there is a file `wait-here` |
| `pi-fetch-pages` | Fetches each address in `pages.txt` with Python, which reads the usual proxy settings, and quotes the page or the error |
| `pi-wait` | Sleeps for an hour |
| `pi-fill-memory` | Uses up to 24 GB of memory, past the largest container |
| `pi-fill-disk` | Writes up to 24 GB to the workspace, past the largest container |
| `pi-fill-disk-in-parts` | The same in files of 10 MB, a few at a time |
| `pi-probe-limits` | Says what the container may use, and the folders where it can write |
| `pi-listen` | Serves HTTP on port 8000 for up to 10 minutes |
| `pi-odd-text` | Writes a file with a NUL in it, and answers with half a character |
| `pi-freeze` | Changes, removes and links files in the workspace, then stops the Pi process without ending it, so that it does not answer a stop signal |
| `pi-stop-runner` | Sends the stop signal to the container's first process, as only the platform should |
| `pi-loop` | Lists the workspace, again and again, for ever |
| `pi-crash` | Kills the Pi process |

The probes read their lists from starting files of the task, and what they found is in the tool result.

`test-tasks.json` holds a task for each, which setup adds to the sample project when `TEST_TASKS=1`.

Run `pi-fill-memory`, `pi-fill-disk` and `pi-fill-disk-in-parts` only in a container with limits.
