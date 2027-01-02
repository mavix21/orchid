#![no_std]

use soroban_sdk::{contract, contractimpl, Env};

#[contract]
pub struct Fixture;

#[contractimpl]
impl Fixture {
    pub fn sequence(env: Env) -> u32 {
        env.ledger().sequence()
    }
}
