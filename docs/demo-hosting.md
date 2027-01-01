# The test deployment

**Read this when** you deploy, update, reset or fill the test deployment, or give someone its address.
**Related:** [architecture.md § Environments and hosting](./architecture.md#environments-and-hosting), [D20](./decisions.md).

---

## What it is

COAL running online, the same way it runs locally, so a few people can try it and give feedback ([D20](./decisions.md)). It is **not** production:

- **made-up data only**, as in local work;
- sign-in is by name, so anyone with the address can sign up;
- uploads aren't scanned for viruses, and show "not scanned";
- the address is one Railway gives, not COAL's own domain (I6). Passkeys registered here will be registered again later.

It runs on [Railway](https://railway.com), in the project `coal-demo`, in Singapore (the closest region to India). The commands below use the Railway CLI: install it (`brew install railway`), then run `railway login` and `railway link` (choose `coal-demo`) once in the repository folder.

**The address isn't written in the repository** because the repository is public. Find it in Railway under `web` → Settings → Networking, or with `railway domain list --service web`. Share it only with the people testing.

## The pieces

They are the same as in local work ([architecture.md](./architecture.md#environments-and-hosting)).

| Railway service | What it is | Built from |
|---|---|---|
| `Postgres` | PostgreSQL 18, with its volume | Railway's PostgreSQL template |
| `coal-files` | File storage: a Railway bucket (S3-compatible). It stands in for MinIO | Railway |
| `gotenberg` | Turns Word files into PDFs. Private | `gotenberg/gotenberg:8` |
| `backend` | The API and the worker in one process, as `pnpm dev` runs them: it migrates the database on every start, then loads the sample templates and the made-up holidays. Private | [backend/Dockerfile](../backend/Dockerfile) |
| `web` | The website, with the only public address. It forwards `/api/v1` to the backend over Railway's private network | [web/Dockerfile](../web/Dockerfile) |

## Settings

Set in Railway (`railway variable list --service …`), never in the repository. Anything not listed keeps its default from `backend/src/core/config.ts`.

| Service | Setting | Value |
|---|---|---|
| `backend` | `RAILWAY_DOCKERFILE_PATH` | `backend/Dockerfile` |
| | `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` |
| | `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | `${{coal-files.ENDPOINT}}` and the bucket's other values |
| | `S3_FORCE_PATH_STYLE`, `S3_CREATE_BUCKET` | `false`, `false` |
| | `GOTENBERG_URL` | `http://${{gotenberg.RAILWAY_PRIVATE_DOMAIN}}:3000` |
| | `MODEL_CONVERT_MAX_MB`, `MODEL_CONVERT_TIMEOUT_MS` | Optional (50, and 3 minutes). The largest STEP file COAL makes a 3D view of. A 23 MB model takes about half a gigabyte of memory for half a minute, beside the API: lower the limit if the service has little memory ([the 3D view](./documents-and-signing.md#the-3d-view-of-a-model)) |
| | `DESIGN_BUILD_TIMEOUT_MS` | Optional (2 minutes). How long COAL's own build of a design may take ([designs.md](./designs.md#coals-own-build)). Two run at once, each with about half a gigabyte: for a second or two for a plate, and up to half a minute for a cage covered in teeth. The part's threads come on top, in a time of their own, and take a gigabyte for a part with many, which then runs alone ([what threads cost](./threads.md#what-threads-cost)). ⚠ Not measured on this server yet. Should the build's process die over them, the part stands with its threads only marked. When a thread went wrong or had no time left, the log has one line that begins *threads of a part COAL built*, with why, how long it took and how much memory. A longer time here needs a longer one in the website too, which gives up after five minutes (`proxyTimeout` in `web/next.config.ts`) |
| | `COOKIE_SECURE` | `true` |
| | `AI_PROVIDER`, `ANTHROPIC_API_KEY`, `ANTHROPIC_WORKSPACE_ID` | `anthropic`, and the key. Leave the workspace out unless the key needs one: it must belong to the key's own account, or every call fails. Change the two together. Never the Copilot stand-in ([D19](./decisions.md)) |
| | `NCBI_API_KEY`, `OPENALEX_API_KEY`, `RESEARCH_CONTACT_EMAIL` | Optional, for research ([research.md](./research.md#where-it-searches)): NCBI's free key raises its limit, OpenAlex (engineering papers) is searched only with its free key, and NCBI and Crossref ask for a contact address. Research works without them, only on `anthropic` |
| | `AI_WEB`, `AI_WEB_LOOKUPS_PER_REPLY`, `AI_WEB_MAX_SEARCHES`, `AI_WEB_MAX_PAGES`, `AI_WEB_TIMEOUT_MS`, `AI_MODEL_WEB` | Optional. Looking things up on the web is on by default (`true`, 3 lookups per reply, 5 searches and 5 pages each, 2 minutes a lookup). **If these were set by hand in Railway to the old values (`AI_WEB_LOOKUPS_PER_REPLY=2`, `AI_WEB_TIMEOUT_MS=60000`), remove them or set the new ones**: a variable that is set wins over the default and works only on `anthropic` ([workstation-and-ai.md](./workstation-and-ai.md#looking-things-up-on-the-web)). `false` switches it off for everyone. ⚠ Anthropic's web search and web fetch may need switching on in the organisation's Anthropic Console |
| `web` | `RAILWAY_DOCKERFILE_PATH` | `web/Dockerfile` |
| | `COAL_API_URL` | `http://backend.railway.internal:4000`. Read when the website is **built**, so a change needs a rebuild |
| | `PORT` | `3000`, the port of the public address |

`NODE_ENV` isn't set, so the backend runs as it does locally. In production mode it would refuse to start without a virus scanner.

The browser uploads to the bucket and reads PDFs from it through short-lived links, so the bucket has a CORS rule that lets the website's address use `GET`, `PUT` and `HEAD`. If the website's address changes, set the rule again. From `backend/`:

```sh
railway run --service backend -- node --input-type=module -e '
import { S3Client, PutBucketCorsCommand } from "@aws-sdk/client-s3";
const e = process.env;
await new S3Client({ endpoint: e.S3_ENDPOINT, region: e.S3_REGION,
  credentials: { accessKeyId: e.S3_ACCESS_KEY_ID, secretAccessKey: e.S3_SECRET_ACCESS_KEY } })
  .send(new PutBucketCorsCommand({ Bucket: e.S3_BUCKET, CORSConfiguration: { CORSRules: [{
    AllowedOrigins: ["https://<the website address>"], AllowedMethods: ["GET", "PUT", "HEAD"],
    AllowedHeaders: ["*"], MaxAgeSeconds: 3000 }] } }));'
```

## Reading what people reported

A thumbs down on a reply asks the person what was wrong. To read those, and the replies that went wrong by themselves ([ai-issues.md](./ai-issues.md#how-a-report-reaches-the-register)), point the command at the deployment's database from your own computer:

```
DATABASE_URL="<the Postgres service's public connection URL, from Railway>" pnpm --filter @coal/backend ai:reports --since=2026-12-01
```

It only reads. It writes `private/ai-reports/ai-reports-<date>.md` and `.json`, which hold what people typed and are never committed. `--since` is the first day wanted; without it, the last 14 days.

## Updating it

**Push to `main`.** When all of CI passes, Railway rebuilds `backend` and `web` ("Wait for CI" is on), and the backend migrates the database as it starts. CI runs in parts, side by side ([architecture.md § Stack](./architecture.md#stack)): one that fails keeps the whole deployment back. To roll back, redeploy an earlier deployment in Railway.

- **Route files.** A loaded route version is never changed ([architecture.md](./architecture.md#the-process-engine)). If a loaded route file is edited in place, the backend refuses to start: change the route on the [route page](./route-page.md), or [start again](#starting-again). Once the route has been changed on the page, its files are not loaded again. Starting again gives back the route in the files, without the changes made on the page.
- **Logs:** `railway logs --service backend` (add `--build` for the build).

## Filling it with made-up data

`railway ssh` needs your SSH key registered once: `railway ssh keys add` (add `--key` and the path if you have several keys, and `-i` with the same key to `railway ssh`).

Once, on an empty database, after the backend has started:

```sh
railway variables set ADMIN_SWITCHING=true --service backend   # once, for the demo's admin
railway ssh --service backend -- pnpm seed:demo
```

It makes 29 made-up people, one for each seat the chart's headcount fills, and four projects, some of them late; the two Spine projects have milestones, one of them already late, the Trauma project has none yet, and the Arthroscopy project started half a year ago. So that [My team](./my-team.md) has a past to show, it also makes half a year of work given by each manager to their people: most finished on time, some late with a reason, a few reopened, a few still open past their date; a step its signer returned; and design work finished late with its cause recorded. Each document a finished step needed is a short made-up Word file, turned into its PDF as Jayon's own files are, so every document opens and previews; Gotenberg must be running while it seeds. All of them have a single first name: *Vera* (the VP), *Hari* (the R&D Head), *Leela* (the Spine Lead) and so on; the command prints them. With `ADMIN_SWITCHING` on it also makes *Admin*: sign in as Admin, and move between everyone without signing out ([roles-and-access.md](./roles-and-access.md#switching-people-for-the-demo)). People can also sign up with their own name and a position.

## Before the hand-off

Moving between people is for the demo only ([P113](./decisions.md)). The admin account itself stays: it sets COAL up ([P149](./decisions.md)). Before COAL goes to Jayon:

1. Remove `ADMIN_SWITCHING` from `backend` (or set it to `false`) and redeploy. `POST /auth/switch` refuses everyone, any session reached by switching stops working, and the admin only sets COAL up.
2. Take the demo code out: `POST /auth/switch` and its permission, `sessions.switched_by_id`, `Actor.switcherId`, the admin's reading of the org chart, `PersonSwitcher`, and `ADMIN_SWITCHING` itself. They are listed in P113. The `admin` role and position stay.
3. Empty the database of made-up data ([starting again](#starting-again)) before anyone enters real data.

## Starting again

To empty the database and fill it again:

1. Make a new, empty database:

   ```sh
   railway ssh --service Postgres -- psql -U postgres -d postgres \
     -c "DROP DATABASE railway WITH (FORCE)" -c "CREATE DATABASE railway"
   ```

2. Restart the backend so it migrates the empty database: `railway redeploy --service backend --yes`.
3. Fill it again, as [above](#filling-it-with-made-up-data).

Files already in the bucket stay there, unused. That's harmless with made-up data.

## Things to know

- **Cost.** Railway's trial credit covers the first weeks. After that, the Hobby plan costs US$5 a month, including US$5 of usage. Check with `railway usage`.
- **AI spending.** Each person may spend US$5 a day ([D18](./decisions.md)), and every new account gets its own allowance. If the address spreads, turn the AI off with `AI_PROVIDER=none` on `backend`.
- **Rate limits.** Railway's proxy isn't named in `TRUST_PROXY`, so everyone shares one sign-in counter (20 a minute) and one AI counter ([architecture.md § Security basics](./architecture.md#security-basics)). That's enough for a few people.
- **Company networks that inspect traffic** (such as Netskope on a work laptop) can hold a streamed response until it ends. There, the bell doesn't update live and AI replies appear all at once. Everything else works, and other networks are unaffected. To check, look at who issued the site's certificate: it should be Let's Encrypt.
