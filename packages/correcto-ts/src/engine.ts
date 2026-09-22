// Loads the checker engine (Rust, compiled to WebAssembly, shipped in this
// package). In a browser the wasm is fetched; in Node it is read from disk.
import init, { explore as engineExplore } from "../engine/correcto_engine.js";

let ready: Promise<void> | null = null;

export async function loadEngine(): Promise<(spec: unknown) => unknown> {
  if (!ready) {
    ready = (async () => {
      const proc = (globalThis as { process?: { versions?: { node?: string } } }).process;
      if (proc?.versions?.node) {
        const fs = await import(/* @vite-ignore */ "node:" + "fs");
        const url = await import(/* @vite-ignore */ "node:" + "url");
        const path = url.fileURLToPath(new URL("../engine/correcto_engine_bg.wasm", import.meta.url));
        await init({ module_or_path: fs.readFileSync(path) });
      } else {
        await init();
      }
    })();
  }
  await ready;
  return engineExplore as (spec: unknown) => unknown;
}
