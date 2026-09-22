import Correcto

/// One thing the environment may do next: deliver an event to a machine, or
/// change itself without telling anyone (drop a message, for instance).
public struct Choice<M: Model, Env> {
    public var label: String
    public var machine: MachineID?
    public var event: M.Event?
    public var env: Env

    /// Deliver `event` to `machine`, leaving the environment as `env`.
    public init(_ label: String, deliver event: M.Event, to machine: MachineID, env: Env) {
        self.label = label
        self.machine = machine
        self.event = event
        self.env = env
    }

    /// An environment-only move.
    public init(_ label: String, env: Env) {
        self.label = label
        self.machine = nil
        self.event = nil
        self.env = env
    }
}
