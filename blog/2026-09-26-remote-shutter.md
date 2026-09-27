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

## The rules

The question I get asked most is what the rules actually look like, so here is the whole
taxonomy I would write for this app, not just the first slice. They fall into four
families, and the families matter more than the individual sentences.

### Pairing rules: something is held and must be released

This is the family the microwave's "magnetron off when the door is open" belongs to, and
it is where Remote Shutter has the most unwritten invariants. Each of these is enforced
today by a cleanup call in one or two places.

1. The camera alert is visible only while the camera is taking a picture.
2. Exactly one timeout is armed for the current transient phase, carrying its generation.
3. A reconnect task is armed only while a peer is awaited.
4. A camera tick task is armed only while recording video.
5. `pendingSyncMetadata` is present only while taking a picture.
6. Frames flow only while a peer is linked.

### Staleness rules: a late message about a finished operation does nothing

These are transition rules rather than state rules, because they are about a step taken
rather than a state reached.

7. A `StateTimeout` whose generation is not the current one changes nothing.
8. A frame ack watchdog for an old generation changes nothing. `FrameSender` already
   implements this and `FrameSenderTests` covers it for one skew.
9. A capture response for a capture that already completed changes nothing.

### Agreement rules: the two devices do not disagree

These are the ones worth the whole exercise, because no unit test can express them. They
are about a world containing two machines and a channel, not about one object.

10. The monitor never shows recording while the camera is idle, once the channel has
    drained.
11. Both devices never believe they are the camera.
12. If the monitor is mid-capture, either the camera is mid-capture or a response is still
    in flight.

### Multicam rules: for later, and the reason budgets matter

13. Collected peers are always a subset of connected peers.
14. Collecting is true only while a multicam capture is outstanding.

### What Correcto cannot prove here

"The picture eventually arrives" is liveness, and Correcto is safety only. It will not
tell you the app makes progress. The useful substitute is the terminal rule: when nothing
more can happen, neither device is left mid-capture. That catches the stuck-forever
shapes without claiming to prove progress, and it is the rule I would write first if I
could only have one.

### Three failures, found by reading, all three reproduced on the simulator

I traced rule one by hand while writing this, and I do not think it holds today.

`showCameraAlert` is called at lines 1037 and 1063, immediately before entering
`cameraTakingPic`. `dismissCameraAlert` is called from exactly three places, lines 1448,
1469 and 1496, and all three are inside `inCameraTakingPic`. So the alert is torn down
only by messages handled while in that state.

Now take the other way out. A peer says goodbye. The message falls through
`inCameraTakingPic`'s `default` to `handleControl`, then to `handleRoot`, which at line
1847 sets `link = .none` and calls `popToScanning()`. That function clears
`pendingSyncMetadata`, sets `cameraDriver`, and transitions to `.scanning`. It never
dismisses the alert, and neither does `transition(to:)` or `didEnter(.scanning)`.

The alert is a real `UIAlertController` presented on the window, and `alertHandle` is the
only reference to it. Worse, `alertHandle` is not cleared either, so a later capture
overwrites it and the first alert becomes unreachable. Line 1952 is the same shape from
the other direction: a frame send failure pops to scanning and then shows an error alert,
which would stack on the one already up.

Two honest caveats. I traced this statically and have not reproduced it on a device, so
something in the view layer may be tearing the alert down incidentally. And a disconnect
often coincides with UI changes that could hide it. But the state machine does not enforce
the rule, there is a `FakeAlertPresenter` in the test support with no test asserting on
this, and "something else probably cleans it up" is exactly the reasoning a checker
replaces.

**Rule five is worse, and the shape of it is the whole argument.**

The same one-slot-mailbox pattern appears three times in this codebase. On the photo path,
`SessionCoordinator.pendingSyncMetadata` is cleared in three places: the timeout, the
picture arriving, and the session teardown. In the recording pipeline,
`RecordingPipeline.pendingSyncMetadata` is cleared after the save at line 471. Someone
learned this lesson twice.

