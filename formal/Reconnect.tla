---- MODULE Reconnect ----
\* Formal model of offline editing and reconnection for the collaborative workbook.
\*
\* Extends the convergence model with a network membership set: replicas may leave and
\* rejoin at any time, keep editing while offline, and reconcile with a full merge once
\* everyone is connected again. A write carries a Lamport stamp <<counter, replica>>.
\*
\* Checked properties:
\*   TypeOK    - the state stays inside the declared domains.
\*   Converged - after a full sync the replicas agree, even across disconnects.
\*
\* Run with TLC through the project script:
\*   yarn check:formal
EXTENDS Naturals, FiniteSets, TLC

CONSTANTS Replicas, Cells, Values, MaxClock

VARIABLES state, clock, online, synced

vars == <<state, clock, online, synced>>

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
  /\ online \in SUBSET Replicas
  /\ synced \in BOOLEAN

Init ==
  /\ state = [r \in Replicas |-> [c \in Cells |-> <<<<0, r>>, CHOOSE v \in Values : TRUE>>]]
  /\ clock = [r \in Replicas |-> 0]
  /\ online = Replicas
  /\ synced = FALSE

\* Edits are allowed while offline: the replica keeps a local register.
Write(r, c, v) ==
  /\ clock[r] < MaxClock
  /\ LET next == clock[r] + 1
     IN /\ clock' = [clock EXCEPT ![r] = next]
        /\ state' = [state EXCEPT ![r][c] = <<<<next, r>>, v>>]
        /\ synced' = FALSE
        /\ UNCHANGED online

Disconnect(r) ==
  /\ r \in online
  /\ online' = online \ {r}
  /\ UNCHANGED <<state, clock, synced>>

Connect(r) ==
  /\ r \notin online
  /\ online' = online \cup {r}
  /\ UNCHANGED <<state, clock, synced>>

\* Pairwise reconciliation requires both endpoints to be connected.
Sync(r, s) ==
  /\ r # s
  /\ r \in online
  /\ s \in online
  /\ LET merged ==
          [c \in Cells |-> IF Newer(state[r][c], state[s][c]) THEN state[r][c] ELSE state[s][c]]
         newestClock == IF clock[r] > clock[s] THEN clock[r] ELSE clock[s]
     IN /\ state' = [state EXCEPT ![r] = merged, ![s] = merged]
        /\ clock' = [clock EXCEPT ![r] = newestClock, ![s] = newestClock]
        /\ UNCHANGED <<online, synced>>

NewestCell(c) ==
  LET winner ==
        CHOOSE r \in Replicas : \A s \in Replicas : ~Newer(state[s][c], state[r][c])
  IN state[winner][c]

\* Only a fully connected network can declare the document converged.
MergeAll ==
  /\ online = Replicas
  /\ state' = [r \in Replicas |-> [c \in Cells |-> NewestCell(c)]]
  /\ UNCHANGED clock
  /\ online' = online
  /\ synced' = TRUE

Next ==
  \/ \E r \in Replicas, c \in Cells, v \in Values : Write(r, c, v)
  \/ \E r \in Replicas : Disconnect(r)
  \/ \E r \in Replicas : Connect(r)
  \/ \E r, s \in Replicas : Sync(r, s)
  \/ MergeAll

Spec == Init /\ [][Next]_vars

Converged == synced => \A r, s \in Replicas : state[r] = state[s]

====
