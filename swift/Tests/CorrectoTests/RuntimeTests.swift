import Correcto
import XCTest

enum Counter: Model {
    struct State: Hashable, Codable, Sendable {
        var count = 0
        var echoes = 0
    }
    enum Event: Hashable, Codable, Sendable {
        case increment
        case echoed(Int)
    }
    enum Effect: Hashable, Codable, Sendable {
        case echo(Int)
    }

    static func step(_ state: State, _ event: Event) -> Step<State, Effect> {
        var next = state
        switch event {
        case .increment:
            next.count += 1
            return Step(next, [.echo(next.count)])
        case .echoed:
            next.echoes += 1
            return Step(next)
        }
    }
}

struct EchoHandler: EffectHandler {
    func perform(_ effect: Counter.Effect, emit: @escaping @Sendable (Counter.Event) -> Void) async {
        if case let .echo(n) = effect { emit(.echoed(n)) }
    }
}

final class RuntimeTests: XCTestCase {
    func testEffectsRoundTripThroughTheInbox() async throws {
        let runtime = Runtime(Counter.self, initial: .init(), handler: EchoHandler(), recordHistory: true)
        await runtime.start()
        for _ in 0..<3 { runtime.tell(.increment) }

        for _ in 0..<200 {
            if await runtime.state.echoes == 3 { break }
            try await Task.sleep(nanoseconds: 5_000_000)
        }
        let state = await runtime.state
        XCTAssertEqual(state, .init(count: 3, echoes: 3))
        let history = await runtime.history
        XCTAssertEqual(history.count, 6)
        XCTAssertEqual(history.first?.effects, [.echo(1)])
        await runtime.stop()
    }

    func testApplyDoesNotPerformEffects() async {
        let runtime = Runtime(Counter.self, initial: .init(), handler: EchoHandler())
        let transition = await runtime.apply(.increment)
        XCTAssertEqual(transition.effects, [.echo(1)])
        let state = await runtime.state
        XCTAssertEqual(state, .init(count: 1, echoes: 0))
    }

    func testInvariantViolationIsReported() async {
        let runtime = Runtime(
            Counter.self, initial: .init(), handler: NoEffects(),
            invariants: [Invariant("count stays below 2") { $0.count < 2 }])
        let reported = Reported()
        await runtime.onViolation { violation in reported.record(violation.invariant) }
        await runtime.apply(.increment)
        await runtime.apply(.increment)
        XCTAssertEqual(reported.names, ["count stays below 2"])
    }
}

final class Reported: @unchecked Sendable {
    private let lock = NSLock()
    private var stored: [String] = []
    var names: [String] { lock.lock(); defer { lock.unlock() }; return stored }
    func record(_ name: String) { lock.lock(); stored.append(name); lock.unlock() }
}

final class ObserverTests: XCTestCase {
    func testObserversSeeEveryTransitionInOrder() async {
        let seen = Reported()
        let runtime = Runtime(
            Counter.self, initial: .init(), handler: NoEffects(),
            onTransition: { seen.record("\($0.event)") })
        await runtime.observe { seen.record("second:\($0.after.count)") }
        await runtime.apply(.increment)
        await runtime.apply(.echoed(1))
        XCTAssertEqual(seen.names, ["increment", "second:1", "echoed(1)", "second:1"])
    }
}
