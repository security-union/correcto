import Correcto

/// Messages in flight between machines.
///
/// Reliable messages are delivered in order per sender/receiver pair.
/// Unreliable messages may be delivered in any order or dropped. With
/// `lossy`, reliable messages may be dropped too, modelling a link that
/// dies mid-flight.
public struct Channel<Message: Hashable & Codable & Sendable>: Hashable, Codable, Sendable {
    public enum Mode: Hashable, Codable, Sendable {
        case reliable
        case unreliable
    }

    public struct InFlight: Hashable, Codable, Sendable {
        public let from: MachineID
        public let to: MachineID
        public let message: Message
        public let mode: Mode
    }

    public private(set) var inFlight: [InFlight] = []
    public private(set) var dropped: Int = 0
    public let lossy: Bool

    public init(lossy: Bool = false) {
        self.lossy = lossy
    }

    public mutating func send(
        _ message: Message, from: MachineID, to: MachineID, mode: Mode = .reliable
    ) {
        inFlight.append(InFlight(from: from, to: to, message: message, mode: mode))
    }

    public var isEmpty: Bool { inFlight.isEmpty }

    /// Every delivery and drop the channel permits right now.
    public func choices<M: Model, Env>(
        in env: Env,
        at path: WritableKeyPath<Env, Channel>,
        event: (InFlight) -> M.Event
    ) -> [Choice<M, Env>] {
        var out: [Choice<M, Env>] = []
        for (index, item) in inFlight.enumerated() {
            let deliverable: Bool
            switch item.mode {
            case .unreliable:
                deliverable = true
            case .reliable:
                deliverable = !inFlight[..<index].contains {
                    $0.mode == .reliable && $0.from == item.from && $0.to == item.to
                }
            }
            if deliverable {
                var next = env
                next[keyPath: path].inFlight.remove(at: index)
                out.append(Choice(
                    "deliver \(item.message) \(item.from)→\(item.to)",
                    deliver: event(item), to: item.to, env: next))
            }
            if item.mode == .unreliable || lossy {
                var next = env
                next[keyPath: path].inFlight.remove(at: index)
                next[keyPath: path].dropped += 1
                out.append(Choice("drop \(item.message) \(item.from)→\(item.to)", env: next))
            }
        }
        return out
    }
}
