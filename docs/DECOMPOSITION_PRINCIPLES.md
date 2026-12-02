# Core Decomposition Principles

Shared conceptual principles governing **Golden Set curation** and **extraction prompts** (`evals/source-claims/prompts/`). Terminology follows [GLOSSARY.md](../GLOSSARY.md).

> **Prompt Translation Note:** These principles define *what* good decomposition looks like. When translating them into extraction prompts, prefer **affirmative, purpose-driven framing with contrastive examples**—never long negative exclusion lists, which failed to generalize to `holdout` in prior experiments (see [EVAL.md](../evals/source-claims/EVAL.md)).

---

## 1. Purpose of Core Knowledge: The "Don't Need to Click the Link" Test
**Core Knowledge** is the smallest conceptual foundation a learner needs about the target Concept Node *itself* so that **when they encounter it inside another Wikipedia article, they understand it well enough not to pause and click through to its page**—and can start making connections to other Concept Nodes on the graph.
- **Core** = required to pass an **Understanding Check** for the Concept Node.
- **Extended** = still surfaced in the article and graph as doors to explore next (subtypes, deeper formalisms, applications, history, anatomy, relations), just not required to mark the parent Concept Node understood.

## 2. No Circular Dependencies (Detected From the Target Article Alone)
A Concept Node should not require understanding a downstream subtype, taxonomy branch, or specific solution concept $Y$ that itself builds *on top of* the target Concept Node. Because the extractor only sees the **target article** (never $Y$'s page), detect this using signals already present in the target article:
- **Definitional / taxonomy phrasing in the text:** the sentence introduces a linked term $Y$ as a named *kind, type, variant, or specific case* of the target (e.g., *"A transverse wave is a wave whose…"*, *"A Nash equilibrium is a strategy profile…"*).
- **Delegated section structure:** a `[Main article: Y]` hatnote or a dedicated subsection introducing linked Concept Node $Y$.
- **Subject test:** the sentence's true subject is classifying or defining linked Concept Node $Y$, rather than characterizing the target Concept Node as a whole.

## 3. Linked Concept Nodes: Ingredient vs. Unpacking
Wikipedia links sit along a **reliance spectrum**, not a binary rule:
- **Tightly relied-on Concept Node (Ingredient):** Core Knowledge may *name* a tightly coupled Concept Node to state its role (e.g., mentioning `binding pocket` or `active site` on `Enzyme`), while leaving its internal anatomy or formal definition to that Concept Node's own node.
- **Distant or Neighboring Concept Node:** Lives on its own Concept Node connected via a **Concept Edge** rather than inside the target's Core (e.g., `Chloroplast` on `Photosynthesis`, `Cytokinesis` on `Mitosis`, `Accounting profit` on `Opportunity cost`).
- **Introductory Conceptual Level (vs. Deeper Formalisms):** Core Knowledge stays at the introductory level needed to follow the Concept Node when it appears in other articles (e.g., shared electron pairs and polarity for `Covalent bond`; $p = mv$ and conservation for `Momentum`), contrasting with higher-level theoretical formalisms (e.g., valence-bond orbital overlap / $\sigma$–$\pi$ bonds, or Noether spatial-shift symmetry) that belong to their own nodes.

## 4. Tight Definition of `boundary`
A **`boundary`** Source Claim states a **scope limit, edge case, or common misconception that prevents a learner from misapplying the Concept Node** when they carry it into learning other Concept Nodes.
- *Valid `boundary`:* continuity does not imply differentiability (`Derivative`); a parity bit misses an even number of bit errors (`Parity bit`); momentum depends on the reference frame (`Momentum`); pH can fall outside 0–14 for very concentrated strong acids/bases (`pH`).
- *Not a `boundary`:* subtype taxonomies (`A vs. B`) or side-by-side comparisons to a neighboring Concept Node (`Mitosis vs. cytokinesis`, `Opportunity cost vs. accounting profit`)—those belong to **Extended Knowledge** or **Concept Edges**.

## 5. True Atomic Knowledge
**Atomic Knowledge** is the smallest **binary-gradable proposition** (~5–12 words, one subject–predicate claim) inside a Source Claim that an **Understanding Check** can mark present or absent.
- Never dump a 20–30 word compound sentence with stapled `and` / `while` / `which` / `because` clauses into a single atomic entry.
- Break multi-claim Source Claims into their minimal independent propositions (typically 1–3) rather than echoing the full statement verbatim.
- Omit historical dates, memorized numerical constants, naming aliases, and base-unit expansions (e.g., `2019`, `6.24×10^18`, `at 25 °C`) unless the constant itself is the conceptual rule.
- **SI units exception (physical quantities):** Knowing the SI unit of a physical quantity (e.g., newton for `Force`, joule for `Energy`, kg⋅m/s or N⋅s for `Momentum`) is **Core Knowledge** across all physical quantities—folded into the defining claim when stated in the same/adjacent sentence, or as a concise standalone `identity` claim when stated in a separate paragraph, without duplicating the quantity's defining ratio (§6).

## 6. No Cross-Claim Duplication
Each Core Source Claim owns a distinct idea. Never repeat the same clause or outcome across multiple Core Source Claims (e.g., repeating *"produces genetically identical daughter cells"* across three `Mitosis` Source Claims), because **Understanding Checks** grade each Source Claim independently and would multi-penalize a single omission.

## 7. Complexity-Matched Cardinality (Outcome, Not Prompt Dogma)
Conceptual complexity varies genuinely across Concept Nodes: a narrow unit, ratio, or single-purpose construct may need only **2–3** Core Source Claims; a medium Concept Node **4–5**; a broad, multifaceted Concept Node **6–7**.
- **In Golden Set curation:** match each Concept Node's true conceptual scope rather than flattening everything to one count.
- **In extraction prompts:** a soft cap, scope classification, or uncapped rubric is a **prompting tool**, not an ideology. Test one controlled change at a time on the Solution Space Map ([EVAL.md](../evals/source-claims/EVAL.md)), record the durable result, and judge it by whether outputs accurately capture Core Knowledge across the full complexity range.

## 8. Verbatim Source Passage Purity
Every Source Claim and its Atomic Knowledge must be literally supported by one **Source Passage**: 1–2 adjacent full sentences copied character-for-character from a single paragraph of the source article (never paraphrased, never ellipsized, never merged across paragraphs, never copied from link lists).
