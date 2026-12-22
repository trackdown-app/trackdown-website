// The campaign store's Lua scripts (docs/push.md#the-campaign-keys). Each is
// one atomic step, so a cancel, a retry and a second delivery of the same
// slot can overlap without sending a device the same campaign twice. Written
// like `device-scripts.ts`: the Lua that Redis's 5.1 and the tests' 5.3 share.
//
// The Upstash client repeats a call when the answer was lost, also when the
// script had run, so running any of them twice in a row is harmless.
//
// A slot's state is `pending`, `queued:{QStash message id}`, `done` or `missed`.

/** KEYS: sets. Answers every member of any of them, once. */
export const unionScript = `
local unpack = unpack or table.unpack
return redis.call('SUNION', unpack(KEYS))
`;

/**
 * ARGV: id, definition (JSON), the zones' slots (JSON), when it was made
 * (ms), then every slot (ms). Stores a new campaign as a `draft`, which
 * nothing sends: `queuedScript` makes it `scheduled`.
 */
export const createScript = `
local key = 'notification:' .. ARGV[1]
redis.call('HSET', key, 'status', 'draft', 'definition', ARGV[2], 'zones', ARGV[3], 'sent', 0, 'failed', 0)
redis.call('ZADD', 'notifications:all', ARGV[4], ARGV[1])
for i = 5, #ARGV do
    redis.call('HSET', key .. ':slots', ARGV[i], 'pending')
end
return {}
`;

/**
 * `append(reply, id)`: adds status, definition, sent, failed, how many
 * values the slots take, then every slot and its state. Nothing for an
 * unknown campaign.
 */
const readPrelude = `
local function append(reply, id)
    local key = 'notification:' .. id
    local status = redis.call('HGET', key, 'status')
    if not status then
        return
    end
    local slots = redis.call('HGETALL', key .. ':slots')
    reply[#reply + 1] = status
    reply[#reply + 1] = redis.call('HGET', key, 'definition')
    reply[#reply + 1] = redis.call('HGET', key, 'sent')
    reply[#reply + 1] = redis.call('HGET', key, 'failed')
    reply[#reply + 1] = #slots
    for _, value in ipairs(slots) do
        reply[#reply + 1] = value
    end
end
`;

/** ARGV: id. Answers the campaign as `append` adds it, or nothing. */
export const readScript = `${readPrelude}
local reply = {}
append(reply, ARGV[1])
return reply
`;

/**
 * ARGV: how many. Answers that many of the newest campaigns and every one
 * still open, however old, each as `append` adds it and each once.
 */
export const listScript = `${readPrelude}
local reply = {}
local listed = {}
local function add(ids)
    for _, id in ipairs(ids) do
        if not listed[id] then
            listed[id] = true
            append(reply, id)
        end
    end
end
add(redis.call('ZREVRANGE', 'notifications:all', 0, ARGV[1] - 1))
add(redis.call('SUNION', 'notifications:open'))
return reply
`;

/**
 * ARGV: id, then slot and QStash message id in turn. Notes the messages,
 * except for a slot that was delivered before this ran, and makes a draft
 * `scheduled`. Answers the campaign's status, so a caller that lost to a
 * cancel can take them back.
 */
export const queuedScript = `
local key = 'notification:' .. ARGV[1]
local status = redis.call('HGET', key, 'status')
if not status then
    return {}
end
for i = 2, #ARGV, 2 do
    local state = redis.call('HGET', key .. ':slots', ARGV[i])
    if state ~= 'done' and state ~= 'missed' then
        redis.call('HSET', key .. ':slots', ARGV[i], 'queued:' .. ARGV[i + 1])
    end
end
if status == 'draft' then
    status = 'scheduled'
    redis.call('HSET', key, 'status', status)
    redis.call('SADD', 'notifications:open', ARGV[1])
end
return { status }
`;

/**
 * ARGV: id. Cancels a campaign that is not sent yet. Answers its status now
 * and, when cancelled, the QStash message ids still out; empty for an
 * unknown campaign. Cancelling again answers the same ids, so a failed
 * delete at QStash can be tried again.
 */
export const cancelScript = `
local key = 'notification:' .. ARGV[1]
local status = redis.call('HGET', key, 'status')
if not status then
    return {}
end
if status == 'sent' then
    return { status }
end
redis.call('HSET', key, 'status', 'cancelled')
redis.call('SREM', 'notifications:open', ARGV[1])
local reply = { 'cancelled' }
local slots = redis.call('HGETALL', key .. ':slots')
for i = 2, #slots, 2 do
    local message = string.match(slots[i], '^queued:(.+)$')
    if message then
        reply[#reply + 1] = message
    end
end
return reply
`;

/**
 * ARGV: id, slot, run, now (ms), lease end (ms). Starts sending a slot and
 * leases it to this run, so a second delivery cannot finish it meanwhile.
 * Answers `started`, the definition and the zones' slots, or why not:
 * `missing`, `cancelled`, `done`, or `busy` while another run has the lease
 * or the campaign is still being made.
 */
export const beginScript = `
local key = 'notification:' .. ARGV[1]
local status = redis.call('HGET', key, 'status')
local state = redis.call('HGET', key .. ':slots', ARGV[2])
if not status or not state then
    return { 'missing' }
end
if status == 'cancelled' then
    return { 'cancelled' }
end
if state == 'done' or state == 'missed' then
    return { 'done' }
end
if status == 'draft' then
    return { 'busy' }
end
local lease = redis.call('HGET', key .. ':runs', 'lease:' .. ARGV[2])
if lease then
    local owner, ends = string.match(lease, '^(%S+) (%d+)$')
    if owner ~= ARGV[3] and tonumber(ends) > tonumber(ARGV[4]) then
        return { 'busy' }
    end
end
redis.call('HSET', key .. ':runs', 'lease:' .. ARGV[2], ARGV[3] .. ' ' .. ARGV[5])
redis.call('HSET', key, 'status', 'sending')
return { 'started', redis.call('HGET', key, 'definition'), redis.call('HGET', key, 'zones') }
`;

