set -eu

stellar --version | grep '^stellar 30\.1\.0 '
cargo fmt --all --check
cargo clippy --locked --workspace --all-targets -- -D warnings
cargo test --locked --workspace
stellar contract build --locked --optimize
