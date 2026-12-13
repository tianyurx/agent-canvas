# Vendored Switchboard routing modules

Universal Agent Canvas vendors five TypeScript modules from Switchboard's
[`src/core` at commit `0b899acb6b7c7b0d716127e1f6b162646dae7363`](https://github.com/ruban-24/switchboard/tree/0b899acb6b7c7b0d716127e1f6b162646dae7363/src/core).

- `classification-diagnostics.ts`
- `config.ts`
- `policy.ts`
- `types.ts`
- `validate.ts`

These modules apply Switchboard's model and reasoning effort policy to a
classification supplied by Canvas. The vendor subset contains the policy code
and its local dependencies.

Canvas changes `policy.ts` to use `[...ordered].reverse()` for ES2022
compatibility. The copy preserves the non-mutating behavior of the upstream
`ordered.toReversed()`.

Switchboard is available under the Apache License, Version 2.0. The upstream
[LICENSE](LICENSE) and [NOTICE](NOTICE) are reproduced alongside the source.
