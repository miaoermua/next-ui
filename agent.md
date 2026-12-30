# Agent — Router API Adapter

## Purpose

Owns the router API layer of `next-ui`: the two firmware adapters (Lean Lua
LuCI and ImmortalWrt JS LuCI2), their shared transport/state helpers, and the
matching documentation.

## Layout

| File | Role |
|------|------|
| `src/api/router.ts` | public entry — `export * from './router/index.ts'` |
| `src/api/router/index.ts` | public API, `loginRouter`, adapter detection, dispatch, diagnostics |
| `src/api/router/types.ts` | `RouterApi` adapter contract (both adapters assigned to it) |
| `src/api/router/lua-luci.ts` | Lean / LEDE Lua LuCI adapter |
| `src/api/router/js-luci2.ts` | ImmortalWrt / OpenWrt JS LuCI2 adapter (ubus) |
| `src/api/router/ubus.ts` | ubus JSON-RPC client |
| `src/api/router/state.ts` | address/scheme state, `normalizeRouterAddress`, `getRouterDefaults` |
| `src/api/router/transport.ts` | `/router-api` transport |
| `src/api/router/util.ts` | shared parsing helpers |
| `docs/api-adapter.md` | user-facing adapter documentation |

Pages import from `../api/router` only — never from the adapter files.

## Rules

- **Two adapters, one interface.** Every `fetchX` exists in both `lua-luci.ts` and
  `js-luci2.ts` with the same return shape. `index.ts` dispatches via
  `activeAdapter()`.
- **Run `pnpm typecheck` before committing API-layer changes.** Both adapter
  namespaces are assigned to `RouterApi` (`src/api/router/types.ts`), so a
  missing or signature-drifting function fails the typecheck instead of
  failing at runtime inside a page.
- **Never hard-code one firmware's endpoint in `index.ts`.** Detection lives in
  `detectAdapter()` (login-page fingerprint; fallback: overview JSON probe).
- **Return shapes are the page contract.** Changing a field name requires
  updating the pages too (grep the field in `src/pages/`).
- `lua-luci.ts` scrapes HTML by CBI ids (`cbid.*`). Lean builds capitalise the WAN
  interface (`cbid.network.Wan.*`, `iface_status/Wan`) — try both.
- `js-luci2.ts` only uses ubus methods present in the default ACL
  (`system.*`, `luci.*`, `luci-rpc.*`, `network.interface dump`, `uci.get`,
  `file.read`, `rc.list`, `rpc-sys.packagelist`, `service.list`).
  `network.interface.<x> status` is usually **denied** — use `dump`.
- ubus errors: `-32002` / code 6 = access denied; `-32000` = object not found;
  `result[0] !== 0` = failure. `UbusError.code` carries the code.
- Missing plugins in `js-luci2.ts` return empty defaults (never throw).
- OpenClash "is it on?": `toolbar_show` returns all zeros both when stopped and
  when idle — use `fetchOpenClashConnStatus()` (`conn_status` endpoint, `clash`
  = uci main switch) to tell 未开启 from real data.
- **Writes are targeted single-field actions, never full-form saves** — pending
  config changes elsewhere must never be committed with them. Startup entries:
  CBI button POST needs `token` + `cbi.submit=1` (rejected-but-200 without, so
  refetch to verify). OpenClash ON: `switch_config` with the ACTIVE config;
  OFF has no clean uci action — stop + boot-disable only. See
  docs/api-adapter.md "Write operations".
- Adapter detection is lazy at dispatch (`ensureAdapter`): a cookie-only
  session without `loginRouter` must still fingerprint correctly — never let
  a null `adapterMode` fall through to the ubus adapter silently.
- CBI checkbox pages (socat/turboacc): repack the FULL form incl. the hidden
  `cbi.cbe.<name>` companions when writing — partial POSTs and missing
  companions wipe other checkboxes. See docs/api-adapter.md.

## Adding a new fetch

1. Add the function to `lua-luci.ts` (endpoint: JSON via
   `/cgi-bin/luci/admin/...`, or HTML scrape).
