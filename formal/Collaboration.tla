---- MODULE Collaboration ----
\* Bounded formal model of the collaborative cell store used by the workbook.
\*
\* Each replica keeps a Last-Writer-Wins register per cell. A write carries a
\* Lamport stamp `<<counter, replica>>`; replicas exchange registers pairwise
\* and keep the newer stamp. `MergeAll` models a full sync of every replica.
\*
\* Checked properties:
\*   TypeOK    - the state stays inside the declared domains.
\*   Converged - once a full sync happened, all replicas agree.
\*
\* Run with TLC through the project script:
\*   yarn check:formal
EXTENDS Naturals, FiniteSets, TLC

CONSTANTS Replicas, Cells, Values, MaxClock

VARIABLES state, clock, synced

vars == <<state, clock, synced>>

Newer(a, b) ==
  \/ a[1][1] > b[1][1]
  \/ /\ a[1][1] = b[1][1]
     /\ a[1][2] > b[1][2]

TypeOK ==
  /\ \A r \in Replicas, c \in Cells :
       /\ state[r][c][1][1] \in Nat
       /\ state[r][c][1][2] \in Replicas
       /\ state[r][c][2] \in Values
  /\ clock \in [Replicas -> 0..MaxClock]
  /\ synced \in BOOLEAN

Init ==
  /\ state = [r \in Replicas |-> [c \in Cells |-> <<<<0, r>>, CHOOSE v \in Values : TRUE>>]]
  /\ clock = [r \in Replicas |-> 0]
  /\ synced = FALSE

Write(r, c, v) ==
  /\ clock[r] < MaxClock
  /\ LET next == clock[r] + 1
     IN /\ clock' = [clock EXCEPT ![r] = next]
        /\ state' = [state EXCEPT ![r][c] = <<<<next, r>>, v>>]
        /\ synced' = FALSE

Exchange(r, s) ==
  /\ r # s
  /\ LET merged ==
          [c \in Cells |-> IF Newer(state[r][c], state[s][c]) THEN state[r][c] ELSE state[s][c]]
         newestClock == IF clock[r] > clock[s] THEN clock[r] ELSE clock[s]
     IN /\ state' = [state EXCEPT ![r] = merged, ![s] = merged]
        /\ clock' = [clock EXCEPT ![r] = newestClock, ![s] = newestClock]
        /\ UNCHANGED synced

NewestCell(c) ==
  LET winner ==
        CHOOSE r \in Replicas : \A s \in Replicas : ~Newer(state[s][c], state[r][c])
  IN state[winner][c]

MergeAll ==
  /\ state' = [r \in Replicas |-> [c \in Cells |-> NewestCell(c)]]
  /\ UNCHANGED clock
  /\ synced' = TRUE

Next ==
  \/ \E r \in Replicas, c \in Cells, v \in Values : Write(r, c, v)
  \/ \E r \in Replicas, s \in Replicas : Exchange(r, s)
  \/ MergeAll

Spec == Init /\ [][Next]_vars

Converged == synced => \A r, s \in Replicas : state[r] = state[s]

====
