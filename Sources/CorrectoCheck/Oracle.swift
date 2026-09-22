import Correcto

/// Hardware and other external calls with declared outcomes.
///
/// A machine requests a command; the environment answers with any of the
/// outcomes the app declares possible for it. Declaring "this call can fail",
/// "this call can succeed but land on the wrong device", or "this call can
/// take long enough for a timeout to fire" is how known hardware quirks
/// become part of the checked model rather than folklore.
public struct Oracle<Command: Hashable & Codable & Sendable>: Hashable, Codable, Sendable {
    public struct Pending: Hashable, Codable, Sendable {
        public let owner: MachineID
        public let command: Command
    }

    public private(set) var pending: [Pending] = []

    public init() {}

    public mutating func request(_ command: Command, from owner: MachineID) {
        pending.append(Pending(owner: owner, command: command))
    }

    public var isEmpty: Bool { pending.isEmpty }

    /// One choice per pending command per declared outcome. Answering removes it.
    public func choices<M: Model, Env, Outcome>(
        in env: Env,
        at path: WritableKeyPath<Env, Oracle>,
        outcomes: (Command) -> [Outcome],
        event: (Pending, Outcome) -> M.Event
    ) -> [Choice<M, Env>] {
        var out: [Choice<M, Env>] = []
        for (index, item) in pending.enumerated() {
            for outcome in outcomes(item.command) {
                var next = env
                next[keyPath: path].pending.remove(at: index)
                out.append(Choice(
                    "\(item.command) → \(outcome) on \(item.owner)",
                    deliver: event(item, outcome), to: item.owner, env: next))
            }
        }
        return out
    }
}