2. Add the same function to `js-luci2.ts` (ubus call).
3. Export a dispatcher in `index.ts`:
   ```js
   export function fetchMyThing() { return activeAdapter().fetchMyThing() }
   ```
4. Document the shape in `docs/api-adapter.md`.

## Testing against real routers

- ImmortalWrt (JS LuCI2): `http://10.0.0.199`, root / (see `.env.local`).
- Lean (Lua LuCI): `http://10.0.0.4` (CatWrt), session cookie needed — use the
  opened Chrome tab (Chrome Relay) to probe endpoints or eval the adapter.

Node harness trick: the adapters call `fetch('/router-api/...')`; stub global
`fetch` to rewrite `/router-api` → `http://<router>` and keep a tiny cookie jar.
Note: in a real browser, `redirect: 'manual'` + a 302 yields an opaque response
(status 0, unreadable headers) — the cookie is still stored; the post-login
session probe is the success criterion, not the redirect itself.

## Debugging tips

| Symptom | Cause | Fix |
|---------|-------|-----|
| `登录失败：用户名或密码错误（ubus code 6）` | wrong password | check credentials |
| `LuCI 登录请求失败（HTTP 403）` | form login rejected | wrong creds / locked out |
| `LuCI 登录失败：会话未建立` | cookie not stored/sent | every fetch must carry `x-router-host` (proxy falls back to 199 without it); check `Set-Cookie` path rewrite |
| login works via curl but fails in the app | request sent to the wrong router | bare `fetch` calls without `x-router-host` hit the proxy fallback — all adapter fetches must use `buildRouterHeaders()` |
| adapter detected as `js-luci2` on a Lean box | login page fingerprint missed | check `GET /cgi-bin/luci/` contains `form-login` / `xhr.js` |
| Lean WAN card all `-` | interface named `Wan` not `wan` | handled: fallback page `/admin/network/network/Wan` |
| ImmortalWrt WAN card empty | VM has no `wan` iface | default-route interface used as uplink |
| `iface_status` gives stub `{id,name}` | iface exists in uci but is down | `findInterfaceById` prefers entries with `rx_bytes` |
| ubus `Access denied` (-32002) | method not in ACL | use an allowed object |

## Changelog

| Date | Change |
|------|--------|
| 2026-12-30 | Rewrite: split into `lua-luci` (Lean Lua LuCI) + `js-luci2` (ImmortalWrt ubus) adapters, adapter auto-detection, shared transport/util/state modules. |
| 2026-12-30 | Add `fetchOpenClashConnStatus()` (both adapters): OpenClash main-switch signal so the VPN page shows 未开启 instead of zero data when stopped. |
| 2026-12-30 | Add targeted write ops: `setStartupEntryEnabled`/`setStartupEntryRunning` (CBI button POST w/ CSRF token) + `fetchOpenClashConfigName`/`enableOpenClashConfig`; VPN & Services pages get interactive switches. Verified on CatWrt (uugamebooster toggle round-trip; switch_config error branch). |
| 2026-12-30 | Lazy adapter detection (`ensureAdapter`) so cookie-only sessions without login fingerprint correctly; UPnP card on the network page (miniupnpd running + boot state + switch); nav label 网络设置 → 网络; ArrowUpRight marks on new-page entries. |
| 2026-12-30 | Socat + Turbo ACC cards on the plugins page (display + switches). CBI writes repack the whole form incl. `cbi.cbe.*` companions (partial POSTs wipe checkboxes); round-trip verified on CatWrt. |
| 2026-12-30 | Unified top-bar refresh + auto-refresh speed setting (once/1s/5s/off) + hidden diagnostics; fixed network page: WAN section page is case-sensitive `/Wan`; UPnP card shows active TCP/UDP mapping counts via `/admin/services/upnp/status`. |
| 2026-12-30 | Router API layer moved to TypeScript with a `RouterApi` adapter contract (`pnpm typecheck`); adapters assigned to the interface so missing/drifted functions fail at compile time. |
