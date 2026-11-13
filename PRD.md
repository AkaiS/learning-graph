# Product Requirements Document: Learning Graph

**Status:** Draft / Ready for Implementation  
**Target Stack:** React, TypeScript, Vite, Tailwind CSS, shadcn/ui, `@xyflow/react`, Node.js, `@anthropic-ai/claude-agent-sdk`, SQLite (`better-sqlite3` + Drizzle ORM)

---

## 1. Product Overview & Problem Statement

### 1.1 The Learning Friction
When studying unfamiliar technical domains—such as Electrical Engineering fundamentals—dense reference sources like Wikipedia articles or engineering textbooks trigger an immediate cascade of questions. Every sentence assumes familiarity with multiple prerequisite concepts. Existing tools force learners into fragmented, momentum-killing workflows:

* **Encyclopedias & Textbooks (Linear Reference):** High informational density and deep structure, but static and one-size-fits-all. Looking up one prerequisite term causes tab-explosion rabbit holes, making it hard to maintain breadth across core concepts before diving deep.
* **Standard LLM Chats (Linear Conversational):** Capable of answering specific questions, but outputs are routinely over-comprehensive, burying a 2-sentence insight inside a 500-word explanation. Linear chat logs also make it hard to organize topics spatially, track what has been understood versus merely read, or prevent the AI from giving away answers before the learner has done the cognitive work.
* **Spaced Repetition / Anki (Isolated Atomic Recall):** Effective for retaining isolated facts, but poorly suited for building interconnected mental models. Flashcards do not measure conceptual depth, track cross-concept spillover, or verify whether the learner can synthesize and apply knowledge in novel scenarios.

### 1.2 Product Vision
**Learning Graph** is a non-linear, local-first web application that unifies **focused reading**, **stream-of-thought capture (dictated or typed)**, **spatial concept mapping**, and **active production testing** into one workspace.

Instead of reading passively or letting an LLM write study notes on the user's behalf, the user authors their own connected knowledge graph in their own words while an AI layer (powered by the Claude Agent SDK) acts strictly as a **focus lens, epistemic judge, pruner, surgical responder, and challenger**.

---

## 2. Core Epistemic Principles ("My Words Are the Graph")

To prevent the "illusion of competence" caused by passive reading or AI-generated summaries, the system enforces four non-negotiable invariants:

1. **Strict User Provenance:** No claim, summary, or verified relationship edge may exist on the concept graph unless it originates directly from text the user dictated or typed.
2. **1:1 Verbatim Anchoring:** Summary bullets are permitted on nodes for scanability, **only** as strict compressions of statements the user has already made. The AI must never inject unstated textbook facts into a node summary. Every distilled item remains permanently linked to its exact character offsets (`startOffset`, `endOffset`) and `verbatimQuote` inside an immutable `UserInputEntry`.
3. **Live Staging & In-Place Pruning:** User thoughts land on the active node immediately rather than being silently discarded when imprecise. Items carry explicit verification badges (`VERIFIED`, `NEEDS_PRUNING`, `OPEN_QUESTION`), allowing the user to refine misconceptions directly in place while keeping provenance history intact.
4. **Questions as Open Scaffolding:** When the user asks a pointed question while reading, the AI provides a brief **Surgical Hint** in a collapsible tray so reading momentum is not broken. However, the question remains marked **`OPEN_QUESTION`** on the node until the user resolves it in their own words—either immediately or during a later review challenge.

---

## 3. User Workflows & Core Features

