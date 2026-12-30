/* Public entry for the router API layer. Implementation lives in ./router/:
 *
 *   router/index.ts    — public API + adapter detection/dispatch
 *   router/types.ts    — RouterApi adapter contract
 *   router/lua-luci.ts — Lean / LEDE Lua LuCI adapter
 *   router/js-luci2.ts — ImmortalWrt / OpenWrt JS LuCI2 adapter (ubus)
 *   router/ubus.ts     — ubus JSON-RPC client
 *   router/state.ts    — address state + defaults
 *   router/transport.ts — HTTP transport through the /router-api proxy
 */

export * from './router/index'
