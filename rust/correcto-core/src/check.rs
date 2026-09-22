//! Multi-machine worlds, adversarial environments, and the breadth-first explorer.

use crate::model::{Model, Transition};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::fmt::{self, Debug, Display};
use std::hash::Hash;

/// Names one machine in a world. Ordered, so exploration is deterministic.
#[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub struct MachineId(pub String);

impl MachineId {
    pub fn new(name: &str) -> Self {
        MachineId(name.to_string())
    }
}

impl Display for MachineId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

/// Plain data for the environment's own state.
pub trait EnvData: Clone + Eq + Hash + Debug + Serialize + DeserializeOwned + 'static {}
impl<T> EnvData for T where T: Clone + Eq + Hash + Debug + Serialize + DeserializeOwned + 'static {}

/// A snapshot of every machine plus the environment between them.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(bound(serialize = "Env: Serialize", deserialize = "Env: DeserializeOwned"))]
pub struct World<M: Model, Env> {
    pub machines: BTreeMap<MachineId, M::State>,
    pub env: Env,
}

impl<M: Model, Env> World<M, Env> {
    pub fn new(machines: BTreeMap<MachineId, M::State>, env: Env) -> Self {
        World { machines, env }
    }

    pub fn state(&self, id: &MachineId) -> Option<&M::State> {
        self.machines.get(id)
    }
}

/// One thing the environment may do next: deliver an event to a machine, or
/// change itself without telling anyone (drop a message, for instance).
pub struct Choice<M: Model, Env> {
    pub label: String,
    pub machine: Option<MachineId>,
    pub event: Option<M::Event>,
    pub env: Env,
}

impl<M: Model, Env> Choice<M, Env> {
    pub fn deliver(label: impl Into<String>, event: M::Event, to: &MachineId, env: Env) -> Self {
        Choice { label: label.into(), machine: Some(to.clone()), event: Some(event), env }
    }

    pub fn env_only(label: impl Into<String>, env: Env) -> Self {
        Choice { label: label.into(), machine: None, event: None, env }
    }
}

type Absorb<M, Env> = Box<dyn Fn(&mut Env, &MachineId, &[<M as Model>::Effect])>;
type Choices<M, Env> = Box<dyn Fn(&Env, &BTreeMap<MachineId, <M as Model>::State>) -> Vec<Choice<M, Env>>>;

/// How effects leave machines and how events reach them.
pub struct Environment<M: Model, Env> {
    pub absorb: Absorb<M, Env>,
    pub choices: Choices<M, Env>,
}

impl<M: Model, Env> Environment<M, Env> {
    pub fn new(
        absorb: impl Fn(&mut Env, &MachineId, &[M::Effect]) + 'static,
        choices: impl Fn(&Env, &BTreeMap<MachineId, M::State>) -> Vec<Choice<M, Env>> + 'static,
    ) -> Self {
        Environment { absorb: Box::new(absorb), choices: Box::new(choices) }
    }
}

// ---------------------------------------------------------------------------
// Environment components

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Mode {
    Reliable,
    Unreliable,
}

#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct InFlight<Msg> {
    pub from: MachineId,
    pub to: MachineId,
    pub message: Msg,
    pub mode: Mode,
}

/// Messages in flight. Reliable ones deliver in order per sender/receiver
/// pair; unreliable ones may reorder or drop; `lossy` lets reliable ones drop.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Channel<Msg> {
    pub in_flight: Vec<InFlight<Msg>>,
    pub dropped: u32,
    pub lossy: bool,
}

impl<Msg: Clone + Debug> Channel<Msg> {
    pub fn new(lossy: bool) -> Self {
        Channel { in_flight: Vec::new(), dropped: 0, lossy }
    }

    pub fn send(&mut self, message: Msg, from: &MachineId, to: &MachineId, mode: Mode) {
        self.in_flight.push(InFlight { from: from.clone(), to: to.clone(), message, mode });
    }

    pub fn is_empty(&self) -> bool {
        self.in_flight.is_empty()
    }

