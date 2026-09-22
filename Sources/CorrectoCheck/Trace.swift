import Correcto

/// One explored move: the environment's choice, the transition it caused, and
/// the world that resulted.
public struct WorldStep<M: Model, Env: Hashable & Codable & Sendable>: Hashable, Codable, Sendable {
    public let label: String
    public let machine: MachineID?
    public let event: M.Event?
    public let effects: [M.Effect]
    public let world: World<M, Env>
}

/// A path from an initial world. A violation's trace is the shortest such
/// path the explorer found, so it doubles as a minimal reproduction.
public struct WorldTrace<M: Model, Env: Hashable & Codable & Sendable>: Hashable, Codable, Sendable,
    CustomStringConvertible {
    public let initial: World<M, Env>
    public let steps: [WorldStep<M, Env>]

    public init(initial: World<M, Env>, steps: [WorldStep<M, Env>]) {
        self.initial = initial
        self.steps = steps
    }

    public var final: World<M, Env> { steps.last?.world ?? initial }

    /// The events delivered to one machine, in order. Feed these to the real
    /// implementation to check it follows the model.
    public func events(for machine: MachineID) -> [M.Event] {
        steps.compactMap { $0.machine == machine ? $0.event : nil }
    }

    public var description: String {
        var lines: [String] = ["initial:"]
        for (id, state) in initial.sortedMachines {
            lines.append("  \(id): \(state)")
        }
        var previous = initial
        for (number, step) in steps.enumerated() {
            lines.append("\(number + 1). \(step.label)")
            if let machine = step.machine, let event = step.event,
               let before = previous[machine], let after = step.world[machine] {
                let arrow = before == after ? "stays" : "→ \(after)"
                lines.append("     [\(machine)] \(event) \(arrow)")
                if !step.effects.isEmpty {
                    let effects = step.effects.map { "\($0)" }.joined(separator: ", ")
                    lines.append("     effects: \(effects)")
                }
            }
            previous = step.world
        }
        return lines.joined(separator: "\n")
    }
}
