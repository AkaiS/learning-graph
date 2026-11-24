# Learning Graph

A personal study workspace where learners map concepts from Wikipedia into a graph, write notes in their own words, check their coverage against extracted knowledge, and prove retention through retrieval challenges.

## Language

### Graph

**Concept**:
A single subject on the graph, anchored to one source article.
_Avoid_: Topic, item, page

**Concept Edge**:
A relationship between two Concepts — discovered from source articles or created by the learner — whose meaning is always defined by the learner in their own words.
_Avoid_: Connection, link, relation

**Concept Prerequisite**:
A directed dependency between two Concepts ("A is a prerequisite of B") meaning B cannot be understood without A; distinct from a learner-authored Concept Edge.
_Avoid_: Parent, dependency, upstream edge

**Concept Domain**:
A scoped subject area defined by a center Concept and its member Concepts. A Concept can belong to more than one Concept Domain.
_Avoid_: Domain, topic group, category

**Series**:
The subjects a source article's "Part of a series on" sidebars link to, used to identify which Concepts belong to a Concept Domain.
_Avoid_: Sidebar, category, tag

**Boundary Concept**:
A member of a Concept Domain whose source article belongs to other Series rather than the Concept Domain's center, joining the Concept Domain to another subject.
_Avoid_: Bridge node, edge concept

**Outer Fringe**:
Unmastered Concepts whose Concept Prerequisites are all mastered — the frontier of what is ready to learn next.
_Avoid_: Unlocked nodes, next up, frontier

### Article Decomposition

**Knowledge Statement**:
One discrete, load-bearing unit of knowledge extracted from a Concept's source article, classified by tier (Core Knowledge or Extended Knowledge) and kind (identity, rule, boundary, or relation).
_Avoid_: Knowledge component, component, fact, nugget, bullet, point

**Core Knowledge**:
The minimum conceptual foundation of a Concept itself needed to build downstream Concepts on top of it.
_Avoid_: Required, basic, essential

**Extended Knowledge**:
Deeper, secondary, or downstream Knowledge Statements — such as applications, history, advanced regimes, sub-parts, or relations to other Concepts — outside the foundational core.
_Avoid_: Optional, extra, advanced

**Atomic Knowledge**:
An indivisible, load-bearing clause inside a Knowledge Statement that must be present for that Knowledge Statement to be complete.
_Avoid_: Micro-nugget, nugget, facet, sub-fact, qualifier

**Grounding Span**:
A verbatim span of text copied from a single paragraph of a source article, serving as the inspectable evidence for a Knowledge Statement, Note Verdict, or answered question.
_Avoid_: Passage, quote, snippet, citation, excerpt

### Learning Loop

**Note**:
An append-only statement the learner writes while reading to capture what they understand about a Concept in their own words; may span one or multiple ideas.
_Avoid_: Explanation, answer, entry, comment

**Note Verdict**:
A truthfulness check on a single Note or Concept Edge (correct, partially correct, incorrect, or not addressed), backed only by Grounding Spans with no prose justification.
_Avoid_: Explanation verdict, grade, score, judgment

**Gap Check**:
A completeness check comparing all of a learner's Notes for a Concept against a target group of Knowledge Statements (currently Core Knowledge), returning only Grounding Span pointers for uncovered or partial items with no spoilers.
_Avoid_: Coverage check, completeness check, audit

**Hint**:
An opt-in, non-spoiler question shown only on a partial Gap Check item to point the learner toward missing Atomic Knowledge without giving away the answer.
_Avoid_: Nudge, clue, spoiler, feedback

**Understanding Claim**:
The learner's explicit declaration that they understand a Concept for a particular level or group of Knowledge Statements (currently Core Knowledge, with Extended Knowledge categories planned), unlocking Practice Challenges and cleared if a Challenge fails.
_Avoid_: Mastered, completed, verified

**Challenge**:
A spaced-repetition retrieval test (recall, articulate, or apply) on a Concept with an Understanding Claim or a defined Concept Edge.
_Avoid_: Quiz, question, test

**Mastery**:
Proven retention of a Concept or Concept Edge across Challenges over time (untested, recalled, articulated, applied).
_Avoid_: Understood, claimed, learned

### Evaluation

**Golden Set**:
A versioned, human-verified benchmark of expected Core Knowledge and its required Atomic Knowledge, split into dev (for diagnosis) and holdout (kept blind to catch overfitting).
_Avoid_: Ground truth, test set, dataset

**Champion**:
The current production prompt or model that any candidate iteration must beat or hold on the same Golden Set version before promotion.
_Avoid_: Baseline
