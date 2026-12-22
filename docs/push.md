# Push notifications

The iOS app can get push notifications: news, a new network joining the game, or news of one upcoming network. The app registers its APNs device token with the server, and the server keeps the tokens in Upstash Redis, sorted into sets by topic, APNs environment and time zone, so a sender reads exactly the tokens it needs. `src/lib/push/apns.ts` sends a push through Apple's APNs.

A [campaign](#campaigns) is one notification for many devices, sent right away or scheduled through Upstash QStash: at one instant for everyone, or at the same local time in every time zone. Maintainers make and follow them at `/admin/notifications` or through `/api/admin/notifications` ([admin.md](admin.md#notifications)).

## Registering a device

Two REST operations, both iOS only ([api.md](api.md#push-devices)):

```text
PUT /api/v1/devices/3f9a…c21e
{"environment":"production","locale":"nl","timeZone":"Europe/Amsterdam",
 "network":"nl","topics":["news","upcoming:de"]}

204

DELETE /api/v1/devices/3f9a…c21e

204
```

- **The token** is the hex APNs device token (`deviceTokenSchema`, `src/lib/push/device-schemas.ts`): 32 bytes today, 32 to 100 bytes accepted, since Apple says the length may grow. Upper case is taken and stored lower case.
- **`environment`**: `production` (TestFlight, the App Store) or `development` (a debug build). It picks the APNs host a push goes to.
- **`locale`**: one of the site's locales (`nl`, `en`, `de`, `fr`), for the language of a notification.
- **`timeZone`**: an IANA zone (`TimeZone.current.identifier`), checked against the runtime's time zone data, so a notification can arrive at the same local time everywhere. No UTC offsets: a zone keeps its summer time. It is stored in the runtime's own spelling (`europe/amsterdam` is `Europe/Amsterdam`).
- **`network`**: the network the player plays, one the game has.
- **`topics`** (`pushTopicSchema`): `news`, `new-networks` (any network joins the game) and `upcoming:{network}` (news of one network, such as `upcoming:de` for Germany). `{network}` is an upcoming network's region code in lower case (`upcomingNetworks`, [network-picker.md](network-picker.md)) or a network the game has, so an app subscribed before a network launched keeps that topic after, as long as the network keeps that id. The body takes up to 20 topic-shaped strings (`requestedTopicsSchema`: lower case, digits, `:` and `-`, up to 40 characters); a topic the server does not know is dropped, not refused, so an app that still sends a topic the server has since removed keeps registering. An empty list keeps the device registered with no topic. Each topic counts once.
- **Registering again** replaces the device's fields and topics and refreshes the token. The app registers on every launch and whenever the player changes a topic, and again when iOS hands it a new token (then it removes the old one).
- **Removing** answers 204 for a token the store does not know as well, so the app can retry it without checking.
- **Without Redis**, as on Preview, both answer `service_unavailable` (503), and so does a Redis outage; the app treats it as "try again later" and registers on its next launch ([Errors](api.md#errors)).

## The Redis keys

Every read and write runs inside one of three Lua scripts (`src/lib/push/device-scripts.ts`): `registerScript`, `forgetScript` and `pruneScript`. `src/lib/push/devices.ts` calls them through `DeviceRedis` (`src/lib/push/device-redis.ts`), which needs only `eval`, so an Upstash `Redis` is one as it is.

| Key | Type | Holds |
| --- | --- | --- |
| `device:{token}` | Hash | `environment`, `locale`, `timeZone`, `network`, `topics` (comma-separated) and `refreshedAt` (ms) |
| `topic:{name}` | Set | The tokens subscribed to that topic, such as `topic:upcoming:de` |
| `devices:{environment}` | Set | The tokens of `devices:production` or `devices:development` |
| `tz:{zone}` | Set | The tokens in that time zone, such as `tz:Europe/Amsterdam` |
| `zones` | Set | Every time zone with a token |
| `devices:seen` | Sorted set | Every token, scored by when it was last registered (ms), for dropping stale ones |

- **One atomic step.** A registration reads the device's hash and writes in the same script: the token out of every set it left, into every set it belongs to, its zone into `zones`, the hash replaced, and its `devices:seen` score. Redis runs one script at a time, so two registrations of the same token at the same moment end in the sets of the one that ran last, never in a set both left.
- **A zone leaves `zones`** once its `tz:{zone}` set is empty, checked in the same script that emptied it.
- **What the hash names is cleaned up**: the old memberships are read from the hash's raw fields, so a topic the server has since dropped still leaves its set, and a damaged hash (a field missing) still leaves every set its other fields name.
- **Raw replies.** The Upstash client runs with `automaticDeserialization: false`; the scripts answer integers.
- **Keys built in the script.** The scripts build keys from a device's fields (`topic:…`, `tz:…`) instead of passing them in `KEYS`. Redis allows that outside Cluster mode, which Upstash's databases are not in.
- **Keys are not scoped** by environment the way App Attest's are: use separate Redis databases for Preview and Production, as [api.md](api.md#app-attest) already asks.

## Dropping stale tokens

A token not registered again for 60 days (`deviceStaleAfterMs`) is dropped: the token leaves every set, its hash goes, and its zone leaves `zones` if it was the last. There is no cron for it: every registration drops up to 25 of the oldest stale tokens at the end of its own script, so a `PUT` stays one round trip to Upstash. `pruneStaleDevices(context, limit)` runs the same step on its own, for a scheduled job later. Finding a stale token and dropping it happen in one script, so a token registered again meanwhile is never dropped.

## Who may register a token

The server cannot prove a caller owns a device token: APNs tokens are not signed, and the app has no account. What stands between a caller and the store:

- **The token is hard to guess.** It is 32 random bytes that only the device and Apple know, so changing another device's topics needs its token first.
- **The client key and App Attest** ([api.md](api.md#client-identification)): once App Attest is enforced, only a genuine app installation can call the routes.
- **The rate limit**: 30 calls a minute per IP.
- **Tokens that are not real don't last.** A made-up token gets `400 BadDeviceToken` at its first push and is dropped then. Otherwise it goes after 60 days without a refresh.

A flood of made-up tokens costs Redis space until then. If that ever shows up, the next step is to require App Attest on these two routes even in `observe` mode.

## Sending a push

`ApnsClient` (`src/lib/push/apns.ts`) sends notifications through the APNs HTTP/2 API; `apnsClientFromEnv()` gives the server's one client, kept for the life of the instance, or `null` while the APNs variables are unset or `APNS_PRIVATE_KEY` is not a private key (logged as `APNs key is invalid`).

```ts
const apns = apnsClientFromEnv();
const results = await apns?.sendAll([
    {
        deviceToken,
        environment: "production",
        payload: { aps: { alert: { title, body }, sound: "default" } },
        collapseId: "puzzle-142",
        expiresAt: new Date(Date.now() + 6 * 60 * 60 * 1000),
    },
]);
```

- **The provider token** is an ES256 JWT (`kid` the key ID, `iss` the team ID, `iat`), signed with the `.p8` key and kept for 50 minutes (`providerTokenTtlMs`): APNs refuses one older than an hour and one renewed more often than every 20 minutes. An `ExpiredProviderToken` answer signs a new one and retries once; every send in flight that saw the same token expire shares that one renewal (`providerToken(expired)` only signs while the kept token is still the expired one), so a burst of sends never risks `TooManyProviderTokenUpdates`.
- **One HTTP/2 session per APNs environment** (`api.push.apple.com` for `production`, `api.sandbox.push.apple.com` for `development`), reused for every send and opened again once it closes, errors or gets a GOAWAY. A session with a request that timed out takes no new ones, and one that was idle for more than a minute (`sessionIdleMs`) is replaced: its connection may be dead without a word, after the function was frozen for instance. An idle session is `unref`'d, so it does not keep the process alive.
- **Bounded concurrency**: at most 20 requests in flight (`concurrency`) over both sessions, `send` and `sendAll` alike; each request times out after 10 seconds.
- **Headers**: `apns-topic` (the bundle ID), `apns-push-type` (`alert`, or `background`), `apns-priority` (10 for an alert, 5 for background), and `apns-expiration` and `apns-collapse-id` when given. A payload over 4 KB is refused before it is sent.
- **A refused token is dropped**: `410 Unregistered` and `400 BadDeviceToken` call `forgetRefusedDevice`, which takes the token out of the store, unless the app registered it again after APNs' timestamp. Any other refusal is logged (`APNs request failed`, with the status) and the token kept.
- **It never throws**: each notification answers `sent` (with `apns-id`), `invalid-token` or `failed` (with the status and APNs' reason, or `ConnectionFailed`, `Timeout`, `PayloadTooLarge`, `InvalidTokenFormat`).
- **`retryable`** on a `failed` answer says whether sending it again is safe: APNs answered 429 or a 5xx, refused the stream unread (as past a GOAWAY), or no connection was ever made. A request that went out without an answer (`Timeout`, a connection lost) may have arrived, so it is not.

## Campaigns

`src/lib/push/campaigns.ts` makes, lists, sends and cancels campaigns, counts an audience (`countAudience`, 1,000 devices per script so Redis is never held up for long) and sends a test to one device (`sendTestNotification`); `campaign-schemas.ts` says what one is (`createCampaignInputSchema`):

- **`content`**: a title (up to 100 characters) and a body (up to 500) per locale. English is required; a locale left out gets the English text.
- **`audience`**: `{ kind: "everyone" }`, or `{ kind: "filtered", topics?, networks?, locales? }`. A device without any topic asked for nothing and never gets a campaign, whatever the audience: the privacy policy promises only the notifications someone asked for. A device must match every list given, with any one of its values: `topics: ["news"], networks: ["nl", "be"]` is the news subscribers who play either network. A filter without a list is refused, so a forgotten filter never reaches everyone.
- **`link`**: the page it opens, a path on the site such as `/ret` or `/nl/archief/150`. Never another host.
- **`delivery`**: one of
    - `{ mode: "instant", at? }`: one moment for everyone, an ISO time with its offset. Without `at`, now. A past `at` is refused.
    - `{ mode: "local", localTime, ifPassed }`: when the clock on the device says `localTime` (`2026-12-25T09:00`). In a zone where that moment had passed when the campaign was made, `ifPassed: "send"` sends right away and `"skip"` leaves the zone out.
- **Its status**: `draft` while it is being made, `scheduled` until the first slot starts, `sending` until the last is finished, then `sent`; or `cancelled`. A `draft` is never sent: one that stays was never finished, because Redis failed.
- **Its counts**: `sentCount` is the devices APNs accepted it for, `failedCount` the ones it could not be sent to, dead tokens included.

### The payload

The contract with the iOS app:

```json
{
    "aps": {
        "alert": { "title": "Trackdown", "body": "Rotterdam's metro is here" },
        "sound": "default"
    },
    "link": "/ret",
    "notificationId": "7f1c…"
}
```

- **`link`** is always there: a path on the site, which the app opens when the notification is tapped.
- **`notificationId`** is the campaign's id, a UUID.
- **`apns-collapse-id`** is the campaign's id too, so the same campaign can never show twice on one device.
- **`apns-expiration`** is 24 hours after sending (`expiresAfterMs`): a device that is offline longer never gets it.

### Slots

A slot is one UTC moment a campaign is sent at, named by that moment in milliseconds. `src/lib/push/campaign-slots.ts` works them out, from the runtime's own time zone data:

- An `instant` delivery is one slot. A `local` one has a slot per moment, shared by every zone whose clock says `localTime` then: Amsterdam and Paris are one slot, Kolkata its own on the half hour. Zones where it already passed share the slot "now".
- A time that is skipped when the clock goes forward moves forward by the gap: 02:30 becomes 03:30. A time that comes twice when it goes back is the first of the two.
- Slots cover every zone the runtime knows, about 40 moments, not only the zones with a device today. A device that registers in a new zone after the campaign was made still gets it. A slot without devices costs one QStash message, out of 1,000 a day on the free plan.
- The campaign keeps the slot of each zone, so newer time zone data in a later deploy moves no zone out of its slot. A zone it did not know, such as `Etc/GMT+12`, gets the slot nearest to its own moment (`keptSlotOfZone`). The sender reads which zones have devices from Redis at the slot's moment.

### Scheduling

Vercel's Hobby plan has only a daily cron, so QStash (`src/lib/push/qstash.ts`) calls the site back at each slot's moment.

1. `createCampaign` stores the campaign as a `draft`, then queues every slot of the next 6 days in one batch, one message per slot, to `POST https://www.trackdown.nl/api/internal/notifications/{id}/send?slot={ms}`. QStash's free plan delays up to 7 days. Only then is it `scheduled`. If QStash or Redis fails on the way, the campaign is cancelled, or stays a draft when Redis is down, and `service_unavailable` is thrown, so trying again does not send twice.
2. `GET /api/internal/notifications/arm` runs daily between 10:00 and 11:00 UTC, by day in Europe (`crons` in `vite.config.ts`), and queues the slots that have come within 6 days. A slot that is still unfinished 2 hours after its moment, such as when the site was down for all of QStash's tries, depends on the delivery: an `instant` one is queued again, up to about a day late, and a `local` one is `missed` (logged), since a late push could come in the middle of the night. A `local` slot QStash itself delivers that late is missed as well.
3. QStash calls the send route, which sends the slot. Any answer but a 2xx makes QStash try again, up to 3 times: after 12 seconds, 2.5 minutes and 30 minutes.

Both routes are internal: not in `openapi.json`, and no client key.

- **The send route** checks the `Upstash-Signature` against `QSTASH_CURRENT_SIGNING_KEY` and `QSTASH_NEXT_SIGNING_KEY`, for the public URL with its `slot`. It answers `{ "outcome": "sent" | "done" | "cancelled" | "missing" | "missed" }` with 200, since none of those is worth a retry, 503 for QStash to try again, or 401.
- **The cron route** takes `Authorization: Bearer $CRON_SECRET`, which Vercel sends. It answers `{ "queued", "missed", "failed" }`, with 503 when a campaign failed, or 401, also while the secret is unset.

### Never twice

`sendSlot` works in batches of 200 devices. For each batch, `claimScript` checks every device as it is now (audience and zone) and adds its token to `notification:{id}:sent` **before** anything is sent. A token already there is passed over, so a QStash retry, a slot delivered twice, or a device that moved to a later time zone never gets a second push.

- **One run per slot.** `beginScript` leases the slot to one run for 6 minutes (`slotLeaseMs`), longer than Vercel's Hobby plan lets a function run. A second delivery meanwhile answers 503 and comes back later, so it cannot finish a slot whose pushes are still being given back.
- **Repeated calls.** The Upstash client repeats a call whose answer was lost, even if the script had run. Each claim has an id, kept with its tokens, so a repeat answers the same devices instead of none; and the slot remembers the last claim it counted, so nothing counts twice.

- A push APNs certainly did not take (`retryable`) is taken out of the set again, and the slot answers 503 for QStash to retry. On the last try it counts as failed.
- A push that may have arrived stays claimed and counts as failed. The choice is to miss one rather than send it twice: a function that dies mid-batch loses at most that batch.

### Cancelling

`cancelCampaign` marks the campaign `cancelled` first and then deletes its QStash messages. A message that still arrives sends nothing, and a slot being sent stops at its next batch. If QStash does not delete them that is only logged; cancelling again tries again. A campaign already `sent` stays as it is.

### The campaign keys

Written only by the scripts in `src/lib/push/campaign-scripts.ts`, each one atomic step.

| Key | Type | Holds |
| --- | --- | --- |
| `notification:{id}` | Hash | `status`, `definition` (JSON: the content, audience, link, delivery, `createdBy` and `createdAt`), `zones` (JSON: each zone's slot, `null` when left out), `sent` and `failed` |
| `notification:{id}:slots` | Hash | Each slot (ms): `pending`, `queued:{QStash message id}`, `done` or `missed` |
| `notification:{id}:runs` | Hash | For each slot being sent, `lease:{slot}` (the run and when its lease ends) and `counted:{slot}` (the last claim counted) |
| `notification:{id}:sent` | Hash | The tokens claimed, each with its claim's id. Gone a week after the last claim (`sentKeptSeconds`), as the [privacy policy](about-privacy-terms.md#privacy-policy) says |
| `notifications:open` | Set | The campaigns not yet sent or cancelled, for the daily cron |
| `notifications:all` | Sorted set | Every campaign, scored by when it was made (ms), for the admin's list |

## Configuration

| Variable | What it is |
| --- | --- |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | The Redis database the devices live in, the one App Attest uses (or Vercel's `KV_REST_API_URL` and `KV_REST_API_TOKEN`). Unset, the device routes answer 503. |
| `APNS_KEY_ID` | The APNs auth key's ID. |
| `APNS_TEAM_ID` | The Apple Developer team ID. |
| `APNS_BUNDLE_ID` | The app's bundle ID, `nl.trackdown.Trackdown`: the `apns-topic`. |
| `APNS_PRIVATE_KEY` | The `.p8` file's PEM; its line breaks may be written as `\n`. |
| `QSTASH_TOKEN` | Queues and deletes messages at QStash. Unset, no campaign can be made. |
| `QSTASH_URL` | QStash's API, when the Upstash console lists one. |
| `QSTASH_CURRENT_SIGNING_KEY`, `QSTASH_NEXT_SIGNING_KEY` | What QStash signs its calls with. While either is unset, the send route refuses every call. |
| `CRON_SECRET` | The bearer token Vercel Cron sends. Unset, the cron route refuses every call. |

QStash always calls the production site, so a campaign made on a local server with these set is never sent: production does not find it in its own Redis.

All are Production only and Sensitive ([deploy.md](deploy.md#push-notifications)). The `.p8` key is made for Sandbox and Production, so one key sends to both environments.

## Logs

The token never reaches a log: the device route is logged as the template `/api/v1/devices/{deviceToken}` ([logging.md](logging.md)), and the operation's attributes keep only the network. The `push` logger writes `Push device store failed` (a Redis error, answered 503), `APNs request failed` and `APNs key is invalid`, with the error's type or the HTTP status and nothing else.

Campaigns log `Push campaign store failed`, `Push campaign queue failed`, `Push campaign unqueue failed` (a cancel that left messages at QStash), `Push campaign arm failed`, `Push campaign slot missed` and `Push campaign call refused` (with `qstash_signature` or `cron_secret`), never the text, the id or a token.

## Tests

The store's tests run the real Lua scripts: `LuaDeviceRedis` (`src/test/lua-device-redis.ts`) runs each `eval` on [fengari](https://github.com/fengari-lua/fengari), a Lua VM in JavaScript (a dev dependency, typed in `src/test/fengari.d.ts`), with `redis.call` answered from an in-memory store that keeps Redis's rules: an empty set or hash no longer exists, a missing value is `false` in Lua, and one script runs to its end before the next. fengari runs Lua 5.3 and Redis Lua 5.1; the scripts keep to what both run alike.

- `src/lib/push/device-schemas.test.ts`: tokens of each length, case and shape; valid and invalid time zones, offsets and line breaks among them; the topics, `upcoming:de` known and an unknown network not; an unknown topic taken by the body and a malformed or 21st one refused; the registration body and its refusals.
- `src/lib/push/devices.test.ts`, on `LuaDeviceRedis`: a registration's hash and sets in one script; topics, environment and zone changed, the token moving between sets and an emptied zone leaving `zones`; two registrations of one token at once ending in the last one's sets; a zone kept while another token has it; lower-case tokens, known topics once and canonical zones; no topics; a dropped topic leaving its set; a damaged hash's sets cleaned up; stale tokens dropped in the same script; removal, also of an unknown token; a refused token kept when registered again since, checked in one script; `pruneStaleDevices`' limit; `service_unavailable` without Redis and on a Redis error. On Upstash: the real client, its `fetch` stubbed as Upstash's pipeline endpoint, sends each call as one `EVAL` and its integer reply is read.
- `src/lib/push/apns.test.ts`, against a fake HTTP/2 server (`node:http2`, unencrypted, on a free port): the request's path, headers and body and a JWT that verifies against the key; the provider token kept for 50 minutes and renewed after; one session per environment, reused; at most `concurrency` requests in flight; `410 Unregistered` and `400 BadDeviceToken` dropping the token with APNs' time, another refusal kept and logged; a new provider token after `ExpiredProviderToken`, and one renewal shared by five sends that saw it expire; an oversized payload never sent; an unreachable server and a timeout answered as failures; which failures are `retryable`, a refused stream among them; a new session after a timeout or a minute idle; and the configuration read from the environment, a key that is not one giving `null`.
- `src/lib/push/campaign-slots.test.ts`: a local time's moment in summer and winter, in half-hour and quarter-hour zones and at both ends of the day; gaps and repeated times when the clock changes; zones sharing a slot; passed times sent, skipped or marked in the preview.
- `src/lib/push/campaigns.test.ts`, on `LuaDeviceRedis` with QStash and APNs faked: what is stored and queued; the payload and the English fallback; the audience; a device that moved zone; a slot delivered twice, also at once and while pushes are given back; a lease that ended; every Redis call repeated; Redis failing while a campaign is made; devices without topics; a zone it did not know; a local time that is over; retries of only what APNs did not take; a failed write of the counts; cancelling before, during and after sending; the list, with an old campaign still open and a damaged one; the audience count, equal to who gets it; the test send and its environment; the daily cron's later, overdue and failing slots; and the input's refusals.
- `src/lib/push/campaign-handlers.test.ts`: QStash's signature (missing, another key's, another slot's, the next key's), the statuses that make it retry or stop, the cron secret, and the batch sent to QStash.
- `src/lib/api/v1-handlers.test.ts` covers the routes: 204 without a body, 400, 503 without Redis, 405 naming `PUT, DELETE`, the rate limit and a call without the app's headers.
