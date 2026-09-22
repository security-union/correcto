import Correcto
import CorrectoUI
import XCTest

enum Toggle: Model {
    struct State: Hashable, Codable, Sendable { var on = false; var flips = 0 }
    enum Event: Hashable, Codable, Sendable { case flip, confirmed }
    enum Effect: Hashable, Codable, Sendable { case notify }
    static func step(_ state: State, _ event: Event) -> Step<State, Effect> {
        var next = state
        switch event {
        case .flip: next.on.toggle(); return Step(next, [.notify])
        case .confirmed: next.flips += 1; return Step(next)
        }
    }
}

struct Ack: EffectHandler {
    func perform(_ effect: Toggle.Effect, emit: @escaping @Sendable (Toggle.Event) -> Void) async {
        emit(.confirmed)
    }
}

@MainActor
final class StoreTests: XCTestCase {
    func testStateMirrorsTheRuntimeInOrder() async throws {
        let store = Store(Toggle.self, initial: .init(), handler: Ack())
        store.send(.flip)
        store.send(.flip)
        for _ in 0..<200 where store.state.flips != 2 {
            try await Task.sleep(nanoseconds: 5_000_000)
        }
        XCTAssertEqual(store.state, .init(on: false, flips: 2))
        await store.stop()
    }
}
