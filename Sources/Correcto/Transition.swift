/// One applied step: what the machine was, what arrived, what it became,
/// and what it asked for. The unit of both runtime history and explorer traces.
public struct Transition<M: Model>: Hashable, Codable, Sendable {
    public let before: M.State
    public let event: M.Event
    public let after: M.State
    public let effects: [M.Effect]

    public init(before: M.State, event: M.Event, after: M.State, effects: [M.Effect]) {
        self.before = before
        self.event = event
        self.after = after
        self.effects = effects
    }

    /// True when the event was a no-op: same state, nothing requested.
    public var isNoOp: Bool { before == after && effects.isEmpty }
}
