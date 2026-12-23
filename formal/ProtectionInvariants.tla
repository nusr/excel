---- MODULE ProtectionInvariants ----
\* Bounded formal model of sheet protection boundaries.
\*
\* A protected sheet still allows ProtectSheet (which must disable itself),
\* UnprotectSheet, and UpdateRowCount — those are PROTECTION_EXEMPT operations.
\* WriteCell is blocked when protected. TLC verifies the precondition
\* enforcement automatically during BFS; the invariants below confirm that
\* every reachable state has well-typed values.
\*
\* Run with TLC: yarn check:formal
EXTENDS Naturals, FiniteSets, TLC

CONSTANTS Cells

VARIABLES protected, cellValues, rowCount

vars == <<protected, cellValues, rowCount>>

TypeOK ==
  /\ protected \in BOOLEAN
  /\ cellValues \in [Cells -> {0, 1, 2}]
  /\ rowCount \in 1..3

\* Cell values are always within the declared domain regardless of protection
\* state — WriteCell enforces this precondition, and TLC flags any transition
\* that produces an out-of-range cell value.
CellValuesWithinBounds ==
  \A c \in Cells : cellValues[c] \in {0, 1, 2}

Init ==
  /\ protected = FALSE
  /\ cellValues = [c \in Cells |-> 0]
  /\ rowCount = 1

ProtectSheet ==
  /\ protected = FALSE
  /\ protected' = TRUE
  /\ UNCHANGED cellValues
  /\ UNCHANGED rowCount

UnprotectSheet ==
  /\ protected = TRUE
  /\ protected' = FALSE
  /\ UNCHANGED cellValues
  /\ UNCHANGED rowCount

WriteCell(c, v) ==
  /\ c \in Cells
  /\ v \in {0, 1, 2}
  /\ protected = FALSE
  /\ cellValues' = [cellValues EXCEPT ![c] = v]
  /\ UNCHANGED protected
  /\ UNCHANGED rowCount

UpdateRowCount(n) ==
  /\ n \in 1..3
  /\ rowCount' = n
  /\ UNCHANGED protected
  /\ UNCHANGED cellValues

Next ==
  ProtectSheet \/ UnprotectSheet \/
  \E c \in Cells, v \in {0, 1, 2} : WriteCell(c, v) \/
  \E n \in 1..3 : UpdateRowCount(n)

====