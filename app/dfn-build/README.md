# The strong noise filter: DeepFilterNet 3, built for the browser

`app/web/dfn/` holds DeepFilterNet 3 (https://github.com/Rikorose/DeepFilterNet), built here from the official source
and model. Code and model weights are dual-licensed MIT / Apache-2.0 (copies in `app/web/dfn/`).

- `df_bg.wasm.gz`, `df.js`: the official libDF crate (its own `wasm.rs` browser interface), compiled to WebAssembly.
  The WebAssembly is kept compressed (2.4 MB instead of 14.7) and the server sends it that way, as `/dfn/df_bg.wasm`.
- `model.tar.gz`: the official `models/DeepFilterNet3_onnx.tar.gz`, unchanged (sha256 starts `c94d91f70911001c`).

Built from commit `7b14b89` (2026-11-06) with one small change, `browser-build.patch`: a `wasm-nomodel` feature,
the same as the official `wasm` one without baking the model into the WebAssembly (the app loads it separately, so
it isn't downloaded twice). `Cargo.lock` here is the lock file the build resolved.

To build it again (Rust with the `wasm32-unknown-unknown` target, and wasm-bindgen-cli 0.2.92):

    git clone https://github.com/Rikorose/DeepFilterNet && cd DeepFilterNet && git checkout 7b14b89
    git apply /path/to/app/dfn-build/browser-build.patch && cp /path/to/app/dfn-build/Cargo.lock .
    cargo build --release -p deep_filter --target wasm32-unknown-unknown --lib --no-default-features --features wasm-nomodel
    wasm-bindgen --target web --no-typescript --out-dir out target/wasm32-unknown-unknown/release/df.wasm
    gzip -9 -n out/df_bg.wasm
    cp out/df.js out/df_bg.wasm.gz models/DeepFilterNet3_onnx.tar.gz /path/to/app/web/dfn/   # (the model as model.tar.gz)

The result used here: `df_bg.wasm` sha256 starts `795ff00a70eb65e5` (14.7 MB); `df_bg.wasm.gz` starts `b3e5b64614b66f33`.
