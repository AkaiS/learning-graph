import { BOTTOM_TABS, tabLabel } from '@/components/layouts/types'
import type { LayoutProps } from '@/components/layouts/types'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'

// Reader on the left; graph above the bottom tabs on the right.
export function DesktopLayout({ reader, graph, panel, bottomTab, tabCounts, onBottomTab }: LayoutProps) {
  return (
    <ResizablePanelGroup orientation="horizontal" className="flex-1">
      <ResizablePanel defaultSize="55" minSize="25">
        {reader}
      </ResizablePanel>
      <ResizableHandle withHandle />
      <ResizablePanel defaultSize="45" minSize="25">
        <ResizablePanelGroup orientation="vertical">
          <ResizablePanel defaultSize="55" minSize="20">
            {graph}
          </ResizablePanel>
          <ResizableHandle withHandle />
          <ResizablePanel defaultSize="45" minSize="20">
            <div className="flex h-full flex-col">
              <div className="flex gap-1 border-b px-2 pt-1 text-xs">
                {BOTTOM_TABS.map((tab) => (
                  <button
                    type="button"
                    key={tab}
                    className={
                      bottomTab === tab
                        ? 'border-b-2 border-foreground px-2 py-1 font-medium'
                        : 'px-2 py-1 text-muted-foreground hover:text-foreground'
                    }
                    onClick={() => onBottomTab(tab)}
                  >
                    {tabLabel(tab)}
                    {tab !== 'selection' && tabCounts[tab] !== null && ` (${tabCounts[tab]})`}
                  </button>
                ))}
              </div>
              <div className="min-h-0 flex-1">{panel}</div>
            </div>
          </ResizablePanel>
        </ResizablePanelGroup>
      </ResizablePanel>
    </ResizablePanelGroup>
  )
}
