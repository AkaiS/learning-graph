import { LibraryIcon, MessageSquareTextIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { TitleSearch } from '@/components/TitleSearch'
import { Button } from '@/components/ui/button'

interface Props {
  title: string
  loading: boolean
  phone: boolean
  // The app brand, shown before the search field (mark only when the row is narrow).
  brand: ReactNode
  // The save control of a Wikipedia article.
  saveControl: ReactNode
  // Desktop only: the app menu at the end of the row.
  menu: ReactNode
  // Null when the page has no Notes of its own.
  notes: { open: boolean; onToggle: () => void } | null
  onOpenArticle: (title: string) => void
  onPreviewUrl: (url: string) => void
  onOpenWebSource: (id: string) => void
  onOpenSourcesList: () => void
}

export function ReaderToolbar({
  title,
  loading,
  phone,
  brand,
  saveControl,
  menu,
  notes,
  onOpenArticle,
  onPreviewUrl,
  onOpenWebSource,
  onOpenSourcesList,
}: Props) {
  const search = (
    <TitleSearch
      pill={phone}
      currentTitle={title}
      loading={loading}
      onOpen={(t) => {
        if (!t.trim()) { return }
        onOpenArticle(t.trim())
      }}
      onPreviewUrl={onPreviewUrl}
      onOpenWebSource={onOpenWebSource}
    />
  )

  if (phone) {
    return (
      <div className="@container flex h-12 shrink-0 items-center gap-1 border-b bg-background px-2">
        {brand}
        {search}
        {saveControl}
        <Button variant="ghost" size="icon" onClick={onOpenSourcesList} aria-label="Sources" title="Sources">
          <LibraryIcon />
        </Button>
      </div>
    )
  }

  return (
    <div className="@container flex items-center gap-1.5 border-b p-2">
      {brand}
      {search}
      {notes && (
        <Button
          variant={notes.open ? 'secondary' : 'outline'}
          size="sm"
          aria-pressed={notes.open}
          onClick={notes.onToggle}
          title="Notes written on this page"
        >
          <MessageSquareTextIcon /> Notes
        </Button>
      )}
      {saveControl}
      {menu}
    </div>
  )
}
