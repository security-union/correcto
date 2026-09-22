use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::fmt::Debug;
use std::hash::Hash;

/// Plain data. Everything a model is made of must be this: comparable,
/// hashable, printable, serializable, and safe to move between threads.
/// No closures, no references. That rule is what makes exploration, trace
/// files and cross-language bindings possible.
pub trait Data:
    Clone + Eq + Hash + Debug + Serialize + DeserializeOwned + Send + Sync + 'static
{
}
impl<T> Data for T where
    T: Clone + Eq + Hash + Debug + Serialize + DeserializeOwned + Send + Sync + 'static
{
}

/// A model is a pure transition function over plain data.
///
/// `step` performs no side effects. It describes them as `Effect` values; a
/// `Runtime` executes them and feeds their results back as events. Implement
/// this on a unit struct that derives `Clone, PartialEq, Eq, Hash, Debug`.
pub trait Model: Clone + Eq + Hash + Debug + Send + Sync + 'static {
    type State: Data;
    type Event: Data;
    type Effect: Data;

    fn step(state: &Self::State, event: &Self::Event) -> Step<Self::State, Self::Effect>;
}

/// The result of one step: the next state and the effects to perform.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Step<S, F> {
    pub state: S,
    pub effects: Vec<F>,
}

impl<S: Clone, F> Step<S, F> {
    pub fn new(state: S, effects: Vec<F>) -> Self {
        Step { state, effects }
    }

    /// The event is ignored in this state: no change, no effects.
    pub fn ignore(state: &S) -> Self {
        Step { state: state.clone(), effects: Vec::new() }
    }
}

/// One applied step: what the machine was, what arrived, what it became,
/// and what it asked for.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(bound(serialize = "", deserialize = ""))]
pub struct Transition<M: Model> {
    pub before: M::State,
    pub event: M::Event,
    pub after: M::State,
    pub effects: Vec<M::Effect>,
}

impl<M: Model> Transition<M> {
    /// True when the event was a no-op: same state, nothing requested.
    pub fn is_no_op(&self) -> bool {
        self.before == self.after && self.effects.is_empty()
    }
}

/// A property every reachable state of one machine must satisfy.
pub struct Invariant<S> {
    pub name: String,
    pub holds: Box<dyn Fn(&S) -> bool + Send + Sync>,
}

impl<S> Invariant<S> {
    pub fn new(name: &str, holds: impl Fn(&S) -> bool + Send + Sync + 'static) -> Self {
        Invariant { name: name.to_string(), holds: Box::new(holds) }
    }
}
