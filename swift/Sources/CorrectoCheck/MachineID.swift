/// Names one machine in a world. Comparable so exploration is deterministic.
public struct MachineID: Hashable, Codable, Sendable, Comparable,
    CustomStringConvertible, ExpressibleByStringLiteral {
    public let name: String

    public init(_ name: String) { self.name = name }
    public init(stringLiteral value: String) { self.name = value }

    public static func < (lhs: MachineID, rhs: MachineID) -> Bool { lhs.name < rhs.name }
    public var description: String { name }
}