The third instance did not get it. `pendingVideoSyncMetadata` is written at line 1401 when
a scheduled multicam recording fires, and it is never cleared. Not on timeout, not on
completion, not in `popToScanning`. Zero cleanup sites.

It is read at line 1998, inside `handleSendVideoResource`, which is the generic path every
outgoing clip takes; `RecordingPipeline.sendVideoAsResource` emits that message with no
multicam condition on it. So the read is unguarded:

```swift
let multicamMeta = pendingVideoSyncMetadata
let resourceName = multicamMeta?.videoFilename() ?? "video_\(UUID().uuidString).mov"
if multicamMeta != nil { lastMulticamClipURL = sendVideo.videoURL }
let staggerDelay = multicamMeta.map { Double($0.cameraIndex - 1) * multicamTransferStaggerSeconds } ?? 0
```

Record one multicam session. Disconnect, which does not clear it either. Start a fresh
solo session and record a video. That clip is sent under the previous session's shared
`RS_` filename, cached as the multicam clip for resend, and delayed by a stagger computed
from the old camera index. Same static-trace caveat as the alert: I have not reproduced it
on a device.

Two of three instances of one pattern have cleanup and the third does not. No amount of
care prevents that, because the rule was never written down anywhere a machine could read
it. This is the argument for the method stated as a diff.

**The stale field does not just misname a clip. It wedges the camera.**

I published the paragraph above before tracing the consequence, and the consequence is
worse. The camera does not leave `.cameraTransmittingVideo` when its own send finishes.
Line 1683 handles the local completion by updating the heads-up display and nothing else.
The only exits are a stop response, a recording failure, a deferred pop, or a disconnect.

On the happy path with Send Media on, `saveMovieToPhotosAppAndRemotePeer` calls
`sendVideoAsResource` and deliberately does not emit a stop response. The camera is
waiting for the receiver. `MulticamController.swift:1616` says so in the code's own words:

