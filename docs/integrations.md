# API and MCP

Workspace owners and admins can create keys at **API & MCP** (`/integrations`).
The UI offers 30, 60 or 90 days (default: 30). The API accepts whole days from
1 to 90. Existing keys are never extended. Copy the token at creation; only its
SHA-256 hash is stored. Revocation takes effect on subsequent authenticated requests.
Use HTTPS and never put a token in a URL, source control, screenshots or prompts.
Keys belong to the workspace, not their creator, and remain valid until expiry,
revocation or workspace deletion. Review keys when team members leave.

A key has one of two access levels:

- **Read only** sends `["campaigns:read"]`. It can read campaigns, accounts and
  posts, and cannot change anything.
- **Read and write** sends `["campaigns:read", "campaigns:write"]`. A write key
  always includes read access; `["campaigns:write"]` on its own is rejected with
  `400 Invalid key configuration`. The key list shows
  `campaigns:read · campaigns:write`.

The write scope is opt-in and shown in a separate confirmation before creation.
REST `/api/v1/campaigns` stays read-only for every key: only MCP exposes writes.

Apply migrations and regenerate Prisma before starting the new web version:

```sh
npm run db:migrate
npm run db:generate
```

Two additive migrations ship with this version. One creates `ServiceKey`. The
other adds `Automation.openingDmReadFallback` as `BOOLEAN NOT NULL DEFAULT true`,
so every existing campaign keeps the current read fallback. Neither changes
campaign data, authentication providers or message delivery beyond that flag.
`REDIS_URL` is required for service requests. Each key allows 120 requests per
fixed 60-second window. Redis failures reject requests with 503 instead of
disabling the limiter.

## MCP clients

Connect to `https://YOUR-DOMAIN/api/mcp` using Streamable HTTP and a custom header:

```text
Authorization: Bearer <service-key>
```

There is no OAuth server, dynamic client registration or token in the URL.
In Claude, use **No authentication** plus this custom request header **only if
your client offers request headers**. Clients requiring OAuth are not supported.
Never switch to public access to work around a client limitation.

A read key sees 5 tools and the instructions say the server is read-only. A read
and write key sees 8 tools. Write tools are absent from `tools/list` without the
scope, and calling one anyway returns `isError` with
`Missing scope: campaigns:write`. Every tool accepts strict JSON only: unknown
properties are rejected. Justification annotations are hints for the client;
`requireScope` enforces access on the server.

| Tool | Input | Declared annotations |
|---|---|---|
| `list_campaigns` | `{}` | read-only, non-destructive, idempotent, closed world |
| `get_campaign` | `{ "id": "..." }` | read-only, non-destructive, idempotent, closed world |
| `get_campaign_stats` | `{ "id": "..." }` | read-only, non-destructive, idempotent, closed world |
| `list_instagram_accounts` | `{}` | read-only, non-destructive, idempotent, closed world |
| `list_instagram_posts` | `{ "instagramAccountId": "...", "limit": 1–50 }` | read-only, non-destructive, idempotent, open world |
| `create_campaign` | see below | not read-only, non-destructive, **not idempotent**, closed world |
| `update_campaign` | `{ "id": "...", ...fields }` | not read-only, **destructive**, idempotent, closed world |
| `set_campaign_status` | `{ "id": "...", "isActive": true }` | not read-only, non-destructive, idempotent, closed world |

Read tools: `list_campaigns` returns up to 100 compact summaries, newest first.
`get_campaign` adds the full settings, ordered `trackedLinks`, the legacy
`trackedDestinationUrl`, `secondaryDestinationUrl` and `secondaryButtonLabel`,
plus `postScope` (`specific` | `any` | `next_reel`), `deliveryMode`,
`openingDmReadFallback` and `links: [{ position, url, label }]`. Each
`links[].label` is the title the worker sends, capped at 20 characters; missing
links are `[]` or `null`, never invented. `get_campaign_stats` returns aggregate send statuses and
raw link requests, which include previews and repeated clicks, not unique
recipients. `list_instagram_accounts` returns `id`, `username`, `name`,
`provider` and `connectedAt`, without tokens or provider account ids.
`list_instagram_posts` returns each post with its `assignedCampaigns`, the
`anyPostCampaigns` list and provider `limitations`; `limit` defaults to 25 and
caps at 50. A provider failure returns `Failed to fetch Instagram posts` without
credentials or internals.

