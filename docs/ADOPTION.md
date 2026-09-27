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

Production code cannot be converted in one shot, so step 3 below is not the first thing
you do. Run the model in shadow mode first and let real usage tell you where it is wrong
before anything depends on it. See `docs/SHADOW-MODE.md`.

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

3. **Route the slice through `step`.** In the coordinator, for messages the
   model handles: map to `Event`, call `SessionModel.step`, write the state
   back, and execute effects through a `SessionEffects` handler that maps
   onto `ctrl`, `multipeerService`, `alertPresenter` and `scheduleTimeout`.
   Everything else stays on the legacy `switch`. The existing 330 tests are the
   safety net.

4. **Model-check the slice.** In `RemoteCamTests`, an `Env` struct with a
   `Channel<RemoteCmd>` (reliable for commands, unreliable for frames),
   `Timers<RemoteCamState>`, and an `Oracle<CameraCommand>` whose outcomes for
   `takePicture` include success, failure, and "no frame within timeout". Two
   machines: one seeded in `.camera`, one in `.monitor(.photo)`. First invariants:
   - every transient state has exactly one armed timer with its generation;
   - a `StateTimeout` with a stale generation is a no-op;
   - a peer disconnect from any state lands in `.reconnecting` or `.scanning`;
   - quiescent: neither side is left in a transient state.

5. **Conformance.** Take a trace from the explorer and replay the monitor's
   events through a real coordinator with `FakeCameraControlling` and the
   loopback transport, using `WorldTrace.replay` with an `apply` that tells,
   drains, and reads `currentState()`. Then run the same traces through the
   Mac hardware integration tests.

6. **Next slices.** Video start/stop, then reconnect, then multicam (up to four
   peers; most recent stabilization scars). Stop when the legacy switch is
   empty and the coordinator is only an interpreter.

## What to watch

- Budgets. Bound user actions and reconnect attempts in `Env` or the search
  does not end. Start with one tap, one disconnect.
- Keep `Effect` free of closures and objects. If a handler needs an object, it
  looks it up by an ID carried in the effect.
- The first time the explorer finds a reachable state the tests missed, save
  the trace JSON next to the test. That file is the framework's first proof.
