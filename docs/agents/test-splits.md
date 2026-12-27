# Assertion map

Where an entry names a block, it includes all the assertions in that block, including the ones inside helpers and loops. Files outside this list keep their tests and assertions in place. The Author, Reviewer and Decision maker journeys are additional checks.

| Original file and test | Destination and setup |
|---|---|
| `e2e/tests/left-behind.spec.ts` · the trials of all the other tests left nothing behind | Same test and poll of containers, networks, gateway tokens and egress rules. When there are no attempts, `cleanup-probe.ts` starts Order total through the API and waits for a real result. |
