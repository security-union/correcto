//! A coffee machine with a lid, a water tank, a pump, and a brew timer.
//!
//! One rule matters: the pump must never run while the lid is open. The
//! fixed `CoffeeMachine` handles the lid opening mid-brew. `BuggyCoffeeMachine`
//! forgets, which the checker finds in two moves.

use correcto_core::{
    CheckResult, Choice, Environment, Explorer, MachineId, Model, Registered, Report, Step, Timers,
    TransitionInvariant, World, WorldInvariant,
};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fmt;

#[derive(Clone, PartialEq, Eq, Hash, Debug, Serialize, Deserialize)]
pub enum Phase {
    Idle,
    Brewing { generation: u32 },
}

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug, Serialize, Deserialize)]
pub enum Lid {
    Open,
    Closed,
}

#[derive(Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct CoffeeState {
    pub phase: Phase,
    pub lid: Lid,
    /// Cups of water left in the tank.
    pub water: u32,
    /// What the controller last told the pump to do.
    pub pump_on: bool,
    /// Highest brew generation used so far.
    pub generation: u32,
}

impl CoffeeState {
    pub fn new(water: u32) -> Self {
        CoffeeState { phase: Phase::Idle, lid: Lid::Closed, water, pump_on: false, generation: 0 }
    }
}

/// Printed the same way in every language: "idle, lid closed, water 1, pump off".
impl fmt::Display for CoffeeState {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let phase = match &self.phase {
            Phase::Idle => "idle".to_string(),
            Phase::Brewing { generation } => format!("brewing#{}", generation),
        };
        let lid = match self.lid {
            Lid::Open => "open",
            Lid::Closed => "closed",
        };
        write!(f, "{}, lid {}, water {}, pump {}", phase, lid, self.water, if self.pump_on { "ON" } else { "off" })
    }
}

impl fmt::Debug for CoffeeState {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt::Display::fmt(self, f)
    }
}

#[derive(Clone, PartialEq, Eq, Hash, Debug, Serialize, Deserialize)]
pub enum CoffeeEvent {
    PressBrew,
    LidOpened,
    LidClosed,
    Refilled,
    BrewTimer { generation: u32 },
}

#[derive(Clone, PartialEq, Eq, Hash, Debug, Serialize, Deserialize)]
pub enum CoffeeEffect {
    Pump { on: bool },
    ArmBrewTimer { generation: u32 },
    CancelBrewTimer,
}

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub struct CoffeeMachine;

impl Model for CoffeeMachine {
    type State = CoffeeState;
    type Event = CoffeeEvent;
    type Effect = CoffeeEffect;

