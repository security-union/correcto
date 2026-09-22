//! Correcto's Swift and Python surface. Generic over models: an app compiles
//! in the models it wants with `correcto_core::models!` and the host addresses
//! them by name. State, events and effects cross as JSON strings.

use correcto_core::{DynRuntime, Registry, TransitionData};
use serde_json::Value;
use std::sync::{Arc, OnceLock};

uniffi::setup_scaffolding!();

extern "Rust" {
    /// Defined by the app crate with `correcto_core::models!`.
    fn correcto_models() -> Registry;
}

fn registry() -> &'static Registry {
    static REGISTRY: OnceLock<Registry> = OnceLock::new();
    REGISTRY.get_or_init(|| unsafe { correcto_models() })
}

#[derive(Debug, uniffi::Error)]
pub enum CorrectoError {
    Message { detail: String },
}

impl std::fmt::Display for CorrectoError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            CorrectoError::Message { detail } => f.write_str(detail),
        }
    }
}

fn err(detail: impl Into<String>) -> CorrectoError {
    CorrectoError::Message { detail: detail.into() }
}

/// Implemented by the host: the only code that touches hardware or a clock.
/// `effect_json` is the effect as JSON, e.g. `{"Pump":{"on":true}}`.
#[uniffi::export(with_foreign)]
pub trait EffectHandler: Send + Sync {
    fn perform(&self, effect_json: String);
}

/// Implemented by the host to render. Called after every applied event.
#[uniffi::export(with_foreign)]
pub trait Observer: Send + Sync {
    fn on_transition(&self, event_json: String, after_json: String, effects_json: String, ignored: bool);
}

/// The names of the models compiled into this library.
#[uniffi::export]
pub fn models() -> Vec<String> {
    registry().names()
}

/// Run a model's checker; the result as JSON (`worlds_explored`, `invariant`,
/// `steps`, `text`, ...).
#[uniffi::export]
pub fn check(model: String) -> Result<String, CorrectoError> {
    let m = registry().get(&model).ok_or_else(|| err(format!("unknown model {model}")))?;
    serde_json::to_string(&m.check()).map_err(|e| err(e.to_string()))
}

/// The checker's report as it prints it.
#[uniffi::export]
pub fn check_text(model: String) -> Result<String, CorrectoError> {
    let m = registry().get(&model).ok_or_else(|| err(format!("unknown model {model}")))?;
    Ok(m.check().text)
}

/// A running machine.
#[derive(uniffi::Object)]
pub struct Machine {
    runtime: Box<dyn DynRuntime>,
}

#[uniffi::export]
impl Machine {
    /// `params_json` is model-specific, e.g. `{"water": 2}`; pass `"null"` for defaults.
    #[uniffi::constructor]
    pub fn new(
        model: String,
        params_json: String,
        handler: Arc<dyn EffectHandler>,
        observer: Arc<dyn Observer>,
    ) -> Result<Arc<Self>, CorrectoError> {
        let m = registry().get(&model).ok_or_else(|| err(format!("unknown model {model}")))?;
        let params: Value = serde_json::from_str(&params_json).map_err(|e| err(e.to_string()))?;
        let runtime = m
            .spawn(
                &params,
                Arc::new(move |e: Value| handler.perform(e.to_string())),
                Arc::new(move |t: TransitionData| {
                    observer.on_transition(
                        t.event.to_string(),
                        t.after.to_string(),
                        Value::Array(t.effects).to_string(),
                        t.ignored,
                    )
                }),
            )
            .map_err(err)?;
        Ok(Arc::new(Machine { runtime }))
    }

    /// Safe from any thread; events are applied in arrival order.
    pub fn send(&self, event_json: String) -> Result<(), CorrectoError> {
        let event: Value = serde_json::from_str(&event_json).map_err(|e| err(e.to_string()))?;
        self.runtime.send(&event).map_err(err)
    }

    pub fn state_json(&self) -> String {
        self.runtime.state().to_string()
    }

    pub fn describe(&self) -> String {
        self.runtime.describe()
    }
}