    /// Every delivery and drop the channel permits right now. `lens` locates
    /// this channel inside a copy of the environment.
    pub fn choices<M: Model, Env: Clone>(
        &self,
        env: &Env,
        lens: impl Fn(&mut Env) -> &mut Channel<Msg>,
        event: impl Fn(&InFlight<Msg>) -> M::Event,
    ) -> Vec<Choice<M, Env>> {
        let mut out = Vec::new();
        for (index, item) in self.in_flight.iter().enumerate() {
            let deliverable = match item.mode {
                Mode::Unreliable => true,
                Mode::Reliable => !self.in_flight[..index]
                    .iter()
                    .any(|e| e.mode == Mode::Reliable && e.from == item.from && e.to == item.to),
            };
            if deliverable {
                let mut next = env.clone();
                lens(&mut next).in_flight.remove(index);
                out.push(Choice::deliver(
                    format!("deliver {:?} {}→{}", item.message, item.from, item.to),
                    event(item),
                    &item.to,
                    next,
                ));
            }
            if item.mode == Mode::Unreliable || self.lossy {
                let mut next = env.clone();
                let channel = lens(&mut next);
                channel.in_flight.remove(index);
                channel.dropped += 1;
                out.push(Choice::env_only(format!("drop {:?} {}→{}", item.message, item.from, item.to), next));
            }
        }
        out
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Armed<Id> {
    pub owner: MachineId,
    pub id: Id,
    pub generation: u32,
}

/// Armed timeouts. Any armed timer may fire at any moment; firing removes it.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Timers<Id> {
    pub armed: Vec<Armed<Id>>,
}

impl<Id: Clone + Eq + Debug> Default for Timers<Id> {
    fn default() -> Self {
        Timers { armed: Vec::new() }
    }
}

impl<Id: Clone + Eq + Debug> Timers<Id> {
    pub fn arm(&mut self, id: Id, generation: u32, owner: &MachineId) {
        self.armed.push(Armed { owner: owner.clone(), id, generation });
    }

    /// Cancel every generation of `id` owned by `owner`.
    pub fn cancel(&mut self, id: &Id, owner: &MachineId) {
        self.armed.retain(|t| !(t.owner == *owner && t.id == *id));
    }

    pub fn armed_for(&self, owner: &MachineId) -> Vec<&Armed<Id>> {
        self.armed.iter().filter(|t| t.owner == *owner).collect()
    }

    pub fn is_empty(&self) -> bool {
        self.armed.is_empty()
    }

    /// One choice per armed timer: it fires and is removed.
    pub fn choices<M: Model, Env: Clone>(
        &self,
        env: &Env,
        lens: impl Fn(&mut Env) -> &mut Timers<Id>,
        event: impl Fn(&Armed<Id>) -> M::Event,
    ) -> Vec<Choice<M, Env>> {
        self.armed
            .iter()
            .enumerate()
            .map(|(index, timer)| {
                let mut next = env.clone();
                lens(&mut next).armed.remove(index);
                Choice::deliver(
                    format!("fire {:?}#{} on {}", timer.id, timer.generation, timer.owner),
                    event(timer),
                    &timer.owner,
                    next,
                )
            })
            .collect()
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Pending<Cmd> {
    pub owner: MachineId,
    pub command: Cmd,
}

/// Hardware and other external calls with declared outcomes. The checker
/// answers every pending command with every outcome you declare for it.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Oracle<Cmd> {
    pub pending: Vec<Pending<Cmd>>,
}

impl<Cmd: Clone + Debug> Default for Oracle<Cmd> {
    fn default() -> Self {
        Oracle { pending: Vec::new() }
    }
}

impl<Cmd: Clone + Debug> Oracle<Cmd> {
    pub fn request(&mut self, command: Cmd, owner: &MachineId) {
        self.pending.push(Pending { owner: owner.clone(), command });
    }

    pub fn is_empty(&self) -> bool {
        self.pending.is_empty()
    }

