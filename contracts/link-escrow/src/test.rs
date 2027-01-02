use super::*;
use soroban_sdk::{
    testutils::{
        storage::{Instance, Persistent},
        Address as _, Deployer, Events, Ledger, MockAuth, MockAuthInvoke,
    },
    token::StellarAssetClient,
    vec, xdr, IntoVal, InvokeError, Symbol, Val,
};

fn authorize(env: &Env, signer: &Address, invocation: MockAuthInvoke) {
    let xdr::ScAddress::Account(id) = signer.into() else {
        panic!()
    };
    env.host().set_source_account(id).unwrap();
    env.set_auths(&[xdr::SorobanAuthorizationEntry {
        credentials: xdr::SorobanCredentials::SourceAccount,
        root_invocation: invocation.into(),
    }]);
}

struct Fixture {
    env: Env,
    admin: Address,
    issuer: Address,
    sender: Address,
    token: Address,
    escrow: Address,
    key: BytesN<32>,
}

impl Fixture {
    fn new() -> Self {
        let env = Env::default();
        env.ledger().set_base_reserve(0);
        env.ledger().set_timestamp(100);
        let admin = Address::generate(&env);
        let asset = env.register_stellar_asset_contract_v2(admin.clone());
        asset.issuer().set_flag(xdr::AccountFlags::RevocableFlag);
        let token = asset.address();
        let sender = env
            .register_stellar_asset_contract_v2(admin.clone())
            .issuer()
            .address();
        let sac = StellarAssetClient::new(&env, &token);
        authorize(
            &env,
            &sender,
            MockAuthInvoke {
                contract: &token,
                fn_name: "trust",
                args: (&sender,).into_val(&env),
                sub_invokes: &[],
            },
        );
        sac.trust(&sender);
        sac.mock_auths(&[MockAuth {
            address: &admin,
            invoke: &MockAuthInvoke {
                contract: &token,
                fn_name: "mint",
                args: (&sender, 100_i128).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .mint(&sender, &100);
        let escrow = env.register(LinkEscrow, (&token, asset.issuer().address()));
        let key = BytesN::from_array(&env, &[1; 32]);
        Self {
            env,
            admin,
            issuer: asset.issuer().address(),
            sender,
            token,
            escrow,
            key,
        }
    }

    fn client(&self) -> LinkEscrowClient<'_> {
        LinkEscrowClient::new(&self.env, &self.escrow)
    }

    fn balances(&self) -> (i128, i128) {
        let sac = StellarAssetClient::new(&self.env, &self.token);
        (sac.balance(&self.sender), sac.balance(&self.escrow))
    }

    fn approve(&self, amount: i128, expiry: u64) {
        self.approve_key(&self.key, amount, expiry);
    }

    fn approve_key(&self, key: &BytesN<32>, amount: i128, expiry: u64) {
        authorize(
            &self.env,
            &self.sender,
            MockAuthInvoke {
                contract: &self.escrow,
                fn_name: "create",
                args: (&self.sender, key, amount, expiry, 0u32, None::<BytesN<32>>)
                    .into_val(&self.env),
                sub_invokes: &[MockAuthInvoke {
                    contract: &self.token,
                    fn_name: "transfer",
                    args: (&self.sender, &self.escrow, amount).into_val(&self.env),
                    sub_invokes: &[],
                }],
            },
        );
    }

    fn event(&self, name: &str, data: Val) {
        assert_eq!(
            self.env.events().all().filter_by_contract(&self.escrow),
            vec![
                &self.env,
                (
                    self.escrow.clone(),
                    (Symbol::new(&self.env, name), &self.key).into_val(&self.env),
                    data
                )
            ]
        );
    }

    fn no_event(&self) {
        assert!(self
            .env
            .events()
            .all()
            .filter_by_contract(&self.escrow)
            .events()
            .is_empty());
    }

    fn approve_reclaim(&self, signer: &Address) {
        authorize(
            &self.env,
            signer,
            MockAuthInvoke {
                contract: &self.escrow,
                fn_name: "reclaim",
                args: (&self.key,).into_val(&self.env),
                sub_invokes: &[],
            },
        );
    }
}

#[test]
fn funding_requires_approval_of_terms_and_exact_debit() {
    let f = Fixture::new();
    let client = f.client();
    assert_eq!(
        client.try_refund_expired(&f.key),
        Err(Ok(Error::MissingLink))
    );
    let create = || client.try_create(&f.sender, &f.key, &40, &200, &0, &None);
    assert_eq!(create(), Err(Err(InvokeError::Abort)));
    f.approve(40, 201);
    assert_eq!(create(), Err(Err(InvokeError::Abort)));
    authorize(
        &f.env,
        &f.sender,
        MockAuthInvoke {
            contract: &f.escrow,
            fn_name: "create",
            args: (&f.sender, &f.key, 40i128, 200u64, 0u32, None::<BytesN<32>>).into_val(&f.env),
            sub_invokes: &[],
        },
    );
    assert_eq!(create(), Err(Err(InvokeError::Abort)));
    assert_eq!(client.link(&f.key), None);
    assert_eq!(f.balances(), (100, 0));
    f.approve(40, 200);
    client.create(&f.sender, &f.key, &40, &200, &0, &None);
    f.event(
        "created",
        (&f.sender, 40i128, 200u64, 0u32, None::<BytesN<32>>).into_val(&f.env),
    );
    assert_eq!(f.balances(), (60, 40));
    assert_eq!(
        client.link(&f.key),
        Some(Link {
            sender: f.sender,
            amount: 40,
            expires_at: 200,
            hold_seconds: 0,
            guardian: None,
            state: State::Open,
        })
    );
}

#[test]
fn competing_returns_pay_once_and_keep_the_key_consumed() {
    for time in [199, 200, 201] {
        let actions = || [State::Reclaimed, State::Refunded];
        for sequence in actions().into_iter().flat_map(|first| {
            actions()
                .into_iter()
                .map(move |second| [first.clone(), second])
        }) {
            let f = Fixture::new();
            let client = f.client();
            f.approve(40, 200);
            client.create(&f.sender, &f.key, &40, &200, &0, &None);
            let mut expected = client.link(&f.key).unwrap();
            f.env.ledger().set_timestamp(time);
            for action in sequence {
                let reclaim = action == State::Reclaimed;
                let result = if reclaim {
                    f.approve_reclaim(&f.sender);
                    client.try_reclaim(&f.key)
                } else {
                    f.env.set_auths(&[]);
                    client.try_refund_expired(&f.key)
                };
                let outcome = if expected.state != State::Open {
                    Err(Ok(Error::WrongState))
                } else if !reclaim && time < 200 {
                    Err(Ok(Error::EarlyAction))
                } else {
                    expected.state = action;
                    Ok(Ok(()))
                };
                assert_eq!(result, outcome);
                if result.is_ok() {
                    f.event(
                        if reclaim { "reclaimed" } else { "refunded" },
                        (&f.sender,).into_val(&f.env),
                    );
                } else {
                    f.no_event();
                }
                assert_eq!(client.link(&f.key).as_ref(), Some(&expected));
                let balances = if expected.state == State::Open {
                    (60, 40)
                } else {
                    (100, 0)
                };
                assert_eq!(f.balances(), balances);
            }
            f.approve(30, 300);
            assert_eq!(
                client.try_create(&f.sender, &f.key, &30, &300, &0, &None),
                Err(Ok(Error::DuplicateKey))
            );
            assert_eq!(client.link(&f.key).as_ref(), Some(&expected));
        }
    }
}

#[test]
fn constructor_rejects_invalid_asset_endpoints() {
    let f = Fixture::new();
    for (case, token, issuer) in [
        ("non-SAC contract", &f.escrow, &f.issuer),
        ("contract issuer", &f.token, &f.escrow),
    ] {
        let result = f.env.as_contract(&f.escrow, || {
            LinkEscrow::__constructor(f.env.clone(), token.clone(), issuer.clone())
        });
        assert_eq!(result, Err(Error::InvalidAddress), "{case}");
    }
}

#[test]
fn invalid_terms_cannot_fund_a_link() {
    let f = Fixture::new();
    let client = f.client();
    for (case, sender, amount, expiry, hold, guardian, error) in [
        (
            "issuer sender",
            &f.issuer,
            1,
            200,
            0,
            None,
            Error::InvalidAddress,
        ),
        (
            "contract sender",
            &f.escrow,
            1,
            200,
            0,
            None,
            Error::InvalidAddress,
        ),
        (
            "zero amount",
            &f.sender,
            0,
            200,
            0,
            None,
            Error::InvalidAmount,
        ),
        (
            "negative amount",
            &f.sender,
            -1,
            200,
            0,
            None,
            Error::InvalidAmount,
        ),
        (
            "above i64 limit",
            &f.sender,
            i128::from(i64::MAX) + 1,
            200,
            0,
            None,
            Error::InvalidAmount,
        ),
        ("past expiry", &f.sender, 1, 99, 0, None, Error::InvalidTime),
        ("expiry now", &f.sender, 1, 100, 0, None, Error::InvalidTime),
        (
            "over 90 days",
            &f.sender,
            1,
            7_776_101,
            0,
            None,
            Error::InvalidTime,
        ),
        ("hold", &f.sender, 1, 200, 1, None, Error::InvalidHold),
        (
            "guardian",
            &f.sender,
            1,
            200,
            0,
            Some(BytesN::from_array(&f.env, &[2; 32])),
            Error::InvalidGuardian,
        ),
    ] {
        assert_eq!(
            client.try_create(sender, &f.key, &amount, &expiry, &hold, &guardian),
            Err(Ok(error)),
            "{case}"
        );
        f.no_event();
        assert_eq!(client.link(&f.key), None);
        assert_eq!(f.balances(), (100, 0));
    }
}

#[test]
fn persistent_key_and_instance_cover_expiry_plus_a_day() {
    let f = Fixture::new();
    let client = f.client();
    f.env.ledger().set_max_entry_ttl(1_572_479);
    assert_eq!(
        client.try_create(&f.sender, &f.key, &1, &7_776_100, &0, &None),
        Err(Ok(Error::TtlLimit))
    );
    f.env.ledger().set_max_entry_ttl(1_572_480);
    f.approve(1, 7_776_099);
    client.create(&f.sender, &f.key, &1, &7_776_099, &0, &None);
    let short_key = BytesN::from_array(&f.env, &[2; 32]);
    f.approve_key(&short_key, 30, 200);
    client.create(&f.sender, &short_key, &30, &200, &0, &None);
    assert_eq!(f.balances(), (69, 31));
    let short_link = client.link(&short_key).unwrap();
    f.approve_reclaim(&f.sender);
    client.reclaim(&f.key);
    assert_eq!(f.balances(), (70, 30));
    assert_eq!(client.link(&short_key), Some(short_link));
    assert_eq!(f.env.deployer().get_contract_code_ttl(&f.escrow), 1_572_480);
    f.env.as_contract(&f.escrow, || {
        assert_eq!(
            f.env
                .storage()
                .persistent()
                .get_ttl(&Key::Link(f.key.clone())),
            1_572_480
        );
        assert_eq!(f.env.storage().instance().get_ttl(), 1_572_480);
    });
    f.env.ledger().set_sequence_number(1_572_481);
    f.env.ledger().set_timestamp(8_000_000);
    f.approve(10, 8_000_100);
    assert_eq!(
        client.try_create(&f.sender, &f.key, &10, &8_000_100, &0, &None),
        Err(Ok(Error::DuplicateKey))
    );
    assert_eq!(client.link(&f.key).unwrap().state, State::Reclaimed);
    assert_eq!(f.balances(), (70, 30));
}

#[test]
fn failed_debit_and_blocked_return_roll_back() {
    let f = Fixture::new();
    let client = f.client();
    f.approve(101, 200);
    assert!(matches!(
        client.try_create(&f.sender, &f.key, &101, &200, &0, &None),
        Err(Err(InvokeError::Contract(_)))
    ));
    f.no_event();
    assert_eq!(client.link(&f.key), None);
    assert_eq!(f.balances(), (100, 0));
    f.approve(40, 200);
    client.create(&f.sender, &f.key, &40, &200, &0, &None);
    let open = client.link(&f.key);
    f.approve_reclaim(&f.issuer);
    assert_eq!(client.try_reclaim(&f.key), Err(Err(InvokeError::Abort)));
    f.no_event();
    assert_eq!(client.link(&f.key), open);
    assert_eq!(f.balances(), (60, 40));
    let allow = |authorized: bool| {
        StellarAssetClient::new(&f.env, &f.token)
            .mock_auths(&[MockAuth {
                address: &f.admin,
                invoke: &MockAuthInvoke {
                    contract: &f.token,
                    fn_name: "set_authorized",
                    args: (&f.sender, authorized).into_val(&f.env),
                    sub_invokes: &[],
                },
            }])
            .set_authorized(&f.sender, &authorized);
    };
    allow(false);
    f.approve_reclaim(&f.sender);
    assert!(matches!(
        client.try_reclaim(&f.key),
        Err(Err(InvokeError::Contract(_)))
    ));
    f.no_event();
    assert_eq!(client.link(&f.key), open);
    assert_eq!(f.balances(), (60, 40));
    allow(true);
    f.env.ledger().set_timestamp(200);
    client.refund_expired(&f.key);
    assert_eq!(f.balances(), (100, 0));
}
