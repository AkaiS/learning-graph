import { useCallback, useRef, useState } from 'react'
import type { GraphEdge, GraphNode } from '@/api'
import type { ChallengeTarget } from '@/components/Practice'
import type { useAppRouter } from '@/hooks/useAppRouter'
import type { ChallengeRef } from '@/lib/router'

type Router = ReturnType<typeof useAppRouter>

/**
 * The practice challenge in the route, and the history steps that open and close it.
 * `challengeOpen` is true while an unanswered challenge is shown, when the reader must stay hidden.
 *
 * Every returned callback keeps its identity across renders (`closeChallenge` until `phone` changes):
 * ChallengeView requests the challenge again when `setChallengeOpen` or `handleChallengeGraded` changes.
 */
export function useChallenge({
  phone,
  route,
  nodes,
  edges,
  navigate,
  stepHistory,
}: Pick<Router, 'route' | 'navigate' | 'stepHistory'> & {
  phone: boolean
  nodes: Array<GraphNode>
  edges: Array<GraphEdge>
}) {
  const [challengeOpen, setChallengeOpen] = useState(false)
  // Whether this session pushed the history entry the challenge is on, so closing can step back.
  const pushedChallengeRef = useRef(false)

  const openChallenge = useCallback(
    (ref: ChallengeRef) => {
      const res = navigate({ bottomTab: 'practice', challenge: ref })
      pushedChallengeRef.current = res.mode === 'push'
    },
    [navigate],
  )

  const closeChallenge = useCallback(() => {
    if (phone && pushedChallengeRef.current) {
      pushedChallengeRef.current = false
      stepHistory(-1)
      return
    }
    pushedChallengeRef.current = false
    navigate({ challenge: null }, 'replace')
  }, [phone, navigate, stepHistory])

  const handleChallengeGraded = useCallback(() => {
    pushedChallengeRef.current = false
    navigate({ challenge: null }, 'replace')
  }, [navigate])

  return {
    challengeOpen,
    setChallengeOpen,
    activeChallenge: route.bottomTab === 'practice' ? challengeTarget(route.challenge, nodes, edges) : null,
    openChallenge,
    closeChallenge,
    handleChallengeGraded,
  }
}

function challengeTarget(ref: ChallengeRef | null, nodes: Array<GraphNode>, edges: Array<GraphEdge>): ChallengeTarget | null {
  if (!ref) { return null }
  if (ref.targetKind === 'node') {
    const node = nodes.find((n) => n.id === ref.targetId)
    return node ? { ...ref, title: node.term } : null
  }
  const edge = edges.find((e) => e.id === ref.targetId)
  if (!edge) { return null }
  const src = nodes.find((n) => n.id === edge.sourceId)
  const tgt = nodes.find((n) => n.id === edge.targetId)
  if (!src || !tgt) { return null }
  return { ...ref, title: `${src.term} → ${tgt.term}` }
}
