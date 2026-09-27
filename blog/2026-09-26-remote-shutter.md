# Modelling a shipped iOS app: Remote Shutter

*2026-09-26. Dario Lencina.*

Correcto has been proved on a microwave oven, which is a fair way to teach the method and
a terrible way to prove it pays. So I pointed it at Remote Shutter, an iOS and Mac
Catalyst app that has been on the App Store for years, pairs two Apple devices over
MultipeerConnectivity, and streams video between them. This note is what I found reading
it with a checker in mind, what I would model first, and what I think it costs.

The app is not a straw man. `SessionCoordinator.swift` is 2617 lines, it is an actor with
an explicit state enum, its hardware sits behind `CameraControlling` and its transport
behind `MultipeerServiceProtocol`, both faked in tests. There are 761 tests across 37
files. If a checker finds nothing here, the method is weaker than I think.

## The good news first

Remote Shutter is already most of the way to a model, and it got there without anyone
planning to.

The state is an enum, `SessionState`, with thirteen cases, and it is exhaustively matched.
Events already arrive through one FIFO inbox via `tell`, so there is a single serialisation
point. Hardware and transport are behind protocols. That is the hard part of adoption, and
it is done.

More interesting: the codebase independently invented the stale-callback guard. Four of
the thirteen states carry a generation counter in their payload.

```swift
case cameraTakingPic(sendMediaToPeer: Bool, generation: Int)
case watchCameraTakingPic(generation: Int)
case watchCameraStartingVideo(generation: Int)
case watchCameraRecordingVideo(stopGeneration: Int?)
```

Here is why. The ten-second watchdog is armed with `DispatchQueue.global().asyncAfter` and
is never cancelled, so it always fires. The generation is the only thing standing between
a late timeout and a state it no longer applies to:

```swift
private func scheduleTimeout(_ name: RemoteCamState) -> Int {
    timeoutGeneration += 1
    let generation = timeoutGeneration
    DispatchQueue.global().asyncAfter(deadline: .now() + 10.0) { [weak self] in
        self?.tell(UICmd.StateTimeout(stateName: name, generation: generation))
    }
    return generation
}
```

That is `SessionCoordinator.swift:557`. It is the same pattern Correcto's `Timers`
environment models, arrived at from the other direction by someone fixing a real bug. When
a production team and a formal methods library converge on the same construct, the
construct is not academic.

## The three things a checker cannot see today

**Effects happen inline.** A handler sends a peer message, dismisses an alert and
transitions, all inside the same case. A `step` cannot run without fakes, so the checker
cannot run it at all. This is the one real piece of work: effects have to become returned
values.

**Twenty-two stored properties live outside the enum.** The enum is exhaustively matched
by the compiler. The flags beside it are not. They include `pendingSyncMetadata`,
`cameraDriver`, `multicamCollecting`, `multicamCollectedPeers`, `multicamInviteAttempts`,
`link`, `peerLinkStatus`, `reconnectRetryDelay` and `timeoutGeneration`. Every one of them
participates in a decision somewhere, and none of them is covered by the exhaustiveness the
enum gets for free.

**Two of those properties are in-flight work.** `reconnectRetryTask` and
`cameraTimerTickTask` are `Task<Void, Never>?`. They have an identity and a lifetime, so
they can never go in a model's state. They belong in the effect handler, and the model
should carry only the fact that something is armed.

## What I found reading it

I went looking for places where two independent sources can arrive in an order nobody
enumerated. Three stood out, and all three are in code that is careful rather than sloppy,
which is the point.

**The cleanup rules in `transition(to:)` are enforced in exactly one place each.**

```swift
if newState.awaitedPeer == nil {
    reconnectRetryTask?.cancel()
    reconnectRetryTask = nil
}
let previous = state
state = newState
if case .cameraRecordingVideo = newState {} else {
    cameraTimerTickTask?.cancel()
    cameraTimerTickTask = nil
}
```

