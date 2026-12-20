# PoB2 in WebAssembly

This directory runs the reference engine's [`calc.lua`](../engine/bridge/calc.lua) on the PoB2 release pinned in [`upstream.json`](../engine/upstream.json) in WebAssembly. It uses the same clean and patched Lua trees as the [Linux reference engine](../engine/README.md). The engine runs in a browser Web Worker and in Node. A separate build runs in local workerd for [feasibility checks](../docs/vaalglass-expansion-plan.md#worker-feasibility). Remote calculation remains disabled. The result has the shape of the reference [`POST /calculate`](../engine/README.md#http-api) response, plus `memoryBytes`.

```ts
import { run } from './wasm/runtime.ts'

const result = await run(module, bundle, { xml, skill: 1, weaponSet: 1, configuration: {}, clean: false })
```

`run` throws `CalculationError` with the reference status: 400 for an invalid job or build, 422 when PoB fails on the build, and 500 for an engine failure. Each call makes a new instance, so no Lua state survives between jobs.

## Build the files

Both files go to `.context/wasm/`, which Git ignores. A reviewed release serves them from R2 (see [engine and catalog releases](../CONTRIBUTING.md#engine-and-catalog-releases)). The redistribution review is in the [plan](../docs/vaalglass-expansion-plan.md#browser-calculations).

```sh
node wasm/build.ts                          # runtime.wasm, needs zig 0.16.0, git, tar, patch and network access
node wasm/bundle.ts vaalglass-engine:amd64  # bundle.bin, from the engine image or a prepared engine directory
node --test wasm/test/runtime.test.ts       # every baseline case, clean and patched, against the reference engine
```

`build.ts` checks the Lua 5.2.4 archive's SHA-256 and fetches luautf8 at the reference engine's pin. Two builds give the same bytes.

### Local Worker experiment

Run the [verification commands](../CONTRIBUTING.md#browser-and-worker-verification) to build private `worker.wasm` and `worker.bin` files. Keep the browser release on `runtime.wasm` and `bundle.bin`.

The Worker build uses a SHA-256 pinned [wasi-libc allocator](https://github.com/WebAssembly/wasi-libc/tree/2500d480c4b19716678b00a28d8f8894a74ef2fc/dlmalloc), 8-byte alignment, a 1 MiB stack and a 104 MiB Wasm memory ceiling. The harness supplies `inflateRawSync` as the fourth argument to `run` to decompress each embedded file on demand. The [startup changes](worker-profile.ts) apply to both engine variants and require the pinned source hooks. PoB skips the blank desktop build, item browser and trade setup, collects temporary data earlier and computes passive radii on first lookup. The [selection step](worker-selection.lua) keeps the active tree and items with explicit references in PoB’s parsed copy. The original build remains intact.

These shortcuts need further comparison on builds with radius jewels, alternate gear, unique item requirements and implicit item references. Only use trusted fixtures. The Wasm ceiling leaves no guarantee about the rest of the isolate.

## How it works

- **Interpreter.** Lua 5.2.4 with [`lua.patch`](lua.patch), compiled to wasm32-wasi. Lua 5.2 has `goto` and plain double numbers like LuaJIT. NaN tagging keeps each value at 8 bytes.
- **LuaJIT compatibility.** The patch implements the LuaJIT syntax extensions that the pinned PoB2 uses: `+=`, `-=`, `*=`, `..=`, `continue`, `const`, `a?.b`, `a?.[k]` and `|x| -> expr`. It also copies the LuaJIT library behaviour that PoB2 depends on: `string.format("%d")` on fractional and large numbers, `gsub` escapes, `table.insert` at any position and `table.remove` past the end. [`runtime.c`](runtime.c) adds the `bit` library, a no-op `jit` table and `lua-utf8`.
- **Files.** Every `fopen` reads from the bundle through the `vaalglass.file` import. Writes fail with a read-only error. There are no WASI preopens, so the interpreter cannot reach the user's files.
- **Errors.** Lua errors unwind through the `vaalglass.try` and `vaalglass.throw` imports because zig 0.16.0 crashes when Wasm setjmp support is on.
- **Isolation.** The WASI shim gives the job on stdin, collects stdout up to 16 MiB, drops stderr and has no environment. The module has no network, shell, temporary files, native libraries or C modules. A probe bundle confirmed that each of these fails.
- **Bundle.** `bundle.bin` includes only the pinned passive tree, the clean source, the changed files for the patched version and `calc.lua`. Its format is in [`bundle.ts`](bundle.ts).

## Browser build measurements

The initial Node 24 measurements used an M5 Pro with `control.xml` and `three-sets.xml` one at a time. See the [local workerd comparison](../docs/vaalglass-expansion-plan.md#worker-feasibility) for the final single-tree bundle.

- Each job takes 6.6 s and has a peak of 365 MiB of Wasm memory.
- `runtime.wasm` is 0.4 MiB and `bundle.bin` is 33.4 MiB after removing older passive trees.
- The peak exceeds the [128 MB Workers memory limit](https://developers.cloudflare.com/workers/platform/limits/). The bundle exceeds the 25 MiB static file limit, so the reviewed release path streams it from R2.

## Licences

Lua 5.2.4 and luautf8 are MIT-licensed. The bundle carries PoB2's `LICENSE.md`, and the game data in it is subject to GGG's terms.
