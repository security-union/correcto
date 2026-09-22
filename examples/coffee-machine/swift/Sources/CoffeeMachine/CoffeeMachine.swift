import Correcto
import CorrectoCheck

/// A coffee machine with a lid, a water tank, a pump, and a brew timer.
///
/// One rule matters: the pump must never run while the lid is open. It is
/// easy to write, easy to test for the obvious case, and easy to break in the
/// interleaving nobody tests: the lid opens while a brew is in progress.
///
/// `CoffeeMachine` handles that. `BuggyCoffeeMachine` forgets, which is the
/// bug the checker finds in two moves.

public struct CoffeeState: Hashable, Codable, Sendable {
    public enum Phase: Hashable, Codable, Sendable {
        case idle
        case brewing(generation: Int)
    }
    public enum Lid: Hashable, Codable, Sendable {
        case open
        case closed
    }

    public var phase: Phase = .idle
    public var lid: Lid = .closed
    /// Cups of water left in the tank.
    public var water: Int
    /// What the controller last told the pump to do.
    public var pumpOn = false
    /// Highest brew generation used so far.
    public var generation = 0

    public init(water: Int) {
        self.water = water
    }
}

public enum CoffeeEvent: Hashable, Codable, Sendable {
    case pressBrew
    case lidOpened
    case lidClosed
    case refilled
    case brewTimer(generation: Int)
}

public enum CoffeeEffect: Hashable, Codable, Sendable {
    case pump(on: Bool)
    case armBrewTimer(generation: Int)
    case cancelBrewTimer
}

public enum CoffeeMachine: Model {
    public typealias State = CoffeeState
    public typealias Event = CoffeeEvent
    public typealias Effect = CoffeeEffect

    public static func step(_ state: State, _ event: Event) -> Step<State, Effect> {
        coffeeStep(state, event, fixed: true)
    }
}

public enum BuggyCoffeeMachine: Model {
    public typealias State = CoffeeState
    public typealias Event = CoffeeEvent
    public typealias Effect = CoffeeEffect

    public static func step(_ state: State, _ event: Event) -> Step<State, Effect> {
        coffeeStep(state, event, fixed: false)
    }
}

func coffeeStep(
    _ state: CoffeeState, _ event: CoffeeEvent, fixed: Bool
) -> Step<CoffeeState, CoffeeEffect> {
    var next = state
    switch (state.phase, event) {
    case (.idle, .pressBrew):
        guard state.lid == .closed, state.water > 0 else { return .ignore(state) }
        next.generation += 1
        next.phase = .brewing(generation: next.generation)
        next.pumpOn = true
        return Step(next, [.pump(on: true), .armBrewTimer(generation: next.generation)])

    case let (.brewing(generation), .brewTimer(fired)):
        guard fired == generation else { return .ignore(state) }
        next.phase = .idle
        next.pumpOn = false
        next.water -= 1
        return Step(next, [.pump(on: false)])

    case (.brewing, .lidOpened):
        return lidOpenedWhileBrewing(state, fixed: fixed)

    case (_, .lidOpened):
        next.lid = .open
        return Step(next)

    case (_, .lidClosed):
        next.lid = .closed
        return Step(next)

    case (.idle, .refilled):
        guard state.lid == .open else { return .ignore(state) }
        next.water = 2
        return Step(next)

    default:
        return .ignore(state)
    }
}

private func lidOpenedWhileBrewing(_ state: CoffeeState, fixed: Bool) -> Step<CoffeeState, CoffeeEffect> {
    var next = state
    next.lid = .open
    guard fixed else {
        // The buggy machine remembers the lid moved and forgets the pump.
        return Step(next)
    }
    // Abort the brew: pump off, timer gone, back to idle.
    next.phase = .idle
    next.pumpOn = false
    return Step(next, [.pump(on: false), .cancelBrewTimer])
}

// MARK: - Environment

/// Everything outside the controller: the person pressing buttons, the timer
/// chip, and budgets that keep the search finite.
public struct CoffeeEnv: Hashable, Codable, Sendable {
    public var timers = Timers<String>()
    public var pressesLeft: Int
    public var lidMovesLeft: Int
    public var refillsLeft: Int

