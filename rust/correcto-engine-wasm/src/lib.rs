//! The checker engine, driven from JavaScript.
//!
//! The model (`step`), the rules, and the environment's decisions are JavaScript
//! functions. The search, world hashing, and the Channel/Timers/Oracle semantics
//! live here, once. State, events and effects cross as plain objects and are
//! hashed by their canonical JSON.
//!
//! ```js
//! const result = explore({
//!   machines: { machine: initialState },
//!   step: (state, event) => [next, effects],
//!   environment: {
//!     actions: [{ label: "press brew", event: {type:"pressBrew"}, budget: 2, enabled: s => true }],
//!     classify: effect => ({ kind: "armTimer", id: "brew", generation: 1 }),   // or send/cancelTimer/request/ignore
//!     timerEvent: (id, generation) => ({ type: "brewTimer", generation }),
//!     deliverEvent: (message, from) => event, outcomes: command => [...], outcomeEvent: (command, outcome) => event,
//!   },
//!   rules: [{ name, when: "always" | "quiescent", holds: world => boolean }],
//!   transitionRules: [{ name, holds: ({before, event, after, effects}) => boolean }],
//!   options: { maxDepth: 64, maxWorlds: 500000 },
//! });
//! ```

use correcto_core::{
    Channel, CheckResult, Choice, Environment, Explorer, MachineId, Mode, Model, Options, Oracle, Step, Timers,
    Transition, TransitionInvariant, World, WorldInvariant,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::cell::RefCell;
use std::collections::BTreeMap;
use std::hash::{Hash, Hasher};
use wasm_bindgen::prelude::*;

/// A JSON value with a hash, so worlds can be deduplicated. serde_json's map is
/// sorted, so `to_string` is canonical.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct J(pub Value);

impl Hash for J {
    fn hash<H: Hasher>(&self, state: &mut H) {
        self.0.to_string().hash(state);
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
struct JsModel;

thread_local! {
    static STEP: RefCell<Option<js_sys::Function>> = const { RefCell::new(None) };
}

fn call1(f: &js_sys::Function, a: &JsValue) -> Result<JsValue, JsValue> {
    f.call1(&JsValue::NULL, a)
}

fn call2(f: &js_sys::Function, a: &JsValue, b: &JsValue) -> Result<JsValue, JsValue> {
    f.call2(&JsValue::NULL, a, b)
}

fn to_js<T: Serialize>(v: &T) -> JsValue {
    v.serialize(&serde_wasm_bindgen::Serializer::json_compatible()).unwrap_or(JsValue::NULL)
}

fn from_js<T: for<'de> Deserialize<'de>>(v: JsValue) -> Result<T, String> {
    serde_wasm_bindgen::from_value(v).map_err(|e| e.to_string())
}

impl Model for JsModel {
    type State = J;
    type Event = J;
    type Effect = J;

    fn step(state: &J, event: &J) -> Step<J, J> {
        STEP.with(|s| {
            let f = s.borrow();
            let f = f.as_ref().expect("step is set while exploring");
            let out = call2(f, &to_js(&state.0), &to_js(&event.0)).expect("step threw");
            let pair: (Value, Vec<Value>) = from_js(out).expect("step must return [state, effects]");
            Step::new(J(pair.0), pair.1.into_iter().map(J).collect())
        })
    }
}

/// What an effect means to the environment, decided by the host's `classify`.
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum Op {
    ArmTimer { id: String, generation: u32 },
    CancelTimer { id: String },
    Send { to: String, message: Value, #[serde(default = "reliable")] reliable: bool },
    Request { command: Value },
    Ignore,
}

fn reliable() -> bool {
    true
}

#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
struct JsEnv {
    timers: Timers<String>,
    channel: Channel<J>,
    pending: Oracle<J>,
    budgets: BTreeMap<String, u32>,
}

#[derive(Deserialize)]
struct ActionSpec {
    label: String,
    event: Value,
    #[serde(default = "one")]
    budget: u32,
    #[serde(default)]
    machine: Option<String>,
    /// Actions with the same group share one budget ("lid opens" and "lid
    /// closes" are both "lid moves"). Defaults to the label.
    #[serde(default)]
    group: Option<String>,
}

impl ActionSpec {
    fn budget_key(&self) -> &str {
        self.group.as_deref().unwrap_or(&self.label)
    }
}

fn one() -> u32 {
    1
}

#[derive(Deserialize)]
struct RuleSpec {
    name: String,
    #[serde(default = "always")]
    when: String,
}

fn always() -> String {
    "always".into()
}

#[derive(Deserialize)]
struct OptionsSpec {
    #[serde(default = "d64")]
    max_depth: usize,
    #[serde(default = "d500k")]
    max_worlds: usize,
}

fn d64() -> usize {
    64
}
fn d500k() -> usize {
    500_000
}

fn get(obj: &JsValue, key: &str) -> JsValue {
    js_sys::Reflect::get(obj, &JsValue::from_str(key)).unwrap_or(JsValue::UNDEFINED)
}

fn func(obj: &JsValue, key: &str) -> Option<js_sys::Function> {
    let v = get(obj, key);
    if v.is_function() { Some(v.into()) } else { None }
}

/// A world as the rules see it.
#[derive(Serialize)]
struct WorldView<'a> {
    machines: BTreeMap<&'a str, &'a Value>,
    timers: &'a Timers<String>,
    channel: &'a Channel<J>,
    pending: &'a Oracle<J>,
    budgets: &'a BTreeMap<String, u32>,
}

fn view<'a>(w: &'a World<JsModel, JsEnv>) -> WorldView<'a> {
    WorldView {
        machines: w.machines.iter().map(|(id, s)| (id.0.as_str(), &s.0)).collect(),
        timers: &w.env.timers,
        channel: &w.env.channel,
        pending: &w.env.pending,
        budgets: &w.env.budgets,
    }
}

/// Run the checker. See the module docs for the spec shape.
#[wasm_bindgen]
pub fn explore(spec: JsValue) -> Result<JsValue, JsValue> {
    let step: js_sys::Function = func(&spec, "step").ok_or("spec.step must be a function")?;
    let env_spec = get(&spec, "environment");
    let classify = func(&env_spec, "classify");
    let timer_event = func(&env_spec, "timerEvent");
    let deliver_event = func(&env_spec, "deliverEvent");
    let outcomes = func(&env_spec, "outcomes");
    let outcome_event = func(&env_spec, "outcomeEvent");
    // `enabled[i]` is the predicate for `actions[i]`, or null. Functions travel
    // beside the data because serde cannot read them out of it.
    let enabled_fns: Vec<Option<js_sys::Function>> = {
        let arr = get(&env_spec, "enabled");
        if arr.is_undefined() {
            Vec::new()
        } else {
            js_sys::Array::from(&arr).iter().map(|f| if f.is_function() { Some(f.into()) } else { None }).collect()
        }
    };
    let actions: Vec<ActionSpec> = if get(&env_spec, "actions").is_undefined() {
        Vec::new()
    } else {
        from_js(get(&env_spec, "actions")).map_err(|e| format!("environment.actions: {e}"))?
    };
    let machines: BTreeMap<String, Value> = from_js(get(&spec, "machines")).map_err(|e| format!("spec.machines: {e}"))?;
    let options: OptionsSpec = if get(&spec, "options").is_undefined() {
        OptionsSpec { max_depth: 64, max_worlds: 500_000 }
    } else {
        from_js(get(&spec, "options")).map_err(|e| format!("spec.options: {e}"))?
    };

    // Rules: names and `when` as data, `holds` as functions.
    // Rules: `rules[i]` is { name, when } and `ruleFns[i]` its predicate.
    let rules_js = get(&spec, "rules");
    let rule_specs: Vec<RuleSpec> = if rules_js.is_undefined() { Vec::new() } else { from_js(rules_js)? };
    let rule_fns: Vec<js_sys::Function> = {
        let arr = get(&spec, "ruleFns");
        if arr.is_undefined() { Vec::new() } else { js_sys::Array::from(&arr).iter().map(Into::into).collect() }
    };
    let trules_js = get(&spec, "transitionRules");
    let trule_specs: Vec<RuleSpec> = if trules_js.is_undefined() { Vec::new() } else { from_js(trules_js)? };
    let trule_fns: Vec<js_sys::Function> = {
        let arr = get(&spec, "transitionRuleFns");
        if arr.is_undefined() { Vec::new() } else { js_sys::Array::from(&arr).iter().map(Into::into).collect() }
    };

    let mut budgets = BTreeMap::new();
    for a in &actions {
        budgets.insert(a.budget_key().to_string(), a.budget);
    }
    let initial = World::<JsModel, JsEnv>::new(
        machines.iter().map(|(id, s)| (MachineId::new(id), J(s.clone()))).collect(),
        JsEnv { timers: Timers::default(), channel: Channel::new(false), pending: Oracle::default(), budgets },
    );

    let machine_ids: Vec<String> = machines.keys().cloned().collect();
    let peer_of = {
        let ids = machine_ids.clone();
        move |from: &MachineId| -> MachineId {
            ids.iter().find(|id| **id != from.0).map(|id| MachineId::new(id)).unwrap_or_else(|| from.clone())
        }
    };

    let environment = Environment::<JsModel, JsEnv>::new(
        {
            let classify = classify.clone();
            move |env: &mut JsEnv, from: &MachineId, effects: &[J]| {
                let Some(classify) = &classify else { return };
                for effect in effects {
                    let op: Op = match call1(classify, &to_js(&effect.0)).ok().map(from_js) {
                        Some(Ok(op)) => op,
                        _ => Op::Ignore,
                    };
                    match op {
                        Op::ArmTimer { id, generation } => env.timers.arm(id, generation, from),
                        Op::CancelTimer { id } => env.timers.cancel(&id, from),
                        Op::Send { to, message, reliable } => {
                            let to = if to.is_empty() || to == "peer" { peer_of(from) } else { MachineId::new(&to) };
                            env.channel.send(J(message), from, &to, if reliable { Mode::Reliable } else { Mode::Unreliable })
                        }
                        Op::Request { command } => env.pending.request(J(command), from),
                        Op::Ignore => {}
                    }
                }
            }
        },
        {
            let actions = actions;
            let enabled_fns = enabled_fns;
            move |env: &JsEnv, machines: &BTreeMap<MachineId, J>| {
                let mut out: Vec<Choice<JsModel, JsEnv>> = Vec::new();
                for (id, state) in machines {
                    for (i, a) in actions.iter().enumerate() {
                        if let Some(m) = &a.machine {
                            if *m != id.0 {
                                continue;
                            }
                        }
                        if env.budgets.get(a.budget_key()).copied().unwrap_or(0) == 0 {
                            continue;
                        }
                        if let Some(Some(enabled)) = enabled_fns.get(i) {
                            if !call1(enabled, &to_js(&state.0)).map(|v| v.is_truthy()).unwrap_or(false) {
                                continue;
                            }
                        }
                        let mut next = env.clone();
                        *next.budgets.get_mut(a.budget_key()).unwrap() -= 1;
                        out.push(Choice::deliver(a.label.clone(), J(a.event.clone()), id, next));
                    }
                }
                if let Some(deliver) = &deliver_event {
                    out.extend(env.channel.choices::<JsModel, _>(env, |e| &mut e.channel, |item| {
                        J(call2(deliver, &to_js(&item.message.0), &JsValue::from_str(&item.from.0))
                            .ok()
                            .and_then(|v| from_js(v).ok())
                            .unwrap_or(Value::Null))
                    }));
                }
                if let Some(timer) = &timer_event {
                    out.extend(env.timers.choices::<JsModel, _>(env, |e| &mut e.timers, |t| {
                        J(call2(timer, &JsValue::from_str(&t.id), &JsValue::from_f64(t.generation as f64))
                            .ok()
                            .and_then(|v| from_js(v).ok())
                            .unwrap_or(Value::Null))
                    }));
                }
                if let (Some(outcomes), Some(outcome_event)) = (&outcomes, &outcome_event) {
                    out.extend(env.pending.choices::<JsModel, _, Value>(
                        env,
                        |e| &mut e.pending,
                        |cmd| call1(outcomes, &to_js(&cmd.0)).ok().and_then(|v| from_js(v).ok()).unwrap_or_default(),
                        |p, o| {
                            J(call2(outcome_event, &to_js(&p.command.0), &to_js(o))
                                .ok()
                                .and_then(|v| from_js(v).ok())
                                .unwrap_or(Value::Null))
                        },
                    ));
                }
                out
            }
        },
    );

    let invariants: Vec<WorldInvariant<JsModel, JsEnv>> = rule_specs
        .into_iter()
        .zip(rule_fns)
        .map(|(spec, f)| {
            let holds = move |w: &World<JsModel, JsEnv>| call1(&f, &to_js(&view(w))).map(|v| v.is_truthy()).unwrap_or(false);
            match spec.when.as_str() {
                "quiescent" => WorldInvariant::quiescent(&spec.name, holds),
                _ => WorldInvariant::always(&spec.name, holds),
            }
        })
        .collect();
    let transition_invariants: Vec<TransitionInvariant<JsModel>> = trule_specs
        .into_iter()
        .zip(trule_fns)
        .map(|(spec, f)| {
            TransitionInvariant::new(&spec.name, move |t: &Transition<JsModel>| {
                #[derive(Serialize)]
                struct T<'a> {
                    before: &'a Value,
                    event: &'a Value,
                    after: &'a Value,
                    effects: Vec<&'a Value>,
                    ignored: bool,
                }
                let view = T {
                    before: &t.before.0,
                    event: &t.event.0,
                    after: &t.after.0,
                    effects: t.effects.iter().map(|e| &e.0).collect(),
                    ignored: t.is_no_op(),
                };
                call1(&f, &to_js(&view)).map(|v| v.is_truthy()).unwrap_or(false)
            })
        })
        .collect();

    STEP.with(|s| *s.borrow_mut() = Some(step));
    let report = Explorer::new(environment)
        .with_invariants(invariants)
        .with_transition_invariants(transition_invariants)
        .with_options(Options { max_depth: options.max_depth, max_worlds: options.max_worlds })
        .explore(initial);
    STEP.with(|s| *s.borrow_mut() = None);

    let result = CheckResult::from_report("model", &report);
    Ok(to_js(&result))
}
