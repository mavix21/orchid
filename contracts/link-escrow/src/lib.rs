#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, BytesN,
    Env, Executable,
};

#[cfg(test)]
mod test;

#[contract]
pub struct LinkEscrow;

#[contracttype]
enum Key {
    Token,
    Issuer,
    Link(BytesN<32>),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub enum State {
    Open,
    Reclaimed,
    Refunded,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Link {
    pub sender: Address,
    pub amount: i128,
    pub expires_at: u64,
    pub hold_seconds: u32,
    pub guardian: Option<BytesN<32>>,
    pub state: State,
}

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    InvalidAddress = 1000,
    InvalidAmount = 1001,
    InvalidTime = 1002,
    InvalidHold = 1003,
    DuplicateKey = 1005,
    MissingLink = 1006,
    WrongState = 1007,
    EarlyAction = 1008,
    InvalidGuardian = 1009,
    TtlLimit = 1011,
}

#[contractevent(data_format = "vec")]
pub struct Created {
    #[topic]
    pub link_key: BytesN<32>,
    pub sender: Address,
    pub amount: i128,
    pub expires_at: u64,
    pub hold_seconds: u32,
    pub guardian: Option<BytesN<32>>,
}

#[contractevent(data_format = "vec")]
pub struct Reclaimed {
    #[topic]
    pub link_key: BytesN<32>,
    pub sender: Address,
}

#[contractevent(data_format = "vec")]
pub struct Refunded {
    #[topic]
    pub link_key: BytesN<32>,
    pub sender: Address,
}

fn open_link(env: &Env, link_key: &BytesN<32>) -> Result<Link, Error> {
    let link = LinkEscrow::link(env.clone(), link_key.clone()).ok_or(Error::MissingLink)?;
    if link.state != State::Open {
        return Err(Error::WrongState);
    }
    Ok(link)
}

fn return_funds(env: &Env, link_key: &BytesN<32>, link: &Link) {
    env.storage()
        .persistent()
        .set(&Key::Link(link_key.clone()), link);
    token(env).transfer(&env.current_contract_address(), &link.sender, &link.amount);
}

fn token(env: &Env) -> token::Client<'_> {
    token::Client::new(env, &env.storage().instance().get(&Key::Token).unwrap())
}

fn link_ttl(env: &Env, expires_at: u64) -> Result<u32, Error> {
    let remaining = expires_at
        .checked_sub(env.ledger().timestamp())
        .filter(|seconds| (1..=90 * 86400).contains(seconds))
        .ok_or(Error::InvalidTime)?;
    let ttl = u32::try_from(remaining.div_ceil(5))
        .ok()
        .and_then(|ledgers| ledgers.checked_add(17280))
        .filter(|ttl| *ttl <= env.storage().max_ttl())
        .ok_or(Error::TtlLimit)?;
    Ok(ttl)
}

#[contractimpl]
impl LinkEscrow {
    pub fn __constructor(env: Env, token: Address, issuer: Address) -> Result<(), Error> {
        if !matches!(token.executable(), Some(Executable::StellarAsset))
            || !matches!(issuer.executable(), Some(Executable::Account))
        {
            return Err(Error::InvalidAddress);
        }
        env.storage().instance().set(&Key::Token, &token);
        env.storage().instance().set(&Key::Issuer, &issuer);
        Ok(())
    }

    pub fn link(env: Env, link_key: BytesN<32>) -> Option<Link> {
        env.storage().persistent().get(&Key::Link(link_key))
    }

    pub fn create(
        env: Env,
        sender: Address,
        link_key: BytesN<32>,
        amount: i128,
        expires_at: u64,
        hold_seconds: u32,
        guardian: Option<BytesN<32>>,
    ) -> Result<(), Error> {
        let storage = env.storage();
        let issuer: Address = storage.instance().get(&Key::Issuer).unwrap();
        if sender == issuer || !matches!(sender.executable(), Some(Executable::Account)) {
            return Err(Error::InvalidAddress);
        }
        if !(1..=i128::from(i64::MAX)).contains(&amount) {
            return Err(Error::InvalidAmount);
        }
        if hold_seconds != 0 {
            return Err(Error::InvalidHold);
        }
        if guardian.is_some() {
            return Err(Error::InvalidGuardian);
        }
        let ttl = link_ttl(&env, expires_at)?;
        let key = Key::Link(link_key.clone());
        if storage.persistent().has(&key) {
            return Err(Error::DuplicateKey);
        }
        sender.require_auth();
        storage.persistent().set(
            &key,
            &Link {
                sender: sender.clone(),
                amount,
                expires_at,
                hold_seconds,
                guardian: guardian.clone(),
                state: State::Open,
            },
        );
        storage.persistent().extend_ttl(&key, ttl, ttl);
        storage.instance().extend_ttl(ttl, ttl);
        token(&env).transfer(&sender, env.current_contract_address(), &amount);
        Created {
            link_key,
            sender,
            amount,
            expires_at,
            hold_seconds,
            guardian,
        }
        .publish(&env);
        Ok(())
    }

    pub fn reclaim(env: Env, link_key: BytesN<32>) -> Result<(), Error> {
        let mut link = open_link(&env, &link_key)?;
        link.sender.require_auth();
        link.state = State::Reclaimed;
        return_funds(&env, &link_key, &link);
        Reclaimed {
            link_key,
            sender: link.sender,
        }
        .publish(&env);
        Ok(())
    }

    pub fn refund_expired(env: Env, link_key: BytesN<32>) -> Result<(), Error> {
        let mut link = open_link(&env, &link_key)?;
        if env.ledger().timestamp() < link.expires_at {
            return Err(Error::EarlyAction);
        }
        link.state = State::Refunded;
        return_funds(&env, &link_key, &link);
        Refunded {
            link_key,
            sender: link.sender,
        }
        .publish(&env);
        Ok(())
    }
}
