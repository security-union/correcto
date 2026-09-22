import Correcto

/// A property of the whole world: every machine plus the environment.
public struct WorldInvariant<M: Model, Env: Hashable & Codable & Sendable> {
    public enum When {
        /// Checked on every reachable world.
        case always
        /// Checked only when nothing more can happen: no messages in flight,
        /// no timers armed, no commands pending, no user actions left.
        /// Use it for "when the dust settles, both sides agree".
        case quiescent
    }

    public let name: String
    public let when: When
    public let holds: (World<M, Env>) -> Bool

    public init(_ name: String, when: When = .always, _ holds: @escaping (World<M, Env>) -> Bool) {
        self.name = name
        self.when = when
        self.holds = holds
    }
}

/// A property of a single step, such as "a stale timeout changes nothing".
public struct TransitionInvariant<M: Model> {
    public let name: String
    public let holds: (Transition<M>) -> Bool

    public init(_ name: String, _ holds: @escaping (Transition<M>) -> Bool) {
        self.name = name
        self.holds = holds
    }
}
