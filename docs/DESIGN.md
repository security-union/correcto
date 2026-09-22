# Model-checking-driven design

This is the long version of the README. Same idea, all the definitions, and the
method that falls out of them.

## The problem, stated once more

An app that drives hardware or talks to peers has its behaviour written down three
times: in the code, in the tests, and in whatever spec exists. They drift, because
they're separate artifacts and nothing forces them to agree. The bugs that survive
are interleavings, and a test is one interleaving. Formal methods fix this by
exploring all interleavings, and then reintroduce the problem by being a fourth
artifact. The method here is to collapse the spec and the code into one object and
check that object.

## Definitions

### Machine

$$M = \langle S, s_0, E, F, \delta \rangle \qquad \delta : S \times E \to S \times F^*$$

A finite set of states, an initial state, an input alphabet of events, an output
alphabet of effects, and a total transition function that returns the next state and
a finite sequence of effects. A Mealy machine where outputs are lists.

In English: one pure function, given what you know and what just happened, says what
you know now and what to do about it. "Total" means every state handles every event,
even if handling means ignoring. Effects are values, not actions. Nobody performs
them inside $\delta$.

$S$, $E$ and $F$ must be plain data: comparable, hashable, serializable, with no
closures and no references. That single rule is what makes everything below possible.

Why Mealy and not Moore. A Moore machine's output depends on the state alone: a
level, like "while brewing, the pump is on". A Mealy machine's output depends on the
state and the input: an action on the edge, like "on ack, cancel the timer". What you
ask hardware and networks to do is edge actions, and the bugs are forgotten edge
actions, so they need to be values you can point at. A Mealy machine encodes a Moore
one for free, since $s'$ is part of what $\delta$ returns and anything level-like,
your view included, is a function of it. The reverse costs you states. So: your UI is
a Moore output of $S$, your effects are Mealy outputs of the transition, and one
$\delta$ returns both.

### Environment

$$\mathcal{E} = \langle \Gamma, \gamma_0, \mathit{absorb}, \mathit{enabled} \rangle$$

$$\mathit{absorb} : \Gamma \times \mathit{Id} \times F^* \to \Gamma \qquad
\mathit{enabled} : \Gamma \times S^n \to \mathcal{P}(\mathit{Choice})$$

$$\mathit{Choice} = \{\, \langle \ell, i, e, \gamma' \rangle \,\} \;\cup\; \{\, \langle \ell, \bot, \bot, \gamma' \rangle \,\}$$

The environment has its own state $\Gamma$. When machine $i$ emits effects,
$\mathit{absorb}$ folds them into $\Gamma$: a message goes in flight, a timer is
armed, a hardware command is pending. $\mathit{enabled}$ lists every move the
environment could make next. A move either delivers event $e$ to machine $i$ and
leaves the environment as $\gamma'$, or only changes the environment (a dropped
packet). $\ell$ is a label for humans.

In English: the environment is the adversary. It holds everything you don't control
and it gets to choose what happens. The checker tries every choice.

### System and configuration

$$\mathit{Sys} = \langle M, \{1..n\}, \mathcal{E} \rangle \qquad
c = \langle s_1, \ldots, s_n, \gamma \rangle \in S^n \times \Gamma$$

$n$ copies of the same machine (they differ by state; a camera and a remote are the
same $\delta$ started in different places) composed asynchronously with one
environment. A configuration is everyone's state plus the environment's.

### Step relation

$$c \longrightarrow c' \iff \exists\, \mathit{ch} \in \mathit{enabled}(\gamma, \vec{s}) :\;
c' = \mathit{apply}(c, \mathit{ch})$$

