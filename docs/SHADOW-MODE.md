# Shadow mode

Production code cannot be converted in one shot.

A shipped app has behaviour nobody has written down, accumulated over years, most of it
correct and some of it load-bearing in ways that only show up on a user's device. Asking a
team to replace the logic with a model and find out afterwards whether the model was right
is asking them to bet the product on a rewrite. Nobody sane says yes, and they are correct
not to.

So Correcto has to offer a way to be wrong safely. That is shadow mode: the model runs
beside the real code, watches, and reports where the two disagree. It performs nothing. It
decides nothing. It cannot break the app, because nothing downstream reads its output.

You leave it there for a release cycle. Every session on every device becomes evidence
about whether your model matches reality. When the disagreements stop, the model has been
validated against production traffic rather than against your imagination, and flipping it
to live is a small decision instead of a large one.

## Two signals, not one

Shadow mode looks like one feature and gives you two independent answers.

**Is my model right?** Step the model on an event, compare its next state to the state the
real code actually reached. A mismatch means the model does not describe the app.

**Is my app right?** Check the rules against the state the real code actually reached. A
broken rule here is not a modelling error. It is a defect on a real device, found by a
sentence you wrote once.

The second signal is the one people do not expect, and it pays off first. It needs no
correct model at all. You can write one invariant, project enough state to evaluate it,
and ship that alone. In Remote Shutter, "an alert is visible only while taking a picture"
would have fired in production with no model in sight.

## The loop

```swift
func handle(_ message: Message) async {
    // 1. Map to a model event, if the model owns this message yet.
    let event = SessionModel.event(from: message, in: await shadow.state)

    // 2. Reality runs, exactly as it does today. Untouched.
    await legacyHandle(message)

    // 3. Tell the shadow what really happened.
    await shadow.observe(event: event, observed: projectState())
}
```

Three things to notice.

Reality runs first and is not consulted about any of this. The shadow is downstream of a
decision that has already been made.

Messages the model does not own yet still reach the shadow, with a nil event. The shadow
needs to see every transition or its state falls behind reality and every later comparison
is noise.

`projectState()` is the work the adopter does. It builds the model's state from whatever
the app actually holds, which for a real app means reading an enum and a handful of
properties and narrowing them. It is the adapter between your code and your model, and it
is the piece nobody else can write for you.

## Drift, and why the shadow resyncs

The first design of this is wrong in an obvious way. If the shadow keeps its own state and
the model is wrong once, every subsequent comparison is wrong too. One defect becomes a
thousand log lines and you learn nothing after the first.

So after reporting a divergence, the shadow snaps its state to the observed one.

```
event 12:  model says .camera,   reality says .scanning   → report, resync to .scanning
event 13:  model says .scanning, reality says .scanning   → agree
```

Every divergence is then independent, and the count means something: it is the number of
distinct places the model is wrong, not the number of events since the first mistake.

## The API

`Runtime.apply(_:)` already does most of this. It steps the model, updates the state,
checks invariants and returns the transition, without performing any effects. The shadow
runtime is a thin layer over it that adds comparison and reconciliation.

```swift
public actor ShadowRuntime<M: Model> {
    public enum Divergence: Sendable {
        /// The model predicted a different next state than the app reached.
        case state(event: M.Event, predicted: M.State, observed: M.State)
        /// A rule broke on the state the app actually reached. This is a real defect.
        case ruleBroken(name: String, observed: M.State, lastEvent: M.Event?)
        /// A message the model does not own yet moved the app's state.
        case unmodelled(observed: M.State)
    }

    public init(
        initial: M.State,
        rules: [Invariant<M.State>] = [],
        report: @escaping @Sendable (Divergence) -> Void
    )

    public private(set) var state: M.State

    /// Call after the real code has handled the message.
    /// `event` is nil when the model does not own that message yet.
    public func observe(event: M.Event?, observed: M.State) async
}
```

`observe` does four things in order. Step the model if there is an event. Compare the
prediction to what was observed and report a mismatch. Check every rule against the
observed state and report each break. Then set `state` to the observed one, always, which
is the resync.

Rules are checked against the observed state rather than the predicted one on purpose. The
question shadow mode answers about your app is about the app, not the model.

## Telling the three failures apart

A divergence has three possible causes and the report cannot label them for you.

**The model is wrong.** Most divergences early on. Expected, and it is why shadow mode
exists.

**The projection is wrong.** Your adapter reads a property at the wrong moment, or
narrows something it should not. Usually shows up as a divergence on every event of one
kind, which is a useful smell.

**The app is wrong.** The interesting one, and the reason for the second signal: a
`ruleBroken` report is about observed reality, so the model cannot be blamed for it. When
you see `state` divergences you debug your model. When you see `ruleBroken` you file a bug.

## When to flip

Graduate one slice at a time, on evidence:

- No `state` divergence for the slice's events across a full release cycle of real usage.
- The checker passes on the model with the slice's rules and a bounded environment.
- The slice's effects have been reviewed against what the legacy code actually performs,
  because shadow mode compares states and does not yet compare effects.

Then route those events through `Runtime.handle` instead of the legacy branch, delete the
corresponding legacy cases, and leave the shadow running for everything still unowned.

## Cost

`step` is a pure function over small data, so the arithmetic is irrelevant next to
anything the app does with a camera or a socket. The costs that matter are the projection,
which reads a few properties, and the reporting, which should be sampled or rate limited
for high-frequency events like a frame arriving. Put the whole thing behind a flag and
default it off in release until you want the telemetry.

## What shadow mode does not do

It does not compare effects. It tells you the app reached the state your model predicted,
not that it performed the effects your model returned. Effect comparison needs the legacy
side effects instrumented, and that is a later feature.

It does not prove anything. It is sampling real usage, which is the opposite of what the
checker does. The pair is the point: the checker proves the model over every order inside
a bounded environment, and shadow mode tells you whether that model is the app you
actually shipped. Neither is worth much alone.
