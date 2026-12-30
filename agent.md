# Agent — OpenWrt/LuCI API Adapter

## Purpose

This agent owns the **OpenWrt/LuCI API adapter** for the `next-ui` project. It is responsible for:

- Maintaining and extending the adapter code in `src/api/router.js` and related files.
- Keeping the documentation in `docs/api-adapter.md` up‑to‑date.
- Adding new skills / helpers as the router ecosystem evolves.
- Responding to user requests that touch router login, status, package management, network config, or any LuCI‑exposed API.

---

## Quick Start for New Contributors

1. **Fork / clone** the `next-ui` repo.
2. Run `pnpm install` to install dependencies (Preact, Vite, Tailwind).
3. Add your router’s IP / address via `.env.local` (`VITE_ROUTER_ADDRESS`).
4. Test the login flow:

```bash
# from the project root
node -e "
import { loginRouter } from './src/api/router.js';
loginRouter('root', 'your-password').then(r => console.log(r));
"
```

5. If you add a new LuCI endpoint, follow the pattern in `services.js` / `metrics.js`:
   - export an `async function` that calls `fetchMaybeJson(resolveLuciPath('/path'))`.
   - The `resolveLuciPath` helper already injects `runtimeLuciStok` if you’re logged in.

---

## Conventions

| Convention | Description |
|------------|-------------|
| **File locations** | `src/api/router.js` — core logic<br>`src/api/router/services.js` — service‑level helpers<br>`src/api/router/metrics.js` — bandwidth / process metrics<br>`src/api/router/auth.js` — auth state & login |
| **Export style** | Named `export` functions (see existing files). |
| **Error handling** | Throw descriptive `Error` strings; the UI catches them and displays warnings. |
| **Env vars** | `VITE_ROUTER_ADDRESS`, `VITE_ROUTER_PASSWORD`, `VITE_ROUTER_AUTO_LOGIN` in `.env.local`. |
| **Stability** | Do not change the ubus jsonrpc 2.0 payload format without a very good reason. |
| **Proxy** | All frontend calls go through `/router-api/*`; the Vite middleware rewrites them. |

---

## Adding a New LuCI Endpoint

```ts
// In services.js (or a new file)
export async function fetchMyNewSetting() {
  const payload = await fetchMaybeJson(resolveLuciPath('/my/new/path'))
  // ...normalize / return
}
```

- `resolveLuciPath` (from `auth.js`) prepends `/cgi-bin/luci/;stok=<stok>` if you have a valid stok, otherwise falls back to `/cgi-bin/luci`.
- `fetchMaybeJson` (from `transport.js`) does the real HTTP fetch and JSON parsing; it also rewrites `set-cookie` paths.

---

## Debugging Tips

| Symptom | Likely cause | Fix |
|---------|--------------|-----|
| Login succeeds but API calls return 502 | `runtimeUbusSession` not set or expired | Call `loginRouter()` again, or check that the ubus endpoint is reachable. |
| API returns 403 after login | Missing or wrong `stok` | Verify `loginLuci()` completed and `runtimeLuciStok` is populated. |
| `set-cookie` not rewritten to `/router-api` | Vite plugin not active | Ensure `router-api-dynamic-proxy` is in `vite.config.js` plugins array. |
| Address normalisation falls back to 10.0.0.199 | Empty or malformed address | Pass a valid IP or `http(s)://host` string. |

---

## Owner & Handoff

- **Current owner**: `miaoer` (the human user).
- **Last significant change**: Initial dual‑path (ubus + luci) support, stok injection, address normalisation.
- **Next planned work**: Add a `fetchRealtimeBandwidth()` wrapper that returns Mbps with automatic unit conversion (already partially in `metrics.js`), and a `fetchPackageDetails()` that filters by name prefix.

---

## Change Log (auto‑maintained by the agent)

| Date | Change |
|------|--------|
| 2026‑12‑30 | Initial draft — dual‑path login, stok handling, address normalisation, Vite proxy docs. |
| 2026‑12‑30 | Added error‑code table, FAQ, migration notes. |
| 2026‑12‑30 | Updated with environment‑variable guide and FAQ. |

---

*This file is managed by the Alma agent. Edits should follow the conventions above; when in doubt, look at the existing code in `src/api/router.js` for the exact patterns used.*