$$\mathit{apply}(c, \langle \ell, i, e, \gamma' \rangle) = \langle \vec{s}[i \mapsto s_i'],\; \mathit{absorb}(\gamma', i, \vec{f}) \rangle
\quad\text{where } (s_i', \vec{f}) = \delta(s_i, e)$$

$$\mathit{apply}(c, \langle \ell, \bot, \bot, \gamma' \rangle) = \langle \vec{s}, \gamma' \rangle$$

Pick an enabled choice. If it delivers, run that one machine one step and absorb its
effects. If it doesn't, just take the new environment. One step is one machine or
zero machines, never two; that's the interleaving semantics, and it's the
conservative one.

### Reachability

$$\mathit{Reach}(c_0) = \{\, c \mid c_0 \longrightarrow^* c \,\}$$

Everything you can get to. Finite iff you bound it, and you bound it by putting
budgets in $\Gamma$: "the user presses at most twice", "at most one reconnect". A
budget is just an integer in the environment that a choice decrements and that
$\mathit{enabled}$ checks.

### Properties

Three kinds, all safety.

$$\text{state:}\quad \forall c \in \mathit{Reach}(c_0).\; \varphi(c)$$
$$\text{transition:}\quad \forall\, c \longrightarrow c' \text{ via } \langle \ell, i, e, \gamma' \rangle.\; \psi(s_i, e, s_i', \vec{f})$$
$$\text{terminal:}\quad \forall c \in \mathit{Reach}(c_0).\; \mathit{enabled}(c) = \emptyset \Rightarrow \varphi(c)$$

State invariants are $\square\varphi$: never be here. Transition invariants are about
one step: "a timeout whose generation doesn't match changes nothing". Terminal
invariants are checked only when the environment has nothing left to do, which is
how you say "nobody is left waiting" without needing liveness.

A witness for a violated property is a path $c_0 \longrightarrow \cdots \longrightarrow c_k$
ending at the bad configuration (or the bad step). The checker returns the shortest one.

## The environment pieces, as formal objects

You build $\Gamma$ by composing these. Each is a value type with an `absorb`-side
mutator and an `enabled`-side enumerator.

### Channel

$\mathit{Channel} = \mathit{seq}\,\langle \mathit{from}, \mathit{to}, m, \mathit{mode} \rangle$ plus a drop counter.

- A reliable message is deliverable iff no earlier reliable message with the same
  $(\mathit{from}, \mathit{to})$ is still in flight. FIFO per ordered pair, which is
  what TCP, QUIC streams and MultipeerConnectivity's reliable mode give you.
- An unreliable message is always deliverable and always droppable. Any order, any loss.
- With `lossy`, a reliable message is also droppable. This models the link dying.

Delivery removes the message and delivers $e = \mathit{event}(m)$ to $\mathit{to}$.
Drop removes it and delivers nothing.

### Timers

$\mathit{Timers} = \mathit{seq}\,\langle \mathit{owner}, \mathit{id}, \mathit{gen} \rangle$.

Arming appends. Cancelling $(\mathit{owner}, \mathit{id})$ removes every generation.
Every armed timer is always enabled to fire; firing removes it and delivers
$\mathit{event}(\mathit{owner}, \mathit{id}, \mathit{gen})$ to the owner.

This is untimed. There is no clock. Whatever a real timer does, it either fires or it
doesn't, and both are choices here, so the set of behaviours is a superset of the
real one. Any state invariant that holds under this environment holds under any timed
refinement of it. That's the soundness argument, and it's why the model can be small.

Generations are how you tell a stale timer from a live one. A machine that re-arms
without cancelling leaves both generations armed, and the checker will fire the old
one. That single pattern accounts for a large share of "the UI got stuck" bugs.

### Oracle

$\mathit{Oracle} = \mathit{seq}\,\langle \mathit{owner}, \mathit{cmd} \rangle$ with a declared
relation $R \subseteq \mathit{Cmd} \times \mathit{Outcome}$.

Requesting appends. For every pending $\langle \mathit{owner}, \mathit{cmd} \rangle$
and every $o$ with $(\mathit{cmd}, o) \in R$, there is an enabled choice that removes the
request and delivers $\mathit{event}(\mathit{cmd}, o)$ to the owner.

$R$ is where hardware knowledge goes. "Switching the camera can succeed, fail, or
succeed and land on the same device." "The pump can start or jam." Write it in $R$
and the checker explores it. Leave it out and it isn't checked. That's the one
soundness caveat that's on you: the checker is exhaustive over the outcomes you
declared, not over reality.

### Budgets

Integers in $\Gamma$. Finiteness comes from them, nowhere else. A model with an
unbounded user is an infinite state space.

## The checker

Breadth-first search over configurations.

```
queue ← [c₀]; seen ← {c₀}; parent ← {}
while queue not empty:
    c ← dequeue
    ch ← enabled(c)
    check state invariants on c; if ch = ∅, check terminal invariants on c
    for each choice in ch:
        c' ← apply(c, choice)
        if choice delivers: check transition invariants on the step
        if c' ∉ seen: seen ← seen ∪ {c'}; parent[c'] ← (c, choice); enqueue c'
```

- `seen` is a hash set keyed on the configuration. That's why everything is `Hashable`.
- `parent` reconstructs the witness by walking back to $c_0$.
- BFS visits configurations in order of distance from $c_0$, so the first violation
  has a minimal witness. Depth-first would be cheaper on memory and give you a long,
  useless trace. Shortest traces are the product; keep BFS.
- State invariants and terminal invariants are checked on dequeue, where
  $\mathit{enabled}$ is computed anyway. Transition invariants are checked on
  expansion, before dedup, because the same $c'$ can be reached by a good step and a
  bad one.
- Determinism: machines are iterated in sorted order and choices in the order the
  environment returns them. Same model, same witness, every run.
- Cost is $|\mathit{Reach}(c_0)|$ configurations, each hashed once. Budgets are the
  only lever. The two examples in this repo are under a hundred configurations. A real
  app slice should stay under a million with sensible budgets, and if it doesn't, the
  slice is too big or the budgets are.

## The runtime

$\delta$ is a pure function, so executing it for real is an interpreter:

```
loop:
    e ← next event from the inbox
    (s', f⃗) ← δ(s, e)
    s ← s'
    for f in f⃗: handler.perform(f)     # results come back as events into the inbox
```

`Runtime` is that loop as an actor. The handler is the only code that touches
hardware, network, timers or UI. It never writes state. Observers registered with
`onTransition` see each transition after it is applied; `CorrectoUI.Store` is one
such observer that mirrors $s$ onto a main-thread `ObservableObject`, which is the
Moore output the view renders from. The $\delta$ the checker ran
is byte-for-byte the $\delta$ the app runs. There is no refinement step between the
spec and the implementation, because there is no spec separate from the implementation.

What can still be wrong is the environment. Your `Channel` might not match your
transport, your $R$ might miss an outcome. That gap is closed by conformance.

## Conformance

Take a witness trace. Project it onto one machine: the sequence of events it received
and the state it should be in after each. Push those events into the real
implementation and compare states. That's a check that the implementation simulates
the model along that path.

For a `Runtime` this is trivially true and the check is a smoke test. Where it earns
its keep is staged adoption: you have an existing coordinator with a hand-written
state machine, you write the model beside it, and you replay the model's traces
through the old code to find where they disagree. The seam is one closure: push an
event, return the state. `docs/ADOPTION.md` walks through that for a real app.

## The method

This is the "driven" in model-checking-driven. The order matters.

1. **Write $S$.** Every variable the logic depends on goes in the state. If it's not in
   $S$, the checker can't see it, and it's a flag that will drift. This step alone
   finds bugs, because it forces the "thirty flags" into the open.
2. **Write $E$ and $F$.** Events are everything that can arrive: user actions, wire
   messages, timer fires, hardware results. Effects are everything you ask for.
3. **Write the rules first.** State, transition and terminal invariants. Write them
   before $\delta$, the way you'd write the assertion before the code. If you can't
   state a rule, you don't know what correct means yet.
4. **Write $\delta$.** Total. Ignore is a valid answer, and `.ignore(state)` says so.
5. **Declare the environment.** Which messages are reliable. What each hardware call
   can return. What budgets bound the search.
6. **Check.** Read the witness. Fix $\delta$ or fix the rule. Repeat until it passes
   and `exhaustive` is true.
7. **Write the handler.** Now, and only now, touch hardware.
8. **Replay.** Run witnesses (and ordinary traces) through the real thing.

When you hand this to an AI, steps 1, 3 and 5 are yours and steps 4 and 7 are where
it earns its keep. It can generate $\delta$ as complex as you like. Step 6 catches
what it got wrong, in milliseconds, with a trace. That's the deal.

## Where this sits

Mealy isn't the whole story. It's the atom. Here is the map, so a formal methods
reader can place this in a sentence and everyone else knows what the next steps are
named.

**The composed object.** $n$ machines plus the environment, stepping by choices, is a
labeled transition system. With the rules as atomic propositions on configurations
it's a Kripke structure, which is the object every model checker consumes: TLC, SPIN,
NuSMV. The three property classes are the safety fragment of LTL. The per-machine
model is closest to Lynch and Tuttle's I/O automata: inputs always enabled, outputs
handed to the environment, refinement as trace inclusion. "$\delta$ is total and
ignoring is a valid answer" is I/O automata's input-enabledness. Replay is trace
inclusion along one path. The runtime is the actor model: each machine is an automaton
with a mailbox.

**The theory that unifies it.** Coalgebra. A Mealy machine is a coalgebra for the
functor $X \mapsto (O \times X)^I$, a Moore machine for $X \mapsto O \times X^I$, and
"Mealy or Moore" is "which functor". Behavioural equivalence is bisimulation. Rutten
and Jacobs are the references.

**Extensions along one axis.** Each one is a real successor for a real audience, and
none of them replace the core.

- *Statecharts* (Harel; XState, SCXML today). Hierarchy, orthogonal regions, history.
  No added expressive power: every statechart flattens to a Mealy machine, the flat
  state being the tuple of each region's leaf. What they add is that a handler written
  on a parent state is inherited by every child, so "added a state, forgot the
  disconnect case" can't be written. This is the first layer to add on top of `step`,
  as a generator, and the checker never needs to know it's there.
- *Timed automata* (Alur and Dill; UPPAAL). Real clocks and guards like "between 10
  and 12 seconds". Our timers are untimed, which is sound but can't express "the
  retry must not fire before the ack could arrive". Zone-based checking is the answer
  when someone needs it.
- *Hybrid automata* (SpaceEx, KeYmaera X). Discrete states plus differential
  equations. Where a robot's dock-approach controller lives. Out of scope here.
- *Probabilistic automata and MDPs* (PRISM, Storm). "The packet drops with
  probability 0.01; what's the chance the brew never finishes." Quantitative answers
  instead of yes or no.
- *Behavior trees.* What robotics uses for task control. They compile to a state
  machine, so they're a front end, not a competitor.

**The practice that's current.** Deterministic simulation testing: run the real code
under a simulated environment with a controlled scheduler and injected faults.
FoundationDB started it, TigerBeetle and Antithesis made it famous, and Coyote,
Shuttle and Loom do it for concurrent code. Their schedulers are randomized or
heuristic. Ours is exhaustive over a bounded model and returns the shortest witness.
That's the honest one-line positioning: deterministic simulation testing with an
exhaustive scheduler, paid for by writing the logic as plain data. The sans-I/O
pattern for protocol code is the same bargain.

**Complementary, not competing.** Session types and typestate move protocol
conformance into the type checker and catch a different class at compile time.
Symbolic checkers, Apalache for TLA+ and Kani for Rust, hand the search to an SMT
solver and scale past explicit state. Kani is what a Rust core would reach for.

## Limits and what's next

- Safety only. No liveness ("eventually the brew finishes"), because that needs
  fairness assumptions on the environment and a cycle detector. Terminal invariants
  cover the common case ("not stuck with nothing pending") without any of that.
- No partial-order reduction, no symmetry reduction. Interleavings of independent
  machines are explored redundantly. Fine at current sizes; the first thing to add
  when it isn't, and every serious explicit-state checker has it.
- No statechart layer. Past a few dozen states a flat `switch` stops being readable
  and parent handlers get copied by hand. A generator from a state tree to `step` is
  the next layer up; see "Where this sits".
- Explicit state, not symbolic. Large data in $S$ (a byte array) multiplies the
  state space. Keep $S$ to what the logic reads.
- A Rust core with identical shapes, behind UniFFI, so one model serves Swift and
  Kotlin. The plain-data rule makes this a translation rather than a redesign.

## Worked examples

- `examples/coffee-machine`: one machine, four rules, the two-move bug from the README.
- `examples/handshake`: two machines over a lossy channel with an oracle and
  generation-counted timeouts. See `examples/handshake/README.md`.
