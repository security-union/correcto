//! The generic Correcto FFI surface (`correcto-ffi`) with the coffee machine
//! registered. This is all an app has to write.
pub use correcto_ffi::*;

correcto_core::models! {
    coffee_machine::registered_fixed(),
    coffee_machine::registered_buggy(),
}
