/// Interprets a `Model` in production.
///
/// Events enter through `tell` into a FIFO inbox and are applied one at a
/// time. Each step's effects are handed to the `EffectHandler`, whose results
/// return as new events. The runtime owns the state; nothing else writes it.
///
/// `apply` and `handle` exist for tests and for staged adoption inside an
/// existing coordinator. In production, use `tell` and `start`.
public actor Runtime<M: Model> {
    public private(set) var state: M.State
    /// Every transition applied so far, when `recordHistory` was requested.
    public private(set) var history: [Transition<M>] = []

    private let handler: any EffectHandler<M.Effect, M.Event>
    private let invariants: [Invariant<M.State>]
    private let recordsHistory: Bool
    private var observers: [@Sendable (Transition<M>) -> Void]
    private var violationHandler: (@Sendable (InvariantViolation<M>) -> Void)?

    private nonisolated let inbox: AsyncStream<M.Event>
    private nonisolated let continuation: AsyncStream<M.Event>.Continuation
    private var pump: Task<Void, Never>?

    public init(
        _ model: M.Type = M.self,
        initial: M.State,
        handler: some EffectHandler<M.Effect, M.Event>,
        invariants: [Invariant<M.State>] = [],
        recordHistory: Bool = false,
        onTransition: (@Sendable (Transition<M>) -> Void)? = nil
    ) {
        var continuation: AsyncStream<M.Event>.Continuation!
        inbox = AsyncStream(bufferingPolicy: .unbounded) { continuation = $0 }
        self.continuation = continuation
        self.state = initial
        self.handler = handler
        self.invariants = invariants
        self.recordsHistory = recordHistory
        self.observers = onTransition.map { [$0] } ?? []
    }

    /// Watch every transition as it is applied. This is how a UI, a logger or a
    /// trace recorder follows the machine without ever touching its state.
    public func observe(_ observer: @escaping @Sendable (Transition<M>) -> Void) {
        observers.append(observer)
    }

    /// Enqueue an event. Safe from any thread; processed in arrival order.
    public nonisolated func tell(_ event: M.Event) {
        continuation.yield(event)
    }

    /// Begin draining the inbox. Idempotent.
    public func start() {
        guard pump == nil else { return }
        pump = Task { [weak self, inbox] in
            for await event in inbox {
                guard let self else { return }
                await self.handle(event)
            }
        }
    }

    public func stop() {
        pump?.cancel()
        pump = nil
    }

    /// Replace the default violation response (an assertion in debug builds).
    public func onViolation(_ handle: @escaping @Sendable (InvariantViolation<M>) -> Void) {
        violationHandler = handle
    }

    /// Step the model and update state. Effects are returned, not performed.
    @discardableResult
    public func apply(_ event: M.Event) -> Transition<M> {
        let step = M.step(state, event)
        let transition = Transition<M>(
            before: state, event: event, after: step.state, effects: step.effects)
        state = step.state
        if recordsHistory { history.append(transition) }
        for observer in observers { observer(transition) }
        for invariant in invariants where !invariant.holds(state) {
            report(InvariantViolation(invariant: invariant.name, transition: transition))
        }
        return transition
    }

    /// Step the model, then perform its effects through the handler.
    @discardableResult
    public func handle(_ event: M.Event) async -> Transition<M> {
        let transition = apply(event)
        let emit: @Sendable (M.Event) -> Void = { [continuation] in continuation.yield($0) }
        for effect in transition.effects {
            await handler.perform(effect, emit: emit)
        }
        return transition
    }

    private func report(_ violation: InvariantViolation<M>) {
        if let violationHandler {
            violationHandler(violation)
        } else {
            assertionFailure(violation.description)
        }
    }
}
