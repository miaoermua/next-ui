/* Public entry for the router API layer. Implementation lives in ./router/:
 *
 *   router/index.js   — public API + adapter detection/dispatch
 *   router/lua.js     — Lean / LEDE Lua LuCI adapter
 *   router/luci2.js   — ImmortalWrt / OpenWrt JS LuCI2 adapter (ubus)
 *   router/ubus.js    — ubus JSON-RPC client
 *   router/state.js   — address state + defaults
 *   router/transport.js — HTTP transport through the /router-api proxy
 */

export * from './router/index.js'
