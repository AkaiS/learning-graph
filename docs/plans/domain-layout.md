# Domain layout

Status: proposal. Not implemented.

## Problem

Each node has one stored position (`nodes.x`, `nodes.y`). That one position serves every view that shows the node: each Domain it belongs to, and `All nodes`. A layout pass in one view therefore rewrites what every other view shows.

A reproduction on a fresh database had three Domains (Lens 13 members, Wavelength 9, Electric field 7), five nodes shared between Domains, and four cross-Domain edges. Nodes started in the grid spiral that `freeSpotNear` produces. The run drove `All nodes` → Tidy → each Domain (which tidies on switch) → `All nodes` → Lens again, and measured each Domain's bounding box from `GET /api/graph`.

| State | Lens box | Overlap Lens/Wavelength | Overlap Lens/Electric field |
| --- | --- | --- | --- |
| Initial grid | 1000 × 340 | 100% | 100% |
| `All nodes` Tidy (`forceLayout`) | 1882 × 994 | 91% | 67% |
| After Lens tidy | 1854 × 1009 | 92% | 63% |
| After all three Domain tidies | 1854 × 582 | 60% | 65% |
| Lens again | 1854 × 1478 | 100% | 84% |

Overlap is the shared area of two Domains' bounding boxes as a share of the smaller box.

The run showed four separate faults:

1. **`All nodes` Tidy mixes Domains.** `forceLayout` knows nothing about Domains, so members of one Domain end up across the whole canvas. After it, the Lens members were up to 1320 px from the Lens center.
2. **`radialLayout` spreads by depth, not by size.** A ring's radius grows by `RING_GAP` (190 px) per edge of depth. A chain of five edges puts one node 950 px out, on a ring that holds only that node. Members with no path to the center inside the Domain (shared nodes, such as Refraction in Wavelength) go to an outer ring beyond that. The Lens Domain at 13 nodes reached a 1140 px radius.
3. **Domain tidies fight over shared nodes.** Tidying Wavelength moved Refraction and Frequency, which Lens also shows. So the same Lens tidy gave a 1009 px tall box the first time and a 1478 px tall box the second time.
4. **A Domain tidy ignores other Domains.** `radialLayout` keeps the center where it is and draws rings around it, on top of whatever else is there. In `All nodes`, the Domain bounding boxes overlapped 36% to 100% in every state.

A side defect: `tidy()` calls `fitView` in the next animation frame, before the new positions reach React Flow. The `All nodes` screenshot after Tidy is cut off on three sides (inferred cause).

## Proposal

Separate the layout inside a Domain from the arrangement of Domains on the canvas.

### Data shape

```ts
// One row per (Domain, member). Offsets are relative to the Domain's center node.
interface DomainPlacement { domainId: string; nodeId: string; dx: number; dy: number }
// One row per Domain: where its center sits in the All nodes view.
interface DomainAnchor { domainId: string; x: number; y: number }
// One home Domain per node: the Domain whose cluster draws it in All nodes.
// Chosen as the Domain with the most of the node's edges, ties by oldest membership.
```

`nodes.x`, `nodes.y` stay for nodes in no Domain.

### Views

- **Domain view.** Positions are `anchor + offset` from that Domain's `DomainPlacement` rows. A shared node can sit in a different place in each Domain, so one Domain's tidy never moves another Domain's nodes (fixes 3).
- **`All nodes` view.** Each Domain is drawn as its own cluster at its `DomainAnchor`. A shared node is drawn once, in its home Domain's cluster, and its edges reach into the other clusters. Nodes in no Domain sit at their own `x`, `y`.
- **Switching Domain** changes no stored position. It moves the camera to that Domain's cluster (`fitView` on its members). There are no writes per switch (this replaces the tidy-on-switch change).

### Layouts

- **Domain Tidy** rewrites only that Domain's `DomainPlacement` rows. Replace the fixed `RING_GAP` per depth with a radial tree. Each subtree gets an angular sector in proportion to its size, and ring radii are only as large as needed for the nodes on that ring. This keeps a deep chain compact (fixes 2). Members with no path to the center go in an arc on the side facing their other Domain, not in an outer ring.
- **`All nodes` Tidy** never moves nodes inside a cluster. It treats each Domain as one disc, with radius equal to the cluster's extent, and runs `forceLayout` on the discs. Cross-Domain edges count as links between discs, so related Domains sit near each other, and collision keeps the discs apart. It writes only `DomainAnchor` rows plus the positions of nodes in no Domain (fixes 1 and 4).
- **A drag** in a Domain view writes that node's offset in that Domain. A drag in `All nodes` writes the offset in the node's home Domain. Dragging a center node in `All nodes` moves its whole cluster (writes the `DomainAnchor`).

### Migration

Seed `DomainPlacement` from the current positions (`node − center`), and seed `DomainAnchor` from each center's current position. Then run one `All nodes` Tidy to pull the clusters apart. Existing views look the same until the first Tidy.

## Sequence

1. Fix `tidy()`'s `fitView` so it runs after React Flow has the new positions.
2. Replace `radialLayout` with the compact radial tree. Check it against the reproduction fixture: the largest member distance should drop well below 1140 px for Lens.
3. Add `domain_placements` and `domain_anchors`, migrate, and read Domain-view positions from them. Make switching a camera move only.
4. Add the cluster-packing `All nodes` Tidy and home-Domain drawing. Check that Domain bounding boxes stop overlapping in `All nodes`.

## Open questions

- Whether a shared node drawn once in `All nodes` is clear enough, or whether it should show a marker for its other Domains (the boundary label already does this inside a Domain view).
- Subdomains (`docs/BACKLOG.md` item 6) nest clusters. The anchor model extends to that: a subdomain's anchor is an offset inside its parent's cluster.