/** ARGV: id, slot, run. Gives up the slot's lease, if this run still has it. */
export const releaseScript = `
local runs = 'notification:' .. ARGV[1] .. ':runs'
local lease = redis.call('HGET', runs, 'lease:' .. ARGV[2])
if lease and string.match(lease, '^%S+') == ARGV[3] then
    redis.call('HDEL', runs, 'lease:' .. ARGV[2])
end
return {}
`;

/**
 * `audienceDevice(token, topics, networks, locales)`: the device's fields
 * when it matches each list (comma-separated, empty for any), else nil. A
 * device with no topics asked for nothing, so it never matches.
 */
const audiencePrelude = `
local function has(list, value)
    return string.find(',' .. list .. ',', ',' .. value .. ',', 1, true) ~= nil
end
local function matches(list, value)
    return list == '' or (value and has(list, value))
end
local function subscribed(list, topics)
    for topic in string.gmatch(topics or '', '[^,]+') do
        if matches(list, topic) then
            return true
        end
    end
    return false
end
local function audienceDevice(token, topics, networks, locales)
    local fields = redis.call('HGETALL', 'device:' .. token)
    local device = {}
    for i = 1, #fields, 2 do
        device[fields[i]] = fields[i + 1]
    end
    if device.environment and device.locale
        and subscribed(topics, device.topics)
        and matches(networks, device.network)
        and matches(locales, device.locale) then
        return device
    end
    return nil
end
`;

/**
 * ARGV: topics, networks and locales, as `audienceDevice` takes them, then
 * tokens. Answers each time zone with a matching device among them and how
 * many it has, in turn. It takes the tokens instead of reading every one
 * itself, so a large audience does not hold up the database's other users.
 */
export const countScript = `${audiencePrelude}
local counts = {}
for i = 4, #ARGV do
    local device = audienceDevice(ARGV[i], ARGV[1], ARGV[2], ARGV[3])
    if device then
        local zone = device.timeZone or ''
        counts[zone] = (counts[zone] or 0) + 1
    end
end
local reply = {}
for zone, count in pairs(counts) do
    reply[#reply + 1] = zone
    reply[#reply + 1] = count
end
return reply
`;

/** ARGV: token. Answers the APNs environment it registered with, or nothing. */
export const environmentScript = `
return { redis.call('HGET', 'device:' .. ARGV[1], 'environment') or nil }
`;

/**
 * ARGV: id, claim, how long the claims are kept (s), topics, networks,
 * locales and zones (comma-separated, empty for any), then tokens. Claims
 * each token whose device matches as it is now and that is not in
 * `notification:{id}:sent` yet, by adding it there, with this claim's id,
 * before anything is sent. The Upstash client repeats a call whose answer
 * was lost, so a token this same claim already holds is answered again.
 * Answers `claimed` and token, environment and locale in turn, or `stopped`
 * once the campaign is no longer sending.
 */
export const claimScript = `${audiencePrelude}
local key = 'notification:' .. ARGV[1]
if redis.call('HGET', key, 'status') ~= 'sending' then
    return { 'stopped' }
end
local function take(token)
    local owner = redis.call('HGET', key .. ':sent', token)
    if owner then
        return owner == ARGV[2]
    end
    redis.call('HSET', key .. ':sent', token, ARGV[2])
    return true
end
local reply = { 'claimed' }
for i = 8, #ARGV do
    local token = ARGV[i]
    local device = audienceDevice(token, ARGV[4], ARGV[5], ARGV[6])
    if device and matches(ARGV[7], device.timeZone) and take(token) then
        reply[#reply + 1] = token
        reply[#reply + 1] = device.environment
        reply[#reply + 1] = device.locale
    end
end
if #reply > 1 then
    redis.call('EXPIRE', key .. ':sent', ARGV[3])
end
return reply
`;

/**
 * ARGV: id, slot, claim, sent, failed, then tokens to release. Adds a
 * claim's results to the counts and gives back the tokens APNs certainly did
 * not take, for a retry. A repeat of the same call changes nothing: the slot
 * remembers the last claim it counted.
 */
export const recordScript = `
local key = 'notification:' .. ARGV[1]
if redis.call('HGET', key .. ':runs', 'counted:' .. ARGV[2]) == ARGV[3] then
    return {}
end
redis.call('HSET', key .. ':runs', 'counted:' .. ARGV[2], ARGV[3])
redis.call('HINCRBY', key, 'sent', ARGV[4])
redis.call('HINCRBY', key, 'failed', ARGV[5])
for i = 6, #ARGV do
    redis.call('HDEL', key .. ':sent', ARGV[i])
end
return {}
`;

/**
 * ARGV: id, slot, state (`done` or `missed`). Ends a slot, and the campaign
 * with its last one.
 */
export const finishScript = `
local key = 'notification:' .. ARGV[1]
redis.call('HSET', key .. ':slots', ARGV[2], ARGV[3])
redis.call('HDEL', key .. ':runs', 'lease:' .. ARGV[2], 'counted:' .. ARGV[2])
local slots = redis.call('HGETALL', key .. ':slots')
for i = 2, #slots, 2 do
    if slots[i] ~= 'done' and slots[i] ~= 'missed' then
        return {}
    end
end
if redis.call('HGET', key, 'status') ~= 'cancelled' then
    redis.call('HSET', key, 'status', 'sent')
    redis.call('SREM', 'notifications:open', ARGV[1])
end
return {}
`;
