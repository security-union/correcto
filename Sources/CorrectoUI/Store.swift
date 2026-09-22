import Combine
import Correcto

/// The model's state, on the main thread, for views to read.
///
/// A `Store` owns a `Runtime`, mirrors every state it produces onto
/// `@Published var state`, and forwards `send` into the runtime's inbox. Views
/// render from `state` and call `send`. They never mutate anything. In the
/// language of the design doc: the view is a Moore output of `S`, and this is
/// the wire that carries `S` to it, in order, on the main thread.
@MainActor
public final class Store<M: Model>: ObservableObject {
    @Published public private(set) var state: M.State
    public let runtime: Runtime<M>
    private var mirror: Task<Void, Never>?

    public init(
        _ model: M.Type = M.self,
        initial: M.State,
        handler: some EffectHandler<M.Effect, M.Event>,
        invariants: [Invariant<M.State>] = []
    ) {
        var continuation: AsyncStream<M.State>.Continuation!
        let states = AsyncStream<M.State>(bufferingPolicy: .unbounded) { continuation = $0 }
        let feed = continuation!
        state = initial
        runtime = Runtime(
            model, initial: initial, handler: handler, invariants: invariants,
            onTransition: { feed.yield($0.after) })
        mirror = Task { [weak self] in
            for await next in states {
                guard let self else { return }
                self.state = next
            }
        }
        Task { [runtime] in await runtime.start() }
    }

    /// Send an event. Safe from any thread; applied in arrival order.
    public nonisolated func send(_ event: M.Event) {
        runtime.tell(event)
    }

    public func stop() async {
        mirror?.cancel()
        await runtime.stop()
    }
}
