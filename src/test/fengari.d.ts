// The part of fengari (a Lua 5.3 VM in JavaScript, which ships no types)
// that `src/test/lua-device-redis.ts` uses to run the push store's Lua
// scripts in tests.
declare module "fengari" {
    const luaStateBrand: unique symbol;

    /** A Lua state, opaque. */
    export type LuaState = { readonly [luaStateBrand]: true };

    export const lua: {
        readonly LUA_OK: number;
        readonly LUA_TNIL: number;
        readonly LUA_TBOOLEAN: number;
        readonly LUA_TNUMBER: number;
        readonly LUA_TSTRING: number;
        readonly LUA_TTABLE: number;
        lua_pushjsfunction(state: LuaState, fn: (state: LuaState) => number): void;
        lua_setglobal(state: LuaState, name: Uint8Array): void;
        lua_createtable(state: LuaState, narr: number, nrec: number): void;
        lua_pushstring(state: LuaState, value: Uint8Array): void;
        lua_pushinteger(state: LuaState, value: number): void;
        lua_pushboolean(state: LuaState, value: boolean): void;
        lua_rawseti(state: LuaState, index: number, position: number): void;
        lua_rawgeti(state: LuaState, index: number, position: number): number;
        lua_setfield(state: LuaState, index: number, key: Uint8Array): void;
        lua_gettop(state: LuaState): number;
        lua_settop(state: LuaState, index: number): void;
        lua_type(state: LuaState, index: number): number;
        lua_tostring(state: LuaState, index: number): Uint8Array | null;
        lua_isinteger(state: LuaState, index: number): boolean;
        lua_tonumber(state: LuaState, index: number): number;
        lua_pcall(
            state: LuaState,
            nargs: number,
            nresults: number,
            handler: number,
        ): number;
    };

    export const lauxlib: {
        luaL_newstate(): LuaState;
        luaL_loadstring(state: LuaState, source: Uint8Array): number;
        luaL_error(state: LuaState, message: Uint8Array): never;
    };

    export const lualib: {
        luaL_openlibs(state: LuaState): void;
    };

    export function to_luastring(value: string): Uint8Array;
    export function to_jsstring(value: Uint8Array): string;
}
