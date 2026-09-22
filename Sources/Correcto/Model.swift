/// A model is a pure transition function over plain data.
///
/// `State`, `Event` and `Effect` must be value types with no closures or
/// object references. That single rule is what makes a model explorable
/// (worlds can be hashed and compared), serializable (counterexamples can be
/// written to disk and replayed), and portable (a later Rust core is a
/// mechanical translation).
///
/// `step` must not perform side effects. It describes them as `Effect`
/// values; a `Runtime` executes them and feeds their results back as events.
#if compiler(>=6.2)
/// Conformances to `Model` must be nonisolated: `step` is called from the
/// runtime actor, the checker, and the main thread alike.
public typealias ModelRequirement = SendableMetatype
#else
public typealias ModelRequirement = Any
#endif

public protocol Model: ModelRequirement {
    associatedtype State: Hashable & Codable & Sendable
    associatedtype Event: Hashable & Codable & Sendable
    associatedtype Effect: Hashable & Codable & Sendable

    static func step(_ state: State, _ event: Event) -> Step<State, Effect>
}

/// The result of one step: the next state and the effects to perform.
public struct Step<State, Effect> {
    public var state: State
    public var effects: [Effect]

    public init(_ state: State, _ effects: [Effect] = []) {
        self.state = state
        self.effects = effects
    }

    /// The event is ignored in this state: no change, no effects.
    public static func ignore(_ state: State) -> Step<State, Effect> {
        Step(state, [])
    }
}
