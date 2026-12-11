// App mark and name. The name shows only when its container (marked @container) is at least
// 34rem wide; below that, only the mark shows.
export function AppBrand() {
  return (
    <span className="flex shrink-0 items-center gap-2 pr-1.5 pl-0.5" title="Learning Graph">
      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-foreground text-background shadow-sm">
        <svg viewBox="0 0 20 20" className="size-5" fill="none" aria-hidden>
          <path d="M5.5 6.5 14 5M5.5 6.5l4 8M14 5l-4.5 9.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" opacity="0.55" />
          <circle cx="5.5" cy="6.5" r="2.3" fill="currentColor" />
          <circle cx="14.5" cy="5" r="1.8" fill="currentColor" />
          <circle cx="9.5" cy="14.5" r="2.7" className="fill-sky-400" />
        </svg>
      </span>
      <span className="hidden text-[15px] leading-none font-semibold tracking-tight whitespace-nowrap @[34rem]:inline">
        Learning <span className="text-muted-foreground">Graph</span>
      </span>
    </span>
  )
}
