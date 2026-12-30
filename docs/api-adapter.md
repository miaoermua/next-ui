# OpenWrt/LuCI API Adapter

## Overview

This adapter provides a unified interface for interacting with OpenWrt routers through two protocols:

1. **Ubus RPC** (`/ubus`) — for session‑based management (login, status, packages, etc.)
2. **LuCI HTTP** (`/cgi-bin/luci`) — for web‑UI–style configuration (stok‑based, most LuCI pages)

The adapter is built on top of the existing `src/api/router.js` Vite dynamic proxy but adds **router‑specific login, stok management, and dual‑path support** for both Ubiquiti‑style and ImmortalWrt firmwares.

---

## Login Flow

### 1. `loginRouter(username, password)`

```ts
import { loginRouter } from '@/api/router'

const result = await loginRouter('root', 'my-password')
```

**What it does (internal steps):**

| Step | Description |
|------|-------------|
| **a. Ubus login** | Calls `/ubus` with `session.login`. On success stores `ubus_rpc_session` as `runtimeUbusSession`. |
| **b. LuCI login** | Calls `/cgi-bin/luci` with POST `luci_username` / `luci_password`. On success extracts `stok` from the `location` header and stores it as `runtimeLuciStok`. |
| **c. Warning** | If LuCI login fails, `runtimeLuciAuthenticated` is set to `false` and a warning string is returned. |
| **d. Return** | Returns `{ authenticated, luciAuthenticated, token: runtimeUbusSession, address: `${scheme}://${address}` }` plus an optional `warning`. |

**Typical return shape:**

```json
{
  "authenticated": true,
  "luciAuthenticated": true,
  "token": "00000000000000000000000000000000",
  "address": "http://10.0.0.199",
  "warning": ""
}
```

---

### 2. `loginUbus(username, password)` (low‑level)

```ts
await loginUbus('root', 'my-password')
```

- Directly hits `/ubus` with jsonrpc 2.0.
- Throws on any non‑zero RPC code (code 6 = bad password).
- On success updates `runtimeUbusSession`.

---

### 3. `loginLuci(username, password)` (low‑level)

```ts
await loginLuci('root', 'my-password')
```

- Directly hits `/cgi-bin/luci` with form‑encoded body.
- On success parses `;stok=...` from the `Location` header and stores it.
- Throws on non‑200 responses or unexpected redirects.

---

## Address Normalisation

`normalizeRouterAddress(address)` accepts:

| Input | Result |
|-------|--------|
| `""` (empty) | Falls back to `http://10.0.0.199` |
| `10.0.0.199` | Becomes `http://10.0.0.199` |
| `http://10.0.0.199` | Keeps scheme, validates host |
| `https://192.168.1.1` | Keeps `https` scheme |
| Invalid / missing host | Falls back to `http://10.0.0.199` with a warning |

---

## API Proxy (Vite dynamic proxy)

The Vite plugin `router-api-dynamic-proxy` (in `vite.config.js`) rewrites any request starting with `/router-api` to the real router origin, based on the currently‑set `runtimeRouterAddress` / `runtimeRouterScheme`.

**Key behaviours:**

- Forwards `x-router-host` and `x-router-scheme` headers to the target.
- Rewrites `set-cookie` `Path` to `/router-api` so the frontend can consume cookies under that prefix.
- Emits a console log like:

```
[router-api] GET /api/status -> http://10.0.0.199 (/router-api/status)
(x-router-host=10.0.0.199, x-router-scheme=http)
```

---

## Environment Variables

Create a `.env.local` (or set in your CI) with:

```dotenv
VITE_ROUTER_ADDRESS=10.0.0.199    # optional, defaults to 10.0.0.199
VITE_ROUTER_PASSWORD=              # optional, used by auto‑login helpers
VITE_ROUTER_AUTO_LOGIN=true        # optional, default false
```

- `VITE_ROUTER_ADDRESS` is read by `getRouterDefaults()` and used to initialise `runtimeRouterAddress` / `runtimeRouterScheme`.
- `VITE_ROUTER_PASSWORD` + presence of any password triggers `autoLogin: true` in the defaults.

---

## Dual‑Path Support (Ubiquiti vs ImmortalWrt)

| Feature | Ubiquiti / vanilla OpenWrt | ImmortalWrt / this adapter |
|---------|---------------------------|----------------------------|
| **Session login** | `/ubus` jsonrpc 2.0 | Same — works out‑of‑the‑box |
| **LuCI stok** | `/cgi-bin/luci` form → `;stok=` | Same — the adapter extracts `stok` from the `Location` header |
| **Cookie handling** | `set-cookie` Path rewritten to `/router-api` | Same — the Vite proxy middleware handles it |
| **Default router** | `10.0.0.199` (ImmortalWrt VM) | Can be overridden via `VITE_ROUTER_ADDRESS` env or `normalizeRouterAddress()` |

When the router address is **not** `10.0.0.199`, the adapter assumes a custom deployment and still follows the same two‑step login flow.

---

## Error Codes (ubus)

| Code | Meaning |
|------|---------|
| `0` | Success |
| `6` | Username / password incorrect |
| other | Various RPC errors (see ubus docs) |

If the ubus call returns `error.code`, the adapter throws `Error('登录失败（ubus error）')` or more specifically `Error('登录失败：用户名或密码错误（ubus code 6）')` for code 6.

---

## Migration / Upgrade Notes

- **Before**: Login was a single `loginRouter()` call that internally tried ubus → luci and returned a combined state.
- **After**: `loginRouter()` still does the combined flow, but you can now call `loginUbus()` or `loginLuci()` directly if you only need one path.
- **stok**: Previously the stok was stored in a global variable; now it lives in `runtimeLuciStok` and is automatically injected into every LuCI request via `buildRouterHeaders()`.
- **Address normalisation**: Added `normalizeRouterAddress()` so callers don't have to manually prepend `http://`.

---

## FAQ

**Q: I get a 403 on `/cgi-bin/luci/` after login.**  
A: Make sure the `sysauth_http` cookie is present and that its `Path` is `/cgi-bin/luci/`. The Vite proxy rewrites the `Path` to `/router-api` for frontend consumption, but the raw router still expects it under `/cgi-bin/luci/`.

**Q: My router uses a non‑standard port.**  
A: Include the port in the address string, e.g. `http://10.0.0.199:8080`. The URL parser will keep the port.

**Q: Can I use https?**  
A: Yes — pass `https://10.0.0.199` as the address. The adapter will use the `https` scheme for all subsequent API calls.
