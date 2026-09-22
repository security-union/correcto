/// A property every reachable state of one machine must satisfy.
public struct Invariant<State>: Sendable {
    public let name: String
    public let holds: @Sendable (State) -> Bool

    public init(_ name: String, _ holds: @escaping @Sendable (State) -> Bool) {
        self.name = name
        self.holds = holds
    }
}

/// Raised by a `Runtime` when a step lands in a state that breaks an invariant.
public struct InvariantViolation<M: Model>: Sendable, CustomStringConvertible {
    public let invariant: String
    public let transition: Transition<M>

    public init(invariant: String, transition: Transition<M>) {
        self.invariant = invariant
        self.transition = transition
    }

    public var description: String {
        "Invariant '\(invariant)' violated by \(transition.event): "
            + "\(transition.before) → \(transition.after)"
    }
}