    public init(presses: Int = 2, lidMoves: Int = 2, refills: Int = 1) {
        pressesLeft = presses
        lidMovesLeft = lidMoves
        refillsLeft = refills
    }
}

public let machine: MachineID = "machine"

public func coffeeEnvironment<M: Model>() -> Environment<M, CoffeeEnv>
where M.State == CoffeeState, M.Event == CoffeeEvent, M.Effect == CoffeeEffect {
    Environment(
        absorb: { env, owner, effects in
            for effect in effects {
                switch effect {
                case .pump:
                    break // an actuator; nothing comes back
                case let .armBrewTimer(generation):
                    env.timers.arm("brew", generation: generation, owner: owner)
                case .cancelBrewTimer:
                    env.timers.cancel("brew", owner: owner)
                }
            }
        },
        choices: { env, machines in
            var out: [Choice<M, CoffeeEnv>] = []
            for (id, state) in machines.sorted(by: { $0.key < $1.key }) {
                if env.pressesLeft > 0 {
                    var next = env
                    next.pressesLeft -= 1
                    out.append(Choice("press brew", deliver: .pressBrew, to: id, env: next))
                }
                if env.lidMovesLeft > 0 {
                    var next = env
                    next.lidMovesLeft -= 1
                    let move: CoffeeEvent = state.lid == .closed ? .lidOpened : .lidClosed
                    out.append(Choice("lid \(state.lid == .closed ? "opens" : "closes")",
                                      deliver: move, to: id, env: next))
                }
                if env.refillsLeft > 0 {
                    var next = env
                    next.refillsLeft -= 1
                    out.append(Choice("refill tank", deliver: .refilled, to: id, env: next))
                }
            }
            out += env.timers.choices(in: env, at: \.timers) { .brewTimer(generation: $0.generation) }
            return out
        })
}

public func coffeeWorld<M: Model>(water: Int = 1, env: CoffeeEnv = CoffeeEnv()) -> World<M, CoffeeEnv>
where M.State == CoffeeState {
    World(machines: [machine: CoffeeState(water: water)], env: env)
}

// MARK: - Properties

public func coffeeInvariants<M: Model>() -> [WorldInvariant<M, CoffeeEnv>]
where M.State == CoffeeState {
    [
        WorldInvariant("the pump never runs with the lid open") { world in
            world.machines.values.allSatisfy { !($0.pumpOn && $0.lid == .open) }
        },
        WorldInvariant("the pump never runs on an empty tank") { world in
            world.machines.values.allSatisfy { !($0.pumpOn && $0.water == 0) }
        },
        WorldInvariant("brewing means exactly one armed brew timer, for this generation") { world in
            world.sortedMachines.allSatisfy { id, state in
                guard case let .brewing(generation) = state.phase else {
                    return world.env.timers.armed(for: id).isEmpty
                }
                return world.env.timers.armed(for: id)
                    == [Timers.Armed(owner: id, id: "brew", generation: generation)]
            }
        },
        WorldInvariant("when nothing more can happen, the machine is not mid-brew",
                       when: .quiescent) { world in
            world.machines.values.allSatisfy { $0.phase == .idle }
        },
    ]
}

public func coffeeTransitionInvariants<M: Model>() -> [TransitionInvariant<M>]
where M.State == CoffeeState, M.Event == CoffeeEvent {
    [
        TransitionInvariant("a stale brew timer is a no-op") { transition in
            guard case let .brewTimer(fired) = transition.event else { return true }
            if case let .brewing(generation) = transition.before.phase, fired == generation {
                return true
            }
            return transition.isNoOp
        },
    ]
}

extension CoffeeState: CustomStringConvertible {
    public var description: String {
        let phase: String
        switch self.phase {
        case .idle: phase = "idle"
        case let .brewing(generation): phase = "brewing#\(generation)"
        }
        return "\(phase), lid \(lid), water \(water), pump \(pumpOn ? "ON" : "off")"
    }
}
