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

## Login flow (`loginRouter(username, password)`)

1. **ubus login** — `POST /ubus` → `["000…0", "session", "login", {username, password, timeout: 3600}]`.
   Result tuple `[0, {ubus_rpc_session}]`. Code `6` = wrong credentials.
2. **LuCI form login** — `POST /cgi-bin/luci` with `luci_username` / `luci_password`
   form fields. This sets the `sysauth_http` cookie (used by Lua LuCI pages and by
   the OpenClash / AdGuardHome Lua-compat endpoints on ImmortalWrt).
   HTTP 403 → wrong credentials.
3. **Adapter detection** —
   `GET /cgi-bin/luci` + `/admin/status/overview?status=1`:
   - JSON object → `lua-luci`
   - HTML (the LuCI app shell) → `js-luci2`

Returns `{ authenticated, luciAuthenticated, adapter, token, address, warning }`.
`warning` is set when one of the two logins failed but the other succeeded.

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
- plugins: `fetchOpenClashToolbarStatus`, `fetchOpenClashSettings`,
  `fetchAdGuardHomeConfig`, `fetchAdGuardHomeStatus`, `fetchDdnsGoConfig`,
  `fetchDdnsGoStatus`, `fetchAppFilterStatus`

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
  session (luci-compat controller).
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
