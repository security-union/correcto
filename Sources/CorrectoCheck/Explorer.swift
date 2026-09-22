import Correcto

/// Breadth-first exploration of every world reachable from an initial one.
///
/// Because the search is breadth-first, the first violation found has the
/// shortest possible trace. Bound the search with the environment (budgets on
/// user actions) and with `Options`; an unbounded model does not terminate.
public struct Explorer<M: Model, Env: Hashable & Codable & Sendable> {
    public struct Options {
        /// Stop expanding worlds deeper than this.
        public var maxDepth: Int
        /// Stop after this many distinct worlds.
        public var maxWorlds: Int

        public init(maxDepth: Int = 64, maxWorlds: Int = 500_000) {
            self.maxDepth = maxDepth
            self.maxWorlds = maxWorlds
        }
    }

    public var environment: Environment<M, Env>
    public var invariants: [WorldInvariant<M, Env>]
    public var transitionInvariants: [TransitionInvariant<M>]
    public var options: Options

    public init(
        environment: Environment<M, Env>,
        invariants: [WorldInvariant<M, Env>] = [],
        transitionInvariants: [TransitionInvariant<M>] = [],
        options: Options = Options()
    ) {
        self.environment = environment
        self.invariants = invariants
        self.transitionInvariants = transitionInvariants
        self.options = options
    }

    public func explore(from initial: World<M, Env>) -> Report<M, Env> {
        Search(explorer: self, initial: initial).run()
    }

    /// The mutable bookkeeping of one breadth-first search.
    private final class Search {
        let explorer: Explorer<M, Env>
        var parents: [World<M, Env>: (parent: World<M, Env>, step: WorldStep<M, Env>)] = [:]
        var depth: [World<M, Env>: Int]
        var queue: [World<M, Env>]
        var cursor = 0
        var maxDepthReached = 0
        var hitDepthLimit = false
        var hitWorldLimit = false

        init(explorer: Explorer<M, Env>, initial: World<M, Env>) {
            self.explorer = explorer
            depth = [initial: 0]
            queue = [initial]
        }

        func run() -> Report<M, Env> {
            search: while cursor < queue.count {
                let world = queue[cursor]
                cursor += 1
                let level = depth[world] ?? 0
                maxDepthReached = max(maxDepthReached, level)

                let choices = explorer.environment.choices(world.env, world.machines)
                if let broken = brokenInvariant(in: world, quiescent: choices.isEmpty) {
                    return report(violation: broken, at: world)
                }
                if level >= explorer.options.maxDepth {
                    hitDepthLimit = true
                    continue
                }
                for choice in choices {
                    if let failure = expand(world, level: level, choice: choice) { return failure }
                    if hitWorldLimit { break search }
                }
            }
            return report(violation: nil, at: nil)
        }

        private func brokenInvariant(in world: World<M, Env>, quiescent: Bool) -> String? {
            for invariant in explorer.invariants {
                switch invariant.when {
                case .always:
                    if !invariant.holds(world) { return invariant.name }
                case .quiescent:
                    if quiescent, !invariant.holds(world) { return invariant.name }
                }
            }
            return nil
        }

        /// Apply one choice. Returns a report only when a transition invariant fails.
        private func expand(
            _ world: World<M, Env>, level: Int, choice: Choice<M, Env>
        ) -> Report<M, Env>? {
            var next = world
            next.env = choice.env
            var effects: [M.Effect] = []
            if let machine = choice.machine, let event = choice.event {
                guard let before = world.machines[machine] else { return nil }
                let step = M.step(before, event)
                next.machines[machine] = step.state
                explorer.environment.absorb(&next.env, machine, step.effects)
                effects = step.effects
                let transition = Transition<M>(
                    before: before, event: event, after: step.state, effects: step.effects)
                if let broken = explorer.transitionInvariants.first(where: { !$0.holds(transition) }) {
                    let move = WorldStep<M, Env>(
                        label: choice.label, machine: machine, event: event,
                        effects: effects, world: next)
                    return report(violation: broken.name, at: world, extra: move)
                }
            }
            guard depth[next] == nil else { return nil }
            if depth.count >= explorer.options.maxWorlds {
                hitWorldLimit = true
                return nil
            }
            depth[next] = level + 1
            parents[next] = (world, WorldStep(
                label: choice.label, machine: choice.machine, event: choice.event,
                effects: effects, world: next))
            queue.append(next)
            return nil
        }

        private func trace(to world: World<M, Env>) -> WorldTrace<M, Env> {
            var steps: [WorldStep<M, Env>] = []
            var current = world
            while let (parent, step) = parents[current] {
                steps.append(step)
                current = parent
            }
            return WorldTrace(initial: current, steps: steps.reversed())
        }

        private func report(
            violation name: String?, at world: World<M, Env>?, extra: WorldStep<M, Env>? = nil
        ) -> Report<M, Env> {
            var violation: Violation<M, Env>?
            if let name, let world {
                var path = trace(to: world)
                if let extra {
                    path = WorldTrace(initial: path.initial, steps: path.steps + [extra])
                }
                violation = Violation(invariant: name, trace: path)
            }
            return Report(
                worldsExplored: depth.count, maxDepthReached: maxDepthReached,
                hitDepthLimit: hitDepthLimit, hitWorldLimit: hitWorldLimit,
                violation: violation)
        }
    }
}

public struct Violation<M: Model, Env: Hashable & Codable & Sendable> {
    public let invariant: String
    public let trace: WorldTrace<M, Env>
}

public struct Report<M: Model, Env: Hashable & Codable & Sendable>: CustomStringConvertible {
    public let worldsExplored: Int
    public let maxDepthReached: Int
    public let hitDepthLimit: Bool
    public let hitWorldLimit: Bool
    public let violation: Violation<M, Env>?

    public var passed: Bool { violation == nil }
    /// True when every reachable world was visited within the limits.
    public var exhaustive: Bool { !hitDepthLimit && !hitWorldLimit }

    public var description: String {
        var lines = ["worlds explored: \(worldsExplored), max depth: \(maxDepthReached)"]
        if hitDepthLimit { lines.append("stopped at depth limit") }
        if hitWorldLimit { lines.append("stopped at world limit") }
        if let violation {
            lines.append("VIOLATION: \(violation.invariant)")
            lines.append(violation.trace.description)
        } else {
            lines.append("all invariants hold")
        }
        return lines.joined(separator: "\n")
    }
}
