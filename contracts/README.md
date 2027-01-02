# Soroban contracts

`link-escrow` is for local tests only. It supports funding and returning a single payment link. Claims are unavailable. Do not deploy it or send it real funds. The constructor expects a verified USDC Stellar Asset Contract and its issuer. The deployment example below uses only the fixture.

Run commands here with [rustup](https://rustup.rs/) and the [Stellar CLI 30.1.0 release binary](https://github.com/stellar/stellar-cli/releases/tag/v30.1.0). Cargo picks up the pinned compiler, components and Wasm target in this directory. The fixture exposes the ledger sequence so the build produces a real contract spec.

- Run `cargo test --locked` for native SDK tests. Append `-p fixture` to select a crate.
- Run `cargo fmt --all` to format.
- Run `sh verify.sh` for the same checks as CI, including Clippy and the optimized release build. To rebuild just the Wasm, run `stellar contract build --locked --optimize`.

## Bindings and deployment

After `bun install` at the repo root, generate bindings offline with the wallet's Stellar SDK. From this directory run

```sh
wasm=target/wasm32v1-none/release/fixture.wasm
(cd ../packages/wallet && bun run stellar-js generate --wasm "../../contracts/$wasm" --output-dir ../../contracts/target/bindings)
```

Keep generated clients behind `packages/wallet/src/stellar`. Supply the contract ID, passphrase and RPC URL for the same network. Web code uses the wallet's public API. Keep signing on the device.

For local development, run `stellar container start local` with Docker and wait for the node to be ready. Use an existing funded development identity. To deploy to testnet instead, set `network=testnet` and use a testnet identity. Run from this directory with the same Wasm path as above.

```sh
network=local
stellar contract deploy --network "$network" --source dev --wasm "$wasm"
```

Use the returned contract ID with the bindings. CI needs no identity or network deployment.