Those two `if`s are invariants written as imperative cleanup. In English they say: a state
with no awaited peer never has a reconnect task armed, and only `cameraRecordingVideo` has
a camera tick task armed. The comment above the first one is honest about the design, "and
nothing else has to remember to". That is correct today and it holds only as long as every
future path goes through this function. It is exactly the shape of rule a checker proves
over every reachable state instead of every path a person can think of.

**A hidden field has three cleanup sites and one read.** `pendingSyncMetadata` is set at
line 1058 when a scheduled capture fires, and cleared at line 671 in `popToScanning`, at
line 1447 on timeout, and at line 1468 when the picture arrives. It is read once, at line
1462, to stamp the still. The invariant is "whenever the state is not `cameraTakingPic`,
`pendingSyncMetadata` is nil". Whether a fourth exit from that state exists which fails to
clear it is not a question a person can answer by reading; it is a question about every
reachable state.

**The watchdog guard is tested for four states, not thirteen.** The tests are good here,
and they are what a careful team writes:

```swift
await harness.deliver(UICmd.StateTimeout(stateName: .cameraTakingPic, generation: generation))
await harness.deliver(UICmd.StateTimeout(stateName: .cameraTakingPic, generation: generation - 1))
```

That is `RemoteCamSessionTests.swift:800`, and `WatchRemoteCamStateTests.swift` does the
same for three watch states. So four of thirteen states have a timeout test at all, and
two of those four test a stale generation, always at a skew of exactly one. The property
people actually want is "a `StateTimeout` whose generation is not the current one is a
no-op, in every state, at every skew", and that is a sentence, not a test suite.

## How adoption actually works

Before the slice, the mechanism, because "slice" is a vague word and I used it loosely.

There is one model, `SessionModel`, and it grows. There are not four models. What changes
over time is how much of the coordinator's behaviour routes through it. The seam is about
eight lines at the top of the inbox:

```swift
func handle(_ msg: Message) async {
    if let event = SessionModel.event(from: msg, in: modelState) {
        let (next, effects) = SessionModel.step(modelState, event)
        modelState = next
        for effect in effects { await sessionEffects.perform(effect) }
    } else {
        await legacyHandle(msg)     // the existing 2000-line switch, untouched
    }
}
```

`event(from:in:)` returns nil for anything the model does not own yet, and that message
falls through to the switch exactly as it does today. So each step of adoption is: teach
the model a few more events, delete the matching cases from the switch, run the 761 tests,
then run the checker. You are finished when `legacyHandle` is empty and the coordinator is
only an interpreter.

The states are shared, which is the part worth being clear about. `scanning` shows up in
the capture flow and in the reconnect flow. Slices are not disjoint subsystems; they are
how much of one state machine is written down so far.

## The first slice

I would model the photo round trip together with losing the peer, and nothing else,
first.

The photo loop is the smallest complete one in the app: the monitor taps the shutter, the
camera captures, the still comes back, the monitor saves it. It spans both roles, so it
exercises two machines and a channel rather than one machine in isolation.

Peer loss comes with it rather than later, and that is a correction to how I first wrote
this down. The hazard I most want to check is a disconnect racing an in-flight capture. The
photo loop on its own can only prove the stale-timeout rule, which is worth having and is
not the headline. Adding one event and one phase buys the race, so it is not a separate
step.

```swift
struct PhotoState: Hashable, Codable, Sendable {
    enum Phase: Hashable, Codable, Sendable {
        case camera
        case cameraTakingPic(sendMediaToPeer: Bool, generation: Int)
        case watchCamera
        case watchCameraTakingPic(generation: Int)
        case scanning
    }
    var phase: Phase = .camera
    var linked: Bool = false           // was `link`, narrowed to what this slice decides on
    var hasPendingMetadata: Bool = false   // was `pendingSyncMetadata`, narrowed to presence
    var timeoutGeneration: Int = 0
}

enum PhotoEvent: Hashable, Codable, Sendable {
    case pressShutter                              // from the person
    case takePicRequest(generation: Int)           // from the peer
    case takePicResp(failed: Bool)                 // from the peer
    case pictureCaptured                           // from the camera
    case captureFailed                             // from the camera
    case stateTimeout(state: String, generation: Int)  // from the watchdog
    case peerLost                                  // from the transport
}

enum PhotoEffect: Hashable, Codable, Sendable {
    case send(PhotoWire)
    case armTimeout(state: String, generation: Int)
    case takePicture(sendToPeer: Bool)
    case saveToLibrary
    case showAlert(String)
    case dismissAlert
}
```

