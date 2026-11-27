import { ArrowLeftRightIcon, Loader2Icon, XIcon } from 'lucide-react'
import type { Prerequisite } from '@/api'
import { PassageQuote } from '@/components/Judgment'
import type { PassageTarget } from '@/components/Judgment'
import { Button } from '@/components/ui/button'

// 'prerequisites': the node's confirmed prerequisites, and pairs learned together.
// 'leadsTo': confirmed edges from this node. Implied edges are hidden on both tabs.
export type PrerequisiteTab = 'prerequisites' | 'leadsTo'

export function prerequisiteCount(rows: Array<Prerequisite>, nodeId: string, tab: PrerequisiteTab): number {
  const g = groups(rows, nodeId)
  return tab === 'leadsTo' ? g.leadsTo.length : g.buildsOn.length + g.together.length
}

function groups(rows: Array<Prerequisite>, nodeId: string) {
  const mine = rows.filter((r) => touches(r, nodeId))
  return {
    buildsOn: mine.filter((r) => r.status === 'confirmed' && r.dependentId === nodeId),
    leadsTo: mine.filter((r) => r.status === 'confirmed' && r.prerequisiteId === nodeId),
    together: mine.filter((r) => r.verdict === 'mutual' && r.status === 'rejected'),
  }
}

function touches(r: Prerequisite, nodeId: string) {
  return r.prerequisiteId === nodeId || r.dependentId === nodeId
}

interface Props {
  tab: PrerequisiteTab
  nodeId: string
  rows: Array<Prerequisite>
  busy: boolean
  error: string | null
  onSuggest: () => void
  onLabel: (id: string, action: 'dismiss' | 'flip') => void
  onSelectNode: (id: string) => void
  onOpenPassage: (target: PassageTarget) => void
}

export function PrerequisitesView({
  tab,
  nodeId,
  rows,
  busy,
  error,
  onSuggest,
  onLabel,
  onSelectNode,
  onOpenPassage,
}: Props) {
  const g = groups(rows, nodeId)
  const buildsOn = tab === 'prerequisites' ? g.buildsOn : []
  const leadsTo = tab === 'leadsTo' ? g.leadsTo : []
  const together = tab === 'prerequisites' ? g.together : []
  const waiting = rows.filter((r) => r.status === 'candidate' && !r.judgedAt).length

  const section = (title: string, hint: string, items: Array<Prerequisite>, other: (r: Prerequisite) => [string, string]) =>
    items.length > 0 && (
      <section className="space-y-2">
        <h3 className="text-xs font-medium text-muted-foreground" title={hint}>
          {title}
        </h3>
        {items.map((r) => {
          const [id, term] = other(r)
          return (
            <div key={r.id} className="group space-y-1.5 rounded-md border p-2 text-sm">
              <div className="flex items-center justify-between gap-2">
                <button type="button" className="font-medium hover:underline" onClick={() => onSelectNode(id)}>
                  {term}
                </button>
                <span className="flex gap-0.5 opacity-0 group-hover:opacity-100">
                  {r.status === 'confirmed' && (
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-6"
                      title="Wrong way round: flip the direction"
                      onClick={() => onLabel(r.id, 'flip')}
                    >
                      <ArrowLeftRightIcon className="size-3" />
                    </Button>
                  )}
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-6"
                    title="Not a prerequisite: dismiss"
                    onClick={() => onLabel(r.id, 'dismiss')}
                  >
                    <XIcon className="size-3" />
                  </Button>
                </span>
              </div>
              {r.passages.map((p, i) => (
                <PassageQuote key={i} passage={p} onOpen={onOpenPassage} />
              ))}
            </div>
          )
        })}
      </section>
    )

  return (
    <div className="space-y-4">
      {section('Builds on', 'Concepts to understand before this one', buildsOn, (r) => [
        r.prerequisiteId,
        r.prerequisiteTerm,
      ])}
      {section('Leads to', 'Concepts that build on this one', leadsTo, (r) => [r.dependentId, r.dependentTerm])}
      {section(
        'Learn together',
        'Each is usually taught through the other, or the judge could not settle which comes first',
        together,
        (r) =>
          r.prerequisiteId === nodeId ? [r.dependentId, r.dependentTerm] : [r.prerequisiteId, r.prerequisiteTerm],
      )}
      {buildsOn.length + leadsTo.length + together.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {tab === 'leadsTo'
            ? 'No concepts found that build on this one yet.'
            : 'No prerequisites found for this node yet.'}
        </p>
      )}
      <div className="flex items-center gap-2 border-t pt-3 text-xs text-muted-foreground">
        <Button size="sm" variant="outline" className="h-7 text-xs" disabled={busy} onClick={onSuggest}>
          {busy && <Loader2Icon className="size-3 animate-spin" />}
          {busy ? 'Finding prerequisites…' : 'Find prerequisites'}
        </Button>
        <span>
          {busy
            ? 'Judges up to 20 pairs, twice each; this takes a few minutes.'
            : waiting > 0
              ? `${waiting} pairs across the graph are waiting to be judged.`
              : 'Checks every pair of nodes.'}
        </span>
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  )
}
