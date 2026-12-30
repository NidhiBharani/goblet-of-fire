# The platform reads only the records it writes today

The first versions stored agents, agent profiles and one combined config. [ADR-0016](0016-compose-configs.md) replaced them with pairs of model and harness configs, but the older routes, columns and fallbacks stayed. Every reader had to handle two shapes, and a missing value could mean an old record or a fault. The owner chose to move any data worth keeping by hand, so we remove the older shapes completely.

## Decisions

- Every config version names a model config version and a harness config version. Every deployment, deployment change and API key names what it uses. The database enforces this, and no reader fills a gap with a default.
- Agents, agent profiles, the shared Chat and API publication and their routes are gone. Old addresses answer 404.
- One forward migration removes the tables and columns. It stops and names what it found when an older record still holds data, and changes nothing. Move or delete those records, then run it again.
- A later change of a stored shape converts or refuses existing rows in its own migration. Code that tolerates two shapes is not a substitute.

## Consequences

This supersedes one sentence of [ADR-0015](0015-configs-and-deployments.md): an installation no longer keeps publications and evidence from before the config split. Records made under the current design keep every guarantee, including insert-only versions, locked plans and deletion history.

The recorded demo holds only current page shapes. A change to those shapes needs a new recording.
