//! Models as data, for language bindings.
//!
//! Rust generics do not cross an FFI or wasm boundary, so bindings need a
//! surface that is the same for every model. This module provides it: a model
//! is registered under a name, and from then on state, events and effects
//! cross the boundary as JSON. `correcto-ffi` is a thin
//! shell over this; an app compiles in the models it wants with `models!`.

use crate::check::{EnvData, MachineId, Report};
use crate::model::{Model, Transition};
use crate::runtime::{EffectHandler, Runtime};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::sync::Arc;

/// A checker result with the trace as data, so a host can replay it.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CheckResult {
    pub model: String,
    pub worlds_explored: usize,
    pub max_depth: usize,
    pub exhaustive: bool,
    /// The broken rule, or `None` when every rule held.
    pub invariant: Option<String>,
    pub steps: Vec<CheckStep>,
    /// The report as the checker prints it.
    pub text: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CheckStep {
    pub label: String,
    pub machine: Option<String>,
    pub event: Option<Value>,
    /// Every machine's state after this step, by machine name.
    pub after: BTreeMap<String, Value>,
    /// The same states as the model prints them, by machine name. This is what
    /// the conformance suite compares across cores, since each core encodes
    /// state its own way.
    #[serde(default)]
    pub after_text: BTreeMap<String, String>,
}

impl CheckResult {
    pub fn from_report<M: Model, Env: EnvData>(model: &str, report: &Report<M, Env>) -> Self {
        Self::from_report_described(model, report, |s| format!("{s:?}"))
    }

    pub fn from_report_described<M: Model, Env: EnvData>(
        model: &str,
        report: &Report<M, Env>,
        describe: impl Fn(&M::State) -> String,
    ) -> Self {
        let text = report.to_string();
        let (invariant, steps) = match &report.violation {
            Some(v) => (
                Some(v.invariant.clone()),
                v.trace
                    .steps
                    .iter()
                    .map(|s| CheckStep {
                        label: s.label.clone(),
                        machine: s.machine.as_ref().map(|m| m.0.clone()),
                        event: s.event.as_ref().and_then(|e| serde_json::to_value(e).ok()),
                        after: s
                            .world
                            .machines
                            .iter()
                            .filter_map(|(id, st)| serde_json::to_value(st).ok().map(|v| (id.0.clone(), v)))
                            .collect(),
                        after_text: s.world.machines.iter().map(|(id, st)| (id.0.clone(), describe(st))).collect(),
                    })
                    .collect(),
            ),
            None => (None, Vec::new()),
        };
        CheckResult {
            model: model.to_string(),
            worlds_explored: report.worlds_explored,
            max_depth: report.max_depth_reached,
            exhaustive: report.exhaustive(),
            invariant,
            steps,
            text,
        }
    }
}

/// One applied step, as data.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TransitionData {
    pub event: Value,
    pub before: Value,
    pub after: Value,
    pub effects: Vec<Value>,
    pub ignored: bool,
}

pub type EffectSink = Arc<dyn Fn(Value) + Send + Sync>;
pub type TransitionSink = Arc<dyn Fn(TransitionData) + Send + Sync>;

/// A running machine, driven with JSON.
pub trait DynRuntime: Send + Sync {
    fn send(&self, event: &Value) -> Result<(), String>;
    fn state(&self) -> Value;
    fn describe(&self) -> String;
}

/// A model that can be driven and checked without knowing its types.
pub trait DynModel: Send + Sync {
    fn name(&self) -> &str;
    /// Build a running machine. `params` is model-specific (the coffee machine
    /// takes `{"water": 2}`); the model decides what it means.
    fn spawn(&self, params: &Value, on_effect: EffectSink, on_transition: TransitionSink)
        -> Result<Box<dyn DynRuntime>, String>;
    /// Run this model's own scenario through the checker.
    fn check(&self) -> CheckResult;
}

/// The models an app compiled in, by name.
#[derive(Default)]
pub struct Registry {
    models: Vec<Arc<dyn DynModel>>,
}

impl Registry {
    pub fn new() -> Self {
        Registry::default()
    }

