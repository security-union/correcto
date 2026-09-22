import Correcto
import Foundation

/// The only code in the example that "touches hardware". Here the pump is a
/// log line and the brew timer is a real `Task.sleep`, which is enough to see
/// the runtime, the handler and a UI work together for real.
///
/// Swap this for GPIO writes and a hardware timer and nothing else changes.
public actor SimulatedCoffeeHardware: EffectHandler {
    public private(set) var pumpOn = false
    private var brew: Task<Void, Never>?
    private let brewSeconds: Double
    private let log: @Sendable (String) -> Void

    public init(brewSeconds: Double = 3, log: @escaping @Sendable (String) -> Void = { print($0) }) {
        self.brewSeconds = brewSeconds
        self.log = log
    }

    public func perform(_ effect: CoffeeEffect, emit: @escaping @Sendable (CoffeeEvent) -> Void) async {
        switch effect {
        case let .pump(on):
            pumpOn = on
            log("  [hw] pump \(on ? "ON" : "off")")

        case let .armBrewTimer(generation):
            brew?.cancel()
            let seconds = brewSeconds
            brew = Task {
                try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
                guard !Task.isCancelled else { return }
                emit(.brewTimer(generation: generation))
            }
            log("  [hw] brew timer armed: \(seconds)s, generation \(generation)")

        case .cancelBrewTimer:
            brew?.cancel()
            brew = nil
            log("  [hw] brew timer cancelled")
        }
    }
}
