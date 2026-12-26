# Learning Graph

A personal study workspace where learners map concepts from Wikipedia into a graph, write notes in their own words, check their coverage against extracted knowledge, and prove retention through retrieval challenges.

## Language

### Graph

**Concept Node**:
A single subject on the graph, with zero or more Bound Sources. A Concept Node the learner names without picking an article has no Wikipedia article and is never bound to one automatically; Notes link to Concept Nodes many-to-many.
_Avoid_: Concept, topic, item, page

**Concept Edge**:
A relationship between two Concept Nodes — discovered from source articles or created by the learner — whose meaning is always defined by the learner in their own words.
_Avoid_: Connection, link, relation

**Concept Prerequisite**:
A directed dependency between two Concept Nodes ("A is a prerequisite of B") meaning B cannot be understood without A; distinct from a learner-authored Concept Edge.
_Avoid_: Parent, dependency, upstream edge

**Domain**:
A scoped subject area defined by a center Concept Node and its member Concept Nodes. A Concept Node can belong to more than one Domain.
_Avoid_: Concept domain, topic group, category

**Series**:
The subjects a source article's "Part of a series on" sidebars link to, used to identify which Concept Nodes belong to a Domain.
_Avoid_: Sidebar, category, tag

**Boundary Concept**:
A member of a Domain whose source article belongs to other Series rather than the Domain's center, joining the Domain to another subject.
_Avoid_: Bridge node, edge concept

**Outer Fringe**:
Unmastered Concept Nodes whose Concept Prerequisites are all mastered — the frontier of what is ready to learn next.
_Avoid_: Unlocked nodes, next up, frontier

### Sources

**Source**:
A Wikipedia article, Web Source, or PDF Source the learner has saved. Saving a Source adds nothing to the graph.
_Avoid_: Saved article, reference, resource, material

**Bound Source**:
A Source the learner attached to a Concept Node; the relation is many-to-many and separate from the links of Notes. When a Concept Node has bound Wikipedia articles, exactly one of them is the primary: the article its Source Claims are extracted from.
_Avoid_: Linked article, attached source, anchor article, node article

### Article Decomposition

**Source Claim**:
One discrete, load-bearing unit of knowledge extracted from a Concept Node's source article, classified by tier (Core Knowledge or Extended Knowledge) and kind (identity, rule, boundary, or relation).
_Avoid_: Knowledge component, component, knowledge statement, fact, nugget, bullet, point

**Core Knowledge**:
The minimum conceptual foundation of a Concept Node itself needed to build downstream Concept Nodes on top of it.
_Avoid_: Required, basic, essential

**Extended Knowledge**:
Deeper, secondary, or downstream Source Claims — such as applications, history, advanced regimes, sub-parts, or relations to other Concept Nodes — outside the foundational core.
_Avoid_: Optional, extra, advanced

**Atomic Knowledge**:
An indivisible, load-bearing clause inside a Source Claim that must be present for that Source Claim to be complete.
_Avoid_: Micro-nugget, nugget, facet, sub-fact, qualifier

**Source Passage**:
A verbatim span of text copied from a single paragraph of a Wikipedia source article or a Web Source, serving as the inspectable evidence for a Source Claim, Note Judgment, or answered question.
_Avoid_: Grounding span, passage, quote, snippet, citation, excerpt

### Learning Loop

**Note**:
An append-only statement the learner writes while reading to capture what they understand in their own words; may span one or multiple ideas. Its text never changes, but its links to Concept Nodes (zero or more) can. A Note written on a Web Source belongs to that Web Source; any other Note must link to at least one Concept Node.
_Avoid_: Explanation, answer, entry, comment

**Synthesis**:
A statement the learner writes that links two or more things they understand and says how they relate: several Concept Nodes, or what several Sources say about one Concept Node. It comes from the learner's own understanding, so it does not have to cite a Source. A defined Concept Edge is a Synthesis of two Concept Nodes; the other forms are planned. The check of a Concept Edge reads every Bound Source of its two Concept Nodes and the edge's evidence article: whether the Sources support the facts it rests on, and whether its link follows from those facts.
_Avoid_: Summary, note, explanation, connection

**Web Source**:
A non-Wikipedia web page the learner saved to read and write Notes on, stored once per normalized URL as a sanitized copy whose paragraphs are numbered so Source Passages keep pointing at the same text. Notes on a Web Source are judged only against that Web Source.
_Avoid_: Bookmark, link, clipping, external article

**Course Place**:
Where a course page saved as a Web Source sits in its course: the course, chapter, lesson, page number, and page title. The learner can correct it before or after saving, and the Sources page groups course pages by it.
_Avoid_: Breadcrumb, location, course path

**PDF Source**:
A PDF file the learner added to read and write Notes on, stored once per content hash as the original file plus a parsed copy whose blocks keep content-derived IDs across re-parsing, so Source Passages keep pointing at the same text.
_Avoid_: Document, book, upload, attachment

**Unlinked Note**:
A Note on a Web Source that links to no Concept Node yet.
_Avoid_: Orphan note, loose note, inbox note

**Matching Article**:
A Wikipedia source article or Web Source that a Concept Node's Notes were written on, ranked by how many of those Notes have a Substantiated Note Judgment backed by a Source Passage in it.
_Avoid_: Related article, suggested source, reading list

**Note Judgment**:
A check of a single Note or Concept Edge against its source, backed only by Source Passages with no prose justification. It has one of four results (the stored value is in parentheses):
- **Substantiated** (`correct`): the source supports all of it.
- **Partially substantiated** (`partially_correct`): part is supported, and part is wrong, overstated, or missing a qualifier.
- **Unsubstantiated** (`incorrect`): the source says something that counters it. Missing evidence is not enough.
- **Not referenced in the source** (`not_addressed`): the source says nothing that decides it. Never call this unsubstantiated.

A Challenge answer is not a Note Judgment and stays correct, partially correct, or incorrect.
_Avoid_: Note verdict, explanation verdict, grade, score

**Understanding Check**:
A completeness check comparing all of a learner's Notes for a Concept Node against a target group of Source Claims (currently Core Knowledge), returning only Source Passage pointers for uncovered or partial items with no spoilers.
_Avoid_: Gap check, coverage check, completeness check, audit

**Hint**:
An opt-in, non-spoiler question shown only on a partial Understanding Check item to point the learner toward missing Atomic Knowledge without giving away the answer.
_Avoid_: Nudge, clue, spoiler, feedback

**Marked Understood**:
The learner's state on a Concept Node indicating they are satisfied with their current level of understanding for a target group of Source Claims (currently Core Knowledge, with Extended Knowledge categories planned) and ready to move on; unlocks Practice Challenges and is cleared if a Challenge fails.
_Avoid_: Understanding claim, mastered, completed, verified

**Challenge**:
A spaced-repetition retrieval test (recall, articulate, or apply) on a Concept Node that is Marked Understood or a defined Concept Edge.
_Avoid_: Quiz, question, test

**Mastery**:
Proven retention of a Concept Node or Concept Edge across Challenges over time (untested, recalled, articulated, applied).
_Avoid_: Marked understood, claimed, learned

### Evaluation

**Golden Set**:
A versioned, human-verified benchmark of expected Core Knowledge and its required Atomic Knowledge, split into dev (for diagnosis) and holdout (kept blind to catch overfitting).
_Avoid_: Ground truth, test set, dataset

**Champion**:
The current production prompt or model that any candidate iteration must beat or hold on the same Golden Set version before promotion.
_Avoid_: Baseline
