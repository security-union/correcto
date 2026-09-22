# Handshake

Two machines. A remote asks a camera to take a picture and waits for an
acknowledgement, guarded by a timeout. The link can drop packets. The camera's
capture can fail.

This is the smallest example that has all three environment pieces in it: a
`Channel` (lossy), `Timers` (with generations), and an `Oracle` (capture succeeds
or fails). It's also the shape of every request/response you'll ever write between
a phone and a device.

## The machines

One `δ`, two starting states. The remote starts in `remoteIdle`, the camera in
`cameraIdle`. Both run the same `step` and only match on their own family of states.

```
remote:  idle --tap--> waiting(g) --ack/nack--> idle
                           |
                        timeout(g) --> failed --tap--> waiting(g+1)

camera:  idle --takePic--> capturing --captureFinished(ok)--> idle, send ack/nack
```

## The rules

- A waiting remote has exactly one armed timer, for its current generation.
- A remote that isn't waiting has no armed timer.
- A stale timeout (wrong generation, or no request outstanding) is a no-op.
- When nothing more can happen, no remote is left waiting.

In the README's notation: two state invariants, one transition invariant, one
terminal invariant.

## The bug

`BuggyHandshake` does two things a tired engineer does. On `ack` it goes idle
without cancelling the timer. On a timeout it doesn't check the generation. Each
alone is harmless-looking. Together:

```
$ swift test --filter testBuggyHandshakeLeavesAStaleTimerArmed
worlds explored: 14, max depth: 4
VIOLATION: a remote that is not waiting has no armed timer
initial:
  camera: cameraIdle
  remote: remoteIdle(shots: 0, generation: 0)
1. tap shutter
     [remote] userTapShutter → remoteWaiting(shots: 0, generation: 1)
     effects: send(takePic), armTimeout(generation: 1)
2. deliver takePic remote→camera
     [camera] wire(takePic) → cameraCapturing
     effects: capture
3. capture → true on camera
     [camera] captureFinished(ok: true) → cameraIdle
     effects: send(ack)
4. deliver ack camera→remote
     [remote] wire(ack) → remoteIdle(shots: 1, generation: 1)
```

Everything went right. The photo was taken, the ack arrived, the remote is idle with
one shot. And there's a timer still armed. Drop the timer rules and let the checker
run one step further: the timer fires into an idle remote and it goes to `failed`.
The user sees "capture failed" after a successful capture. That's the bug report you
can't reproduce, and here it's four moves long.

`Handshake` cancels on ack and checks generations. Fourteen worlds, all rules hold,
search is exhaustive.

## Conformance

`HandshakeTests.testRuntimeConformsToTheModelAlongATrace` takes the buggy witness
above, pushes the remote's events through a `Runtime`, and checks the state after
each one matches the trace. Trivially true here; the same call against a
hand-written coordinator is how you find out where the old code disagrees with the
model.
