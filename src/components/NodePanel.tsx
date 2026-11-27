import { BookOpenIcon, CheckCircle2Icon, LightbulbIcon, LinkIcon, Loader2Icon, MoreHorizontalIcon, Trash2Icon, XIcon } from 'lucide-react'
import { Popover } from 'radix-ui'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { api } from '@/api'
import type { EntryKind, GapCheck, GraphNode, NodeEntry, SourceAnchor } from '@/api'
import { CheckButton, JudgmentView, PassageQuote, useChecks, VERDICTS } from '@/components/Judgment'
import type { PassageTarget } from '@/components/Judgment'
import { MathText } from '@/components/MathText'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { errorMessage } from '../../shared/errorMessage'

const TABS: Array<{ kind: EntryKind; label: string; empty: string; placeholder: (term: string) => string }> = [
  {
    kind: 'explanations',
    label: 'Notes',
    empty: 'No notes yet. Write what you understand below.',
    placeholder: (term) => `Write what you understand about ${term} in your own words…`,
  },
  {
    kind: 'questions',
    label: 'Questions',
    empty: 'No questions yet. Write down what you don’t understand yet.',
    placeholder: (term) => `Ask a question about ${term}…`,
  },
]

const tabClass = (on: boolean) =>
  cn(
    'rounded-md px-2.5 py-1 text-sm whitespace-nowrap text-muted-foreground hover:text-foreground',
    on && 'bg-muted font-medium text-foreground',
  )

interface Props {
  node: GraphNode | null
  pendingAnchor: SourceAnchor | null
  onClearAnchor: () => void
  onRename: (id: string, term: string) => void
  // Sets (true) or withdraws (false) the node's understanding claim.
  onClaim: (id: string, claimed: boolean) => void
  // A gap check completed for a node (null clears any stored gaps).
  onGapChecked: (id: string, gapCheck: GapCheck | null) => void
  // A note was saved, judged or deleted: the node's NodeStatus may have changed.
  onExplanationsChanged: () => void
  // Active domain id for scoping the completeness check at claim time.
  activeDomainId: string | null
  // Title of the article open in the reader, if any.
  readerTitle: string | null
  onOpenArticle: (title: string) => void
  onOpenPassage: (target: PassageTarget) => void
  onOpenNodeArticle: (id: string) => void
  onLinkArticle: (id: string, title: string) => void
  // Tabs after Explanations and Questions (Prerequisites, Leads to): content and the number shown.
  extraTabs: Array<{ key: string; label: string; count: number; view: ReactNode }>
  // Shown in the ⋯ menu: the node's domains.
  domainRow: ReactNode
}

