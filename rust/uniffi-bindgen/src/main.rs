// The bindings generator, pinned to the same uniffi version the library uses.
//   cargo run -p uniffi-bindgen -- generate --library target/debug/libcoffee_ffi.dylib \
//       --language python --out-dir ../bindings/python
fn main() {
    uniffi::uniffi_bindgen_main()
}