    pub fn choices<M: Model, Env: Clone, Outcome: Debug>(
        &self,
        env: &Env,
        lens: impl Fn(&mut Env) -> &mut Oracle<Cmd>,
        outcomes: impl Fn(&Cmd) -> Vec<Outcome>,
        event: impl Fn(&Pending<Cmd>, &Outcome) -> M::Event,
    ) -> Vec<Choice<M, Env>> {
        let mut out = Vec::new();
        for (index, item) in self.pending.iter().enumerate() {
            for outcome in outcomes(&item.command) {
                let mut next = env.clone();
                lens(&mut next).pending.remove(index);
                out.push(Choice::deliver(
                    format!("{:?} → {:?} on {}", item.command, outcome, item.owner),
                    event(item, &outcome),
                    &item.owner,
                    next,
                ));
            }
        }
        out
    }
}

// ---------------------------------------------------------------------------
// Properties

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum When {
    /// Checked on every reachable world.
    Always,
    /// Checked only when nothing more can happen.
    Quiescent,
}

pub struct WorldInvariant<M: Model, Env> {
    pub name: String,
    pub when: When,
    pub holds: Box<dyn Fn(&World<M, Env>) -> bool>,
}

impl<M: Model, Env> WorldInvariant<M, Env> {
    pub fn always(name: &str, holds: impl Fn(&World<M, Env>) -> bool + 'static) -> Self {
        WorldInvariant { name: name.to_string(), when: When::Always, holds: Box::new(holds) }
    }

    pub fn quiescent(name: &str, holds: impl Fn(&World<M, Env>) -> bool + 'static) -> Self {
        WorldInvariant { name: name.to_string(), when: When::Quiescent, holds: Box::new(holds) }
    }
}

pub struct TransitionInvariant<M: Model> {
    pub name: String,
    pub holds: Box<dyn Fn(&Transition<M>) -> bool>,
}

impl<M: Model> TransitionInvariant<M> {
    pub fn new(name: &str, holds: impl Fn(&Transition<M>) -> bool + 'static) -> Self {
        TransitionInvariant { name: name.to_string(), holds: Box::new(holds) }
    }
}

// ---------------------------------------------------------------------------
// Traces

#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(bound(serialize = "Env: Serialize", deserialize = "Env: DeserializeOwned"))]
pub struct WorldStep<M: Model, Env> {
    pub label: String,
    pub machine: Option<MachineId>,
    pub event: Option<M::Event>,
    pub effects: Vec<M::Effect>,
    pub world: World<M, Env>,
}

/// A path from an initial world. A violation's trace is the shortest one.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(bound(serialize = "Env: Serialize", deserialize = "Env: DeserializeOwned"))]
pub struct WorldTrace<M: Model, Env> {
    pub initial: World<M, Env>,
    pub steps: Vec<WorldStep<M, Env>>,
}

impl<M: Model, Env: Clone> WorldTrace<M, Env> {
    pub fn final_world(&self) -> &World<M, Env> {
        self.steps.last().map(|s| &s.world).unwrap_or(&self.initial)
    }

    /// The events delivered to one machine, in order.
    pub fn events_for(&self, machine: &MachineId) -> Vec<M::Event> {
        self.steps
            .iter()
            .filter(|s| s.machine.as_ref() == Some(machine))
            .filter_map(|s| s.event.clone())
            .collect()
    }
}

impl<M: Model, Env: Clone> Display for WorldTrace<M, Env> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        writeln!(f, "initial:")?;
        for (id, state) in &self.initial.machines {
            writeln!(f, "  {}: {:?}", id, state)?;
        }
        let mut previous = &self.initial;
        for (number, step) in self.steps.iter().enumerate() {
            writeln!(f, "{}. {}", number + 1, step.label)?;
            if let (Some(machine), Some(event)) = (&step.machine, &step.event) {
                if let (Some(before), Some(after)) = (previous.state(machine), step.world.state(machine)) {
                    if before == after {
                        writeln!(f, "     [{}] {:?} stays", machine, event)?;
                    } else {
                        writeln!(f, "     [{}] {:?} → {:?}", machine, event, after)?;
                    }
                    if !step.effects.is_empty() {
                        let effects: Vec<String> = step.effects.iter().map(|e| format!("{:?}", e)).collect();
                        writeln!(f, "     effects: {}", effects.join(", "))?;
                    }
                }
            }
            previous = &step.world;
        }
        Ok(())
    }
}