Note what is not in the state. No `Task`, no `MCPeerID`, no `CaptureSyncMetadata`. The
metadata narrows to a boolean, because the only thing the logic decides on is whether there
is one. The peer narrows to `linked`. Everything with an identity stays in the handler,
which is where `reconnectRetryTask` and the real metadata already live.

Four sources of events, which is where the interleavings come from: the person, the peer,
the camera, and the watchdog.

## The first rules

In the order I would write them, which is also roughly the order I expect them to pay off:

1. A `stateTimeout` whose generation is not the current one changes nothing. A transition
   rule, and the one with the most states to cover.
2. Whenever the phase is not `cameraTakingPic`, `hasPendingMetadata` is false. The
   three-cleanup-sites invariant, stated once.
3. Every transient phase has exactly one armed timeout, carrying its own generation. This
   is the same rule the microwave page demonstrates as "cooking means the cook timer is
   armed", which is a slightly embarrassing coincidence and a genuinely reassuring one.
4. A `peerLost` from any phase lands in `scanning` or a reconnecting phase, never in a
   transient capture phase.
5. Quiescent: when nothing more can happen, neither device is left mid-capture.

Budgets to start: one shutter press, one peer loss, one capture outcome per press. Bound
them or the search does not end.

## What comes after

Each step is chosen so that something specific becomes checkable that was not checkable
before. That is the only ordering principle worth having.

**Two: video start and stop.** Adds the recording phases and a second generation,
`stopGeneration`. What it buys: the second cleanup rule in `transition(to:)`, that only
`cameraRecordingVideo` has a tick task armed, stops being an `if` someone has to route
through and becomes a rule proved over every reachable state.

**Three: the connection lifecycle.** Adds `link` with its `.none`, `.inviting` and
`.linked` cases, the retry attempts and the delay. What it buys: the first cleanup rule,
that a state with no awaited peer never has a reconnect task armed. Reconnect can now race
a capture across the full state space rather than the slice's corner of it.

**Four: multicam.** Up to four peers, `multicamCollecting`, `multicamCollectedPeers`,
`multicamInviteAttempts`. This is last because the state space multiplies with peers, so it
is where budgets have to be tightest and where the search is most likely to stop at a limit
rather than finish. Doing it first would teach the wrong lesson about cost.

You can stop after any of these and keep the value. That is the point of the seam.

## What this costs

The environment is the recurring tax and I want to be straight about it. For this slice it
is roughly twenty lines: the four event sources as actions with budgets, a `classify` that
maps `armTimeout` onto the timer set, and a channel for the two wire messages. It has to be
written once per model and tuned when the model grows.

The larger cost is the inversion. Every handler in the slice stops doing and starts
returning, and the doing moves to one `SessionEffects` type. That is mechanical but it is
not small, and it touches code that currently works. The mitigation is the strangler: route
only the photo events through `step`, leave the other eleven states on the legacy switch,
and let the existing tests fail loudly if the two disagree.

The risk I take most seriously is a budget set too small. A check that passes because it
only explored four states is worse than no check, because it reads like a proof. The report
says whether it finished or stopped at a limit, and that line is the one to read first.

## What would falsify this

I am writing the prediction down before doing the work, because otherwise the case study is
just a retelling.

I expect the checker to find at least one reachable interleaving that the 761 tests do not
cover, and I expect it to be in the interaction between a peer loss and an in-flight
capture, because that is where two independent sources meet a state with a hidden field. If
it finds nothing, the honest conclusion is that a well-tested actor with a single inbox and
an exhaustive enum is already good enough, and that Correcto's value is concentrated in
codebases messier than this one. That would be worth knowing and I would publish it.

Next note: the slice, the environment, and whatever the checker actually says.
