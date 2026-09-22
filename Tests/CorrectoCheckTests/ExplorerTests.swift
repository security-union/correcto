import Correcto
import CorrectoCheck
import CorrectoTesting
import XCTest

/// A request with a generation-counted timeout. Small enough to read in one
/// screen, big enough to exercise timers, a channel, an oracle, and every
/// invariant kind. Mirrors examples/handshake without depending on it.
enum Ping: Model {
    enum State: Hashable, Codable, Sendable {
        case idle(generation: Int)
        case waiting(generation: Int)
        case failed
        case server
    }
    enum Event: Hashable, Codable, Sendable {
        case send
        case reply(ok: Bool)
        case timeout(generation: Int)
        case request
        case served(ok: Bool)
    }
    enum Effect: Hashable, Codable, Sendable {
        case wire(String)
        case arm(generation: Int)
        case cancel
        case work
    }

    static func step(_ state: State, _ event: Event) -> Step<State, Effect> {
        switch (state, event) {
        case let (.idle(g), .send):
            return Step(.waiting(generation: g + 1), [.wire("request"), .arm(generation: g + 1)])
        case let (.waiting(g), .reply):
            return Step(.idle(generation: g), [.cancel])
        case let (.waiting(g), .timeout(fired)) where fired == g:
            return Step(.failed)
        case (.server, .request):
            return Step(.server, [.work])
        case let (.server, .served(ok)):
            return Step(.server, [.wire(ok ? "ok" : "fail")])
        default:
            return .ignore(state)
        }
    }
}

/// The same machine, forgetting to cancel and ignoring generations.
enum SloppyPing: Model {
    typealias State = Ping.State
    typealias Event = Ping.Event
    typealias Effect = Ping.Effect
    static func step(_ state: State, _ event: Event) -> Step<State, Effect> {
        switch (state, event) {
        case let (.waiting(g), .reply): return Step(.idle(generation: g))
        case (.idle, .timeout): return Step(.failed)
        default: return Ping.step(state, event)
        }
    }
}

struct PingEnv: Hashable, Codable, Sendable {
    var channel = Channel<String>(lossy: true)
    var timers = Timers<String>()
    var oracle = Oracle<String>()
    var sends: Int
}

let client: MachineID = "client"
let server: MachineID = "server"

func pingEnvironment<M: Model>() -> Environment<M, PingEnv>
where M.State == Ping.State, M.Event == Ping.Event, M.Effect == Ping.Effect {
    Environment(
        absorb: { env, from, effects in
            for effect in effects {
                switch effect {
                case let .wire(msg): env.channel.send(msg, from: from, to: from == client ? server : client)
                case let .arm(g): env.timers.arm("t", generation: g, owner: from)
                case .cancel: env.timers.cancel("t", owner: from)
                case .work: env.oracle.request("work", from: from)
                }
            }
        },
        choices: { env, machines in
            var out: [Choice<M, PingEnv>] = []
            if env.sends > 0, case .idle = machines[client] {
                var next = env
                next.sends -= 1
                out.append(Choice("send", deliver: .send, to: client, env: next))
            }
            out += env.channel.choices(in: env, at: \.channel) { item in
                item.message == "request" ? .request : .reply(ok: item.message == "ok")
            }
            out += env.timers.choices(in: env, at: \.timers) { .timeout(generation: $0.generation) }
            out += env.oracle.choices(
                in: env, at: \.oracle, outcomes: { _ in [true, false] }, event: { _, ok in .served(ok: ok) })
            return out
        })
}

func pingWorld<M: Model>(sends: Int) -> World<M, PingEnv> where M.State == Ping.State {
    World(machines: [client: .idle(generation: 0), server: .server], env: PingEnv(sends: sends))
}

func pingInvariants<M: Model>() -> [WorldInvariant<M, PingEnv>] where M.State == Ping.State {
    [
        WorldInvariant("waiting means exactly one armed timer for this generation") { world in
            guard case let .waiting(g) = world[client] else { return true }
            let expected = Timers.Armed(owner: client, id: "t", generation: g)
            return world.env.timers.armed(for: client) == [expected]
        },
        WorldInvariant("not waiting means no armed timer") { world in
            if case .waiting = world[client] { return true }
            return world.env.timers.armed(for: client).isEmpty
        },
        WorldInvariant("nobody is left waiting when the world is quiet", when: .quiescent) { world in
            if case .waiting = world[client] { return false }
            return true
        },
    ]
}

final class ExplorerTests: XCTestCase {
    func testCorrectModelHoldsEveryInvariant() {
        let checker = Explorer<Ping, PingEnv>(
            environment: pingEnvironment(), invariants: pingInvariants())
        let report = checker.explore(from: pingWorld(sends: 2))
        XCTAssertPasses(report)
        XCTAssertTrue(report.exhaustive)
        XCTAssertGreaterThan(report.worldsExplored, 10)
    }

    func testSloppyModelLeavesAStaleTimerAndTheTraceIsShortest() {
        let checker = Explorer<SloppyPing, PingEnv>(
            environment: pingEnvironment(), invariants: pingInvariants())
        let report = checker.explore(from: pingWorld(sends: 1))
        XCTAssertViolates(report, "not waiting means no armed timer")
        // send, deliver request, work succeeds, deliver reply: four moves to the bug.
        XCTAssertEqual(report.violation?.trace.steps.count, 4, "\(report)")
    }

    func testStaleTimeoutIsANoOpIsATransitionInvariant() {
        let stale = TransitionInvariant<SloppyPing>("a stale timeout is a no-op") { t in
            guard case let .timeout(fired) = t.event else { return true }
            if case let .waiting(g) = t.before, fired == g { return true }
            return t.isNoOp
        }
        let checker = Explorer<SloppyPing, PingEnv>(
            environment: pingEnvironment(), transitionInvariants: [stale])
        let report = checker.explore(from: pingWorld(sends: 1))
        XCTAssertViolates(report, "a stale timeout is a no-op")
    }

    func testTraceRoundTripsThroughJSONAndReplays() async throws {
        let checker = Explorer<SloppyPing, PingEnv>(
            environment: pingEnvironment(), invariants: pingInvariants())
        let report = checker.explore(from: pingWorld(sends: 1))
        let trace = try XCTUnwrap(report.violation?.trace)
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("ping-\(UUID().uuidString).json")
        try trace.write(to: url)
        XCTAssertEqual(try WorldTrace<SloppyPing, PingEnv>.read(from: url), trace)

        let runtime = Runtime(SloppyPing.self, initial: .idle(generation: 0), handler: NoEffects())
        let mismatch = await trace.replay(machine: client) { event in await runtime.apply(event).after }
        XCTAssertNil(mismatch, "\(String(describing: mismatch))")
    }
}
