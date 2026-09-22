/// Executes effects on behalf of a `Runtime`.
///
/// This is the only place in a Correcto app that touches hardware, network,
/// timers or UI. Results come back as events through `emit`; the handler
/// never mutates model state itself.
public protocol EffectHandler<Effect, Event>: Sendable {
    associatedtype Effect
    associatedtype Event

    func perform(_ effect: Effect, emit: @escaping @Sendable (Event) -> Void) async
}

/// A handler that does nothing. Useful for pure tests of a model's history.
public struct NoEffects<Effect, Event>: EffectHandler {
    public init() {}
    public func perform(_ effect: Effect, emit: @escaping @Sendable (Event) -> Void) async {}
}