pub struct Violation<M: Model, Env> {
    pub invariant: String,
    pub trace: WorldTrace<M, Env>,
}

pub struct Report<M: Model, Env> {
    pub worlds_explored: usize,
    pub max_depth_reached: usize,
    pub hit_depth_limit: bool,
    pub hit_world_limit: bool,
    pub violation: Option<Violation<M, Env>>,
}

impl<M: Model, Env> Report<M, Env> {
    pub fn passed(&self) -> bool {
        self.violation.is_none()
    }

    /// True when every reachable world was visited within the limits.
    pub fn exhaustive(&self) -> bool {
        !self.hit_depth_limit && !self.hit_world_limit
    }
}

impl<M: Model, Env: Clone> Display for Report<M, Env> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        writeln!(f, "worlds explored: {}, max depth: {}", self.worlds_explored, self.max_depth_reached)?;
        if self.hit_depth_limit {
            writeln!(f, "stopped at depth limit")?;
        }
        if self.hit_world_limit {
            writeln!(f, "stopped at world limit")?;
        }
        match &self.violation {
            Some(v) => {
                writeln!(f, "VIOLATION: {}", v.invariant)?;
                write!(f, "{}", v.trace)
            }
            None => writeln!(f, "all invariants hold"),
        }
    }
}

// ---------------------------------------------------------------------------
// Explorer

#[derive(Clone, Copy, Debug)]
pub struct Options {
    pub max_depth: usize,
    pub max_worlds: usize,
}

impl Default for Options {
    fn default() -> Self {
        Options { max_depth: 64, max_worlds: 500_000 }
    }
}

/// Breadth-first exploration of every world reachable from an initial one.
/// The first violation found has the shortest possible trace.
pub struct Explorer<M: Model, Env> {
    pub environment: Environment<M, Env>,
    pub invariants: Vec<WorldInvariant<M, Env>>,
    pub transition_invariants: Vec<TransitionInvariant<M>>,
    pub options: Options,
}

impl<M: Model, Env: EnvData> Explorer<M, Env> {
    pub fn new(environment: Environment<M, Env>) -> Self {
        Explorer { environment, invariants: Vec::new(), transition_invariants: Vec::new(), options: Options::default() }
    }

    pub fn with_invariants(mut self, invariants: Vec<WorldInvariant<M, Env>>) -> Self {
        self.invariants = invariants;
        self
    }

    pub fn with_transition_invariants(mut self, invariants: Vec<TransitionInvariant<M>>) -> Self {
        self.transition_invariants = invariants;
        self
    }

    pub fn with_options(mut self, options: Options) -> Self {
        self.options = options;
        self
    }

    pub fn explore(&self, initial: World<M, Env>) -> Report<M, Env> {
        Search::new(self, initial).run()
    }
}

struct Search<'a, M: Model, Env> {
    explorer: &'a Explorer<M, Env>,
    parents: HashMap<World<M, Env>, (World<M, Env>, WorldStep<M, Env>)>,
    depth: HashMap<World<M, Env>, usize>,
    queue: Vec<World<M, Env>>,
    cursor: usize,
    max_depth_reached: usize,
    hit_depth_limit: bool,
    hit_world_limit: bool,
}

impl<'a, M: Model, Env: EnvData> Search<'a, M, Env> {
    fn new(explorer: &'a Explorer<M, Env>, initial: World<M, Env>) -> Self {
        let mut depth = HashMap::new();
        depth.insert(initial.clone(), 0);
        Search {
            explorer,
            parents: HashMap::new(),
            depth,
            queue: vec![initial],
            cursor: 0,
            max_depth_reached: 0,
            hit_depth_limit: false,
            hit_world_limit: false,
        }
    }

