import Correcto
import CorrectoCheck

/// A remote asks a camera to take a picture and waits for an acknowledgement,
/// guarded by a generation-counted timeout. Two machines, one lossy link, one
/// piece of hardware that can fail.
///
/// `Handshake` is the fixed version. `BuggyHandshake` forgets to cancel the
/// timer on acknowledgement and ignores generations, which is the bug the
/// explorer should find.

public enum HandshakeState: Hashable, Codable, Sendable {
    case remoteIdle(shots: Int, generation: Int)
    case remoteWaiting(shots: Int, generation: Int)
    case remoteFailed(shots: Int, generation: Int)
    case cameraIdle
    case cameraCapturing
}

public enum Wire: Hashable, Codable, Sendable {
    case takePic
    case ack
    case nack
}

public enum HandshakeEvent: Hashable, Codable, Sendable {
    case userTapShutter
    case wire(Wire)
    case timeout(generation: Int)
    case captureFinished(ok: Bool)
}

public enum HandshakeEffect: Hashable, Codable, Sendable {
    case send(Wire)
    case armTimeout(generation: Int)
    case cancelTimeout
    case capture
}

public enum CameraCommand: Hashable, Codable, Sendable {
    case capture
}

public enum Handshake: Model {
    public typealias State = HandshakeState
    public typealias Event = HandshakeEvent
    public typealias Effect = HandshakeEffect

    public static func step(_ state: State, _ event: Event) -> Step<State, Effect> {
        handshakeStep(state, event, fixed: true)
    }
}

public enum BuggyHandshake: Model {
    public typealias State = HandshakeState
    public typealias Event = HandshakeEvent
    public typealias Effect = HandshakeEffect

    public static func step(_ state: State, _ event: Event) -> Step<State, Effect> {
        handshakeStep(state, event, fixed: false)
    }
}

func handshakeStep(
    _ state: HandshakeState, _ event: HandshakeEvent, fixed: Bool
) -> Step<HandshakeState, HandshakeEffect> {
    switch (state, event) {
    // Remote
    case let (.remoteIdle(shots, generation), .userTapShutter),
         let (.remoteFailed(shots, generation), .userTapShutter):
        let next = generation + 1
        return Step(.remoteWaiting(shots: shots, generation: next),
                    [.send(.takePic), .armTimeout(generation: next)])

    case let (.remoteWaiting(shots, generation), .wire(.ack)):
        return Step(.remoteIdle(shots: shots + 1, generation: generation),
                    fixed ? [.cancelTimeout] : [])

    case let (.remoteWaiting(shots, generation), .wire(.nack)):
        return Step(.remoteIdle(shots: shots, generation: generation),
                    fixed ? [.cancelTimeout] : [])

    case let (.remoteWaiting(shots, generation), .timeout(fired)):
        if fixed, fired != generation { return .ignore(state) }
        return Step(.remoteFailed(shots: shots, generation: generation))

    case let (.remoteIdle(shots, generation), .timeout):
        if fixed { return .ignore(state) }
        return Step(.remoteFailed(shots: shots, generation: generation))

    // Camera
    case (.cameraIdle, .wire(.takePic)):
        return Step(.cameraCapturing, [.capture])

    case let (.cameraCapturing, .captureFinished(ok)):
        return Step(.cameraIdle, [.send(ok ? .ack : .nack)])

    default:
        return .ignore(state)
    }
}

// MARK: - Environment

public struct HandshakeEnv: Hashable, Codable, Sendable {
    public var channel: Channel<Wire>
    public var timers = Timers<String>()
    public var oracle = Oracle<CameraCommand>()
    /// Bounds exploration: how many more times the user may tap.
    public var tapsRemaining: Int

    public init(taps: Int, lossy: Bool = true) {
        channel = Channel(lossy: lossy)
        tapsRemaining = taps
    }
}

public let remote: MachineID = "remote"
public let camera: MachineID = "camera"

public func peer(of machine: MachineID) -> MachineID {
    machine == remote ? camera : remote
}

public func handshakeEnvironment<M: Model>() -> Environment<M, HandshakeEnv>
where M.State == HandshakeState, M.Event == HandshakeEvent, M.Effect == HandshakeEffect {
    Environment(
        absorb: { env, from, effects in
            for effect in effects {
                switch effect {
                case let .send(message):
                    env.channel.send(message, from: from, to: peer(of: from))
                case let .armTimeout(generation):
                    env.timers.arm("shutter", generation: generation, owner: from)
                case .cancelTimeout:
                    env.timers.cancel("shutter", owner: from)
                case .capture:
                    env.oracle.request(.capture, from: from)
                }
            }
        },
        choices: { env, machines in
            var out: [Choice<M, HandshakeEnv>] = []
            if env.tapsRemaining > 0 {
                for id in machines.keys.sorted() {
                    switch machines[id] {
                    case .remoteIdle, .remoteFailed:
                        var next = env
                        next.tapsRemaining -= 1
                        out.append(Choice("tap shutter", deliver: .userTapShutter, to: id, env: next))
                    default:
                        break
                    }
                }
            }
            out += env.channel.choices(in: env, at: \.channel) { .wire($0.message) }
            out += env.timers.choices(in: env, at: \.timers) { .timeout(generation: $0.generation) }
            out += env.oracle.choices(
                in: env, at: \.oracle,
                outcomes: { _ in [true, false] },
                event: { _, ok in .captureFinished(ok: ok) })
            return out
        })
}

public func initialWorld<M: Model>(taps: Int, lossy: Bool = true) -> World<M, HandshakeEnv>
where M.State == HandshakeState {
    World(
        machines: [remote: .remoteIdle(shots: 0, generation: 0), camera: .cameraIdle],
        env: HandshakeEnv(taps: taps, lossy: lossy))
}

// MARK: - Invariants

public func handshakeInvariants<M: Model>() -> [WorldInvariant<M, HandshakeEnv>]
where M.State == HandshakeState {
    [
        WorldInvariant("a waiting remote has exactly one armed timer, for its generation") { world in
            world.sortedMachines.allSatisfy { id, state in
                guard case let .remoteWaiting(_, generation) = state else { return true }
                return world.env.timers.armed(for: id)
                    == [Timers.Armed(owner: id, id: "shutter", generation: generation)]
            }
        },
        WorldInvariant("a remote that is not waiting has no armed timer") { world in
            world.sortedMachines.allSatisfy { id, state in
                switch state {
                case .remoteIdle, .remoteFailed: return world.env.timers.armed(for: id).isEmpty
                default: return true
                }
            }
        },
        WorldInvariant("no remote is left waiting once the world is quiet", when: .quiescent) { world in
            world.sortedMachines.allSatisfy { _, state in
                if case .remoteWaiting = state { return false }
                return true
            }
        },
    ]
}

public func handshakeTransitionInvariants<M: Model>() -> [TransitionInvariant<M>]
where M.State == HandshakeState, M.Event == HandshakeEvent {
    [
        TransitionInvariant("a stale timeout is a no-op") { transition in
            guard case let .timeout(fired) = transition.event else { return true }
            switch transition.before {
            case let .remoteWaiting(_, generation) where fired == generation:
                return true
            case .remoteWaiting, .remoteIdle, .remoteFailed:
                return transition.isNoOp
            default:
                return true
            }
        },
    ]
}

extension Wire: CustomStringConvertible {
    public var description: String {
        switch self {
        case .takePic: return "takePic"
        case .ack: return "ack"
        case .nack: return "nack"
        }
    }
}
