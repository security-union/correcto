import Correcto

/// Armed timeouts. Any armed timer may fire at any moment; firing removes it.
///
/// Generations model the common "was this timeout meant for the state I am
/// in now" question. A model that re-arms without cancelling leaves the old
/// generation armed, and the explorer will fire it.
public struct Timers<ID: Hashable & Codable & Sendable>: Hashable, Codable, Sendable {
    public struct Armed: Hashable, Codable, Sendable {
        public let owner: MachineID
        public let id: ID
        public let generation: Int

        public init(owner: MachineID, id: ID, generation: Int) {
            self.owner = owner
            self.id = id
            self.generation = generation
        }
    }

    public private(set) var armed: [Armed] = []

    public init() {}

    public mutating func arm(_ id: ID, generation: Int, owner: MachineID) {
        armed.append(Armed(owner: owner, id: id, generation: generation))
    }

    /// Cancel every generation of `id` owned by `owner`.
    public mutating func cancel(_ id: ID, owner: MachineID) {
        armed.removeAll { $0.owner == owner && $0.id == id }
    }

    public mutating func cancelAll(owner: MachineID) {
        armed.removeAll { $0.owner == owner }
    }

    public func armed(for owner: MachineID) -> [Armed] {
        armed.filter { $0.owner == owner }
    }

    public var isEmpty: Bool { armed.isEmpty }

    /// One choice per armed timer: it fires and is removed.
    public func choices<M: Model, Env>(
        in env: Env,
        at path: WritableKeyPath<Env, Timers>,
        event: (Armed) -> M.Event
    ) -> [Choice<M, Env>] {
        armed.enumerated().map { index, timer in
            var next = env
            next[keyPath: path].armed.remove(at: index)
            return Choice(
                "fire \(timer.id)#\(timer.generation) on \(timer.owner)",
                deliver: event(timer), to: timer.owner, env: next)
        }
    }
}
