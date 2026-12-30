# Router API Adapter

The API layer talks to two different LuCI implementations behind one interface:

| Adapter | Firmware | How it works |
|---------|----------|--------------|
| `lua-luci` | Lean / LEDE (Lua LuCI) | cookie session (`sysauth_http`) from `POST /cgi-bin/luci`, data from `/cgi-bin/luci/admin/...` JSON endpoints and scraped CBI HTML pages |
| `js-luci2` | ImmortalWrt / OpenWrt (JS LuCI2) | ubus JSON-RPC at `/ubus` (`session.login`, `system.*`, `luci.*`, `luci-rpc.*`, `network.interface dump`, `uci.get`, `file.read`, `rpc-sys.packagelist`, `rc.list`) |

The adapter (`lua-luci` or `js-luci2`) is picked automatically after login — pages never care which one is active.

## Files

```
src/api/router.js            public entry (re-exports ./router/index.js)
src/api/router/index.js      public API, login + adapter detection, dispatch, diagnostics
src/api/router/lua-luci.js   Lean Lua LuCI adapter
src/api/router/js-luci2.js   ImmortalWrt JS LuCI2 adapter (ubus)
src/api/router/ubus.js       ubus JSON-RPC client (session login, call, file read)
src/api/router/state.js      router address/scheme state, normalizeRouterAddress, getRouterDefaults
src/api/router/transport.js  /router-api proxy transport (headers, performRequest, fetchMaybeJson)
src/api/router/util.js       shared helpers (bytes, cpu, ip, leases, processes…)
```

## Adapter detection

Fingerprint `GET /cgi-bin/luci/` (works unauthenticated on both):

- Lua LuCI (Lean): classic form login page — contains `form-login` / `resources/xhr.js` → `lua-luci`
- JS LuCI2: small JS app shell — contains `data-page` / `resources/luci.js` → `js-luci2`

Fallback (ambiguous page): probe `/admin/status/overview?status=1` — JSON object → `lua-luci`, HTML → `js-luci2`.

## Login flow (`loginRouter(username, password)`)

1. **Detect the adapter** from the login page fingerprint (before logging in).
2. **ubus login** — `POST /ubus` → `["000…0", "session", "login", {username, password, timeout: 3600}]`.
   Result tuple `[0, {ubus_rpc_session}]`. Code `6` = wrong credentials.
   Required for `js-luci2`, best-effort on `lua-luci` (a ubus failure there only produces a `warning`).