    fn step(state: &CoffeeState, event: &CoffeeEvent) -> Step<CoffeeState, CoffeeEffect> {
        coffee_step(state, event, true)
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub struct BuggyCoffeeMachine;

impl Model for BuggyCoffeeMachine {
    type State = CoffeeState;
    type Event = CoffeeEvent;
    type Effect = CoffeeEffect;

    fn step(state: &CoffeeState, event: &CoffeeEvent) -> Step<CoffeeState, CoffeeEffect> {
        coffee_step(state, event, false)
    }
}

fn coffee_step(state: &CoffeeState, event: &CoffeeEvent, fixed: bool) -> Step<CoffeeState, CoffeeEffect> {
    use CoffeeEffect::*;
    use CoffeeEvent::*;
    let mut next = state.clone();
    match (&state.phase, event) {
        (Phase::Idle, PressBrew) => {
            if state.lid != Lid::Closed || state.water == 0 {
                return Step::ignore(state);
            }
            next.generation += 1;
            next.phase = Phase::Brewing { generation: next.generation };
            next.pump_on = true;
            Step::new(next, vec![Pump { on: true }, ArmBrewTimer { generation: state.generation + 1 }])
        }
        (Phase::Brewing { generation }, BrewTimer { generation: fired }) => {
            if fired != generation {
                return Step::ignore(state);
            }
            next.phase = Phase::Idle;
            next.pump_on = false;
            next.water -= 1;
            Step::new(next, vec![Pump { on: false }])
        }
        (Phase::Brewing { .. }, LidOpened) => {
            next.lid = Lid::Open;
            if !fixed {
                // The buggy machine remembers the lid moved and forgets the pump.
                return Step::new(next, vec![]);
            }
            next.phase = Phase::Idle;
            next.pump_on = false;
            Step::new(next, vec![Pump { on: false }, CancelBrewTimer])
        }
        (_, LidOpened) => {
            next.lid = Lid::Open;
            Step::new(next, vec![])
        }
        (_, LidClosed) => {
            next.lid = Lid::Closed;
            Step::new(next, vec![])
        }
        (Phase::Idle, Refilled) => {
            if state.lid != Lid::Open {
                return Step::ignore(state);
            }
            next.water = 2;
            Step::new(next, vec![])
        }
        _ => Step::ignore(state),
    }
}

// ---------------------------------------------------------------------------
// Environment: the person, the timer chip, and budgets that keep it finite.

#[derive(Clone, PartialEq, Eq, Hash, Debug, Serialize, Deserialize)]
pub struct CoffeeEnv {
    pub timers: Timers<String>,
    pub presses_left: u32,
    pub lid_moves_left: u32,
    pub refills_left: u32,
}

impl Default for CoffeeEnv {
    fn default() -> Self {
        CoffeeEnv { timers: Timers::default(), presses_left: 2, lid_moves_left: 2, refills_left: 1 }
    }
}

pub fn machine_id() -> MachineId {
    MachineId::new("machine")
}

pub fn environment<M>() -> Environment<M, CoffeeEnv>
where
    M: Model<State = CoffeeState, Event = CoffeeEvent, Effect = CoffeeEffect>,
{
    Environment::new(
        |env: &mut CoffeeEnv, owner: &MachineId, effects: &[CoffeeEffect]| {
            for effect in effects {
                match effect {
                    CoffeeEffect::Pump { .. } => {}
                    CoffeeEffect::ArmBrewTimer { generation } => env.timers.arm("brew".into(), *generation, owner),
                    CoffeeEffect::CancelBrewTimer => env.timers.cancel(&"brew".to_string(), owner),
                }
            }
        },
        |env: &CoffeeEnv, machines: &BTreeMap<MachineId, CoffeeState>| {
            let mut out: Vec<Choice<M, CoffeeEnv>> = Vec::new();
            for (id, state) in machines {
                if env.presses_left > 0 {
                    let mut next = env.clone();
                    next.presses_left -= 1;
                    out.push(Choice::deliver("press brew", CoffeeEvent::PressBrew, id, next));
                }
                if env.lid_moves_left > 0 {
                    let mut next = env.clone();
                    next.lid_moves_left -= 1;
                    let (label, event) = match state.lid {
                        Lid::Closed => ("lid opens", CoffeeEvent::LidOpened),
                        Lid::Open => ("lid closes", CoffeeEvent::LidClosed),
                    };
                    out.push(Choice::deliver(label, event, id, next));
                }
                if env.refills_left > 0 {
                    let mut next = env.clone();
                    next.refills_left -= 1;
                    out.push(Choice::deliver("refill tank", CoffeeEvent::Refilled, id, next));
                }
            }
            out.extend(env.timers.choices::<M, _>(env, |env| &mut env.timers, |timer| CoffeeEvent::BrewTimer {
                generation: timer.generation,
            }));
            out
        },
    )
}

pub fn world<M>(water: u32, env: CoffeeEnv) -> World<M, CoffeeEnv>
where
    M: Model<State = CoffeeState>,
{
    let mut machines = BTreeMap::new();
    machines.insert(machine_id(), CoffeeState::new(water));
    World::new(machines, env)
}

// ---------------------------------------------------------------------------
// Rules

pub fn invariants<M>() -> Vec<WorldInvariant<M, CoffeeEnv>>
where
    M: Model<State = CoffeeState>,
{
    vec![
        WorldInvariant::always("the pump never runs with the lid open", |world: &World<M, CoffeeEnv>| {
            world.machines.values().all(|machine| !(machine.pump_on && machine.lid == Lid::Open))
        }),
        WorldInvariant::always("the pump never runs on an empty tank", |world: &World<M, CoffeeEnv>| {
            world.machines.values().all(|machine| !(machine.pump_on && machine.water == 0))
        }),
        WorldInvariant::always("brewing means exactly one armed brew timer, for this generation", |world: &World<M, CoffeeEnv>| {
            world.machines.iter().all(|(id, machine)| {
                let armed = world.env.timers.armed_for(id);
                match &machine.phase {
                    Phase::Idle => armed.is_empty(),
                    Phase::Brewing { generation } => {
                        armed.len() == 1 && armed[0].id == "brew" && armed[0].generation == *generation
                    }
                }
            })
        }),
        WorldInvariant::quiescent("when nothing more can happen, the machine is not mid-brew", |world: &World<M, CoffeeEnv>| {
            world.machines.values().all(|machine| machine.phase == Phase::Idle)
        }),
    ]
}

pub fn transition_invariants<M>() -> Vec<TransitionInvariant<M>>
where
    M: Model<State = CoffeeState, Event = CoffeeEvent>,
{
    vec![TransitionInvariant::new("a stale brew timer is a no-op", |transition: &correcto_core::Transition<M>| {
        let CoffeeEvent::BrewTimer { generation: fired } = &transition.event else { return true };
        if let Phase::Brewing { generation } = &transition.before.phase {
            if fired == generation {
                return true;
            }
        }
        transition.is_no_op()
    })]
}

/// Run the checker on the fixed or the buggy machine.
pub fn check(buggy: bool) -> String {
    if buggy {
        check_model::<BuggyCoffeeMachine>().to_string()
    } else {
        check_model::<CoffeeMachine>().to_string()
    }
}

pub fn check_model<M>() -> Report<M, CoffeeEnv>
where
    M: Model<State = CoffeeState, Event = CoffeeEvent, Effect = CoffeeEffect>,
{
    Explorer::new(environment::<M>())
        .with_invariants(invariants::<M>())
        .with_transition_invariants(transition_invariants::<M>())
        .explore(world::<M>(1, CoffeeEnv::default()))
}

// ---------------------------------------------------------------------------
// Registration, so the generic Swift/Python/browser surfaces can drive it by name.

fn initial_from(params: &serde_json::Value) -> Result<CoffeeState, String> {
    let water = params.get("water").and_then(|v| v.as_u64()).unwrap_or(2);
    Ok(CoffeeState::new(water as u32))
}

/// "coffee-machine": the fixed version.
pub fn registered_fixed() -> Registered<CoffeeMachine> {
    Registered::new("coffee-machine", initial_from, |state: &CoffeeState| state.to_string(), || {
        CheckResult::from_report_described("coffee-machine", &check_model::<CoffeeMachine>(), |s| s.to_string())
    })
}

/// "coffee-machine-buggy": the version that forgets the pump when the lid opens mid-brew.
pub fn registered_buggy() -> Registered<BuggyCoffeeMachine> {
    Registered::new("coffee-machine-buggy", initial_from, |state: &CoffeeState| state.to_string(), || {
        CheckResult::from_report_described("coffee-machine-buggy", &check_model::<BuggyCoffeeMachine>(), |s| s.to_string())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fixed_machine_holds_every_rule() {
        let report = check_model::<CoffeeMachine>();
        assert!(report.passed(), "{}", report);
        assert!(report.exhaustive());
        assert_eq!(report.worlds_explored, 60);
    }

    #[test]
    fn buggy_machine_runs_the_pump_with_the_lid_open() {
        let report = check_model::<BuggyCoffeeMachine>();
        let violation = report.violation.as_ref().expect("a violation");
        assert_eq!(violation.invariant, "the pump never runs with the lid open");
        assert_eq!(violation.trace.steps.len(), 2, "{}", report);
        assert_eq!(report.worlds_explored, 15);
        println!("{}", report);
    }

    #[test]
    fn trace_round_trips_through_json() {
        let report = check_model::<BuggyCoffeeMachine>();
        let trace = &report.violation.as_ref().unwrap().trace;
        let json = serde_json::to_string(trace).unwrap();
        let back: correcto_core::WorldTrace<BuggyCoffeeMachine, CoffeeEnv> = serde_json::from_str(&json).unwrap();
        assert_eq!(&back, trace);
    }

    #[test]
    fn runtime_applies_events_in_order_and_notifies() {
        use correcto_core::{NoEffects, Runtime};
        use std::sync::{Arc, Mutex};
        let seen = Arc::new(Mutex::new(Vec::new()));
        let runtime = Runtime::<CoffeeMachine>::new(CoffeeState::new(1), Arc::new(NoEffects));
        let sink = seen.clone();
        runtime.observe(move |transition| sink.lock().unwrap().push(transition.after.to_string()));
        runtime.tell(CoffeeEvent::PressBrew);
        runtime.tell(CoffeeEvent::LidOpened);
        assert_eq!(
            seen.lock().unwrap().as_slice(),
            ["brewing#1, lid closed, water 1, pump ON", "idle, lid open, water 1, pump off"]
        );
    }
}
