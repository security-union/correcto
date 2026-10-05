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

## Resynchronising, and why it is the whole trick

The obvious design is wrong. If the shadow keeps its own state and the model is wrong
once, it is then computing from a state the app was never in, so every comparison after
that is wrong too. One defect becomes a thousand log lines and only the first told you
anything.

```
pressStart    model: takingPic   reality: takingPic   agree
peerGoodbye   model: takingPic   reality: scanning    DIVERGE
startScan     model: ???         reality: scanning    DIVERGE   (an echo, not a new bug)
frameRequest  model: ???         reality: scanning    DIVERGE   (same echo)
```

So after every observation the shadow discards its own prediction and takes reality's
state as its next starting point:

```
pressStart    model: takingPic   reality: takingPic   agree
peerGoodbye   model: takingPic   reality: scanning    DIVERGE  → state := scanning
startScan     model: scanning    reality: scanning    agree
frameRequest  model: scanning    reality: scanning    agree
```

The divergence count is then the number of distinct places the model is wrong, not the
number of events since its first mistake. The cost is that the shadow only ever checks one
step ahead from a known-good starting point, and never a long chain of its own
predictions. That is the right trade, because proving multi-step behaviour is the
checker's job.

## The implementation

The whole runtime is about twenty-five lines, and the resynchronisation is the last
statement of `observe`.

```swift
public actor ShadowRuntime<M: Model> {
    public enum Divergence: Sendable {
        case state(events: [M.Event], predicted: M.State, observed: M.State, effects: [M.Effect])
        case ruleBroken(name: String, observed: M.State, lastEvent: M.Event?)
        case unmodelled(observed: M.State)
    }

    private var state: M.State
    private let rules: [Invariant<M.State>]
    private let report: @Sendable (Divergence) -> Void

    public init(seededWith initial: M.State,
                rules: [Invariant<M.State>] = [],
                report: @escaping @Sendable (Divergence) -> Void) {
        self.state = initial
        self.rules = rules
        self.report = report
    }

    /// Call once per message, after the real code has finished handling it.
    /// Usually one event, sometimes several; empty for a message the model does
    /// not own yet.
    public func observe(events: [M.Event], observed: M.State) {
        if events.isEmpty {
            if observed != state {
                report(.unmodelled(observed: observed))     // an unowned message moved us
            }
        } else {
            var predicted = state
            var effects: [M.Effect] = []
            for event in events {                           // predict, in order
                let step = M.step(predicted, event)
                predicted = step.state
                effects += step.effects
            }
            if predicted != observed {
                report(.state(events: events, predicted: predicted,
                              observed: observed, effects: effects))
            }
        }

        for rule in rules where !rule.holds(observed) {      // judge the app, not the model
            report(.ruleBroken(name: rule.name, observed: observed, lastEvent: events.last))
        }

        state = observed                                     // resynchronise, unconditionally
    }
}
```

The assignment is unconditional rather than guarded by a divergence check. When the
prediction matched, `step.state` and `observed` are equal and the assignment is a no-op.
When it did not, reality wins. There is no branch to get wrong.

Effects are carried in the divergence report rather than dropped silently, so a log of
mismatches also tells you what the model would have done. Nothing performs them.

### Where `observed` comes from

The resynchronisation is only as good as the projection, which is the one piece the
adopter writes:

```swift
extension SessionCoordinator {
    func projectForShadow() -> SessionModel.State {
        SessionModel.State(
            phase: SessionModel.Phase(from: state),      // the 13-case enum, narrowed
            linked: link.peer != nil,                    // MCPeerID reduced to a fact
            hasPendingMetadata: pendingSyncMetadata != nil,
            timeoutGeneration: timeoutGeneration
        )
    }
}
```

This imposes a rule on the model that is worth stating plainly: **in shadow mode every
field of the model's state must be derivable from the app's own state.** If you invent a
field the app does not have, the projection cannot produce it and the shadow cannot
resynchronise it. You then have two honest options. Carry that one field forward from the
shadow's own state instead of taking it from reality, and accept that it drifts. Or add
the field to the app, which is usually the right answer, because a model needing state the
app does not keep is a sign the app is deciding on something it never wrote down.

### Some events are not messages

A handler that sends a reply, finds the link dead and tears the session down has taken two
steps, and only the first one arrived as a message. The second is a decision the app made
inline. If your model has a name for it, and it usually does, the shadow has to be told, or
it predicts from the first event alone and reports a disagreement that is really nobody
telling it.

The cheap way is a buffer the handler appends to while it runs, drained when the message is
done:

```swift
if shadow != nil { inlineModelEvents.append(.sendFailed) }
await popToScanning()
```

```swift
let events = (messageEvent.map { [$0] } ?? []) + inlineModelEvents
await shadow.observe(events: events, observed: projectState())
```

Resist the temptation to put the decision through the inbox instead. In Remote Shutter the
teardown happens synchronously and its caller reads the return value in the same breath, so
queuing it would change behaviour in a failure path of a shipped app. Recording it costs an
array append.

The buffer is also the shape the live routing needs later, for the same reason: when the
slice graduates, these are the events `step` is given, in this order. So it is not
scaffolding.

### Two things to get right

**Read the projection with no suspension in between.** `observe` must see the state the
app reached for *this* message. Swift actors are reentrant at every `await`, so if another
message can interleave between the real handler returning and the projection being read,
you will compare against a later state and report a divergence that is an artefact. Remote
Shutter is safe here because its inbox pumps one message at a time and awaits each fully.
Check that before trusting the first report.

**Seed from reality, not from `initial`.** The shadow is usually attached to an app that is
already running. Construct it with a projection rather than the model's initial state, or
the first observation reports a divergence that means nothing.

### Sampling

A frame arriving twenty times a second does not need a report every time. Rate limit or
sample the reporting, not the observation: keep resynchronising on every message so the
state stays accurate, and throttle only what you send to telemetry.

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

## A runtime rule has to be instantaneous

The rules the checker proves and the rules the shadow checks are not the same list, and
mixing them up produces noise in production.

A shadow evaluates one state at one instant. A checker can also ask about a world where
nothing more can happen, which is what a quiescent rule needs. "When nothing more can
happen, no capture is unaccounted for" is the rule that catches lost work, and it cannot
run in a live app at all, because a live app never reaches quiescence. It stays with the
checker.

The failure mode is subtler than leaving it out. Writing the instantaneous approximation of
a quiescent rule gives you a sentence that is nearly right, and nearly right reports on
legitimate states. Remote Shutter's shadow carried "a capture is outstanding only while
taking a picture or just after", which is false: a capture outlives its phase whenever the
hardware is slower than the session. A rule like that fires on ordinary usage, and the first
thing anyone does about a shadow that cries wolf is switch it off.

So keep the runtime list to sentences that are true of a single state, and put the rest in
the checker, where the explorer knows when a world has stopped.

## Make the reports readable

A divergence report is read by a person holding a log, so it has to say what differs.

"predicted scanning, app reached scanning" was a real report from Remote Shutter's first
find. It names the field that happened to be interesting most of the time, the phase, and
says nothing about the four other fields, one of which was the actual disagreement and
turned out to be a defect. Print every field that differs. The habit costs ten lines of
`describe` and is the difference between a shadow people read and a shadow people mute.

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
