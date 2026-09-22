#if canImport(SwiftUI)
import CoffeeMachine
import CorrectoUI
import SwiftUI

/// The coffee machine as a screen. It reads `store.state` and sends events.
/// That is the entire contract between a view and a model.
///
/// Buttons are disabled from the state as a courtesy to the person. The
/// model's guards are the truth; a stray `.pressBrew` with the lid open is
/// ignored by `step`, not by the view.
public struct CoffeeMachineView: View {
    @ObservedObject var store: Store<CoffeeMachine>

    public init(store: Store<CoffeeMachine>) {
        self.store = store
    }

    public var body: some View {
        let s = store.state
        VStack(spacing: 20) {
            Text(s.phase == .idle ? "Idle" : "Brewing")
                .font(.largeTitle)
            let lid = s.lid == .open ? "open" : "closed"
            let pump = s.pumpOn ? "ON" : "off"
            Text("lid \(lid)  ·  water \(s.water)  ·  pump \(pump)")
                .font(.body.monospaced())
            HStack(spacing: 12) {
                Button("Brew") { store.send(.pressBrew) }
                    .disabled(s.phase != .idle || s.lid == .open || s.water == 0)
                Button(s.lid == .closed ? "Open lid" : "Close lid") {
                    store.send(s.lid == .closed ? .lidOpened : .lidClosed)
                }
                Button("Refill") { store.send(.refilled) }
                    .disabled(s.phase != .idle || s.lid == .closed)
            }
        }
        .padding()
    }
}

/// Drop this in a `WindowGroup` and you have the app.
public struct CoffeeMachineDemo: View {
    @StateObject private var store = Store(
        CoffeeMachine.self, initial: CoffeeState(water: 2), handler: SimulatedCoffeeHardware())

    public init() {}

    public var body: some View {
        CoffeeMachineView(store: store)
    }
}
#endif