    fn run(mut self) -> Report<M, Env> {
        'search: while self.cursor < self.queue.len() {
            let world = self.queue[self.cursor].clone();
            self.cursor += 1;
            let level = self.depth.get(&world).copied().unwrap_or(0);
            self.max_depth_reached = self.max_depth_reached.max(level);

            let choices = (self.explorer.environment.choices)(&world.env, &world.machines);
            if let Some(broken) = self.broken_invariant(&world, choices.is_empty()) {
                return self.report(Some((broken, world, None)));
            }
            if level >= self.explorer.options.max_depth {
                self.hit_depth_limit = true;
                continue;
            }
            for choice in choices {
                if let Some(failure) = self.expand(&world, level, choice) {
                    return self.report(Some(failure));
                }
                if self.hit_world_limit {
                    break 'search;
                }
            }
        }
        self.report(None)
    }

    fn broken_invariant(&self, world: &World<M, Env>, quiescent: bool) -> Option<String> {
        self.explorer
            .invariants
            .iter()
            .find(|inv| match inv.when {
                When::Always => !(inv.holds)(world),
                When::Quiescent => quiescent && !(inv.holds)(world),
            })
            .map(|inv| inv.name.clone())
    }

    /// Apply one choice. Returns a violation only when a transition invariant fails.
    fn expand(
        &mut self,
        world: &World<M, Env>,
        level: usize,
        choice: Choice<M, Env>,
    ) -> Option<(String, World<M, Env>, Option<WorldStep<M, Env>>)> {
        let mut next = world.clone();
        next.env = choice.env;
        let mut effects = Vec::new();
        if let (Some(machine), Some(event)) = (&choice.machine, &choice.event) {
            let before = world.machines.get(machine)?.clone();
            let step = M::step(&before, event);
            next.machines.insert(machine.clone(), step.state.clone());
            (self.explorer.environment.absorb)(&mut next.env, machine, &step.effects);
            effects = step.effects.clone();
            let transition = Transition::<M> { before, event: event.clone(), after: step.state, effects: step.effects };
            if let Some(broken) = self.explorer.transition_invariants.iter().find(|inv| !(inv.holds)(&transition)) {
                let mv = WorldStep {
                    label: choice.label.clone(),
                    machine: Some(machine.clone()),
                    event: Some(event.clone()),
                    effects: effects.clone(),
                    world: next,
                };
                return Some((broken.name.clone(), world.clone(), Some(mv)));
            }
        }
        if self.depth.contains_key(&next) {
            return None;
        }
        if self.depth.len() >= self.explorer.options.max_worlds {
            self.hit_world_limit = true;
            return None;
        }
        self.depth.insert(next.clone(), level + 1);
        self.parents.insert(
            next.clone(),
            (
                world.clone(),
                WorldStep {
                    label: choice.label,
                    machine: choice.machine,
                    event: choice.event,
                    effects,
                    world: next.clone(),
                },
            ),
        );
        self.queue.push(next);
        None
    }

    fn trace_to(&self, world: &World<M, Env>) -> WorldTrace<M, Env> {
        let mut steps = Vec::new();
        let mut current = world.clone();
        while let Some((parent, step)) = self.parents.get(&current) {
            steps.push(step.clone());
            current = parent.clone();
        }
        steps.reverse();
        WorldTrace { initial: current, steps }
    }

    fn report(&self, failure: Option<(String, World<M, Env>, Option<WorldStep<M, Env>>)>) -> Report<M, Env> {
        let violation = failure.map(|(name, world, extra)| {
            let mut trace = self.trace_to(&world);
            if let Some(extra) = extra {
                trace.steps.push(extra);
            }
            Violation { invariant: name, trace }
        });
        Report {
            worlds_explored: self.depth.len(),
            max_depth_reached: self.max_depth_reached,
            hit_depth_limit: self.hit_depth_limit,
            hit_world_limit: self.hit_world_limit,
            violation,
        }
    }
}