export function NodePanel({
  node,
  pendingAnchor,
  onClearAnchor,
  onRename,
  onClaim,
  onGapChecked,
  onExplanationsChanged,
  activeDomainId,
  readerTitle,
  onOpenArticle,
  onOpenPassage,
  onOpenNodeArticle,
  onLinkArticle,
  extraTabs,
  domainRow,
}: Props) {
  const [tab, setTab] = useState<EntryKind>('explanations')
  // Key of the open extra tab, or null when an entry tab is open.
  const [extraTab, setExtraTab] = useState<string | null>(null)
  const openExtra = extraTabs.find((t) => t.key === extraTab)
  const [entries, setEntries] = useState<Record<EntryKind, Array<NodeEntry>>>({ explanations: [], questions: [] })
  const [draft, setDraft] = useState('')
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [gapCheck, setGapCheck] = useState<GapCheck | null>(null)
  const [checkingNodes, setCheckingNodes] = useState<Set<string>>(() => new Set())
  const [gapError, setGapError] = useState<string | null>(null)
  const [revealedHints, setRevealedHints] = useState<Set<string>>(() => new Set())
  // Declared before the early return below: hooks must run on every render.
  const checks = useChecks()
  const listRef = useRef<HTMLDivElement>(null)
  // The entry saved last, scrolled into view once it renders.
  const savedId = useRef<string | null>(null)
  const activeNodeIdRef = useRef<string | null>(node?.id ?? null)
  useLayoutEffect(() => {
    activeNodeIdRef.current = node?.id ?? null
  })
  const checkingGaps = !!(node && checkingNodes.has(node.id))

  useEffect(() => {
    if (!savedId.current) { return }
    const el = listRef.current?.querySelector(`[data-entry-id="${savedId.current}"]`)
    if (!el) { return }
    el.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    savedId.current = null
  }, [entries])

  // A different node (or the first render) resets the per-node state, adjusting state
  // during render. undefined, unlike null (no node), never matches.
  const [shownNodeId, setShownNodeId] = useState<string | null | undefined>(undefined)
  if (shownNodeId !== (node?.id ?? null)) {
    setShownNodeId(node?.id ?? null)
    setName(node?.term ?? '')
    setError(null)
    setGapCheck(node?.lastGapCheck ?? null)
    setGapError(null)
    setRevealedHints(new Set())
    setEntries({ explanations: [], questions: [] })
  }

  useEffect(() => {
    if (!node) { return }
    let cancelled = false
    Promise.all([api.listEntries('explanations', node.id, activeDomainId), api.listEntries('questions', node.id)])
      .then(([explanations, questions]) => !cancelled && setEntries({ explanations, questions }))
      .catch((error_: unknown) => !cancelled && setError(errorMessage(error_)))
    return () => {
      cancelled = true
    }
  }, [node?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!node) {
    return (
      <div className="flex h-full flex-col p-4 text-sm text-muted-foreground">
        <p>Select a node in the graph, or add one, to write notes and questions for it.</p>
        {pendingAnchor && <AnchorChip anchor={pendingAnchor} onClear={onClearAnchor} />}
      </div>
    )
  }

  function checkExplanation(id: string) {
    void checks.check(
      id,
      () => api.judgeExplanation(id),
      (judgment) => {
        setEntries((e) => ({
          ...e,
          explanations: e.explanations.map((y) => (y.id === id ? { ...y, judgment } : y)),
        }))
        onExplanationsChanged()
      },
    )
  }

  function answerQuestion(id: string) {
    void checks.check(
      id,
      () => api.answerQuestion(id),
      (answer) =>
        setEntries((e) => ({
          ...e,
          questions: e.questions.map((y) => (y.id === id ? { ...y, answer } : y)),
        })),
    )
  }

  async function save() {
    if (!node || !draft.trim()) { return }
    try {
      const created = await api.createEntry(
        tab,
        node.id,
        draft,
        pendingAnchor,
        tab === 'explanations' ? activeDomainId : null,
      )
      setEntries((e) => ({ ...e, [tab]: [...e[tab], created] }))
      savedId.current = created.id
      if (tab === 'explanations') {
        checkExplanation(created.id)
        onExplanationsChanged()
      }
      else { answerQuestion(created.id) }
      setDraft('')
      onClearAnchor()
      setError(null)
    } catch (error_) {
      setError(errorMessage(error_))
    }
  }

  async function remove(id: string) {
    if (!window.confirm(`Delete this ${tab === 'questions' ? 'question' : 'note'}?`)) { return }
    await api.deleteEntry(tab, id)
    setEntries((e) => ({ ...e, [tab]: e[tab].filter((x) => x.id !== id) }))
    if (tab === 'explanations') { onExplanationsChanged() }
  }

  // tab is always one of TABS' kinds, so the fallback never applies.
  const active = TABS.find((t) => t.kind === tab) ?? TABS[0]

  // Other articles this node's explanations and questions quote from.
  const cited = [
    ...new Set(
      [...entries.explanations, ...entries.questions].flatMap((x) => {
        const t = x.anchor?.articleTitle
        return t && t !== node.articleTitle ? [t] : []
      }),
    ),
  ]
  const items = entries[tab]

  function commitName() {
    if (node && name.trim() && name.trim() !== node.term) { onRename(node.id, name.trim()) }
    else { setName(node?.term ?? '') }
  }

  async function startClaim() {
    if (!node || checkingGaps) { return }
    const targetId = node.id
    setCheckingNodes((prev) => new Set(prev).add(targetId))
    setGapError(null)
    try {
      const result = await api.checkGaps(targetId, activeDomainId)
      if (result.gaps.length === 0) {
        onGapChecked(targetId, null)
        onClaim(targetId, true)
        if (activeNodeIdRef.current === targetId) {
          setRevealedHints(new Set())
          setGapCheck(null)
        }
      } else {
        onGapChecked(targetId, result)
        if (activeNodeIdRef.current === targetId) {
          setRevealedHints(new Set())
          setGapCheck(result)
        }
      }
    } catch (error_) {
      if (activeNodeIdRef.current === targetId) { setGapError(errorMessage(error_)) }
    } finally {
      setCheckingNodes((prev) => {
        if (!prev.has(targetId)) { return prev }
        const next = new Set(prev)
        next.delete(targetId)
        return next
      })
    }
  }

  function claimAnyway() {
    if (!node) { return }
    setGapCheck(null)
    setGapError(null)
    onClaim(node.id, true)
  }

  return (
    <div className="flex h-full flex-col">
      <div className="border-b px-2 pt-1.5 pb-1">
        <div className="flex items-center gap-1">
          <Input
            className="h-8 min-w-0 flex-1 border-none px-1 text-base font-semibold shadow-none"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={commitName}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            aria-label="Concept name"
          />
          <Button
            size="sm"
            variant="ghost"
            className="h-6 max-w-[45%] min-w-0 px-1.5 text-xs text-muted-foreground"
            onClick={() => onOpenNodeArticle(node.id)}
            title={node.articleTitle ? `Open “${node.articleTitle}” in the reader` : 'Look up and open the Wikipedia article'}
          >
            <BookOpenIcon className="size-3" />
            <span className="truncate">{node.articleTitle ?? 'Find Wikipedia article'}</span>
          </Button>
          <NodeMenu>
            <MenuSection title="Article">
              {readerTitle && readerTitle !== node.articleTitle ? (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-6 max-w-full px-1.5 text-xs"
                  onClick={() => onLinkArticle(node.id, readerTitle)}
                  title={`Make "${readerTitle}" this node's article`}
                >
                  <LinkIcon className="size-3" /> <span className="truncate">Use “{readerTitle}”</span>
                </Button>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Open another article in the reader to make it this node’s article.
                </p>
              )}
            </MenuSection>
            {cited.length > 0 && (
              <MenuSection title="Also cited">
                <div className="flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                  {cited.map((t) => (
                    <button
                      type="button"
                      key={t}
                      className="underline-offset-2 hover:text-foreground hover:underline"
                      onClick={() => onOpenArticle(t)}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </MenuSection>
            )}
            <MenuSection title="Domains">{domainRow}</MenuSection>
          </NodeMenu>
        </div>
        <div role="tablist" className="mt-1 flex flex-wrap items-center gap-1">
          {TABS.map((t) => (
            <button
              type="button"
              key={t.kind}
              role="tab"
              aria-selected={!openExtra && tab === t.kind}
              onClick={() => {
                setTab(t.kind)
                setExtraTab(null)
              }}
              className={tabClass(!openExtra && tab === t.kind)}
            >
              {t.label} <span className="text-xs opacity-60">{entries[t.kind].length}</span>
            </button>
          ))}
          {extraTabs.map((t) => (
            <button
              type="button"
              key={t.key}
              role="tab"
              aria-selected={openExtra?.key === t.key}
              onClick={() => setExtraTab(t.key)}
              className={tabClass(openExtra?.key === t.key)}
            >
              {t.label} <span className="text-xs opacity-60">{t.count}</span>
            </button>
          ))}
          <div className="ml-auto shrink-0">
            {node.understandingClaimedAt ? (
              <span
                className={cn('flex items-center gap-1 rounded-md py-0.5 pr-0.5 pl-1.5 text-xs', VERDICTS.correct.className)}
                title={`Claimed ${new Date(node.understandingClaimedAt).toLocaleDateString()}. Practice tests the claim.`}
              >
                <CheckCircle2Icon className="size-3.5" /> Understood
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-5 px-1 text-xs hover:bg-green-200 dark:hover:bg-green-900"
                  onClick={() => onClaim(node.id, false)}
                >
                  Withdraw
                </Button>
              </span>
            ) : (
              <Button
                size="sm"
                className="h-6 bg-green-600 px-2 text-xs text-white hover:bg-green-700"
                disabled={entries.explanations.length === 0 || checkingGaps}
                onClick={() => void startClaim()}
                title={
                  entries.explanations.length === 0
                    ? 'Write a note first.'
                    : 'Claim it when your notes add up. Challenges start after a claim.'
                }
              >
                {checkingGaps ? (
                  <Loader2Icon className="size-3.5 animate-spin" />
                ) : (
                  <CheckCircle2Icon className="size-3.5" />
                )}
                {checkingGaps ? 'Checking…' : 'I understand this'}
              </Button>
            )}
          </div>
        </div>
        {!node.understandingClaimedAt && (gapError || (gapCheck && gapCheck.gaps.length > 0)) && (
          <div className="mt-1 space-y-1.5 text-xs text-muted-foreground">
            {gapError && (
              <div className="flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-2 py-1.5 text-destructive">
                <span className="flex-1">{gapError}</span>
                <Button size="sm" variant="outline" className="h-6 px-2 text-xs text-foreground" onClick={claimAnyway}>
                  Claim anyway
                </Button>
              </div>
            )}
            {gapCheck && gapCheck.gaps.length > 0 && (
              <div className="space-y-1.5 rounded-md border bg-amber-50/70 p-2 text-foreground dark:bg-amber-950/30">
                <div className="flex items-start gap-2">
                  <p className="flex-1 text-xs">
                    <span className="font-medium">
                      {gapCheck.gaps.length === 1
                        ? '1 part of the article isn’t covered yet.'
                        : `${gapCheck.gaps.length} parts of the article aren’t covered yet.`}
                    </span>{' '}
                    <span className="text-muted-foreground">
                      Jump to a passage to read it, or claim anyway.
                    </span>
                  </p>
                  <button
                    type="button"
                    className="text-muted-foreground hover:text-foreground"
                    onClick={() => setGapCheck(null)}
                    aria-label="Dismiss gap check"
                  >
                    <XIcon className="size-3.5" />
                  </button>
                </div>
                <div className="flex flex-wrap gap-1">
                  {gapCheck.gaps.map((g, idx) => {
                    const hintOpen = revealedHints.has(g.componentId)
                    return (
                      <div key={g.componentId} className="inline-flex items-center">
                        <Button
                          size="sm"
                          variant="outline"
                          className={cn(
                            'h-6 gap-1 bg-background px-2 text-xs font-normal',
                            g.status === 'partial' && g.hint && 'rounded-r-none border-r-0',
                          )}
                          onClick={() => onOpenPassage(g.passage)}
                          title={`Highlight this passage in ${g.passage.articleTitle} › ${g.passage.sectionTitle}`}
                        >
                          <BookOpenIcon className="size-3 text-muted-foreground" />
                          <span>
                            {idx + 1}. {g.passage.sectionTitle}
                          </span>
                          {g.status === 'partial' && (
                            <span className="text-[10px] text-muted-foreground">(partial)</span>
                          )}
                        </Button>
                        {g.status === 'partial' && g.hint && (
                          <Button
                            size="sm"
                            variant="outline"
                            className={cn(
                              'h-6 gap-1 rounded-l-none bg-background px-1.5 text-[11px] font-normal text-muted-foreground hover:text-foreground',
                              hintOpen && 'bg-amber-100/80 text-foreground dark:bg-amber-900/40',
                            )}
                            onClick={() =>
                              setRevealedHints((prev) => {
                                const next = new Set(prev)
                                if (next.has(g.componentId)) { next.delete(g.componentId) }
                                else { next.add(g.componentId) }
                                return next
                              })
                            }
                            aria-expanded={hintOpen}
                            title={hintOpen ? 'Hide hint' : 'Show a non-spoiler hint for what is missing'}
                          >
                            <LightbulbIcon className="size-3" />
                            <span>Hint</span>
                          </Button>
                        )}
                      </div>
                    )
                  })}
                </div>
                {gapCheck.gaps.some((g) => g.hint && revealedHints.has(g.componentId)) && (
                  <div className="space-y-1 rounded border border-amber-200/80 bg-background/80 px-2 py-1.5 text-xs dark:border-amber-800/50">
                    {gapCheck.gaps.map((g, idx) =>
                      g.hint && revealedHints.has(g.componentId) ? (
                        <p key={g.componentId} className="text-foreground">
                          <span className="font-medium text-muted-foreground">{idx + 1}.</span> {g.hint}
                        </p>
                      ) : null,
                    )}
                  </div>
                )}
                <div className="flex items-center gap-1.5 pt-0.5">
                  <Button size="sm" variant="outline" className="h-6 bg-background px-2 text-xs" onClick={claimAnyway}>
                    Claim anyway
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-xs text-muted-foreground hover:text-foreground"
                    disabled={checkingGaps}
                    onClick={() => void startClaim()}
                  >
                    Re-check
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {openExtra && <div className="flex-1 overflow-y-auto p-3">{openExtra.view}</div>}
      <div ref={listRef} className={cn('flex-1 space-y-3 overflow-y-auto p-3', !!openExtra && 'hidden')}>
        {items.length === 0 && (
          <p className="text-sm text-muted-foreground">{active.empty}</p>
        )}
        {items.map((x) => (
          <div key={x.id} data-entry-id={x.id} className="group rounded-md border p-3 text-sm">
            <p className="whitespace-pre-wrap"><MathText text={x.text} /></p>
            {x.anchor && (
              <blockquote className="mt-2 border-l-2 pl-2 text-xs text-muted-foreground">
                “<MathText text={x.anchor.quote} />”
                <button
                  type="button"
                  className="mt-1 flex items-center gap-1 hover:text-foreground"
                  onClick={() => x.anchor && onOpenPassage({ articleTitle: x.anchor.articleTitle, quote: x.anchor.quote })}
                >
                  <BookOpenIcon className="size-3" />
                  {x.anchor.articleTitle} › {x.anchor.sectionTitle}
                </button>
              </blockquote>
            )}
            {x.judgment && <JudgmentView judgment={x.judgment} currentClaim={x.text} onOpenPassage={onOpenPassage} />}
            {x.answer && (
              <div className="mt-2 space-y-1.5 rounded-md bg-muted/50 p-2">
                <p className={cn(!x.answer.text && 'text-muted-foreground italic')}>
                  {x.answer.text ? <MathText text={x.answer.text} /> : 'The article doesn’t answer this.'}
                </p>
                {x.answer.passages.map((p, i) => (
                  <PassageQuote key={i} passage={p} onOpen={onOpenPassage} />
                ))}
              </div>
            )}
            {tab === 'questions' && checks.busy.has(x.id) && (
              <p className="mt-2 text-xs text-muted-foreground">Answering…</p>
            )}
            {tab === 'questions' && checks.errors[x.id] && (
              <p className="mt-2 text-xs text-destructive">{checks.errors[x.id]}</p>
            )}
            <div className="mt-2 flex items-center justify-between text-xs text-muted-foreground">
              <span className="flex items-center gap-2">
                {new Date(x.createdAt).toLocaleString()}
                {tab === 'questions' && !checks.busy.has(x.id) && (
                  <Button size="sm" variant="ghost" className="h-6 px-1.5 text-xs" onClick={() => answerQuestion(x.id)}>
                    {x.answer ? 'Re-answer' : 'Answer'}
                  </Button>
                )}
                {/* Notes can't be edited, so a stored Note Verdict never goes stale: offer Check only when none exists. */}
                {tab === 'explanations' && (!x.judgment || checks.busy.has(x.id)) && (
                  <CheckButton
                    busy={checks.busy.has(x.id)}
                    error={checks.errors[x.id]}
                    onClick={() => checkExplanation(x.id)}
                  />
                )}
              </span>
              <Button
                size="icon"
                variant="ghost"
                className="size-6 opacity-0 group-hover:opacity-100"
                onClick={() => void remove(x.id)}
                aria-label="Delete"
              >
                <Trash2Icon className="size-3" />
              </Button>
            </div>
          </div>
        ))}
      </div>

      <div className={cn('space-y-2 border-t p-2', !!openExtra && 'hidden')}>
        {pendingAnchor && <AnchorChip anchor={pendingAnchor} onClear={onClearAnchor} />}
        {error && <p className="text-xs text-destructive">{error}</p>}
        <Textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            // Enter saves; Shift+Enter adds a line break. Skip while an IME is composing.
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void save()
            }
          }}
          placeholder={active.placeholder(node.term)}
          className="max-h-60 min-h-20"
        />
        <div className="flex items-center justify-between">
          <span className="text-xs text-muted-foreground">Enter to save · Shift+Enter for a new line</span>
          <Button size="sm" onClick={() => void save()} disabled={!draft.trim()}>
            Save
          </Button>
        </div>
      </div>
    </div>
  )
}

// The ⋯ menu at the end of the node panel's name line: rarely used node settings.
function NodeMenu({ children }: { children: ReactNode }) {
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <Button size="icon-xs" variant="ghost" className="text-muted-foreground" aria-label="Node settings" title="Node settings">
          <MoreHorizontalIcon />
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={4}
          className="z-50 w-80 space-y-3 rounded-md border bg-background p-3 shadow-lg"
        >
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

function MenuSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <p className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{title}</p>
      {children}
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
        <div className="line-clamp-2 text-muted-foreground">“<MathText text={anchor.quote} />”</div>
      </div>
      <button type="button" onClick={onClear} aria-label="Remove attached passage">
        <XIcon className="size-3" />
      </button>
    </div>
  )
}
