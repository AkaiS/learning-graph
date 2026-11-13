import { BookOpenIcon, Trash2Icon, XIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api, type Explanation, type GraphNode, type SourceAnchor } from '@/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'

interface Props {
  node: GraphNode | null
  pendingAnchor: SourceAnchor | null
  onClearAnchor: () => void
  onRename: (id: string, term: string) => void
  onOpenArticle: (title: string) => void
}

export function NodePanel({ node, pendingAnchor, onClearAnchor, onRename, onOpenArticle }: Props) {
  const [items, setItems] = useState<Explanation[]>([])
  const [draft, setDraft] = useState('')
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setName(node?.term ?? '')
    setError(null)
    if (!node) {
      setItems([])
      return
    }
    let cancelled = false
    api
      .listExplanations(node.id)
      .then((rows) => !cancelled && setItems(rows))
      .catch((err: Error) => !cancelled && setError(err.message))
    return () => {
      cancelled = true
    }
  }, [node?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!node) {
    return (
      <div className="flex h-full flex-col p-4 text-sm text-muted-foreground">
        <p>Select a node in the graph, or add one, to write explanations for it.</p>
        {pendingAnchor && <AnchorChip anchor={pendingAnchor} onClear={onClearAnchor} />}
      </div>
    )
  }

  async function save() {
    if (!node || !draft.trim()) return
    try {
      const created = await api.createExplanation(node.id, draft, pendingAnchor)
      setItems((xs) => [...xs, created])
      setDraft('')
      onClearAnchor()
      setError(null)
    } catch (err) {
      setError((err as Error).message)
    }
  }

  async function remove(id: string) {
    if (!window.confirm('Delete this explanation?')) return
    await api.deleteExplanation(id)
    setItems((xs) => xs.filter((x) => x.id !== id))
  }

  function commitName() {
    if (node && name.trim() && name.trim() !== node.term) onRename(node.id, name.trim())
    else setName(node?.term ?? '')
  }

  return (
    <div className="flex h-full flex-col">
      <div className="border-b p-2">
        <Input
          className="border-none text-base font-semibold shadow-none"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          aria-label="Concept name"
        />
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto p-3">
        {items.length === 0 && (
          <p className="text-sm text-muted-foreground">No explanations yet. Write what you understand below.</p>
        )}
        {items.map((x) => (
          <div key={x.id} className="group rounded-md border p-3 text-sm">
            <p className="whitespace-pre-wrap">{x.text}</p>
            {x.anchor && (
              <blockquote className="mt-2 border-l-2 pl-2 text-xs text-muted-foreground">
                “{x.anchor.quote}”
                <button
                  className="mt-1 flex items-center gap-1 hover:text-foreground"
                  onClick={() => onOpenArticle(x.anchor!.articleTitle)}
                >
                  <BookOpenIcon className="size-3" />
                  {x.anchor.articleTitle} › {x.anchor.sectionTitle}
                </button>
              </blockquote>
            )}
            <div className="mt-2 flex items-center justify-between text-xs text-muted-foreground">
              <span>{new Date(x.createdAt).toLocaleString()}</span>
              <Button
                size="icon"
                variant="ghost"
                className="size-6 opacity-0 group-hover:opacity-100"
                onClick={() => void remove(x.id)}
                aria-label="Delete explanation"
              >
                <Trash2Icon className="size-3" />
              </Button>
            </div>
          </div>
        ))}
      </div>

      <div className="space-y-2 border-t p-2">
        {pendingAnchor && <AnchorChip anchor={pendingAnchor} onClear={onClearAnchor} />}
        {error && <p className="text-xs text-destructive">{error}</p>}
        <Textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault()
              void save()
            }
          }}
          placeholder={`Explain ${node.term} in your own words…`}
          className="max-h-60 min-h-20"
        />
        <div className="flex justify-end">
          <Button size="sm" onClick={() => void save()} disabled={!draft.trim()}>
            Save <kbd className="ml-1 text-xs opacity-60">⌘↵</kbd>
          </Button>
        </div>
      </div>
    </div>
  )
}

function AnchorChip({ anchor, onClear }: { anchor: SourceAnchor; onClear: () => void }) {
  return (
    <div className="flex items-start gap-2 rounded-md bg-muted p-2 text-xs">
      <div className="flex-1">
        <div className="font-medium">
          Attached: {anchor.articleTitle} › {anchor.sectionTitle}
        </div>
        <div className="line-clamp-2 text-muted-foreground">“{anchor.quote}”</div>
      </div>
      <button onClick={onClear} aria-label="Remove attached passage">
        <XIcon className="size-3" />
      </button>
    </div>
  )
}
