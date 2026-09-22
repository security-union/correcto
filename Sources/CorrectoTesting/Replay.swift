import CorrectoCheck
import Correcto
import Foundation

/// The real implementation diverged from the model at `step`.
public struct ReplayMismatch<M: Model>: Error, CustomStringConvertible {
    public let step: Int
    public let event: M.Event
    public let expected: M.State
    public let actual: M.State

    public var description: String {
        "step \(step): after \(event) expected \(expected), got \(actual)"
    }
}

extension WorldTrace {
    /// Drive the events this trace delivered to `machine` into a real
    /// implementation and check its state after each one.
    ///
    /// `apply` pushes one event into the subject and returns the state it
    /// then reports. For a `Runtime` that is `apply(_:)`; for a legacy
    /// coordinator it is "tell, drain, read state and map it to the model's".
    /// This is the conformance bridge during staged adoption.
    public func replay(
        machine: MachineID,
        apply: (M.Event) async -> M.State
    ) async -> ReplayMismatch<M>? {
        for (index, step) in steps.enumerated() where step.machine == machine {
            guard let event = step.event, let expected = step.world[machine] else { continue }
            let actual = await apply(event)
            if actual != expected {
                return ReplayMismatch(step: index + 1, event: event, expected: expected, actual: actual)
            }
        }
        return nil
    }

    /// Save the trace as JSON so a counterexample survives the test run.
    public func write(to url: URL) throws {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        try encoder.encode(self).write(to: url)
    }

    public static func read(from url: URL) throws -> WorldTrace<M, Env> {
        try JSONDecoder().decode(WorldTrace<M, Env>.self, from: Data(contentsOf: url))
    }
}