### Creating a campaign

`create_campaign` requires `instagramAccountId`, `name`, `dmMessage`, `postScope`
and `deliveryMode`. `postScope: "specific"` also requires `postId`; get it from
`list_instagram_posts` because ids are not checked against Meta. Optional fields
and defaults: `goal`, `postUrl` (http or https, up to 2048 characters),
`keywords` (up to 10, 50 characters each; required unless `matchAnyWord` is
`true`), `matchAnyWord: false`, `wholeWordMatch: true`, `dmTriggerEnabled: false`,
`openingDmMessage`, `openingDmButtonLabel`, `openingDmReadFallback: true`,
`links`, `requireFollow: false`, `followPromptMessage`,
`followPromptButtonLabel`, `followUpEnabled: false`, `followUpMessage`,
`followUpDelayMinutes: 0` (0–1440), `publicReplyEnabled: false`,
`publicReplyMessages: []` (up to 10, 1000 characters each), `defaultLocale: "es"`
and `isActive: true`.

`isActive` defaults to `true`, so the campaign starts replying to comments as
soon as it is created. Pass `false` to create it paused. A campaign whose
`postId` is already used by another campaign on the same account is still
created; the response adds a warning with that campaign's name and id.

### Delivery mode

- `click_to_reveal` keeps the link behind an opening DM button. It needs at least
  one tracked link. A commenter receives the opening DM, then taps the button to
  get the reveal, with the follow gate if `requireFollow` is on.
- `direct` sends the link in the first reply and clears
  `openingDmMessage` and `openingDmButtonLabel`. Links are optional, so a text
  reply with no buttons is valid.

`deliveryMode` applies to the comment trigger only. `dmTriggerEnabled` campaigns
always answer a matching incoming DM directly, whatever the delivery mode.
`get_campaign` derives `deliveryMode` from the stored fields: `click_to_reveal`
only when `openingDmEnabled` is true and both opening texts are present.

### Default copy and locale

`defaultLocale` is `"es"` by default and also accepts `"en"`. It applies only to
copy the MCP call leaves out; it does not change the dashboard language. Explicit
text always wins. On update, stored text is kept before any default is applied.

| Field | `"es"` | `"en"` |
|---|---|---|
| `openingDmButtonLabel` | `Obtener el link` | `Send me the link` |
| `openingDmMessage` | `¡Gracias por comentar! Tocá el botón de abajo y te paso el link.` | `Thanks for commenting! Tap the button below and I'll send you the link.` |
| Label of one link without `label` | `Abrir link` | `Open link` |

`openingDmReadFallback` defaults to `true` and is used by `click_to_reveal`
campaigns. When it is on, a commenter who reads the opening DM without tapping
receives the reveal after a fixed 5 minutes. Set it to `false` to stop that
fallback; the delay is not configurable. It does not affect `direct` campaigns
or `dmTriggerEnabled` replies.

### Links and Meta limits

`links` holds up to 3 tracked `web_url` buttons, each `{ url, label? }`; it may
be empty with `direct`. URLs must be http or https and at most 2048 characters. A
button title is at most 20 characters. With one link the `label` is optional and
falls back to the locale default. With two or three links every `label` is
required so the buttons can be told apart. With at least one link, `dmMessage`
is capped at 640 characters; without links, `dmMessage` allows 1000.
`openingDmMessage` is always capped at 640. A fourth link is rejected with a
message pointing to plain text in `dmMessage` or a single resources page,
because Meta allows at most 3 buttons.

