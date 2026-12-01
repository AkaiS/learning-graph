---------------------------- MODULE PrerequisiteLabels ----------------------------
(***************************************************************************)
(* Model of the prerequisite rows (table `prerequisites`, server/schema.ts) *)
(* and every code path that writes them:                                   *)
(*                                                                         *)
(*   suggestPrerequisites()   server/prerequisite.ts  (one run at a time,  *)
(*                            serialised by schedulePrerequisites())       *)
(*   labelPrerequisite()      server/prerequisite.ts  (PATCH               *)
(*                            /prerequisites/:id, dismiss | flip)          *)
(*   DELETE /nodes/:id        server/index.ts (FK cascade + settleGraph)   *)
(*   settleGraph()            server/prerequisite.ts  (cycle breaking and  *)
(*                            transitive reduction)                        *)
(*                                                                         *)
(* Node.js runs one synchronous block at a time, and better-sqlite3 calls  *)
(* are synchronous. So each action below is one block of code between two  *)
(* `await`s. A user request is handled in one block, because               *)
(* labelPrerequisite() and DELETE /nodes/:id never await after reading.    *)
(*                                                                         *)
(* Signals, article text, revisions, domains and the judge's verdicts are  *)
(* not modelled; each is a nondeterministic choice, which covers every     *)
(* value the real code can produce.                                        *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS
  Nodes,        \* node ids (model values)
  MaxRuns,      \* number of suggestPrerequisites() runs explored
  MaxUserActs,  \* number of dismiss / flip / delete requests explored
  Changes       \* set of code variants; {} is the code as it is

(* Code variants. Each one names a change to the real code, used to show   *)
(* that an invariant fails when the code it guards is broken.              *)
(*   "no_judge_label_guard"  Step 6 loses `isNull(prerequisites.userLabel)`*)
(*                           on its update, overwriting labels sent mid-run*)
(*   "no_step5_label_skip"   Step 5 loses `if (row?.userLabel) continue`.  *)
(*   "no_cycle_break"        settleGraph() loses its findCycle loop.       *)
(*   "no_settle_on_delete"   DELETE /nodes/:id loses its settleGraph().    *)
(*   "no_settle_on_flip"     labelPrerequisite() loses its settleGraph().  *)
ASSUME Changes \subseteq {"no_judge_label_guard", "no_step5_label_skip",
                          "no_cycle_break", "no_settle_on_delete",
                          "no_settle_on_flip"}

VARIABLES
  rows,      \* [Pairs -> Row]: the prerequisites table, one row per pairKey
  live,      \* node ids still in the nodes table
  phase,     \* "idle" | "loading" (awaiting loadFacts) | "judging" (Step 6)
  facts,     \* nodes whose article loadFacts() read in the current run
  pending,   \* queued pairs whose judgePrerequisite() has not returned
  snapPre,   \* [Pairs -> node]: row.prerequisiteId when the row was queued
  runs,      \* runs started
  userActs,  \* user requests handled
  userLabel, \* ghost: the label the user's last request gave each pair
  userPre    \* ghost: the prerequisiteId the user's last flip set

vars == <<rows, live, phase, facts, pending, snapPre, runs, userActs, userLabel, userPre>>

Pairs == {p \in SUBSET Nodes : Cardinality(p) = 2}
Other(p, n) == CHOOSE m \in p : m # n
PairsOf(S) == {p \in Pairs : p \subseteq S}

Statuses == {"candidate", "confirmed", "implied", "rejected", "dismissed"}
Labels   == {"none", "dismissed", "flipped"}
Row == [on : BOOLEAN, pre : Nodes, dep : Nodes, status : Statuses, label : Labels]
Absent(p) == [on |-> FALSE, pre |-> CHOOSE n \in p : TRUE,
              dep |-> Other(p, CHOOSE n \in p : TRUE),
              status |-> "candidate", label |-> "none"]

----------------------------------------------------------------------------
(* Graph helpers over the confirmed rows.                                   *)

WithStatus(R, S) == {p \in Pairs : R[p].on /\ R[p].status \in S}

\* Nodes reachable from S along the rows in P (S included).
RECURSIVE Closure(_, _, _)
Closure(R, P, S) ==
  LET S2 == S \cup {R[p].dep : p \in {q \in P : R[q].pre \in S}}
  IN IF S2 = S THEN S ELSE Closure(R, P, S2)

\* C is one simple directed cycle, the shape findCycle() returns.
IsCycle(R, C) ==
  /\ C # {}
  /\ \A p, q \in C : p # q => R[p].pre # R[q].pre
  /\ \A p, q \in C : R[q].pre \in Closure(R, C, {R[p].dep})

Cycles(R, P) == {C \in SUBSET P : IsCycle(R, C)}
HasCycle(R, P) == \E p \in P : R[p].pre \in Closure(R, P, {R[p].dep})

\* weight(): userLabel adds 1e6, which outweighs any confidence(). Within a
\* class the order depends on reference counts, so any row of the lowest
\* class may be the one picked.
Class(R, p) == IF R[p].label = "none" THEN 0 ELSE 1
Weakest(R, C) == {p \in C : \A q \in C : Class(R, p) <= Class(R, q)}

\* settleGraph() step 2: while findCycle(confirmed) finds a cycle, return its
\* weakest row to 'candidate'. The set of every result.
RECURSIVE BreakCycles(_)
BreakCycles(R) ==
  LET CS == Cycles(R, WithStatus(R, {"confirmed"}))
  IN IF CS = {} \/ "no_cycle_break" \in Changes THEN {R}
     ELSE UNION {BreakCycles([R EXCEPT ![p].status = "candidate"])
                   : p \in UNION {Weakest(R, C) : C \in CS}}

\* settleGraph() step 3: a confirmed row is 'implied' when another path of
\* confirmed rows joins its ends (reachable(..., confirmed, edge.id)).
Reduce(R) ==
  LET P == WithStatus(R, {"confirmed"})
  IN [p \in Pairs |->
        IF p \in P /\ R[p].dep \in Closure(R, P \ {p}, {R[p].pre})
        THEN [R[p] EXCEPT !.status = "implied"] ELSE R[p]]

\* settleGraph(): every result it can produce from table R.
Settle(R) ==
  LET R0 == [p \in Pairs |-> IF R[p].on /\ R[p].status = "implied"
                             THEN [R[p] EXCEPT !.status = "confirmed"]
                             ELSE R[p]]
  IN {Reduce(R1) : R1 \in BreakCycles(R0)}

----------------------------------------------------------------------------
Init ==
  /\ rows = [p \in Pairs |-> Absent(p)]
  /\ live = Nodes
  /\ phase = "idle"
  /\ facts = {}
  /\ pending = {}
  /\ snapPre = [p \in Pairs |-> CHOOSE n \in p : TRUE]
  /\ runs = 0
  /\ userActs = 0
  /\ userLabel = [p \in Pairs |-> "none"]
  /\ userPre = [p \in Pairs |-> CHOOSE n \in p : TRUE]

(* schedulePrerequisites() starts suggestPrerequisites(); loadFacts() reads *)
(* the nodes table, then awaits each article. A node whose article is       *)
(* missing or fails to load is left out, so facts is any subset.            *)
StartRun ==
  /\ phase = "idle"
  /\ runs < MaxRuns
  /\ \E F \in SUBSET live :
       /\ facts' = F
       /\ phase' = "loading"
       /\ runs' = runs + 1
  /\ UNCHANGED <<rows, live, pending, snapPre, userActs, userLabel, userPre>>

\* Step 5 for one pair. d is the outcome of candidateDirection(): "skip" (the
\* pair is not in `pairs`, e.g. no shared domain), "none" (no candidate), or
\* the prerequisite node id.
Step5Row(r, p, d) ==
  IF d = "skip" THEN r
  ELSE IF r.on /\ r.label # "none" /\ "no_step5_label_skip" \notin Changes THEN r
  ELSE IF d = "none" THEN (IF r.on /\ r.status = "candidate" THEN Absent(p) ELSE r)
  ELSE IF r.on /\ r.status # "candidate" THEN r       \* judged: counts refreshed only
  ELSE [on |-> TRUE, pre |-> d, dep |-> Other(p, d),
        status |-> "candidate", label |-> r.label]

(* After loadFacts() returns: Step 5 and the Step 6 queue in one sync block. *)
(* A pair with a node deleted during loadFacts() has no row (FK cascade); if *)
(* Step 5 inserts it, the FK check throws, the run rejects without          *)
(* settleGraph(), and only the writes before it in the loop happened.       *)
Step5AndQueue ==
  /\ phase = "loading"
  /\ \E D \in [PairsOf(facts) -> {"skip", "none"} \cup Nodes] :
       /\ \A p \in PairsOf(facts) : D[p] \in {"skip", "none"} \cup p
       /\ LET Dead == {p \in PairsOf(facts) : ~(p \subseteq live) /\ D[p] \in p}
              New(Done) == [p \in Pairs |-> IF p \in Done /\ p \subseteq live
                                             THEN Step5Row(rows[p], p, D[p])
                                             ELSE rows[p]]
          IN IF Dead # {}
             THEN \E Done \in SUBSET PairsOf(facts) :
                    /\ rows' = New(Done)
                    /\ phase' = "idle"
                    /\ pending' = {}
                    /\ UNCHANGED snapPre
             ELSE LET R == New(PairsOf(facts)) IN
                  \* queue: no userLabel, not dismissed, in `pairs`, not judged
                  \* against the current revisions, top JUDGE_LIMIT: any subset.
                  \E Q \in SUBSET {p \in PairsOf(facts) :
                                     R[p].on /\ R[p].label = "none"
                                     /\ R[p].status # "dismissed"} :
                    /\ rows' = R
                    /\ phase' = "judging"
                    /\ pending' = Q
                    /\ snapPre' = [p \in Pairs |-> IF p \in Q THEN R[p].pre ELSE snapPre[p]]
  /\ UNCHANGED <<live, facts, runs, userActs, userLabel, userPre>>

(* judgePrerequisite() returns for one queued pair and the inBatches        *)
(* callback writes its outcome with                                         *)
(*   db.update(prerequisites).set(outcome)                                  *)
(*     .where(and(eq(prerequisites.id, ...), isNull(prerequisites.userLabel))) *)
(* The outcome was computed from the row as it was when queued (snapPre).   *)
JudgeWrite ==
  /\ phase = "judging"
  /\ \E p \in pending :
       /\ pending' = pending \ {p}
       /\ \E v \in {"throws", "candidate", "rejected", "prerequisite", "reversed"} :
            rows' =
              IF v = "throws" \/ ~rows[p].on THEN rows
              ELSE IF rows[p].label # "none" /\ "no_judge_label_guard" \notin Changes THEN rows
              ELSE IF v = "candidate"    THEN [rows EXCEPT ![p].status = "candidate"]
              ELSE IF v = "rejected"     THEN [rows EXCEPT ![p].status = "rejected"]
              ELSE IF v = "prerequisite" THEN [rows EXCEPT ![p].status = "confirmed"]
              ELSE [rows EXCEPT ![p].pre = Other(p, snapPre[p]),
                                ![p].dep = snapPre[p],
                                ![p].status = "confirmed"]
  /\ UNCHANGED <<live, phase, facts, snapPre, runs, userActs, userLabel, userPre>>

\* The last line of suggestPrerequisites(): settleGraph(), then return.
EndRun ==
  /\ phase = "judging"
  /\ pending = {}
  /\ rows' \in Settle(rows)
  /\ phase' = "idle"
  /\ UNCHANGED <<live, facts, pending, snapPre, runs, userActs, userLabel, userPre>>

UserTurn == userActs < MaxUserActs /\ userActs' = userActs + 1

(* PATCH /prerequisites/:id {action: 'flip'}. The UI shows flip on confirmed *)
(* rows, but the list can be stale, so any existing row is allowed.         *)
Flip ==
  /\ UserTurn
  /\ \E p \in Pairs :
       /\ rows[p].on
       /\ LET R == [rows EXCEPT ![p].pre = rows[p].dep, ![p].dep = rows[p].pre,
                                ![p].status = "confirmed", ![p].label = "flipped"]
          IN IF "no_settle_on_flip" \in Changes THEN rows' = R ELSE rows' \in Settle(R)
       /\ userLabel' = [userLabel EXCEPT ![p] = "flipped"]
       /\ userPre' = [userPre EXCEPT ![p] = rows[p].dep]
  /\ UNCHANGED <<live, phase, facts, pending, snapPre, runs>>

\* PATCH /prerequisites/:id {action: 'dismiss'}.
Dismiss ==
  /\ UserTurn
  /\ \E p \in Pairs :
       /\ rows[p].on
       /\ rows' \in Settle([rows EXCEPT ![p].status = "dismissed", ![p].label = "dismissed"])
       /\ userLabel' = [userLabel EXCEPT ![p] = "dismissed"]
  /\ UNCHANGED <<live, phase, facts, pending, snapPre, runs, userPre>>

\* DELETE /nodes/:id: the FK cascade deletes the node's rows, then settleGraph().
DeleteNode ==
  /\ UserTurn
  /\ \E n \in live :
       /\ live' = live \ {n}
       /\ LET R == [p \in Pairs |-> IF n \in p THEN Absent(p) ELSE rows[p]]
          IN IF "no_settle_on_delete" \in Changes THEN rows' = R ELSE rows' \in Settle(R)
       /\ userLabel' = [p \in Pairs |-> IF n \in p THEN "none" ELSE userLabel[p]]
  /\ UNCHANGED <<phase, facts, pending, snapPre, runs, userPre>>

\* Nothing left to explore within the bounds.
Done ==
  /\ phase = "idle" /\ runs = MaxRuns /\ userActs = MaxUserActs
  /\ UNCHANGED vars

Next == StartRun \/ Step5AndQueue \/ JudgeWrite \/ EndRun
        \/ Flip \/ Dismiss \/ DeleteNode \/ Done

Spec == Init /\ [][Next]_vars

----------------------------------------------------------------------------
(* Invariants.                                                              *)

TypeOK ==
  /\ rows \in [Pairs -> Row]
  /\ live \subseteq Nodes
  /\ phase \in {"idle", "loading", "judging"}
  /\ pending \subseteq Pairs

\* A pair the user dismissed or flipped keeps that label (schema.ts:
\* "Never re-judged after that").
LabelKept ==
  \A p \in Pairs : (userLabel[p] # "none" /\ p \subseteq live) =>
    rows[p].on /\ rows[p].label = userLabel[p]

\* A pair the user dismissed stays dismissed.
DismissedStaysDismissed ==
  \A p \in Pairs : (userLabel[p] = "dismissed" /\ rows[p].on) => rows[p].status = "dismissed"

\* A pair the user flipped keeps the user's direction, and is shown as a
\* prerequisite (confirmed or implied) unless settleGraph() had to break a
\* cycle at it ('candidate').
FlipKept ==
  \A p \in Pairs : (userLabel[p] = "flipped" /\ rows[p].on) =>
    /\ rows[p].pre = userPre[p]
    /\ rows[p].status \in {"confirmed", "implied", "candidate"}

\* Between runs, the shown prerequisite edges (confirmed and implied) have no
\* cycle. prerequisiteDepth() and the practice order assume this.
AcyclicWhenIdle ==
  phase = "idle" => ~HasCycle(rows, WithStatus(rows, {"confirmed", "implied"}))

\* Between runs, every implied row's ends are joined by a path of confirmed
\* rows, so hiding it hides no ordering.
ImpliedHasPathWhenIdle ==
  phase = "idle" =>
    \A p \in WithStatus(rows, {"implied"}) :
      rows[p].dep \in Closure(rows, WithStatus(rows, {"confirmed"}), {rows[p].pre})
=============================================================================
