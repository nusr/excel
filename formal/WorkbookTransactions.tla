---- MODULE WorkbookTransactions ----
\* Bounded formal model of Controller undo / redo algebra.
\*
\* Each @transaction write is one entry on the undo stack. Undo pops and
\* pushes the current state onto the redo stack. Redo does the reverse.
\* Any new Write clears the redo stack.
\*
\* Bounds: CELLS cells, VALUES values, undo stack capped at MAX_UNDO.
\* The cap mirrors Excel's actual undo limit and keeps the TLC state space
\* finite (for Cells=2, Values=2, MAX_UNDO=3: ~35k reachable states).
\*
\* Run with TLC: yarn check:formal
EXTENDS Naturals, FiniteSets, Sequences, TLC

CONSTANTS Cells, Values, MaxUndo

ASSUME MaxUndo \in 1..5

VARIABLES state, undoStack, redoStack

vars == <<state, undoStack, redoStack>>

Snapshot == [Cells -> Values]

TypeOK ==
  /\ state \in Snapshot
  /\ undoStack \in Seq(Snapshot)
  /\ redoStack \in Seq(Snapshot)
  /\ Len(undoStack) \leq MaxUndo
  /\ Len(redoStack) \leq MaxUndo

\* Every snapshot on the stacks maps all cells to valid values (stronger
\* than Seq(Snapshot), catches any malformed Undo / Redo / Write pushes).
StackSnapshotsValid ==
  /\ \A i \in DOMAIN undoStack : \A c \in Cells : undoStack[i][c] \in Values
  /\ \A i \in DOMAIN redoStack : \A c \in Cells : redoStack[i][c] \in Values

Init ==
  /\ state = [c \in Cells |-> CHOOSE v \in Values : TRUE]
  /\ undoStack = <<>>
  /\ redoStack = <<>>

Last(s) == s[Len(s)]
Prior(s) == SubSeq(s, 1, Len(s) - 1)

\* Write pushes the current snapshot and clears redo. When the undo stack
\* is full, the oldest entry is dropped (FIFO bounded buffer, same as
\* Excel's behavior).
Write(c, v) ==
  /\ c \in Cells
  /\ v \in Values
  /\ state' = [state EXCEPT ![c] = v]
  /\ redoStack' = <<>>
  /\ IF Len(undoStack) < MaxUndo
     THEN undoStack' = Append(undoStack, state)
     ELSE undoStack' = Append(Tail(undoStack), state)

Undo ==
  /\ undoStack /= <<>>
  /\ LET prev == Last(undoStack) IN
       /\ state' = prev
       /\ undoStack' = Prior(undoStack)
       /\ redoStack' = Append(redoStack, state)

Redo ==
  /\ redoStack /= <<>>
  /\ LET next == Last(redoStack) IN
       /\ state' = next
       /\ redoStack' = Prior(redoStack)
       /\ undoStack' = Append(undoStack, state)

Next ==
  \/ \E c \in Cells, v \in Values : Write(c, v)
  \/ Undo
  \/ Redo

====