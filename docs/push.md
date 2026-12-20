# Push notifications

The iOS app can get push notifications: news, a new network joining the game, or news of one upcoming network. The app registers its APNs device token with the server, and the server keeps the tokens in Upstash Redis, sorted into sets by topic, APNs environment and time zone, so a sender reads exactly the tokens it needs. `src/lib/push/apns.ts` sends a push through Apple's APNs.

Scheduling and sending campaigns is the next step (issue #121); this page covers the registration, the store and the APNs client it builds on.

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
- **`topics`** (`pushTopicSchema`): `news`, `new-networks` (any network joins the game) and `upcoming:{network}` (news of one network, such as `upcoming:de` for Germany). `{network}` is an upcoming network's region code in lower case (`upcomingNetworks`, [network-picker.md](network-picker.md)) or a network the game has, so an app subscribed before a network launched is not refused after, as long as the network keeps that id. An empty list keeps the device registered with no topic. Each topic counts once.
- **Registering again** replaces the device's fields and topics and refreshes the token. The app registers on every launch and whenever the player changes a topic, and again when iOS hands it a new token (then it removes the old one).
- **Removing** answers 204 for a token the store does not know as well, so the app can retry it without checking.
- **Without Redis**, as on Preview, both answer `service_unavailable` (503), and so does a Redis outage; the app treats it as "try again later" and registers on its next launch ([Errors](api.md#errors)).

## The Redis keys

`src/lib/push/devices.ts` works out which keys change; `src/lib/push/device-redis.ts` runs the commands on Upstash (`DeviceRedis`), so the tests run the same bookkeeping on an in-memory fake (`src/test/fake-device-redis.ts`).

| Key | Type | Holds |
| --- | --- | --- |
| `device:{token}` | Hash | `environment`, `locale`, `timeZone`, `network`, `topics` (comma-separated) and `refreshedAt` (ms) |
| `topic:{name}` | Set | The tokens subscribed to that topic, such as `topic:upcoming:de` |
| `devices:{environment}` | Set | The tokens of `devices:production` or `devices:development` |
| `tz:{zone}` | Set | The tokens in that time zone, such as `tz:Europe/Amsterdam` |
| `zones` | Set | Every time zone with a token |
| `devices:seen` | Sorted set | Every token, scored by when it was last registered (ms), for dropping stale ones |

- **One transaction.** A registration reads the device's hash, then writes in one MULTI/EXEC: the token out of every set it left, into every set it belongs to (all of them, not only new ones, so a set that lost it to a race gets it back on the next refresh), its zone into `zones`, the hash replaced, and its `devices:seen` score.
- **A zone leaves `zones`** once its `tz:{zone}` set is empty, through a small Lua script (`SCARD`, then `SREM`) that runs as one step, so a registration in that zone at the same moment cannot be undone.
- **A topic the schema has dropped** still leaves its set: the hash's topics are read back as plain strings.
- **Raw strings.** The Upstash client runs with `automaticDeserialization: false`, so a token of digits and one `e` is never read back as a number.
- **Keys are not scoped** by environment the way App Attest's are: use separate Redis databases for Preview and Production, as [api.md](api.md#app-attest) already asks.

## Dropping stale tokens

A token not registered again for 60 days (`deviceStaleAfterMs`) is dropped: the token leaves every set, its hash goes, and its zone leaves `zones` if it was the last. There is no cron for it: every registration drops up to 25 of the oldest stale tokens along the way (`pruneStaleDevices`); a failure there is logged and the registration still answers 204. `pruneStaleDevices(context, limit)` can also be called by a scheduled job later. A token registered again between the lookup and the drop is kept.

## Sending a push

`ApnsClient` (`src/lib/push/apns.ts`) sends notifications through the APNs HTTP/2 API; `apnsClientFromEnv()` gives the server's one client, kept for the life of the instance, or `null` while the APNs variables are unset.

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

- **The provider token** is an ES256 JWT (`kid` the key ID, `iss` the team ID, `iat`), signed with the `.p8` key and kept for 50 minutes (`providerTokenTtlMs`): APNs refuses one older than an hour and one renewed more often than every 20 minutes. An `ExpiredProviderToken` answer signs a new one and retries once.
- **One HTTP/2 session per APNs environment** (`api.push.apple.com` for `production`, `api.sandbox.push.apple.com` for `development`), reused for every send and opened again once it closes, errors or gets a GOAWAY. An idle session is `unref`'d, so it does not keep the process alive.
- **Bounded concurrency**: at most 20 requests in flight (`concurrency`) over both sessions, `send` and `sendAll` alike; each request times out after 10 seconds.
- **Headers**: `apns-topic` (the bundle ID), `apns-push-type` (`alert`, or `background`), `apns-priority` (10 for an alert, 5 for background), and `apns-expiration` and `apns-collapse-id` when given. A payload over 4 KB is refused before it is sent.
- **A refused token is dropped**: `410 Unregistered` and `400 BadDeviceToken` call `forgetRefusedDevice`, which takes the token out of the store, unless the app registered it again after APNs' timestamp. Any other refusal is logged (`APNs request failed`, with the status) and the token kept.
- **It never throws**: each notification answers `sent` (with `apns-id`), `invalid-token` or `failed` (with the status and APNs' reason, or `ConnectionFailed`, `Timeout`, `PayloadTooLarge`, `InvalidTokenFormat`).

## Configuration

| Variable | What it is |
| --- | --- |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | The Redis database the devices live in, the one App Attest uses (or Vercel's `KV_REST_API_URL` and `KV_REST_API_TOKEN`). Unset, the device routes answer 503. |
| `APNS_KEY_ID` | The APNs auth key's ID. |
| `APNS_TEAM_ID` | The Apple Developer team ID. |
| `APNS_BUNDLE_ID` | The app's bundle ID, `nl.trackdown.Trackdown`: the `apns-topic`. |
| `APNS_PRIVATE_KEY` | The `.p8` file's PEM; its line breaks may be written as `\n`. |

All are Production only and Sensitive ([deploy.md](deploy.md#push-notifications)). The `.p8` key is made for Sandbox and Production, so one key sends to both environments.

## Logs

The token never reaches a log: the device route is logged as the template `/api/v1/devices/{deviceToken}` ([logging.md](logging.md)), and the operation's attributes keep only the network. The `push` logger writes `Push device store failed` (a Redis error, answered 503), `Push device pruning failed` and `APNs request failed`, with the error's type or the HTTP status and nothing else.

## Tests

- `src/lib/push/device-schemas.test.ts`: tokens of each length, case and shape; valid and invalid time zones, offsets and line breaks among them; the topics, `upcoming:de` taken and an unknown network refused; the registration body and its refusals.
- `src/lib/push/devices.test.ts`, on the in-memory fake: a registration's hash and sets in one transaction; topics, environment and zone changed, the token moving between sets and an emptied zone leaving `zones`; a zone kept while another token has it; lower-case tokens, single topics and canonical zones; a dropped topic leaving its set; stale tokens dropped along the way; removal, also of an unknown token; a refused token kept when registered again since; `pruneStaleDevices`' limit; and `service_unavailable` without Redis and on a Redis error.
- `src/lib/push/apns.test.ts`, against a fake HTTP/2 server (`node:http2`, unencrypted, on a free port): the request's path, headers and body and a JWT that verifies against the key; the provider token kept for 50 minutes and renewed after; one session per environment, reused; at most `concurrency` requests in flight; `410 Unregistered` and `400 BadDeviceToken` dropping the token with APNs' time, another refusal kept and logged; a new provider token after `ExpiredProviderToken`; an oversized payload never sent; an unreachable server and a timeout answered as failures; and the configuration read from the environment.
- `src/lib/api/v1-handlers.test.ts` covers the routes: 204 without a body, 400, 503 without Redis, 405 naming `PUT, DELETE`, the rate limit and a call without the app's headers.
