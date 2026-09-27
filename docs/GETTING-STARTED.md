# Getting started

*Worked in Swift with the coffee machine. The shapes are identical in TypeScript
and Rust; `examples/microwave/react` is the same ten steps in TypeScript, with a live
page instead of a terminal.*

From an empty file to a checked model with a screen on it. The coffee machine in
`examples/coffee-machine/swift` is the finished version of every step below, so when a step
says "look at", that's where.

## 0. What you need

Xcode 16 or newer. The package builds for iOS 15, macOS 12, watchOS 8 and Mac
Catalyst. `swift build` and `swift test` work from the command line on a Mac.

## 1. Add the package

In `Package.swift`:

```swift
dependencies: [
    .package(path: "../correcto"),   // or .package(url: "https://github.com/.../correcto", branch: "main")
],
targets: [
    .target(name: "MyApp", dependencies: [
        .product(name: "Correcto", package: "correcto"),
        .product(name: "CorrectoUI", package: "correcto"),      // if you render with SwiftUI
    ]),
    .testTarget(name: "MyAppTests", dependencies: [
        "MyApp",
        .product(name: "CorrectoCheck", package: "correcto"),
        .product(name: "CorrectoTesting", package: "correcto"),
    ]),
]
```

In Xcode: File → Add Package Dependencies → Add Local, pick the `correcto` folder,
link `Correcto` and `CorrectoUI` to the app target, `CorrectoCheck` and
`CorrectoTesting` to the test target.

## 2. Write the state

One struct or enum. Plain data: `Hashable`, `Codable`, `Sendable`, no closures, no
object references. Everything the logic reads goes in here. If `step` needs to know
it, it's in the state; if it isn't in the state, the checker can't see it.

What belongs: the phase you're in, what you last told each piece of hardware, a
generation counter for anything that can arrive late, what you know about the peer.
What doesn't: the view, the socket, the timer object, anything with a lifetime.

```swift
struct CoffeeState: Hashable, Codable, Sendable {
    enum Phase: Hashable, Codable, Sendable { case idle, brewing(generation: Int) }
    enum Lid: Hashable, Codable, Sendable { case open, closed }

    var phase = Phase.idle
    var lid = Lid.closed
    var water: Int
    var pumpOn = false
    var generation = 0
}
```

Look at `examples/coffee-machine/swift/Sources/CoffeeMachine/CoffeeMachine.swift`.

## 3. Write the events and the effects

Events: everything that can arrive. User actions, wire messages, timer fires,
hardware results. Effects: everything you ask for. Both are enums, both plain data.

```swift
enum CoffeeEvent: Hashable, Codable, Sendable {
    case pressBrew, lidOpened, lidClosed, refilled
    case brewTimer(generation: Int)
}

enum CoffeeEffect: Hashable, Codable, Sendable {
    case pump(on: Bool)
    case armBrewTimer(generation: Int)
    case cancelBrewTimer
}
```

If a hardware call can come back with a result, the result is an event. If a timer
can fire, the fire is an event, and it carries the generation it was armed with.

## 4. Write the rules

Do this before `step` if you can. If you can't state what must never be true, you
don't know what correct means yet.

```swift
import CorrectoCheck

let rules: [WorldInvariant<CoffeeMachine, CoffeeEnv>] = [
    WorldInvariant("the pump never runs with the lid open") { world in
        world.machines.values.allSatisfy { !($0.pumpOn && $0.lid == .open) }
    },
    WorldInvariant("when nothing more can happen, we aren't mid-brew", when: .quiescent) { world in
        world.machines.values.allSatisfy { $0.phase == .idle }
    },
]

let stepRules: [TransitionInvariant<CoffeeMachine>] = [
    TransitionInvariant("a stale brew timer is a no-op") { t in
        guard case let .brewTimer(fired) = t.event else { return true }
        if case let .brewing(g) = t.before.phase, fired == g { return true }
        return t.isNoOp
    },
]
```

Three kinds. `.always`: true in every reachable state. `.quiescent`: true whenever
nothing is pending, which is how you say "not stuck". `TransitionInvariant`: true of
every single step.

## 5. Write `step`

One pure function. Total: every state handles every event, and `.ignore(state)` is
how you say "not for me". No side effects; return them.

```swift
import Correcto

enum CoffeeMachine: Model {
    typealias State = CoffeeState
    typealias Event = CoffeeEvent
    typealias Effect = CoffeeEffect

    static func step(_ state: State, _ event: Event) -> Step<State, Effect> {
        var next = state
        switch (state.phase, event) {
        case (.idle, .pressBrew):
            guard state.lid == .closed, state.water > 0 else { return .ignore(state) }
            next.generation += 1
            next.phase = .brewing(generation: next.generation)
            next.pumpOn = true
            return Step(next, [.pump(on: true), .armBrewTimer(generation: next.generation)])
        // ...
        default:
            return .ignore(state)
        }
    }
}
```

Two habits that pay for themselves. Match on `(phase, event)` tuples so the compiler
sees the whole table. Carry a generation on anything that can arrive late, and check
it, so a timer from a previous attempt can't act on this one.

## 6. Describe the environment

Everything you don't control, as a value. Compose it from `Timers`, `Channel` and
`Oracle`, add budgets so the search is finite, then say how effects go in
(`absorb`) and what can happen next (`choices`).