3. **LuCI form login — only on `lua-luci`** — `POST /cgi-bin/luci/` (trailing slash:
   Lean's dispatcher serves the auth handler there, exactly like the browser form)
   with `luci_username` / `luci_password`, `redirect: 'manual'`, and the
   `x-router-host` / `x-router-scheme` headers (without them the proxy would send
   the request to the fallback router).
   - The router answers 302 + `Set-Cookie: sysauth=<token>`. Chrome reports such a
     redirect as an opaque response (status 0, no readable headers) but still
     stores the cookie, so we never read the Location — auto-following would land
     on the Vite SPA fallback and fake success anyway.
   - Lean authenticates via the `sysauth` cookie alone — `;stok=` is never used
     (CatWrt rejects stok-bearing paths: "No page is registered at '/;stok=...'").
   - HTTP 403/401 is the only "wrong credentials" signal. A 2xx-body check for the
     login form misfires when an existing session makes the router answer 200 +
     admin markup (which also contains `cbi-input-*` ids), so it was removed.
   - Finally the session is verified against `/cgi-bin/luci/admin/status/overview?status=1`
     (must answer JSON) — a silent cookie failure becomes an honest
     "会话未建立" error instead of 403s on every data call afterwards.
   `js-luci2` rejects form logins by design (403 + `x-luci-login-required`), so no
   form login is attempted there.

Returns `{ authenticated, luciAuthenticated, adapter, token, address, warning }`.
Lean builds often refuse ubus `session.login` even with valid credentials (form login works, ubus answers code 6), so on `lua-luci` the ubus session is best-effort and never produces a warning. `warning` is always empty now.

## Public API

All functions are exported from `src/api/router.js`:

- auth: `loginRouter`, `getRouterAuthState`, `resetRouterAuth`, `setRouterAddress`,
  `getRouterDefaults`, `diagnoseRouterConnection`, `resolveLuciPath`
- dashboard: `fetchOverviewStatus`, `fetchIfaceTrafficRates`,
  `fetchRealtimeConnections`, `fetchRealtimeBandwidth`, `fetchSystemSnapshot`
- system: `fetchTopProcesses`, `fetchStartupEntries`, `fetchInstalledPackages`,
  `fetchPackagesStorageMeta`
- network: `fetchNetworkLanConfig`, `fetchNetworkWanConfig`,
  `fetchDhcpLanIpv6Config`, `fetchInterfaceStatusByName`,
  `fetchInterfaceStatusBatch`, `fetchPublicNetworkAddresses`
- plugins: `fetchOpenClashToolbarStatus`, `fetchOpenClashConnStatus`,
  `fetchOpenClashSettings`, `fetchAdGuardHomeConfig`, `fetchAdGuardHomeStatus`,
  `fetchDdnsGoConfig`, `fetchDdnsGoStatus`, `fetchAppFilterStatus`

### `fetchOverviewStatus()` shape

```
{
  sampledAt, conncount, connmax, cpuModel, openwrtVersion, hostModel, hostName,
  firmwareVersion, kernelVersion, cpuCores, cpuPercent,
  loadOne, loadFive, loadFifteen, memoryPercent, memoryText,
  wan: { proto, ipaddr, gateway, uptime, dns[], ifname, link },
  wan6: { proto, ipaddr, uptime, ifname, link },
  leaseCount, leases[{id,hostname,ipaddr,macaddr,expires}],
  lease6Count, leases6[{id,hostname,ip6addr,expires}],
  lan: { name, speedMbps, duplex, status },
  wanDownMbps, wanUpMbps, localtime, uptime
}
```

### Adapter-specific notes

**`lua-luci` (Lean Lua LuCI)**

- JSON endpoints (all with `X-Requested-With: XMLHttpRequest`):
  `/admin/status/overview?status=1`, `/admin/network/iface_status/<iface,...>`,
  `/admin/status/realtime/connections_status`,
  `/admin/services/openclash/toolbar_show`,
  `/admin/services/openclash/conn_status`,
  `/admin/services/AdGuardHome/status`, `/admin/services/ddnsgo_status`,
  `/admin/network/get_oaf_status`, `/admin/network/get_app_filter_base`
- HTML pages scraped by CBI field id (`cbid.*`):
  `/admin/status/overview` (主机型号/固件版本/内核版本 rows),
  `/admin/status/processes`, `/admin/system/startup` (button `启用` = enabled),
  `/admin/system/packages?display=installed`,
  `/admin/network/network/lan` + `.../wan` (Lean often names it `Wan`),
  `/admin/network/dhcp`,
  `/admin/services/openclash/settings/`, `/admin/services/AdGuardHome`,
  `/admin/services/ddns-go`
- Interface names in `iface_status` differ by build: `wan`/`Wan`, `wan6`/`Wan_6`.
  Stub entries (`{id,name}` without `rx_bytes`) are skipped in favour of full ones.
- `connections_status` is a JS object literal (not strict JSON) — read as text
  and count `"layer3":` entries.

**`js-luci2` (ImmortalWrt JS LuCI2, ubus)**

- `system.board`, `system.info`, `luci.getCPUUsage`, `luci.getCPUInfo`,
  `luci.getConntrackList`, `luci.getProcessList`, `luci.getRealtimeStats`,
  `luci-rpc.getDHCPLeases`, `luci-rpc.getNetworkDevices`
- `network.interface dump` (dump only — the ACL usually denies `network.interface.X status`)
- `rc.list`, `rpc-sys.packagelist`, `uci.get`, `service.list`, `file.read`
  (`/proc/sys/net/netfilter/nf_conntrack_max`)
- No `wan` interface on a LAN-only VM → the interface holding the default route
  is used as the "wan-ish" interface (traffic, addresses, WAN card).
- Traffic counters come from `luci-rpc.getNetworkDevices` stats.
- OpenClash's `toolbar_show` endpoint still works on ImmortalWrt via the cookie
  session (luci-compat controller); `conn_status` works the same way.
- `toolbar_show` returns all-zero JSON both when OpenClash is stopped and when
  it runs idle, so it cannot signal "off". `conn_status` exposes the main
  switch (`clash` = `uci openclash.config.enable == "1"`); the VPN page uses it
  to show 未开启 instead of stale zero data.
- Plugin configs read through `uci.get` (`openclash.config`, `AdGuardHome`,
  `ddns-go`); service state from `service.list`. Missing plugins return empty
  defaults instead of throwing.

## Proxy

All requests go through `/router-api/...` (`vite.config.js` middleware) which
forwards to the host from the `x-router-host` / `x-router-scheme` headers.
Default router address: `http://10.0.0.199`.

Cookies: the proxy rewrites `set-cookie` `Path` to the `/router-api` prefix so
the SPA can keep the session.

## Environment

```
VITE_ROUTER_ADDRESS=10.0.0.199
VITE_ROUTER_USERNAME=root
VITE_ROUTER_PASSWORD=
VITE_ROUTER_AUTO_LOGIN=
```

## Diagnostics (`diagnoseRouterConnection`)

Runs checks in order: ubus-接口可达性 → LuCI-页面可达性 → LuCI-登录状态
(includes adapter name) → 概览数据 → Realtime 连接数 → Realtime 流量 → Processes 页面.

## FAQ

**Q: Which adapter will my router use?** — Whichever answers
`/admin/status/overview?status=1` with JSON (Lua) or HTML (LuCI2).

**Q: WAN card is empty on the ImmortalWrt VM.** — The VM has only `lan`
(plus `loopback`); the default-route interface is used as uplink, but a VM has
no `wan`-specific UCI section so the WAN config card stays at `-`.

**Q: Web UI on ImmortalWrt returns 403 after login.** — Make sure the form login
went through (cookie `sysauth_http`). Requests are sent with `credentials: 'include'`.