### 3.1 Term Seeding & Domain Graph Expansion
* **Domain Clusters (`TopicGraph`):** Users can create domain-agnostic workspaces (e.g., *Electrical Engineering Fundamentals*, *Control Theory*, *Distributed Systems*).
* **Initial Term Seeding:** Users can seed a curated list of target terms at once (e.g., *Charge, Electric Field, Voltage, Current, Resistance, Ohm's Law, Power, Ground, Capacitance, Inductance*) to establish an explicit breadth map.
* **Organic Expansion While Reading:** Highlighting any term inside the Reader Pane surfaces a floating action (`+ Seed to Graph`), creating a new unexplored `ConceptNode` and optionally creating a `SUGGESTED_UNVERIFIED` edge to the currently selected node without navigating away from the current passage.

### 3.2 Progressive Depth Layers (`L0`–`L3`) & Dual Scoring
Each `ConceptNode` separates **how deep** the user is currently studying from **how thoroughly** that depth has been verified under challenge.

#### Depth Layers
| Layer | Name | Focus & Expectations |
| :--- | :--- | :--- |
| **`L0_INTUITION`** | Intuition / Hook | A 1–2 sentence mental model, physical analogy, and explicit awareness of where the analogy breaks down. |
| **`L1_CONCEPTUAL`** | Conceptual Mechanics | Qualitative behavior, causal mechanisms, and relationships between concepts (e.g., why voltage is always measured between two points). |
| **`L2_QUANTITATIVE`** | Quantitative / Formal | Equations, SI units, mathematical definitions (e.g., $1\,\text{V} = 1\,\text{J/C}$, $V = IR$), and circuit laws. |
| **`L3_DEEP`** | Deep Physics & Edge Cases | Underlying field theory, lumped-element assumptions, time-varying regimes, and failure modes of simplified models. |

#### Dual Per-Layer Tracking
* **`CoverageStatus` (`EMPTY` | `IN_PROGRESS` | `SOLID`):** Reflects whether the user has authored `VERIFIED` claims resolving open questions at that layer.
* **`MasteryStage` (`UNTESTED` -> `RECALLED` -> `ARTICULATED` -> `APPLIED`):** Increases **only** when the user passes active production challenges in the Challenge Engine—never merely from reading source material or receiving a hint.

### 3.3 Layer-Spotlight Reader Pane
The Reader Pane tracks the currently selected `(ConceptNode, DepthLayer)` (or a focused `Open Question`) and dynamically transforms dense reference material so the learner stays locked on the active scope.

* **Source Connectors:**
  * **MVP (Built-in):** Wikipedia connector using the MediaWiki / Wikipedia REST API to fetch clean section-structured content, equations, and internal term links, always retaining a direct link to the canonical Wikipedia article.
  * **Extensible Architecture (V2):** Import pipeline for open-source textbooks and technical resources (e.g., *OpenStax University Physics*, *All About Circuits*, local Markdown, HTML, and chunked PDFs) indexed by topic/heading with direct source attribution links.
* **Full Article with Layer Spotlight:** Instead of stripping the document down to disconnected snippets or forcing the user to wade through an entire 8,000-word article:
  * **Spotlighted Passages:** Sentences and paragraphs directly relevant to the active `DepthLayer` or selected `OPEN_QUESTION` render at full contrast with a left accent indicator.
  * **Dimmed Context:** Surrounding narrative passages render at reduced opacity (`~40%`), restoring full contrast on hover so surrounding context stays accessible without competing for attention.
  * **Folded Pills:** Entire sections belonging to out-of-scope depth layers (e.g., `L2` derivations or `L3` electrodynamics while studying `L1`) or tangential history collapse into compact expandable pills:
    > `[Folded: L3 Electrodynamics & Time-Varying Magnetic Fields — Outside current L1 focus]`
* **Selection Anchoring:** Highlighting text in the Reader Pane offers two inline actions:
  1. **`Anchor Thought`:** Pins the exact quoted source passage and section title to the Stream-of-Thought Composer so the user's next thought/question evaluates against that exact context.
  2. **`+ Seed to Graph`:** Adds the highlighted phrase as a new `ConceptNode`.

### 3.4 Dual-Mode Stream-of-Thought Composer (Dictation & Typing)
The application does **not** implement built-in microphone recording or speech-to-text, as the user relies on their own external OS/third-party dictation tool. Instead, the **Stream-of-Thought Composer** is engineered at the text-processing layer to handle both input modes seamlessly:

* **Mode A — Unstructured Dictated Streams:** External dictation tools commonly produce run-on text containing conversational fillers (*"okay wait so..."*, *"I think maybe"*), mid-sentence self-corrections (*"it flows—no wait, it doesn't flow, it pushes"*), and multiple tangled claims and questions in a single submission.
* **Mode B — Structured Typed Notes:** Concise, punctuated definitions, questions, or formal derivations typed directly by the user.

#### Normalization & Segmentation Contract
When submitted (`Cmd+Enter` or **Submit**), the input text is stored verbatim as an immutable `UserInputEntry`. The backend segmentation pipeline:
1. Preserves the raw `UserInputEntry.rawText` untouched.
2. Strips conversational noise *only* when forming optional `userBoundSummary` text, while computing exact `[startOffset, endOffset]` character spans back to the raw submission.
3. Splits compound submissions into discrete typed items:
   * `CLAIM` items (assertions or mental models stated by the user).
   * `QUESTION` items (explicit or implicit questions emerging from the user's stream of thought).
   * `EDGE_PROPOSAL` items (statements connecting two concepts in the graph).
4. Respects mid-utterance self-corrections (e.g., evaluating the user's corrected final intent rather than penalizing a false start spoken three words earlier, while keeping the full verbatim span attached).

### 3.5 Epistemic Judge, Pruner & Surgical Q&A
Every segmented item is immediately staged onto the active `(ConceptNode, DepthLayer)`:

* **`VERIFIED` Claim:**
  * Conceptually accurate and appropriately scoped for the active layer.
  * Displays an optional concise `userBoundSummary` derived strictly from the user's words, expandable to reveal the exact verbatim quote and source anchor.
* **`NEEDS_PRUNING` Claim:**
  * Staged visibly on the node with an amber indicator so the user sees what they said and why it needs refinement.
  * Highlights the exact `flaggedPhrase` inside the user's verbatim quote, pairs it with a crisp 1–2 sentence `critique` explaining the misconception or conflation (e.g., *"‘Push’ is helpful intuition, but voltage does not flow through a wire—current flows; voltage exists across two points even in an open circuit"*), and presents a `nudgeQuestion`.
  * Includes a one-click **`Refine / Prune`** action that loads the item into the composer to re-dictate or edit the resolution. Once refined and verified, the node item transitions to `VERIFIED` while retaining its revision lineage.
* **`OPEN_QUESTION` + Surgical Hint + Triage:**
  * Captured as a persistent `OPEN_QUESTION` item on the node.
  * **Surgical Hint:** Generates a direct, constrained **2–4 sentence** answer calibrated to what the user has already verified in their graph (avoiding jargon from unvisited `L2`/`L3` nodes). Stored inside a collapsible **"Surgical Hint"** tray so it unblocks reading without masquerading as user-authored knowledge.
  * **Depth & Scope Triage:** If a question belongs to a deeper layer (e.g., asking about Maxwell's equations while studying `Voltage` at `L1`) or another concept node, the AI provides a 1-sentence immediate bridge and offers a one-click **`Park on L3`** or **`Park on [Target Node]`** action to move the `OPEN_QUESTION` onto the appropriate target without derailing current breadth coverage.
  * **Closing the Loop:** Clicking **`Resolve in My Words`** on any `OPEN_QUESTION` lets the user restate the answer in the composer; once judged accurate, a linked `VERIFIED` claim is created and the question is marked resolved (`resolvedByItemId`).

### 3.6 Socratic Linking & Depth Spillover
* **User-Authored Graph Edges:**
  * **Dashed Edge (`SUGGESTED_UNVERIFIED`):** The system can signal that a relationship exists between two concepts (based on article structure or co-mention in the user's thoughts), **without revealing the mechanism**.
  * **Solid Edge (`VERIFIED`):** Turns solid only when the user articulates how `fromNode` relates to `toNode` in their own words (evaluated by the Judge).
  * **Breadth-First Coverage Map:** Visualizes the cluster's conceptual frontier—helping the user bring foundational nodes to `L1` coverage before descending into `L3` on a single node.
* **Depth Spillover Detection:**
  * When all prerequisite concepts/layers feeding into a neighboring `(Node, DepthLayer)` reach `SOLID` coverage (e.g., `Charge (L2)` and `Energy/Work (L1/L2)` are verified), the graph emits a **Spillover Ready** indicator on the downstream node (`Voltage (L2)`).
  * Selecting the spillover prompt challenges the user to **predict or derive** the new layer from their existing verified nodes *before* opening the `L2` textbook/Wikipedia lens.

### 3.7 Evaluation & Spaced Challenge Engine (Beyond Anki)
To verify genuine comprehension and productive recall rather than passive recognition, a spaced repetition scheduler (FSRS / SM-2 inspired) schedules challenges per `(ConceptNode, DepthLayer)` and per `ConceptEdge`.

| Challenge Mode | Prompt Mechanic | Evaluation & Mastery Impact |
| :--- | :--- | :--- |
| **1. Past-Question Boomerang** | Resurfaces an `OPEN_QUESTION` or previously resolved question from the user's own history with the Surgical Hint hidden: *"While reading about Voltage, you asked: 'Why can Ground be chosen arbitrarily?' Answer your past self."* | Evaluates whether the user can reconstruct the causal mechanism clearly without referring to source text. |
| **2. Constraint / Feynman Probe** | Prompts the user to explain a node at a target layer while forbidding crutch analogies or buzzwords: *"Explain `Voltage (L1)` without using the words 'water', 'pressure', or 'potential'."* | Detects missing causal links or circular definitions; upgrades `MasteryStage` toward `ARTICULATED`. |
| **3. No-Spoiler Link Synthesis** | Highlights a `SUGGESTED_UNVERIFIED` edge or two related nodes (`Resistance` and `Power`) and asks the user to explain the causal chain connecting them. | Provides Socratic hints on failure without giving away the answer; upgrades edge to `VERIFIED`. |
| **4. Applied "What-If" Scenario** | Presents a concrete conceptual or circuit thought experiment tailored to the user's current verified layer: *"Two identical resistors are in series across a 9 V battery. If you bypass the second resistor with a wire, what happens to the voltage drop across the first resistor and why?"* | Evaluates predictive application of verified knowledge; upgrades `MasteryStage` to `APPLIED`. |

---

## 4. UI / UX Specification (shadcn/ui + React Flow)

The workspace uses a **three-zone, zero-tab-switching desktop layout** built with **shadcn/ui** components (Radix UI primitives + Tailwind CSS) and **`@xyflow/react`** for the interactive graph.

```mermaid
flowchart TB
    subgraph TopBar["Top Navigation Bar"]
        TB1["Domain Switcher (Select) | Breadth/Depth Progress"]
        TB2["Mode Toggle: Explore & Build / Challenge Queue (Badge: Due Count) | Cmd+K Palette"]
    end

    subgraph SplitWorkspace["Main Resizable Workspace (ResizablePanelGroup)"]
        direction LR
        subgraph LeftPane["Left Pane: Layer-Spotlight Reader"]
            LP1["Source Tabs (Wikipedia | Imported Sources) + External Source Link"]
            LP2["Target Lens: Selected Node + Layer ToggleGroup (L0 | L1 | L2 | L3)"]
            LP3["Spotlight Article View (ScrollArea + Collapsible Folded Pills + Text Selection Popover)"]
        end

        subgraph RightPane["Right Pane: Live Graph & Node Inspector (Vertical ResizablePanelGroup)"]
            RP1["Top: Interactive Concept Graph (@xyflow/react)\n- Custom Layered Nodes (L0-L3 progress rings, pruning/open badges, spillover pulse)\n- Dashed Suggested vs. Solid Verified Edges"]
            RP2["Bottom: Selected Node Inspector (Tabs: L0 | L1 | L2 | L3 | Edges)\n- Live Staged Cards: Verified / Needs Pruning / Open Question\n- Collapsible Surgical Hint & Verbatim Provenance Drawer"]
        end
    end

    subgraph BottomDock["Bottom Dock: Dual-Mode Stream-of-Thought Composer"]
        BD1["Context Anchor Badges: Target Node + Layer + Optional Pinned Reader Quote (with clear button)"]
        BD2["Auto-growing Textarea (Dictation-friendly & Keyboard-friendly) + Submit (Cmd+Enter) / Mode Indicator"]
    end

    TopBar --> SplitWorkspace
    SplitWorkspace --> BottomDock
```

### 4.1 Key shadcn/ui Component Mapping
* **Shell & Layout:** `ResizablePanelGroup`, `ResizablePanel`, `ResizableHandle` for smooth resizing between Reader, Graph Canvas, and Node Inspector; `ScrollArea` for independent pane scrolling.
* **Navigation & Discovery:** `Select` for domain switching, `Command` (`Cmd+K`) for rapid node jumping, seeding new terms, and starting due challenges, `Badge` for layer progress, due counters, and verification states (`Verified`, `Needs Pruning`, `Open Question`).
* **Reader Pane:** `Tabs` for switching between Wikipedia and imported sources, `ToggleGroup` for `L0`–`L3` layer focus, `Collapsible` for folded out-of-scope sections, `Popover` on text selection for `+ Seed to Graph` and `Anchor Thought`.
* **Node Inspector & Challenge Mode:** `Card` for each staged `NodeItem`, `Accordion` for expanding `Surgical Hint` trays and `Verbatim Provenance` quotes, `Alert` for inline `Needs Pruning` critiques and `Spillover Ready` prompts, `Dialog` or dedicated view for the focused Challenge Engine queue.
* **Stream-of-Thought Composer:** `Textarea` paired with dismissible anchor `Badge` pills, `Button` controls, and `Tooltip` shortcuts (`Cmd+Enter` to evaluate).

---

## 5. Data Model & TypeScript Schema

```typescript
export type DepthLayer =
  | 'L0_INTUITION'
  | 'L1_CONCEPTUAL'
  | 'L2_QUANTITATIVE'
  | 'L3_DEEP';

export type CoverageStatus = 'EMPTY' | 'IN_PROGRESS' | 'SOLID';

export type MasteryStage =
  | 'UNTESTED'
  | 'RECALLED'
  | 'ARTICULATED'
  | 'APPLIED';

export type NodeItemKind = 'CLAIM' | 'QUESTION';

export type NodeItemStatus =
  | 'VERIFIED'
  | 'NEEDS_PRUNING'
  | 'OPEN_QUESTION'
  | 'RESOLVED';

export interface TopicGraph {
  id: string;
  title: string;                  // e.g., "Electrical Engineering Fundamentals"
  description?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ConceptNode {
  id: string;
  graphId: string;
  term: string;                   // e.g., "Voltage"
  position: { x: number; y: number };
  layers: Record<DepthLayer, NodeLayerState>;
  primarySourceId?: string;
  createdAt: string;
}

export interface NodeLayerState {
  coverageStatus: CoverageStatus;
  masteryStage: MasteryStage;
  spilloverReady: boolean;
  spilloverPrompt?: string;       // Generated when prerequisite layers are SOLID
  lastChallengedAt?: string;
  nextReviewDueAt?: string;
  easeFactor: number;
  intervalDays: number;
}

export interface SourceAnchor {
  sourceId: string;
  sectionTitle: string;
  quotedPassage?: string;
}

// Immutable raw record of what the user dictated or typed
export interface UserInputEntry {
  id: string;
  graphId: string;
  nodeId: string;
  layer: DepthLayer;
  inputModeHint: 'DICTATED_OR_UNSTRUCTURED' | 'TYPED_OR_STRUCTURED' | 'MIXED';
  rawText: string;                // Exact text entered/dictated by the user
  sourceAnchor?: SourceAnchor;
  challengeId?: string;           // Set if submitted as a Challenge response
  createdAt: string;
}

// Exact character-level pointer back to the user's own words
export interface VerbatimProvenanceSpan {
  userInputId: string;
  verbatimQuote: string;          // Exact substring: rawText.slice(startOffset, endOffset)
  startOffset: number;
  endOffset: number;
}

export interface PruningFeedback {
  flaggedPhrase: string;          // Substring within verbatimQuote that needs correction
  critique: string;               // 1-2 sentence explanation of the gap/misconception
  nudgeQuestion: string;          // Socratic nudge to help the user re-state accurately
}

export interface SurgicalHint {
  directAnswer: string;           // 2-4 sentence pointed answer calibrated to user's graph
  recommendedLayer: DepthLayer;   // Detects if question belongs on a deeper layer
  suggestedParkNodeId?: string;   // Detects if question belongs on another node
  relatedNodeIds: string[];
}

export interface NodeItem {
  id: string;
  nodeId: string;
  layer: DepthLayer;
  kind: NodeItemKind;
  status: NodeItemStatus;

  // Every item on a node must retain >= 1 verbatim provenance span
  provenance: VerbatimProvenanceSpan[];

  // Optional condensed label strictly derived from verbatimQuote (never external facts)
  userBoundSummary?: string;

  pruningFeedback?: PruningFeedback;
  surgicalHint?: SurgicalHint;
  resolvedByItemId?: string;      // For QUESTION items resolved by a VERIFIED CLAIM
  supersededByItemId?: string;    // Revision chain when a NEEDS_PRUNING item is refined

  createdAt: string;
  updatedAt: string;
}

export interface ConceptEdge {
  id: string;
  graphId: string;
  fromNodeId: string;
  toNodeId: string;
  status: 'SUGGESTED_UNVERIFIED' | 'NEEDS_PRUNING' | 'VERIFIED';
  userArticulatedRelation?: string; // Compressed strictly from user's provenance
  provenance: VerbatimProvenanceSpan[];
  pruningFeedback?: PruningFeedback;
  nextReviewDueAt?: string;
  createdAt: string;
}

export interface SourceDocument {
  id: string;
  nodeId: string;
  provider: 'WIKIPEDIA' | 'OPEN_TEXTBOOK' | 'LOCAL_IMPORT';
  title: string;
  canonicalUrl?: string;
  fetchedAt: string;
  sections: SourceSection[];
}

export interface SourceSection {
  id: string;
  heading: string;
  level: number;
  paragraphs: Array<{
    id: string;
    text: string;
    html?: string;
  }>;
}

export type SpotlightClassification = 'SPOTLIGHT' | 'DIMMED' | 'FOLDED';

export interface SpotlightSpan {
  sectionId: string;
  paragraphId?: string;
  classification: SpotlightClassification;
  assignedLayer: DepthLayer;
  foldReason?: string;            // Shown on folded pills (e.g., "L3 Field Equations")
}

export type ChallengeType =
  | 'PAST_QUESTION_BOOMERANG'
  | 'FEYNMAN_CONSTRAINT'
  | 'LINK_SYNTHESIS'
  | 'APPLIED_WHAT_IF';

export interface ChallengeAttempt {
  id: string;
  graphId: string;
  targetNodeId: string;
  targetLayer: DepthLayer;
  targetEdgeId?: string;
  challengeType: ChallengeType;
  prompt: string;
  forbiddenWords?: string[];      // Used for FEYNMAN_CONSTRAINT
  userInputId?: string;
  passed?: boolean;
  evaluationCritique?: string;
  resultingMasteryStage?: MasteryStage;
  createdAt: string;
}
```

---

## 6. Technical Architecture & Claude Agent SDK Integration

### 6.1 System Stack
* **Frontend:** React 19 + TypeScript + Vite, styled with **Tailwind CSS** and **shadcn/ui**, graph rendering via **`@xyflow/react`**, client state via Zustand / TanStack Query.
* **Backend:** Local Node.js / TypeScript API server (Hono or Express) communicating with the frontend over HTTP/JSON (and SSE for streaming feedback).
* **AI Runtime:** **`@anthropic-ai/claude-agent-sdk`**, invoking the locally authenticated Claude Code subscription without requiring separate manual API key management. All agent endpoints use structured JSON outputs (`outputFormat` with Zod schema validation) to guarantee type-safe, deterministic graph updates.
* **Persistence:** Local **SQLite** database (`better-sqlite3` + Drizzle ORM) storing:
  * Graphs, nodes, edges, and spaced repetition metadata.
  * Immutable `UserInputEntry` log and provenance character offsets.
  * Cached Wikipedia/textbook `SourceDocument` payloads and per-layer `SpotlightSpan` classifications.

### 6.2 Core Agent Pipelines (`@anthropic-ai/claude-agent-sdk`)
1. **`spotlightArticlePipeline`**
   * **Input:** Cached `SourceDocument` sections, target `ConceptNode.term`, active `DepthLayer`, and any active `OPEN_QUESTION`s.
   * **Output:** Array of `SpotlightSpan` classifications (`SPOTLIGHT`, `DIMMED`, `FOLDED` with `foldReason` and `assignedLayer`). Cached per `(sourceId, layer)` to keep switching nodes snappy.
2. **`utteranceSegmentationAndJudgePipeline`**
   * **Input:** Raw `UserInputEntry.rawText` (explicitly handling messy, punctuated-light dictated runs as well as crisp typed notes), active `(Node, Layer)`, optional `SourceAnchor`, and existing verified claims on the node.
   * **Output:** Extracted `CLAIM`, `QUESTION`, and `EDGE_PROPOSAL` units, each anchored by exact `[startOffset, endOffset]` matching `rawText` (verified deterministically on the backend so offsets can never hallucinate). Judges each claim as `VERIFIED` or `NEEDS_PRUNING` with `PruningFeedback`, and drafts `userBoundSummary` strictly from the user's matched quote.
3. **`surgicalAnswerAndTriagePipeline`**
   * **Input:** Extracted `QUESTION`, `SourceAnchor` / relevant article sections, and a compact summary of the user's current `TopicGraph` (which nodes/layers are `SOLID`).
   * **Output:** `SurgicalHint` (strictly capped at 2–4 concise sentences, referencing known concepts where helpful) plus `recommendedLayer` and optional `suggestedParkNodeId` for breadth-vs-depth triage.
4. **`challengeAndSpilloverPipeline`**
   * **Input:** Due `(Node, Layer)` or `ConceptEdge`, user's verified provenance on that node/neighbors, and past questions.
   * **Output:** Generates tailored `PAST_QUESTION_BOOMERANG`, `FEYNMAN_CONSTRAINT`, `LINK_SYNTHESIS`, or `APPLIED_WHAT_IF` prompts, evaluates user submissions against conceptual accuracy without rewarding rote phrasing, updates `MasteryStage` + review interval, and checks adjacent nodes for `spilloverReady` triggers.

### 6.3 Deterministic Guardrails in Backend Code
To guarantee the epistemic contract cannot be drifted by model output:
* **Offset Verification:** Backend validates that `rawText.slice(startOffset, endOffset) === verbatimQuote` (falling back to exact substring search or rejecting invalid spans before persisting).
* **No Unbacked Summaries:** A `NodeItem` cannot be persisted without at least one valid `VerbatimProvenanceSpan`.
* **Hint Isolation:** `SurgicalHint` fields are stored strictly on `QUESTION` items and never merged into `CLAIM` summaries or node coverage scores until the user authors a separate `VERIFIED` claim.

---

## 7. Phased Implementation Roadmap

### Phase 1 — Core Loop MVP (Reader + Graph + Provenance Judge)
* Project scaffolding: Vite + React + TypeScript + Tailwind + **shadcn/ui** + `@xyflow/react` + Node backend with SQLite/Drizzle and `@anthropic-ai/claude-agent-sdk`.
* Domain creation & bulk term seeding (with an Electrical Engineering fundamentals starter template).
* Wikipedia Source Connector + `spotlightArticlePipeline` (full article rendering with Spotlight / Dimmed / Folded Pills + text selection `+ Seed to Graph` and `Anchor Thought`).
* Dual-Mode Stream-of-Thought Composer (handles unstructured dictation text and typed notes).
* `utteranceSegmentationAndJudgePipeline` + `surgicalAnswerAndTriagePipeline` with live `VERIFIED` / `NEEDS_PRUNING` / `OPEN_QUESTION` staging, in-place pruning, and clickable verbatim quote inspection.

### Phase 2 — Connections, Spillover & Active Challenge Engine
* Interactive Socratic edges (`SUGGESTED_UNVERIFIED` dashed vs. user-articulated `VERIFIED` solid edges).
* Breadth-first cluster progress indicators & prerequisite **Depth Spillover** detection with pre-reading derivation prompts.
* Spaced repetition scheduler (FSRS/SM-2) + Challenge Queue UI supporting all 4 challenge modes (`PAST_QUESTION_BOOMERANG`, `FEYNMAN_CONSTRAINT`, `LINK_SYNTHESIS`, `APPLIED_WHAT_IF`) and `MasteryStage` progression.

### Phase 3 — Open Textbook Connectors & Multi-Source Synthesis
* Importer for local Markdown / HTML / PDF files and open-source electronics textbooks (*All About Circuits*, *OpenStax*) with section chunking.
* Multi-source switching inside the Reader Pane with unified cross-source Layer Spotlight and persistent original source deep-links.
* Graph analytics (breadth vs. depth heatmap, unresolved question backlog, export to Markdown with preserved verbatim quotes).
