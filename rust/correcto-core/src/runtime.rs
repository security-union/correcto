use crate::model::{Invariant, Model, Transition};
use std::collections::VecDeque;
use std::sync::{Arc, Mutex};

/// Executes effects on behalf of a `Runtime`. The only code that touches
/// hardware, network, timers or UI. Results come back through `emit`.
pub trait EffectHandler<M: Model>: Send + Sync {
    fn perform(&self, effect: &M::Effect, emit: &dyn Fn(M::Event));
}

/// A handler that does nothing. For tests of a model's history.
pub struct NoEffects;
impl<M: Model> EffectHandler<M> for NoEffects {
    fn perform(&self, _effect: &M::Effect, _emit: &dyn Fn(M::Event)) {}
}

type Observer<M> = Box<dyn Fn(&Transition<M>) + Send + Sync>;

struct Inner<M: Model> {
    state: M::State,
    inbox: VecDeque<M::Event>,
    draining: bool,
    history: Option<Vec<Transition<M>>>,
}

/// Interprets a `Model` in production.
///
/// `tell` enqueues an event from any thread; events are applied one at a time
/// in arrival order, and each step's effects are handed to the handler before
/// the next event is taken. A handler (or a timer thread) that calls `tell`
/// while a drain is in progress just enqueues; the draining thread picks it up.
pub struct Runtime<M: Model> {
    inner: Mutex<Inner<M>>,
    handler: Arc<dyn EffectHandler<M>>,
    invariants: Vec<Invariant<M::State>>,
    observers: Mutex<Vec<Observer<M>>>,
}

impl<M: Model> Runtime<M> {
    pub fn new(initial: M::State, handler: Arc<dyn EffectHandler<M>>) -> Self {
        Runtime {
            inner: Mutex::new(Inner { state: initial, inbox: VecDeque::new(), draining: false, history: None }),
            handler,
            invariants: Vec::new(),
            observers: Mutex::new(Vec::new()),
        }
    }

    pub fn with_invariants(mut self, invariants: Vec<Invariant<M::State>>) -> Self {
        self.invariants = invariants;
        self
    }

    pub fn recording_history(self) -> Self {
        self.inner.lock().unwrap().history = Some(Vec::new());
        self
    }

    pub fn state(&self) -> M::State {
        self.inner.lock().unwrap().state.clone()
    }

    pub fn history(&self) -> Vec<Transition<M>> {
        self.inner.lock().unwrap().history.clone().unwrap_or_default()
    }

    /// Watch every transition as it is applied.
    pub fn observe(&self, observer: impl Fn(&Transition<M>) + Send + Sync + 'static) {
        self.observers.lock().unwrap().push(Box::new(observer));
    }

    /// Enqueue an event and drain the inbox unless another thread already is.
    pub fn tell(&self, event: M::Event) {
        {
            let mut inner = self.inner.lock().unwrap();
            inner.inbox.push_back(event);
            if inner.draining {
                return;
            }
            inner.draining = true;
        }
        loop {
            let next = {
                let mut inner = self.inner.lock().unwrap();
                match inner.inbox.pop_front() {
                    Some(event) => event,
                    None => {
                        inner.draining = false;
                        return;
                    }
                }
            };
            self.handle(&next);
        }
    }

    /// Step the model and update state. Effects are returned, not performed.
    pub fn apply(&self, event: &M::Event) -> Transition<M> {
        let transition = {
            let mut inner = self.inner.lock().unwrap();
            let step = M::step(&inner.state, event);
            let transition = Transition::<M> {
                before: inner.state.clone(),
                event: event.clone(),
                after: step.state.clone(),
                effects: step.effects,
            };
            inner.state = step.state;
            if let Some(history) = inner.history.as_mut() {
                history.push(transition.clone());
            }
            transition
        };
        for invariant in &self.invariants {
            debug_assert!(
                (invariant.holds)(&transition.after),
                "invariant '{}' violated by {:?}: {:?} -> {:?}",
                invariant.name,
                transition.event,
                transition.before,
                transition.after
            );
        }
        for observer in self.observers.lock().unwrap().iter() {
            observer(&transition);
        }
        transition
    }

    /// Step the model, then perform its effects through the handler.
    pub fn handle(&self, event: &M::Event) -> Transition<M> {
        let transition = self.apply(event);
        let emit = |e: M::Event| self.tell(e);
        for effect in &transition.effects {
            self.handler.perform(effect, &emit);
        }
        transition
    }
}
