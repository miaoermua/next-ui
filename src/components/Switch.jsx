// Shared on/off switch used by the VPN and Services pages.
//
// States:
//   off     → zinc track, knob left
//   on      → emerald (green) track, knob right
//   working → zinc track + pulsing knob (operation in flight); the caller
//             refetches real state afterwards, so the switch settles back to
//             green/gray only once the router confirms it.
export function Switch({ enabled, working = false, disabled = false, onToggle, ariaLabel }) {
  const isOn = Boolean(enabled)

  return (
    <button
      type="button"
      role="switch"
      aria-checked={isOn}
      aria-busy={working}
      aria-label={ariaLabel}
      disabled={disabled || working}
      onClick={onToggle}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-1 dark:focus-visible:ring-offset-zinc-900 ${
        working
          ? 'cursor-wait bg-zinc-400 dark:bg-zinc-500'
          : isOn
            ? 'bg-emerald-500'
            : 'bg-zinc-300 dark:bg-zinc-600'
      }`}
    >
      <span
        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform duration-200 ${
          isOn ? 'translate-x-[18px]' : 'translate-x-0.5'
        } ${working ? 'animate-pulse' : ''}`}
      />
    </button>
  )
}