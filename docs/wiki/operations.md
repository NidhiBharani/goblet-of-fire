[Wiki](../README.md) / **Operations** · [Quickstart](../../README.md#set-up) · [Proxy link](../reference/proxy-link.md) · [Costs](../cost-estimate.md)

# Run an experiment

| Before locking | Check |
| --- | --- |
| **Tasks** | Publish a task set version. Mark main tasks and choose [repetitions](methods.md#choose-n). Select the baseline before seeing results. |
| **Choose combinations** | Vary a single dimension. Three models × two harnesses × ten tasks × five repeats = 300 trials if all six pairs are distinct. |
| **Preview matrix** | Remove incompatible cells. Equivalent settings share trials. Every additional planned comparison enters the same correction. |
| **Lock plan and run** | Record a hypothesis, spending cap and allowed domains. Verify effective versions under **Results → Task matrix**. |

**Capacity.** The matrix supports 1,000 generated cells, 10,000 comparisons and 20,000 trials. Planning and statistical calibration support 100 comparisons. [Config API](../reference/configs.md)

## Deploy a pair

| Action | Effect |
| --- | --- |
| **Playground → Apply and replay** | Runs the messages again under new settings. The original conversation remains available. |
| **Chat Deployments** or **API Deployments → New deployment** | Select two version IDs. **Not evaluated** means this project lacks scored trials for those exact settings. |
| **Switch versions** or **Restore** | Changes one deployment. Keep its keys and limits. Start a new chat session after a switch. |

## Call an API deployment

Under **API Deployments → API access**, create a key. Keep `GOBLET_KEY` on the server. Set `GOBLET_URL` to the displayed URL ending in `/chat`.

```sh
curl "$GOBLET_URL" \
  -H "Authorization: Bearer $GOBLET_KEY" \
  -H "Content-Type: application/json" \
  -d '{"message":"Which tasks can you help with?","session":"orders-1"}'
```

Omit `session` for a single reply. The response includes the reply, config and files. Replace `/chat` with `/sessions/{session}/files/{path}` to retrieve a file with the same key.

| Error | Recovery |
| --- | --- |
| `409 deployment_changed` | Open a new session against the current versions. |
| `422 config_override` | Send only `message` and optional `session`. Version selection belongs to the deployment. |
| `deployment_disabled` | Check the deployment and its pinned dependencies. |

## Linux server deployment

1. Use a fresh database and `install -m 600 .env.example .env` on first setup only. Set a unique `POSTGRES_PASSWORD`, `ADMIN_EMAIL` and stable `SECRETS_KEY` (`openssl rand -hex 32`).
2. Set `PUBLIC_URL` to the HTTPS origin and `WEB_PORT` to a private listener behind your reverse proxy. Use unique `COMPOSE_PROJECT_NAME`, `IMAGE_TAG` and ports per checkout. Keep the [local inbox](http://127.0.0.1:8025) private. Configure SMTP before inviting users.
3. Start with scripted calls. The [deployment commands](../../package.json) use Node.js 26, pnpm 11, Bash, sudo and Docker. They read the OpenAI key from the invoking user's login profile.

```sh
pnpm goblet up -d --build --wait
pnpm goblet status
pnpm goblet access  # Single-use link, private terminal only
```

<details>
<summary>Storage, upgrades and admin recovery</summary>

Named volumes are the default. To use local directories, set `POSTGRES_DATA=./data/postgres` and `REDIS_DATA=./data/redis` before first start. Changing paths does not migrate data. Keep `.env` and `data/` private.

Before an upgrade, back up PostgreSQL, pause running experiments and let their current trials finish.

On a clean, compatible deployment run `git pull --ff-only origin main`, then repeat `pnpm goblet up -d --build --wait`. If the migration stops at older records, see [below](#older-records).

For a lost first-admin link use `pnpm goblet run --rm migrate node dist/setup.js --new-link`. The default expiry is 24 hours. Keep setup logs and expanded Compose settings private.

</details>

## Older records

The platform [reads only the records it writes today](../adr/0021-current-records-only.md). A migration that finds older ones names them, changes nothing and keeps the platform from starting.

- **Start again.** Copy out what you need, then start with an empty database. This is the only way when it names live configs, deployment changes, combined configs or reports, because those tables refuse deletion.
- **Continue.** For any other kind, move or delete the named records in PostgreSQL. Then mark the attempt as rolled back, with the migration name from the setup log, and start the platform again:

```sh
pnpm goblet run --rm migrate node_modules/.bin/prisma migrate resolve --rolled-back MIGRATION
pnpm goblet up -d --build --wait
```

## Live calls

Use `pnpm goblet key` to check whether the gateway has a key without printing it or sending a model request.

Keep `CANNED_MODEL=1` and `ALLOW_LIVE_MODEL_CALLS=0` for tests. For an approved run, configure the provider, set `CANNED_MODEL=0` and `ALLOW_LIVE_MODEL_CALLS=1`, then recreate services. Restore the disabled settings and recreate the gateway afterwards.

| Route | Credentials |
| --- | --- |
| House model · GPT-6 Luna | `OPENAI_API_KEY` on the gateway |
| Mistral 5 Nano and other proxy models | `PROXY_LINK_URL` and `PROXY_LINK_KEY` |

**Timeout precedence.** Experiment or Playground override → model config → saved proxy → environment. Each streamed chunk resets the silence timer. The trial deadline can expire first. [Defaults](../../.env.example)