    pub fn with(mut self, model: impl DynModel + 'static) -> Self {
        self.models.push(Arc::new(model));
        self
    }

    pub fn get(&self, name: &str) -> Option<Arc<dyn DynModel>> {
        self.models.iter().find(|m| m.name() == name).cloned()
    }

    pub fn names(&self) -> Vec<String> {
        self.models.iter().map(|m| m.name().to_string()).collect()
    }
}

/// Adapts a typed `Model` to `DynModel` with three closures: how to build an
/// initial state from params, how to print a state, and how to check it.
pub struct Registered<M: Model> {
    name: String,
    initial: Box<dyn Fn(&Value) -> Result<M::State, String> + Send + Sync>,
    describe: Arc<dyn Fn(&M::State) -> String + Send + Sync>,
    check: Box<dyn Fn() -> CheckResult + Send + Sync>,
}

impl<M: Model> Registered<M> {
    pub fn new(
        name: &str,
        initial: impl Fn(&Value) -> Result<M::State, String> + Send + Sync + 'static,
        describe: impl Fn(&M::State) -> String + Send + Sync + 'static,
        check: impl Fn() -> CheckResult + Send + Sync + 'static,
    ) -> Self {
        Registered { name: name.to_string(), initial: Box::new(initial), describe: Arc::new(describe), check: Box::new(check) }
    }
}

struct JsonHardware(EffectSink);

impl<M: Model> EffectHandler<M> for JsonHardware {
    fn perform(&self, effect: &M::Effect, _emit: &dyn Fn(M::Event)) {
        if let Ok(value) = serde_json::to_value(effect) {
            (self.0)(value);
        }
    }
}

struct TypedRuntime<M: Model> {
    runtime: Runtime<M>,
    describe: Arc<dyn Fn(&M::State) -> String + Send + Sync>,
}

impl<M: Model> DynRuntime for TypedRuntime<M> {
    fn send(&self, event: &Value) -> Result<(), String> {
        let event: M::Event = serde_json::from_value(event.clone()).map_err(|e| e.to_string())?;
        self.runtime.tell(event);
        Ok(())
    }

    fn state(&self) -> Value {
        serde_json::to_value(self.runtime.state()).unwrap_or(Value::Null)
    }

    fn describe(&self) -> String {
        (self.describe)(&self.runtime.state())
    }
}

impl<M: Model> DynModel for Registered<M> {
    fn name(&self) -> &str {
        &self.name
    }

    fn spawn(&self, params: &Value, on_effect: EffectSink, on_transition: TransitionSink)
        -> Result<Box<dyn DynRuntime>, String> {
        let initial = (self.initial)(params)?;
        let runtime = Runtime::<M>::new(initial, Arc::new(JsonHardware(on_effect)));
        runtime.observe(move |t: &Transition<M>| {
            on_transition(TransitionData {
                event: serde_json::to_value(&t.event).unwrap_or(Value::Null),
                before: serde_json::to_value(&t.before).unwrap_or(Value::Null),
                after: serde_json::to_value(&t.after).unwrap_or(Value::Null),
                effects: t.effects.iter().filter_map(|e| serde_json::to_value(e).ok()).collect(),
                ignored: t.is_no_op(),
            })
        });
        let describe = self.describe.clone();
        Ok(Box::new(TypedRuntime { runtime, describe }))
    }

    fn check(&self) -> CheckResult {
        (self.check)()
    }
}

/// Which machine a single-machine scenario is about.
pub fn single_machine() -> MachineId {
    MachineId::new("machine")
}

/// Define the registry an app compiles in. Used once, in the crate that
/// builds the final wasm or FFI library:
///
/// ```ignore
/// correcto_core::models! {
///     coffee_machine::registered_fixed(),
///     coffee_machine::registered_buggy(),
/// }
/// ```
#[macro_export]
macro_rules! models {
    ($($model:expr),* $(,)?) => {
        #[no_mangle]
        pub extern "Rust" fn correcto_models() -> $crate::Registry {
            $crate::Registry::new()$(.with($model))*
        }
    };
}
