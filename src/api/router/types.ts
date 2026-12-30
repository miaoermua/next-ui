/**
 * Adapter contract for the router API layer.
 *
 * Both adapters (lua-luci for Lean Lua LuCI, js-luci2 for ImmortalWrt JS
 * LuCI2) are assigned to `RouterApi` in index.ts, so a missing or
 * signature-drifting function fails `pnpm typecheck` instead of blowing up
 * at runtime in a page. Return shapes stay `any` for now — tighten the
 * high-churn ones (startup entries, OpenClash config, CBI configs) first
 * when shapes change again.
 */
export interface RouterApi {
  // overview / system
  fetchOverviewStatus(): Promise<any>
  fetchIfaceTrafficRates(): Promise<any>
  fetchRealtimeConnections(): Promise<any>
  fetchRealtimeBandwidth(): Promise<any>
  fetchSystemSnapshot(): Promise<any>
  fetchTopProcesses(): Promise<any>

  // startup entries
  fetchStartupEntries(limit?: number): Promise<any>
  setStartupEntryEnabled(name: string, enabled: boolean): Promise<any>
  setStartupEntryRunning(name: string, action: 'start' | 'stop'): Promise<any>

  // packages
  fetchInstalledPackages(): Promise<any>
  fetchPackagesStorageMeta(): Promise<any>

  // network
  fetchNetworkLanConfig(): Promise<any>
  fetchNetworkWanConfig(): Promise<any>
  fetchDhcpLanIpv6Config(): Promise<any>
  fetchInterfaceStatusByName(name: string): Promise<any>
  fetchInterfaceStatusBatch(names: string[]): Promise<any>
  fetchPublicNetworkAddresses(): Promise<any>

  // OpenClash
  fetchOpenClashToolbarStatus(): Promise<any>
  fetchOpenClashSettings(): Promise<any>
  fetchOpenClashConnStatus(): Promise<any>
  fetchOpenClashConfigName(): Promise<any>
  enableOpenClashConfig(): Promise<any>

  // plugin services
  fetchAdGuardHomeConfig(): Promise<any>
  fetchAdGuardHomeStatus(): Promise<any>
  fetchDdnsGoConfig(): Promise<any>
  fetchDdnsGoStatus(): Promise<any>
  fetchAppFilterStatus(): Promise<any>
  fetchSocatConfig(): Promise<any>
  setSocatEnabled(on: boolean): Promise<any>
  setSocatRuleEnabled(ruleId: string, on: boolean): Promise<any>
  fetchTurboAccConfig(): Promise<any>
  setTurboAccOption(option: string, on: boolean): Promise<any>
  fetchUpnpMappings(): Promise<any>
}