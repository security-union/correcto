# Adopting Correcto in Remote Shutter

Remote Shutter's `SessionCoordinator` is already an actor with an explicit
state enum and a FIFO inbox, with hardware behind `CameraControlling` and
transport behind `MultipeerServiceProtocol`, both faked in tests. That is most
of the way there. What is missing:

- Effects are performed inline inside handlers, so a step cannot run without fakes.
- About 36 actor-isolated variables live outside the state enum. The enum is
  exhaustively matched; the flags are not.
- Predicted-versus-actual hardware checks (device ID before and after a toggle,
  waiting for a first frame) are hand-written per call.

## One way in: start with the shadow

Production code cannot be converted in one shot, and the first thing you put in the app is
not a `step` that decides anything. It is the model running beside the code that is already
in charge, reporting where the two disagree and performing nothing. Remote Shutter went in
that order and the order is most of why it worked. See `docs/SHADOW-MODE.md` for the
mechanism.

Three reasons it goes first.

It cannot break the app. Nothing downstream reads what the shadow produces, so the worst
case is a wrong line in a log.

It pays before the model is finished. Checking a rule against the state the real code
actually reached needs no correct model at all, only enough projected state to evaluate the
sentence. In Remote Shutter, "an alert is up only while taking a picture" would have
reported on the first run, and that defect was real.

It tells you which slice to write next. A message the model does not own yet still moves the
app, and the shadow says so, which turns the roadmap into an observation instead of a guess.

And it finds defects on its own. In Remote Shutter the shadow disagreed with the coordinator
about one field, `captureOutstanding`, on a teardown. The model said a capture the hardware
had not answered yet was still outstanding and the app had forgotten it, and chasing which
one was right turned up a photo being dropped when a session ended mid-capture. Nobody had
found that by reading. Write the reports so a person can read them: name the fields that
differ, not just the phase, or the shadow gets ignored.

One thing to watch, because it happened. A shadow nobody attaches observes nothing.
Remote Shutter carried the machinery for a while with only its tests switching it on, so it
collected none of the evidence. Write the test that asserts the app turns it on.

## Strangler plan

1. **Add the package.** In Xcode, File → Add Package Dependencies → Add Local,
   pointing at `../correcto`. Link `Correcto` to the app target and
   `CorrectoCheck` + `CorrectoTesting` to `RemoteCamTests`. Switch to a git
   tag once the API settles, as with Stormo.

2. **Define `SessionModel`** in a new `RemoteCam/Model/` folder.
   - `State`: the existing `SessionState` enum plus a struct of the flags the
     slice needs. Start with `link` and the timeout generation.
   - `Event`: the UI commands, wire commands, `StateTimeout`, and hardware
     results for the photo round trip. Everything else is not yet an event.
   - `Effect`: `send(RemoteCmd, mode)`, `armTimeout(name, generation)`,
     `showAlert(String)`, `dismissAlert`, `camera(.takePicture(sendToPeer))`,
     `saveToLibrary`.

3. **Model-check the slice** before the app has seen any of it, in a package that builds
   without a simulator. The acceptance bar worth using: the checker rediscovers, from the
   rules alone, a defect you already found by hand. A checker that cannot find bugs you
   have has no business being trusted on the ones nobody has.

4. **Shadow it in the app.** Attach the model at the coordinator's composition root, step
   it on every message after the real code has finished, compare its prediction to what
   really happened, and check the rules against reality. It decides nothing. Leave it there
   until the disagreements stop.

5. **Route the slice through `step`.** In the coordinator, for messages the
   model handles: map to `Event`, call `SessionModel.step`, write the state
   back, and execute effects through a `SessionEffects` handler that maps
   onto `ctrl`, `multipeerService`, `alertPresenter` and `scheduleTimeout`.
   Everything else stays on the legacy `switch`. The existing 768 tests are the
   safety net.

6. **Model-check the world.** In `RemoteCamTests`, an `Env` struct with a
   `Channel<RemoteCmd>` (reliable for commands, unreliable for frames),
   `Timers<RemoteCamState>`, and an `Oracle<CameraCommand>` whose outcomes for
   `takePicture` include success, failure, and "no frame within timeout". Two
   machines: one seeded in `.camera`, one in `.monitor(.photo)`. First invariants:
   - every transient state has exactly one armed timer with its generation;
   - a `StateTimeout` with a stale generation is a no-op;
   - a peer disconnect from any state lands in `.reconnecting` or `.scanning`;
   - quiescent: neither side is left in a transient state.

7. **Conformance.** Take a trace from the explorer and replay the monitor's
   events through a real coordinator with `FakeCameraControlling` and the
   loopback transport, using `WorldTrace.replay` with an `apply` that tells,
   drains, and reads `currentState()`. Then run the same traces through the
   Mac hardware integration tests.

8. **Next slices.** Video start/stop, then reconnect, then multicam (up to four
   peers; most recent stabilization scars). Stop when the legacy switch is
   empty and the coordinator is only an interpreter.

## What to watch

- Budgets. Bound user actions and reconnect attempts in `Env` or the search
  does not end. Start with one tap, one disconnect.
- Keep `Effect` free of closures and objects. If a handler needs an object, it
  looks it up by an ID carried in the effect.
- The first time the explorer finds a reachable state the tests missed, save
  the trace JSON next to the test. That file is the framework's first proof.
