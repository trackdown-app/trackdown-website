// The campaign store's Lua scripts (docs/push.md#the-campaign-keys). Each is
// one atomic step, so a cancel, a retry and a second delivery of the same
// slot can overlap without sending a device the same campaign twice. Written
// like `device-scripts.ts`: the Lua that Redis's 5.1 and the tests' 5.3 share.
//
// A slot's state is `pending`, `queued:{QStash message id}` or `done`.

/** KEYS: sets. Answers every member of any of them, once. */
export const unionScript = `
local unpack = unpack or table.unpack
return redis.call('SUNION', unpack(KEYS))
`;

/** ARGV: id, definition (JSON), then every slot (ms). Stores a new campaign. */
export const createScript = `
local key = 'notification:' .. ARGV[1]
redis.call('HSET', key, 'status', 'scheduled', 'definition', ARGV[2], 'sent', 0, 'failed', 0)
for i = 3, #ARGV do
    redis.call('HSET', key .. ':slots', ARGV[i], 'pending')
end
redis.call('SADD', 'notifications:open', ARGV[1])
return {}
`;

/**
 * ARGV: id. Answers status, definition, sent, failed, then every slot and
 * its state; empty for an unknown campaign.
 */
export const readScript = `
local key = 'notification:' .. ARGV[1]
local status = redis.call('HGET', key, 'status')
if not status then
    return {}
end
local reply = {
    status,
    redis.call('HGET', key, 'definition'),
    redis.call('HGET', key, 'sent'),
    redis.call('HGET', key, 'failed'),
}
for _, value in ipairs(redis.call('HGETALL', key .. ':slots')) do
    reply[#reply + 1] = value
end
return reply
`;

/**
 * ARGV: id, then slot and QStash message id in turn. Notes the messages,
 * except for a slot that was delivered before this ran. Answers the
 * campaign's status, so a caller that lost to a cancel can take them back.
 */
export const queuedScript = `
local key = 'notification:' .. ARGV[1]
local status = redis.call('HGET', key, 'status')
if not status then
    return {}
end
for i = 2, #ARGV, 2 do
    if redis.call('HGET', key .. ':slots', ARGV[i]) ~= 'done' then
        redis.call('HSET', key .. ':slots', ARGV[i], 'queued:' .. ARGV[i + 1])
    end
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
 * ARGV: id, slot. Starts sending a slot. Answers `started` and the
 * definition, or why not: `missing`, `cancelled` or `done`.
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
if state == 'done' then
    return { 'done' }
end
redis.call('HSET', key, 'status', 'sending')
return { 'started', redis.call('HGET', key, 'definition') }
`;

/**
 * ARGV: id, how long the sent set is kept (s), topics, networks, locales and
 * zones (comma-separated, empty for any), then tokens. Claims each token
 * whose device matches as it is now and that is not in
 * `notification:{id}:sent` yet, by adding it there before anything is sent.
 * Answers `claimed` and token, environment and locale in turn, or `stopped`
 * once the campaign is no longer sending.
 */
export const claimScript = `
local key = 'notification:' .. ARGV[1]
if redis.call('HGET', key, 'status') ~= 'sending' then
    return { 'stopped' }
end
local function has(list, value)
    return string.find(',' .. list .. ',', ',' .. value .. ',', 1, true) ~= nil
end
local function matches(list, value)
    return list == '' or (value and has(list, value))
end
local function subscribed(topics)
    if ARGV[3] == '' then
        return true
    end
    for topic in string.gmatch(topics or '', '[^,]+') do
        if has(ARGV[3], topic) then
            return true
        end
    end
    return false
end
local reply = { 'claimed' }
for i = 7, #ARGV do
    local token = ARGV[i]
    local fields = redis.call('HGETALL', 'device:' .. token)
    local device = {}
    for j = 1, #fields, 2 do
        device[fields[j]] = fields[j + 1]
    end
    if device.environment and device.locale
        and subscribed(device.topics)
        and matches(ARGV[4], device.network)
        and matches(ARGV[5], device.locale)
        and matches(ARGV[6], device.timeZone)
        and redis.call('SADD', key .. ':sent', token) == 1 then
        reply[#reply + 1] = token
        reply[#reply + 1] = device.environment
        reply[#reply + 1] = device.locale
    end
end
if #reply > 1 then
    redis.call('EXPIRE', key .. ':sent', ARGV[2])
end
return reply
`;

/**
 * ARGV: id, sent, failed, then tokens to release. Adds to the counts and
 * gives back the claim on tokens APNs certainly did not take, for a retry.
 */
export const recordScript = `
local key = 'notification:' .. ARGV[1]
redis.call('HINCRBY', key, 'sent', ARGV[2])
redis.call('HINCRBY', key, 'failed', ARGV[3])
for i = 4, #ARGV do
    redis.call('SREM', key .. ':sent', ARGV[i])
end
return {}
`;

/** ARGV: id, slot. Marks a slot done, and the campaign sent with its last one. */
export const finishScript = `
local key = 'notification:' .. ARGV[1]
redis.call('HSET', key .. ':slots', ARGV[2], 'done')
local slots = redis.call('HGETALL', key .. ':slots')
for i = 2, #slots, 2 do
    if slots[i] ~= 'done' then
        return {}
    end
end
if redis.call('HGET', key, 'status') == 'sending' then
    redis.call('HSET', key, 'status', 'sent')
    redis.call('SREM', 'notifications:open', ARGV[1])
end
return {}
`;
