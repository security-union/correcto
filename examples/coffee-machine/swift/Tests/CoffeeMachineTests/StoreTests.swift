import CoffeeMachine
import Correcto
import CorrectoUI
import XCTest

@MainActor
final class StoreTests: XCTestCase {
    func testStateMirrorsTheRuntimeInOrder() async throws {
        let store = Store(CoffeeMachine.self, initial: CoffeeState(water: 1), handler: NoEffects())
        store.send(.pressBrew)
        store.send(.lidOpened)

        for _ in 0..<200 where store.state.lid != .open {
            try await Task.sleep(nanoseconds: 5_000_000)
        }
        XCTAssertEqual(store.state.lid, .open)
        XCTAssertEqual(store.state.phase, .idle, "lid opened mid-brew must abort")
        XCTAssertFalse(store.state.pumpOn)
        await store.stop()
    }

    func testSimulatedHardwareFiresTheBrewTimer() async throws {
        let store = Store(
            CoffeeMachine.self, initial: CoffeeState(water: 1),
            handler: SimulatedCoffeeHardware(brewSeconds: 0.05, log: { _ in }))
        store.send(.pressBrew)
        for _ in 0..<200 where store.state.water != 0 {
            try await Task.sleep(nanoseconds: 5_000_000)
        }
        XCTAssertEqual(store.state.water, 0, "the timer fired and the brew completed")
        XCTAssertEqual(store.state.phase, .idle)
        await store.stop()
    }
}
