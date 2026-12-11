import type { LayoutProps } from '@/components/layouts/types'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'

export function DesktopLayout({ reader, graph, panel }: LayoutProps) {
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
            {panel}
          </ResizablePanel>
        </ResizablePanelGroup>
      </ResizablePanel>
    </ResizablePanelGroup>
  )
}
