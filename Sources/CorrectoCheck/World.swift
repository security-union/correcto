import Correcto

/// A snapshot of every machine plus the environment between them.
///
/// `Env` is the app's own environment state: typically a struct holding a
/// `Channel`, `Timers`, an `Oracle`, and any budget counters that bound
/// exploration. It must be plain data for the same reason model types are.
public struct World<M: Model, Env: Hashable & Codable & Sendable>: Hashable, Codable, Sendable {
    public var machines: [MachineID: M.State]
    public var env: Env

    public init(machines: [MachineID: M.State], env: Env) {
        self.machines = machines
        self.env = env
    }

    public subscript(_ id: MachineID) -> M.State? { machines[id] }

    /// Machine IDs in a stable order.
    public var machineIDs: [MachineID] { machines.keys.sorted() }

    /// Machines and states in a stable order.
    public var sortedMachines: [(id: MachineID, state: M.State)] {
        machineIDs.map { ($0, machines[$0]!) }
    }
}