> The camera holds `.cameraTransmittingVideo` — where every capture command is dropped —
> until the receiver confirms the transfer with this echo (the 1:1 monitor's contract).

And the 1:1 monitor's receive callbacks, at lines 2557 and 2614, both open with
`guard resourceName.hasPrefix("video_") else { return }`. A clip carrying an inherited
`RS_` name never registers, so no echo is ever sent.

So the full sequence is three steps. Run a multicam take, which sets the field. Later,
in any ordinary session, record with Send Media on. The clip inherits the `RS_` name, the
monitor drops it, no echo comes back, and the camera sits in a state where every capture
command is refused until the link dies. Nothing arms a watchdog on entry; `didEnter` does
nothing for that state.

**A photo that arrives late is lost on the phone and saved on the watch.**

`inCamera` has no handler for a picture arriving. The three handlers live at 1454, inside
the taking-picture state, and at 2109 and 2164 on the watch path. So: the shutter fires,
the capture takes longer than the ten-second watchdog, the machine settles back to
`.camera`, the picture arrives with real bytes, matches nothing, and is dropped.

The watch path handles exactly this, on purpose, with a comment saying "a capture finished
after its sub-state already timed out", and it has a test named
`testLateOnPictureInIdleStateSavesAndPushesTruthfulEvent`. The phone path has neither the
handler nor the test.

That third one is not a violation of any rule on my list, which is the most useful thing
about it. I wrote fourteen rules about things that must never be true, and lost user data
to a message arriving in a state that ignores it. The terminal rule is what would have
caught it: when nothing more can happen, no capture is outstanding and unaccounted for.

Three failures, found by reading, and two of them are the same story: one path learned a
lesson and its sibling did not. The photo metadata is cleared in three places and the
video metadata in none. The watch saves a late picture and the phone drops it. No amount
of care prevents that, because the rule was never written anywhere a machine could read
it.

### They are reproductions now, not traces

Static traces are not evidence, so I wrote the sequences as XCTest cases against the real
coordinator, through the real inbox, and ran them on an iPhone 16 simulator on iOS 18.5.
They live in `RemoteCamTests/RemoteCamSessionTests.swift` under
`CorrectoReproductionTests`, and each one states the rule it checks as a sentence before
driving the machine until the rule breaks.

```
testPeerGoodbyeDuringCaptureDismissesTheAlert        failed
  leaving the capture state must dismiss its alert;
  landed in scanning with 1 still on screen

testFailedSendDuringCaptureDismissesTheAlert         failed
  leaving the capture state must dismiss its alert; landed in scanning

testPictureArrivingAfterTheWatchdogIsStillSaved      failed
  ("0") is not equal to ("1") - a picture that arrives after its
  watchdog must still reach the library

testOrdinaryClipDoesNotInheritAPreviousMulticamName  failed
  an ordinary clip must not be delayed by a previous multicam session's
  camera index; it only reached the transport after a stagger
  an ordinary clip must not inherit a previous multicam session's
  identity; it went out as RS_session-_capture-_cam2.mov

testCameraWaitsForThePeerEchoBeforeLeavingTransmitting  passed

Executed 5 tests, with 5 failures (0 unexpected) in 2.507 seconds
```

The fourth one is the video defect, and reproducing it needed one change to the project's
own test double: `FakeMultipeerService.sendResource` recorded nothing, so it now keeps the
name each transfer went out under. That name is the whole observable. A clip recorded in a
brand new one-to-one session, after an unrelated multicam take, went out as
`RS_session-_capture-_cam2.mov`.

It also arrived late. The first attempt at this test failed on its own precondition
because nothing reached the transport at all: the inherited metadata carries the old
camera index, and the send path staggers by two seconds per index to keep four cameras
from saturating the link. So an ordinary clip in a session with one camera is both
misnamed and delayed by a take that finished long ago. The test now measures both.

The fifth test passes, and it is there to document why the naming defect escalates. The
camera's own transfer completing does not release `.cameraTransmittingVideo`; only the
peer's echo does. Since the monitor drops any resource not named `video_`, an inherited
name means no echo, and the camera stays in the one state where every capture command is
refused.

Writing them turned up a fourth path to the alert bug that reading had not: a send that
fails while a capture is running pops to scanning through `sendOrGoToScanning`, which also
never dismisses. Same rule, different route, which is what you would expect from an
invariant that is enforced by remembering rather than by construction.

These three tests are also the acceptance criteria for the model. When the photo slice
lands, the checker has to find these same sequences from the rules alone. If it cannot
rediscover bugs a person already found, it has no business being trusted on the ones
nobody has.

## Is a full transformation possible

Yes, and the reason is boring: the expensive part is already done. Most adoptions die
because the app has no single place where events are serialised, so there is nowhere to
put a `step`. This app has `tell` and one inbox. The rest is work rather than risk.

Four obstacles are real and worth naming before anyone starts.

**`MCPeerID` is not plain data.** The model's state has to be `Hashable & Codable &
Sendable`, and a peer identity is a class with reference semantics. So the model gets a
value stand-in and the handler keeps the table:

```swift
struct PeerRef: Hashable, Codable, Sendable { let id: String }

actor SessionEffects {
    private var peers: [PeerRef: MCPeerID] = [:]     // the model never sees the right side
    private var alertHandle: AlertHandle?
    private var ctrl: CameraControlling?
}
```

That trick generalises to everything with an identity here: the rig, the lobby, the alert
handle, the two `Task` values. The model carries the fact that an alert is up. The handler
carries the alert.

**Effects are performed inline.** This is the mechanical bulk. Every handler in the slice
stops calling and starts returning.

**State is split across the enum and twenty-two properties.** A slice takes the enum cases
it needs plus the few properties those cases decide on, and narrows them: the sync
metadata becomes a boolean, the peer becomes a `PeerRef`.

**There are three machines, not one.** `SessionCoordinator`, `MulticamController` with its
own five-case state, and a per-camera `CameraLink` with its own status. The first slice
touches only the first.

### Phase zero: shadow mode

I would not flip any behaviour first. I would run the model beside the legacy code and
compare.

```swift
func handle(_ msg: Message) async {
    let before = modelState
    await legacyHandle(msg)                              // unchanged, still in charge
    if let event = SessionModel.event(from: msg, in: before) {
        let step = SessionModel.step(before, event)
        modelState = step.state
        if step.state.phase != currentPhase() {          // the model and reality disagree
            SessionDebug.modelDivergence(event, step.state, currentPhase())
        }
    }
}
```

Nothing acts on the model. The effects are computed and thrown away. What you get is the
761 tests and every real session on every device telling you where the model is wrong,
before you have bet anything on it. For a shipped App Store app depending on a 0.1.0
framework, this is the difference between an experiment and a gamble.

### Phase one: the slice that contains the bugs we already found

This is the part I would insist on. The photo slice is the right first slice anyway, and
it happens to contain two of the three defects above: the orphaned alert and the photo
lost to a late arrival. That makes it ground truth.

So the first success criterion is not "the checker found something". It is: **the checker
independently rediscovers both known bugs, from the rules alone, without being told.** If
it does, the tool has been regression-tested against defects a human found the hard way,
and its findings on unknown ground can be trusted. If it does not, something is wrong with
the rules, the environment or the tool, and the honest move is to stop and find out which.

Validating a verification tool against bugs you already have is the only cheap way to know
it works. I would not skip it to save a week.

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

The other risk is the dependency. Correcto is 0.1.0, it is not published to any registry,
and I have said out loud that the API will move. Putting it in the path of a shipped App
Store app is a real bet, and the mitigations are ordinary: pin to a commit rather than a
branch, stay in shadow mode until the model has been quiet for a release cycle, and keep
the legacy switch until it is provably dead. The strangler seam exists so that abandoning
this costs one commit.

## What the checker found

The prediction was that the checker would find a reachable interleaving the 761 tests do
not cover. Reading got there first, three times, which was a smaller result than I wanted.
So the real question became narrower and sharper: given only the rules, can the checker
rediscover defects a person already found?

It can. The photo slice is modelled in `SessionModel/` in the Remote Shutter repo, as its
own package so it explores without a simulator. `PhotoCamera` is a faithful transcription
of what the coordinator does today, defects included. Two rules, no hints:

```
worlds explored: 6, max depth: 2
VIOLATION: an alert is up only while taking a picture
1. press shutter        -> takingPic(generation: 1), alertUp: true
2. peer says goodbye    -> scanning, alertUp: true
```

```
VIOLATION: when nothing more can happen, no capture is unaccounted for
1. press shutter        -> takingPic, captureOutstanding: true
2. fire watchdog#1      -> camera, captureOutstanding: true
3. capture -> true      -> ignored; the photo is gone
```

Both are the shortest traces that exist and both match the simulator reproductions step
for step. Nobody told the checker which order to try. It had the rules and the
environment.

Two more results are worth as much. The generation guard the team wrote years ago survives
the same search as a transition rule, which is the checker agreeing with a decision made
by hand. And the repaired model explores thirty-four worlds to depth seven with every rule
holding and the search finishing rather than stopping at a limit, which is the difference
between a proof and a shrug.

Four tests, three milliseconds. That number is the argument for running this on every
commit rather than once.

## What this does and does not show

It does not show the checker beating a careful reader to a bug nobody knew about. That is
still unproven, and it is the next thing to try, on the video slice where the third defect
lives.

What it shows is the part I actually care about more. Two sentences, written once, catch
defects that took a day of reading to find and that 761 tests missed. The sentences keep
catching them on every commit, in three milliseconds, without anyone remembering why they
were written. That is the whole proposition, and it now has receipts instead of a
microwave.

The honest caveat stays. This is one slice of one machine, the environment is bounded by
budgets I chose, and a budget set too small is a pass that means nothing. The report says
whether it finished or stopped at a limit, and on this slice it finished.
