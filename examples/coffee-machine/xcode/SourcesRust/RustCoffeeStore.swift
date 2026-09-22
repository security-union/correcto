import Combine
import CorrectoCoffee
import Foundation

/// The coffee machine's state as Correcto's generic surface reports it: JSON,
/// decoded here. `phase` is `"Idle"` or `{"Brewing":{"generation":n}}`.
struct RustCoffeeState: Decodable, Equatable {
    var brewing: Int?
    var lidOpen: Bool
    var water: Int
    var pumpOn: Bool

    enum Keys: String, CodingKey { case phase, lid, water, pumpOn = "pump_on" }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        if let idle = try? c.decode(String.self, forKey: .phase), idle == "Idle" {
            brewing = nil
        } else {
            brewing = try c.decode([String: [String: Int]].self, forKey: .phase)["Brewing"]?["generation"]
        }
        lidOpen = try c.decode(String.self, forKey: .lid) == "Open"
        water = try c.decode(Int.self, forKey: .water)
        pumpOn = try c.decode(Bool.self, forKey: .pumpOn)
    }

    static func decode(_ json: String) -> RustCoffeeState? {
        try? JSONDecoder().decode(RustCoffeeState.self, from: Data(json.utf8))
    }
}

enum CoffeeModel {
    static let fixed = "coffee-machine"
    static let buggy = "coffee-machine-buggy"
}

/// Events as the model expects them, as JSON.
enum CoffeeEventJSON {
    static let pressBrew = "\"PressBrew\""
    static let lidOpened = "\"LidOpened\""
    static let lidClosed = "\"LidClosed\""
    static let refilled = "\"Refilled\""
    static func brewTimer(generation: Int) -> String { "{\"BrewTimer\":{\"generation\":\(generation)}}" }
}

/// The Rust coffee machine, mirrored for SwiftUI, through Correcto's generic
/// `Machine` addressed by model name. Same shape as `CorrectoUI.Store`.
@MainActor
final class RustCoffeeStore: ObservableObject {
    @Published private(set) var state: RustCoffeeState
    @Published private(set) var log: [String] = []
    @Published private(set) var model: String

    private var machine: Machine
    private let hardware = SimulatedHardware()
    private let mirror = Mirror()

    init(model: String = CoffeeModel.fixed) {
        self.model = model
        // The models are compiled in; a failure here is a programming error.
        // swiftlint:disable:next force_try
        machine = try! Machine(
            model: model, paramsJson: "{\"water\": 2}", handler: hardware, observer: mirror)
        state = RustCoffeeState.decode(machine.stateJson())!
        hardware.machine = machine
        hardware.log = { [weak self] line in self?.log.append(line) }
        mirror.store = self
    }

    var description: String { machine.describe() }
    var availableModels: [String] { models() }

    func send(_ eventJSON: String) {
        try? machine.send(eventJson: eventJSON)
    }

    func switchModel(to model: String) {
        self.model = model
        log = []
        // swiftlint:disable:next force_try
        machine = try! Machine(
            model: model, paramsJson: "{\"water\": 2}", handler: hardware, observer: mirror)
        hardware.machine = machine
        state = RustCoffeeState.decode(machine.stateJson())!
    }

    func check(model: String) -> String {
        (try? checkText(model: model)) ?? "check failed"
    }

    fileprivate func apply(_ state: RustCoffeeState, line: String) {
        self.state = state
        log.append(line)
    }
}

/// Transitions arrive on whichever thread called `send`, including the timer's.
/// The main queue is FIFO, so the view sees them in order.
private final class Mirror: Observer, @unchecked Sendable {
    weak var store: RustCoffeeStore?

    func onTransition(eventJson: String, afterJson: String, effectsJson: String, ignored: Bool) {
        guard let after = RustCoffeeState.decode(afterJson) else { return }
        let line = "  \(name(ofEvent: eventJson))  \(ignored ? "ignored" : "→  \(describe(after))")"
        DispatchQueue.main.async { [store] in store?.apply(after, line: line) }
    }

    private func name(ofEvent json: String) -> String {
        guard json.hasPrefix("\"") else { return "brewTimer" }
        let bare = json.trimmingCharacters(in: CharacterSet(charactersIn: "\""))
        return bare.prefix(1).lowercased() + bare.dropFirst()
    }

    private func describe(_ s: RustCoffeeState) -> String {
        let phase = s.brewing.map { "brewing#\($0)" } ?? "idle"
        let lid = s.lidOpen ? "open" : "closed"
        return "\(phase), lid \(lid), water \(s.water), pump \(s.pumpOn ? "ON" : "off")"
    }
}

/// The host owns time. Arm on ArmBrewTimer, send BrewTimer when it fires.
private final class SimulatedHardware: EffectHandler, @unchecked Sendable {
    weak var machine: Machine?
    var log: (String) -> Void = { _ in }
    private var brew: DispatchWorkItem?
    private let brewSeconds: Double = 3

    func perform(effectJson: String) {
        let effect = (try? JSONSerialization.jsonObject(with: Data(effectJson.utf8))) ?? [:]
        if let name = effect as? String, name == "CancelBrewTimer" {
            brew?.cancel()
            brew = nil
            emit("  [hw] brew timer cancelled")
        } else if let pump = (effect as? [String: Any])?["Pump"] as? [String: Any],
                  let on = pump["on"] as? Bool {
            emit("  [hw] pump \(on ? "ON" : "off")")
        } else if let arm = (effect as? [String: Any])?["ArmBrewTimer"] as? [String: Any],
                  let generation = arm["generation"] as? Int {
            brew?.cancel()
            let item = DispatchWorkItem { [weak self] in
                try? self?.machine?.send(eventJson: CoffeeEventJSON.brewTimer(generation: generation))
            }
            brew = item
            DispatchQueue.global().asyncAfter(deadline: .now() + brewSeconds, execute: item)
            emit("  [hw] brew timer armed: \(brewSeconds)s, generation \(generation)")
        }
    }

    private func emit(_ line: String) {
        DispatchQueue.main.async { [log] in log(line) }
    }
}