```swift
struct CoffeeEnv: Hashable, Codable, Sendable {
    var timers = Timers<String>()
    var pressesLeft = 2
    var lidMovesLeft = 2
}

let environment = Environment<CoffeeMachine, CoffeeEnv>(
    absorb: { env, owner, effects in
        for effect in effects {
            switch effect {
            case .pump: break
            case let .armBrewTimer(g): env.timers.arm("brew", generation: g, owner: owner)
            case .cancelBrewTimer: env.timers.cancel("brew", owner: owner)
            }
        }
    },
    choices: { env, machines in
        var out: [Choice<CoffeeMachine, CoffeeEnv>] = []
        for (id, state) in machines.sorted(by: { $0.key < $1.key }) {
            if env.pressesLeft > 0 {
                var next = env; next.pressesLeft -= 1
                out.append(Choice("press brew", deliver: .pressBrew, to: id, env: next))
            }
            if env.lidMovesLeft > 0 {
                var next = env; next.lidMovesLeft -= 1
                let move: CoffeeEvent = state.lid == .closed ? .lidOpened : .lidClosed
                out.append(Choice("lid moves", deliver: move, to: id, env: next))
            }
        }
        out += env.timers.choices(in: env, at: \.timers) { .brewTimer(generation: $0.generation) }
        return out
    })
```

For a hardware call with several possible results, use `Oracle` and declare them:

```swift
out += env.oracle.choices(in: env, at: \.oracle,
    outcomes: { _ in [.ok, .jammed] },
    event: { _, outcome in .pumpResult(outcome) })
```

For messages between machines, `Channel`. See `examples/handshake` for both.

## 7. Check it

In a test:

```swift
import CorrectoCheck
import CorrectoTesting
import XCTest

final class CoffeeMachineChecks: XCTestCase {
    func testRulesHold() {
        let checker = Explorer<CoffeeMachine, CoffeeEnv>(
            environment: environment, invariants: rules, transitionInvariants: stepRules)
        let world = World<CoffeeMachine, CoffeeEnv>(
            machines: ["machine": CoffeeState(water: 1)], env: CoffeeEnv())
        let report = checker.explore(from: world)
        XCTAssertPasses(report)          // prints the shortest counterexample on failure
        XCTAssertTrue(report.exhaustive) // every reachable world was visited
    }
}
```

When it fails, read the trace top to bottom. Each line is one event, the state after
it, and the effects it asked for. Fix `step` or fix the rule. If you want the trace
on disk, `report.violation?.trace.write(to:)`.

## 8. Write the handler

Now, and only now, touch hardware. One type, one method, results come back as events.

```swift
actor CoffeeHardware: EffectHandler {
    func perform(_ effect: CoffeeEffect, emit: @escaping @Sendable (CoffeeEvent) -> Void) async {
        switch effect {
        case let .pump(on): pumpPin.write(on)
        case let .armBrewTimer(g): brewTimer.after(30) { emit(.brewTimer(generation: g)) }
        case .cancelBrewTimer: brewTimer.cancel()
        }
    }
}
```

Look at `examples/coffee-machine/swift/Sources/CoffeeMachine/SimulatedCoffeeHardware.swift` for a working
one with a real timer.

## 9. Put it on screen

SwiftUI: a `Store` mirrors the state to the main thread. The view reads `state` and
calls `send`. That's the whole contract.

```swift
import CorrectoUI
import SwiftUI

struct CoffeeScreen: View {
    @StateObject var store = Store(CoffeeMachine.self, initial: CoffeeState(water: 2), handler: CoffeeHardware())

    var body: some View {
        VStack {
            Text(store.state.phase == .idle ? "Idle" : "Brewing")
            Button("Brew") { store.send(.pressBrew) }
                .disabled(store.state.lid == .open || store.state.water == 0)
        }
    }
}
```

Anything else (UIKit, a terminal, a log): make a `Runtime` and give it an
`onTransition` observer.

```swift
let machine = Runtime(CoffeeMachine.self, initial: CoffeeState(water: 2), handler: CoffeeHardware(),
                      onTransition: { print($0.event, "→", $0.after) })
await machine.start()
machine.tell(.pressBrew)
```

Look at `examples/coffee-machine/swift/Sources/CoffeeMachineUI/CoffeeMachineView.swift`
and `examples/coffee-machine/swift/Sources/CoffeeApp/main.swift`.

## 10. Run it

```bash
make coffee             # the terminal version; b, l, r, q
```

For the SwiftUI version, make an app in Xcode, add the package, and put
`CoffeeMachineDemo()` in the `WindowGroup`.

## Checklist before you call it done

- Every variable `step` reads is in the state. No flags outside it.
- `step` is total. Every `(state, event)` pair returns something.
- Every hardware call has its possible outcomes declared in the oracle.
- Every timer carries a generation and `step` checks it.
- Budgets in the environment. `report.exhaustive` is true.
- The rules are written down. At least one `.always`, one `.quiescent`.
- The handler is the only code that touches the world, and it never writes state.

## If you need more than Swift

Write the model once in Rust with the same shapes (`rust/correcto-core`), expose a
handle through UniFFI for Swift and Python and through wasm-bindgen for the browser,
and keep the UIs and the hardware handlers native. `docs/RUST-CORE.md` walks through
it with the same coffee machine; `examples/coffee-machine/{python,react}` and the
`CoffeeMachineRust-*` schemes in `examples/coffee-machine/xcode` are the finished versions.