On `update_campaign`, sending `links` replaces the whole list: `[]` removes every
link. A position that stays keeps its slug and clicks even if its URL changes;
removed links delete their `LinkClick` rows through the database cascade, which
is why the tool declares `destructiveHint: true`. Leaving `links` out keeps the
current links untouched. Do not send `links` together with the legacy
`trackedDestinationUrl`, `secondaryDestinationUrl`, `secondaryButtonLabel` or
`linkButtonLabel` fields; the service rejects that combination.

`update_campaign` changes only the fields sent and is idempotent. `deliveryMode`
is optional: switching to `click_to_reveal` without opening texts applies the
locale defaults; switching to `direct` clears them. `set_campaign_status` pauses
or resumes a campaign and returns `{ id, isActive, changed }`; repeating the
current state returns `changed: false`. `create_campaign` and `update_campaign`
return the refreshed campaign and the duplicate-post `warnings` list.

## REST

Use the same Bearer header:

```text
GET /api/v1/campaigns
GET /api/v1/campaigns?id=<campaign-id>
GET /api/v1/campaigns?id=<campaign-id>&stats=1
```

REST remains read-only; it has no create, update or status endpoint. Responses
use `{ "data": ... }`. Lists are capped at 100; pagination is not yet provided.
Detail responses use an explicit safe projection: no provider tokens,
report-share secrets, recipient logs or account relations, and they include the
same `postScope`, `deliveryMode`, `openingDmReadFallback` and `links` fields as
`get_campaign`. A campaign outside the key's workspace returns 404.
Invalid/expired/revoked keys return 401, missing scope returns 403, rate limits
return 429. Results are `Cache-Control: no-store`.

Admin key management uses session authentication at `/api/integrations/keys`:
GET lists metadata and scopes (never hashes/tokens), POST creates a key, DELETE
with `?id=` revokes it. A supplied Origin must match `NEXTAUTH_URL` (or the
request origin). JSON request bodies are bounded to 64 KiB including
streamed/chunked requests.

## Verification

`npm test` includes mocked authentication, route, MCP and worker tests. Set
`TEST_DATABASE_URL` to a disposable local PostgreSQL database to also exercise
full migrations, workspace isolation, deterministic link ordering and fixed key
expiration. The DB suites create and remove their own schemas.

For actual HTTP verification of a read-only key, migrate a **disposable local**
database, start the web app with that `DATABASE_URL`, local `REDIS_URL` and
loopback `NEXTAUTH_URL`, then run:

```sh
TEST_BASE_URL=http://127.0.0.1:3317 \
TEST_DATABASE_URL=postgresql://postgres:local-test@127.0.0.1:54456/postgres \
npx tsx scripts/verify-readonly-integrations.ts
```

The script refuses non-loopback URLs, creates dummy fixtures and keys, and
removes its test user/workspace in `finally`. It must never run against a real
deployment, including one tunneled through localhost.

To check the write tools without risking a live campaign:

1. Use a disposable local database, a loopback app URL and test credentials.
   Never point this at production, a real deployment or a real Instagram
   account, and keep the test account disconnected from real messaging.
2. Create a **Read and write** key at `/integrations` and connect an MCP client.
   Confirm `tools/list` returns 8 tools.
3. Call `create_campaign` with `isActive: false`, for example
   `{ "instagramAccountId": "<id>", "name": "Local MCP check", "postScope": "any",
   "deliveryMode": "direct", "dmMessage": "Thanks for commenting! Here is the link.",
   "keywords": ["local-test"], "links": [{ "url": "https://example.com/" }],
   "isActive": false }`.
4. Read it with `get_campaign` and confirm `isActive: false`,
   `deliveryMode: "direct"` and the link label (`Abrir link` with the default
   locale, `Open link` with `defaultLocale: "en"`).
5. Call `set_campaign_status` with `true`, then again with `true`: the first
   returns `changed: true`, the second `changed: false`. Pause it again with
   `false`.
6. There is no delete tool, so remove the test campaign from the dashboard or
   discard the disposable database.

Keep the campaign paused while you inspect it. An active campaign can reply to
real comments; these tools themselves never send a message.
