// The push device store's Lua scripts (docs/push.md#the-redis-keys). Each
// one reads and writes a device's hash and sets in one atomic step on the
// Redis server, so two calls for the same token at the same moment can never
// leave it in a set it left, nor drop a token registered again meanwhile.
// The tests run these same scripts on a Lua VM (`src/test/lua-device-redis.ts`).
//
// Written for Redis's Lua 5.1, the subset fengari's Lua 5.3 runs alike. The
// scripts touch keys they build from a device's fields, which Redis allows
// outside Cluster mode; Upstash runs them as one transaction.

/** Functions every script shares. */
const prelude = `
local function readDevice(token)
    local fields = redis.call('HGETALL', 'device:' .. token)
    local device = {}
    for i = 1, #fields, 2 do
        device[fields[i]] = fields[i + 1]
    end
    return device
end

-- Every set a device belongs to. A field the hash lacks adds no set, so
-- even a damaged hash leaves the sets it can name.
local function memberships(device)
    local keys = {}
    if device.topics then
        for topic in string.gmatch(device.topics, '[^,]+') do
            keys[#keys + 1] = 'topic:' .. topic
        end
    end
    if device.environment then
        keys[#keys + 1] = 'devices:' .. device.environment
    end
    if device.timeZone then
        keys[#keys + 1] = 'tz:' .. device.timeZone
    end
    return keys
end

local function leaveZone(zone)
    if zone and redis.call('SCARD', 'tz:' .. zone) == 0 then
        redis.call('SREM', 'zones', zone)
    end
end

local function forget(token)
    local device = readDevice(token)
    for _, key in ipairs(memberships(device)) do
        redis.call('SREM', key, token)
    end
    redis.call('DEL', 'device:' .. token)
    redis.call('ZREM', 'devices:seen', token)
    leaveZone(device.timeZone)
end

-- Forgets up to limit tokens last seen at or before cutoff, oldest first.
local function prune(cutoff, limit)
    local stale = redis.call('ZRANGEBYSCORE', 'devices:seen', '-inf', cutoff, 'LIMIT', 0, limit)
    for _, token in ipairs(stale) do
        forget(token)
    end
    return #stale
end
`;

/**
 * ARGV: token, now (ms), environment, locale, timeZone, network, topics
 * (comma-separated), prune cutoff (ms), prune limit. Stores the device,
 * moves its token out of the sets it left and into every set it belongs to,
 * then prunes stale tokens. Answers how many it pruned.
 */
export const registerScript = `${prelude}
local token = ARGV[1]
local now = ARGV[2]
local before = readDevice(token)
local after = {
    environment = ARGV[3],
    locale = ARGV[4],
    timeZone = ARGV[5],
    network = ARGV[6],
    topics = ARGV[7],
}
local kept = {}
for _, key in ipairs(memberships(after)) do
    kept[key] = true
end
for _, key in ipairs(memberships(before)) do
    if not kept[key] then
        redis.call('SREM', key, token)
    end
end
for key in pairs(kept) do
    redis.call('SADD', key, token)
end
redis.call('SADD', 'zones', after.timeZone)
if before.timeZone ~= after.timeZone then
    leaveZone(before.timeZone)
end
local deviceKey = 'device:' .. token
redis.call('DEL', deviceKey)
redis.call('HSET', deviceKey,
    'environment', after.environment,
    'locale', after.locale,
    'timeZone', after.timeZone,
    'network', after.network,
    'topics', after.topics,
    'refreshedAt', now)
redis.call('ZADD', 'devices:seen', now, token)
return prune(ARGV[8], ARGV[9])
`;

/**
 * ARGV: token, and the time (ms) it must not have been seen since, or `""`
 * to forget it whatever. Answers 1 when forgotten, 0 when it was seen since.
 */
export const forgetScript = `${prelude}
local token = ARGV[1]
if ARGV[2] ~= '' then
    local seen = redis.call('ZSCORE', 'devices:seen', token)
    if seen and tonumber(seen) > tonumber(ARGV[2]) then
        return 0
    end
end
forget(token)
return 1
`;

/** ARGV: cutoff (ms), limit. Answers how many tokens it pruned. */
export const pruneScript = `${prelude}
return prune(ARGV[1], ARGV[2])
`;
