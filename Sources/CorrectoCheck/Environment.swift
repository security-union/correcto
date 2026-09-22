import Correcto

/// How effects leave machines and how events reach them.
///
/// `absorb` records the effects a machine just emitted into the environment
/// (a message goes in flight, a timer is armed, a hardware command is
/// pending). `choices` enumerates every nondeterministic thing that could
/// happen next. The explorer tries all of them.
public struct Environment<M: Model, Env: Hashable & Codable & Sendable> {
    public var absorb: (_ env: inout Env, _ from: MachineID, _ effects: [M.Effect]) -> Void
    public var choices: (_ env: Env, _ machines: [MachineID: M.State]) -> [Choice<M, Env>]

    public init(
        absorb: @escaping (_ env: inout Env, _ from: MachineID, _ effects: [M.Effect]) -> Void,
        choices: @escaping (_ env: Env, _ machines: [MachineID: M.State]) -> [Choice<M, Env>]
    ) {
        self.absorb = absorb
        self.choices = choices
    }
}
