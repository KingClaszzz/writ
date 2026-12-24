extern crate std;

use super::*;
use endpoint_v2::Origin;
use soroban_sdk::{
    contract, contractimpl,
    testutils::{Address as _, Ledger, MockAuth, MockAuthInvoke},
    xdr::ToXdr,
    Address, Bytes, BytesN, Env, IntoVal, Symbol, Val, Vec,
};
use writ_agent::{Agent, AgentClient as AgentTestClient};

const SRC_EID: u32 = 40161;
const DAY_S: u64 = 86_400;
const DELAYS: [u64; 3] = [3_600, 600, 0];

// ---------- test doubles ----------

/// Stands in for the LayerZero endpoint: `verify` records a payload, `clear` consumes it once.
#[contract]
pub struct MockEndpoint;

#[contracttype]
enum EpKey {
    Verified(BytesN<32>),
    Skipped(Address, u64),
    Pending(Address),
}

#[contractimpl]
impl MockEndpoint {
    pub fn set_delegate(_env: Env, _oapp: Address, _new_delegate: Option<Address>) {}

    pub fn verify(env: Env, guid: BytesN<32>, message: Bytes) {
        let h: BytesN<32> = env.crypto().keccak256(&message).into();
        env.storage().persistent().set(&EpKey::Verified(guid), &h);
    }

    pub fn clear(env: Env, caller: Address, _origin: Origin, _receiver: Address, guid: BytesN<32>, message: Bytes) {
        caller.require_auth();
        let key = EpKey::Verified(guid);
        let stored: BytesN<32> = env.storage().persistent().get(&key).expect("PayloadHashNotFound");
        let h: BytesN<32> = env.crypto().keccak256(&message).into();
        assert_eq!(stored, h, "PayloadHashNotFound");
        env.storage().persistent().remove(&key);
    }

    pub fn skip(env: Env, caller: Address, receiver: Address, _src_eid: u32, sender: BytesN<32>, nonce: u64) {
        assert_eq!(caller, receiver, "Unauthorized");
        caller.require_auth();
        env.storage().persistent().set(&EpKey::Skipped(receiver, nonce), &sender);
    }

    pub fn skipped(env: Env, receiver: Address, nonce: u64) -> Option<BytesN<32>> {
        env.storage().persistent().get(&EpKey::Skipped(receiver, nonce))
    }

    /// Verified nonces above the gapless inbound nonce, as the real endpoint keeps them.
    pub fn pending_inbound_nonces(env: Env, receiver: Address, _src_eid: u32, _sender: BytesN<32>) -> Vec<u64> {
        env.storage().persistent().get(&EpKey::Pending(receiver)).unwrap_or(Vec::new(&env))
    }

    pub fn set_pending(env: Env, receiver: Address, nonces: Vec<u64>) {
        env.storage().persistent().set(&EpKey::Pending(receiver), &nonces);
    }
}

/// A target with one admin, like a Curve pool whose admin comes from its factory.
#[contract]
pub struct Pool;

#[contracttype]
enum PoolKey {
    Admin,
    Fee,
}

#[contractimpl]
impl Pool {
    pub fn __constructor(env: Env, admin: Address) {
        env.storage().instance().set(&PoolKey::Admin, &admin);
        env.storage().instance().set(&PoolKey::Fee, &1_000_000i128);
    }
    pub fn set_new_fee(env: Env, new_fee: i128, _offpeg: i128) {
        let admin: Address = env.storage().instance().get(&PoolKey::Admin).unwrap();
        admin.require_auth();
        env.storage().instance().set(&PoolKey::Fee, &new_fee);
    }
    pub fn stop_ramp_a(env: Env) {
        let admin: Address = env.storage().instance().get(&PoolKey::Admin).unwrap();
        admin.require_auth();
    }
    pub fn boom(_env: Env) {
        panic!("always fails");
    }
    pub fn fee(env: Env) -> i128 {
        env.storage().instance().get(&PoolKey::Fee).unwrap()
    }
}

// ---------- setup ----------

struct T<'a> {
    env: Env,
    relayer: RelayerClient<'a>,
    agent: Address,
    endpoint: MockEndpointClient<'a>,
    pool: PoolClient<'a>,
    guardian: Address,
    owner: Address,
    executor: Address,
    peer: BytesN<32>,
    guid_n: u8,
}

fn setup<'a>() -> T<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|l| l.timestamp = 1_766_000_000);

    let owner = Address::generate(&env);
    let guardian = Address::generate(&env);
    let executor = Address::generate(&env);
    let endpoint_id = env.register(MockEndpoint, ());
    let relayer_id = Address::generate(&env);
    let agent_id = env.register(Agent, (relayer_id.clone(),));
    let pool_id = env.register(Pool, (agent_id.clone(),));

    let f = |s: &str| Symbol::new(&env, s);
    let scopes: Vec<Scope> = Vec::from_array(
        &env,
        [
            Scope { lane: PARAMETER, target: pool_id.clone(), func: f("set_new_fee") },
            Scope { lane: PARAMETER, target: pool_id.clone(), func: f("boom") },
            Scope { lane: EMERGENCY, target: pool_id.clone(), func: f("stop_ramp_a") },
            Scope { lane: OWNERSHIP, target: pool_id.clone(), func: f("set_new_fee") },
        ],
    );
    let delays = Vec::from_array(&env, DELAYS);
    env.register_at(
        &relayer_id,
        Relayer,
        (&owner, &endpoint_id, &owner, &agent_id, &guardian, delays, scopes),
    );
    let relayer = RelayerClient::new(&env, &relayer_id);
    let peer = BytesN::from_array(&env, &[7u8; 32]);
    relayer.set_peer(&SRC_EID, &Some(peer.clone()), &owner);

    T {
        endpoint: MockEndpointClient::new(&env, &endpoint_id),
        pool: PoolClient::new(&env, &pool_id),
        agent: agent_id,
        relayer,
        guardian,
        owner,
        executor,
        peer,
        guid_n: 0,
        env,
    }
}

fn call(env: &Env, target: &Address, func: &str, args: Vec<Val>) -> Call {
    Call { target: target.clone(), func: Symbol::new(env, func), args }
}

fn body(env: &Env, calls: &[Call]) -> Bytes {
    let mut v: Vec<Call> = Vec::new(env);
    for c in calls {
        v.push_back(c.clone());
    }
    v.to_xdr(env)
}

fn envelope(env: &Env, lane: u8, nonce: u64, deadline: u64, body: &Bytes) -> Bytes {
    let mut m = Bytes::new(env);
    m.push_back(1);
    m.push_back(lane);
    m.extend_from_array(&nonce.to_be_bytes());
    m.extend_from_array(&deadline.to_be_bytes());
    m.append(body);
    m
}

impl<'a> T<'a> {
    fn now(&self) -> u64 {
        self.env.ledger().timestamp()
    }
    fn warp(&self, secs: u64) {
        self.env.ledger().with_mut(|l| {
            l.timestamp += secs;
            l.sequence_number += (secs / 5) as u32;
        });
    }
    fn fee_body(&self, fee: i128) -> Bytes {
        let args: Vec<Val> = (fee, 0i128).into_val(&self.env);
        body(&self.env, &[call(&self.env, &self.pool.address, "set_new_fee", args)])
    }
    /// Verifies a message at the mock endpoint and delivers it, like the LayerZero executor.
    fn deliver(&mut self, msg: &Bytes) -> Result<BytesN<32>, TryErr> {
        self.guid_n += 1;
        let guid = BytesN::from_array(&self.env, &[self.guid_n; 32]);
        self.endpoint.verify(&guid, msg);
        self.deliver_again(&guid, msg).map(|_| guid)
    }
    fn deliver_again(&self, guid: &BytesN<32>, msg: &Bytes) -> Result<(), TryErr> {
        let origin = Origin { src_eid: SRC_EID, sender: self.peer.clone(), nonce: self.guid_n as u64 };
        self.relayer.try_lz_receive(&self.executor, &origin, guid, msg, &Bytes::new(&self.env), &0i128).map(|_| ())
    }
    fn send(&mut self, lane: u8, nonce: u64, body: &Bytes) -> Result<BytesN<32>, TryErr> {
        let msg = envelope(&self.env, lane, nonce, self.now() + 7 * DAY_S, body);
        self.deliver(&msg)
    }
    fn status(&self, lane: u32, nonce: u64) -> Status {
        self.relayer.item(&lane, &nonce).unwrap().status
    }
}

type TryErr = Result<soroban_sdk::Error, soroban_sdk::InvokeError>;

fn fails<T: core::fmt::Debug>(r: Result<T, TryErr>, e: WritError) {
    fails_code(r, e as u32);
}

fn fails_code<T: core::fmt::Debug>(r: Result<T, TryErr>, code: u32) {
    assert_eq!(r.err(), Some(Ok(soroban_sdk::Error::from_contract_error(code))));
}

// LayerZero's OAppError codes, from oapp-stellar-contracts src/errors.rs.
const NO_PEER: u32 = 2001;
const ONLY_PEER: u32 = 2002;

// ---------- tests ----------

#[test]
fn vote_changes_fee_after_delay() {
    let mut t = setup();
    let b = t.fee_body(4_000_000);
    t.send(1, 0, &b).unwrap();

    let item = t.relayer.item(&PARAMETER, &0).unwrap();
    assert_eq!(item.status, Status::Queued);
    assert_eq!(item.eta, t.now() + DELAYS[1]);
    let h: BytesN<32> = t.env.crypto().keccak256(&b).into();
    assert_eq!(item.body_hash, h);
    assert_eq!(item.calls.len(), 1);

    fails(t.relayer.try_execute(&PARAMETER, &0), WritError::NotReady);
    t.warp(DELAYS[1] - 1);
    fails(t.relayer.try_execute(&PARAMETER, &0), WritError::NotReady);
    t.warp(1);
    t.relayer.execute(&PARAMETER, &0);

    assert_eq!(t.pool.fee(), 4_000_000);
    let done = t.relayer.item(&PARAMETER, &0).unwrap();
    assert_eq!(done.status, Status::Executed);
    assert_eq!(done.done_at, t.now());
    assert_eq!(t.relayer.nonces(&PARAMETER), (1, 1));
    fails(t.relayer.try_execute(&PARAMETER, &0), WritError::NotQueued);
}

#[test]
fn emergency_runs_without_delay() {
    let mut t = setup();
    let b = body(&t.env, &[call(&t.env, &t.pool.address, "stop_ramp_a", Vec::new(&t.env))]);
    t.send(2, 0, &b).unwrap();
    t.relayer.execute(&EMERGENCY, &0);
    assert_eq!(t.status(EMERGENCY, 0), Status::Executed);
}

#[test]
fn same_message_twice_is_refused() {
    let mut t = setup();
    let msg = envelope(&t.env, 1, 0, t.now() + DAY_S, &t.fee_body(5));
    let guid = t.deliver(&msg).unwrap();
    assert!(t.deliver_again(&guid, &msg).is_err());
    assert_eq!(t.relayer.nonces(&PARAMETER), (1, 0));
}

#[test]
fn wrong_sender_is_refused() {
    let t = setup();
    let msg = envelope(&t.env, 1, 0, t.now() + DAY_S, &t.fee_body(5));
    let guid = BytesN::from_array(&t.env, &[9u8; 32]);
    t.endpoint.verify(&guid, &msg);
    let origin = Origin { src_eid: SRC_EID, sender: BytesN::from_array(&t.env, &[8u8; 32]), nonce: 1 };
    let r = t.relayer.try_lz_receive(&t.executor, &origin, &guid, &msg, &Bytes::new(&t.env), &0i128);
    fails_code(r, ONLY_PEER);
    let other_chain = Origin { src_eid: 40245, sender: t.peer.clone(), nonce: 1 };
    let r = t.relayer.try_lz_receive(&t.executor, &other_chain, &guid, &msg, &Bytes::new(&t.env), &0i128);
    fails_code(r, NO_PEER);
    assert!(t.relayer.item(&PARAMETER, &0).is_none());
}

#[test]
fn nonce_gap_waits_for_the_earlier_message() {
    let mut t = setup();
    let later = envelope(&t.env, 1, 1, t.now() + DAY_S, &t.fee_body(7));
    t.guid_n = 50;
    let g_later = BytesN::from_array(&t.env, &[50u8; 32]);
    t.endpoint.verify(&g_later, &later);
    fails(t.deliver_again(&g_later, &later), WritError::NonceGap);

    t.send(1, 0, &t.fee_body(6)).unwrap();
    t.deliver_again(&g_later, &later).unwrap();
    assert_eq!(t.relayer.nonces(&PARAMETER), (2, 0));

    t.warp(DELAYS[1]);
    fails(t.relayer.try_execute(&PARAMETER, &1), WritError::OutOfOrder);
    t.relayer.execute(&PARAMETER, &0);
    t.relayer.execute(&PARAMETER, &1);
    assert_eq!(t.pool.fee(), 7);
}

#[test]
fn bad_envelopes_revert() {
    let mut t = setup();
    let b = t.fee_body(1);
    let mut short = Bytes::new(&t.env);
    short.extend_from_array(&[1u8, 1, 0, 0]);
    fails(t.deliver(&short), WritError::BadEnvelope);
    let mut v2 = envelope(&t.env, 1, 0, t.now() + DAY_S, &b);
    v2.set(0, 2);
    fails(t.deliver(&v2), WritError::BadEnvelope);
    fails(t.deliver(&envelope(&t.env, 3, 0, t.now() + DAY_S, &b)), WritError::BadEnvelope);
    assert_eq!(t.relayer.nonces(&PARAMETER), (0, 0));
}

#[test]
fn out_of_scope_call_is_rejected_and_lane_moves_on() {
    let mut t = setup();
    // stop_ramp_a is allowed on EMERGENCY, not on PARAMETER.
    let b = body(&t.env, &[call(&t.env, &t.pool.address, "stop_ramp_a", Vec::new(&t.env))]);
    t.send(1, 0, &b).unwrap();
    let item = t.relayer.item(&PARAMETER, &0).unwrap();
    assert_eq!(item.status, Status::Rejected);
    assert_eq!(item.reason, WritError::FunctionNotAllowed as u32);

    // A function name the scope never lists, including reserved ones.
    let b = body(&t.env, &[call(&t.env, &t.pool.address, "__constructor", Vec::new(&t.env))]);
    t.send(1, 1, &b).unwrap();
    assert_eq!(t.status(PARAMETER, 1), Status::Rejected);

    // A target that is not on the list.
    let stranger = t.env.register(Pool, (t.agent.clone(),));
    let args: Vec<Val> = (1i128, 0i128).into_val(&t.env);
    t.send(1, 2, &body(&t.env, &[call(&t.env, &stranger, "set_new_fee", args)])).unwrap();
    assert_eq!(t.status(PARAMETER, 2), Status::Rejected);

    t.send(1, 3, &t.fee_body(9)).unwrap();
    assert_eq!(t.relayer.nonces(&PARAMETER), (4, 3));
    t.warp(DELAYS[1]);
    t.relayer.execute(&PARAMETER, &3);
    assert_eq!(t.pool.fee(), 9);
}

#[test]
fn undecodable_body_is_rejected() {
    let mut t = setup();
    let mut junk = Bytes::new(&t.env);
    junk.extend_from_array(&[0xde, 0xad, 0xbe, 0xef, 1, 2, 3]);
    t.send(1, 0, &junk).unwrap();
    let item = t.relayer.item(&PARAMETER, &0).unwrap();
    assert_eq!(item.status, Status::Rejected);
    assert_eq!(item.reason, WritError::BadBody as u32);

    // Valid XDR of the wrong shape.
    let wrong: Bytes = 42u32.to_xdr(&t.env);
    t.send(1, 1, &wrong).unwrap();
    assert_eq!(t.status(PARAMETER, 1), Status::Rejected);

    // Empty list and too many calls.
    t.send(1, 2, &body(&t.env, &[])).unwrap();
    assert_eq!(t.relayer.item(&PARAMETER, &2).unwrap().reason, WritError::TooManyCalls as u32);
    let args: Vec<Val> = (1i128, 0i128).into_val(&t.env);
    let c = call(&t.env, &t.pool.address, "set_new_fee", args);
    let nine: std::vec::Vec<Call> = (0..9).map(|_| c.clone()).collect();
    t.send(1, 3, &body(&t.env, &nine)).unwrap();
    assert_eq!(t.relayer.item(&PARAMETER, &3).unwrap().reason, WritError::TooManyCalls as u32);
}

#[test]
fn deadlines() {
    let mut t = setup();
    // Deadline before the delay ends: consumed as expired on arrival.
    let msg = envelope(&t.env, 1, 0, t.now() + DELAYS[1] - 1, &t.fee_body(2));
    t.deliver(&msg).unwrap();
    assert_eq!(t.status(PARAMETER, 0), Status::Expired);

    // Queued, then the deadline passes before anyone executes it.
    let msg = envelope(&t.env, 1, 1, t.now() + DELAYS[1] + 10, &t.fee_body(3));
    t.deliver(&msg).unwrap();
    fails(t.relayer.try_expire(&PARAMETER, &1), WritError::NotExpired);
    t.warp(DELAYS[1] + 11);
    fails(t.relayer.try_execute(&PARAMETER, &1), WritError::Expired);
    t.relayer.expire(&PARAMETER, &1);
    assert_eq!(t.status(PARAMETER, 1), Status::Expired);
    assert_eq!(t.relayer.nonces(&PARAMETER), (2, 2));
    assert_eq!(t.pool.fee(), 1_000_000);
}

#[test]
fn far_deadline_is_rejected_and_lane_moves_on() {
    let mut t = setup();
    // No Broadcaster stamps a deadline past 21 days; such a message could only be forged.
    let b = body(&t.env, &[call(&t.env, &t.pool.address, "stop_ramp_a", Vec::new(&t.env))]);
    t.deliver(&envelope(&t.env, 2, 0, u64::MAX, &b)).unwrap();
    let item = t.relayer.item(&EMERGENCY, &0).unwrap();
    assert_eq!(item.status, Status::Rejected);
    assert_eq!(item.reason, WritError::DeadlineTooFar as u32);
    t.deliver(&envelope(&t.env, 2, 1, t.now() + 21 * DAY_S, &b)).unwrap();
    assert_eq!(t.status(EMERGENCY, 1), Status::Queued);
}

#[test]
fn failing_head_blocks_until_expired() {
    let mut t = setup();
    // A head item whose call always fails holds back the lane until its deadline, then anyone expires it.
    let args: Vec<Val> = (11i128, 0i128).into_val(&t.env);
    let b = body(&t.env, &[call(&t.env, &t.pool.address, "set_new_fee", args), call(&t.env, &t.pool.address, "boom", Vec::new(&t.env))]);
    t.deliver(&envelope(&t.env, 1, 0, t.now() + DAY_S, &b)).unwrap();
    t.send(1, 1, &t.fee_body(12)).unwrap();
    t.warp(DELAYS[1]);
    assert!(t.relayer.try_execute(&PARAMETER, &0).is_err());
    fails(t.relayer.try_execute(&PARAMETER, &1), WritError::OutOfOrder);
    t.warp(DAY_S);
    t.relayer.expire(&PARAMETER, &0);
    t.relayer.execute(&PARAMETER, &1);
    assert_eq!(t.pool.fee(), 12);
}

#[test]
fn failing_call_leaves_item_queued() {
    let mut t = setup();
    let args: Vec<Val> = (11i128, 0i128).into_val(&t.env);
    let b = body(
        &t.env,
        &[call(&t.env, &t.pool.address, "set_new_fee", args), call(&t.env, &t.pool.address, "boom", Vec::new(&t.env))],
    );
    t.send(1, 0, &b).unwrap();
    t.warp(DELAYS[1]);
    assert!(t.relayer.try_execute(&PARAMETER, &0).is_err());
    assert_eq!(t.status(PARAMETER, 0), Status::Queued);
    assert_eq!(t.pool.fee(), 1_000_000);
}

#[test]
fn lanes_are_independent() {
    let mut t = setup();
    let b = body(&t.env, &[call(&t.env, &t.pool.address, "boom", Vec::new(&t.env))]);
    t.send(1, 0, &b).unwrap();
    t.warp(DELAYS[1]);
    assert!(t.relayer.try_execute(&PARAMETER, &0).is_err());

    let e = body(&t.env, &[call(&t.env, &t.pool.address, "stop_ramp_a", Vec::new(&t.env))]);
    t.send(2, 0, &e).unwrap();
    t.relayer.execute(&EMERGENCY, &0);
    t.send(0, 0, &t.fee_body(12)).unwrap();
    t.warp(DELAYS[0]);
    t.relayer.execute(&OWNERSHIP, &0);
    assert_eq!(t.pool.fee(), 12);
}

#[test]
fn guardian_can_only_stop_before_eta() {
    let mut t = setup();
    t.send(1, 0, &t.fee_body(13)).unwrap();
    t.send(1, 1, &t.fee_body(14)).unwrap();

    // Nobody but the guardian can cancel.
    t.env.set_auths(&[]);
    assert!(t.relayer.try_cancel(&PARAMETER, &0).is_err());

    let g = t.guardian.clone();
    let rid = t.relayer.address.clone();
    let args0 = (PARAMETER, 0u64).into_val(&t.env);
    let invoke0 = MockAuthInvoke { contract: &rid, fn_name: "cancel", args: args0, sub_invokes: &[] };
    t.relayer.mock_auths(&[MockAuth { address: &g, invoke: &invoke0 }]).cancel(&PARAMETER, &0);
    assert_eq!(t.status(PARAMETER, 0), Status::Cancelled);
    assert_eq!(t.relayer.nonces(&PARAMETER), (2, 1));

    t.warp(DELAYS[1]);
    let args1 = (PARAMETER, 1u64).into_val(&t.env);
    let invoke1 = MockAuthInvoke { contract: &rid, fn_name: "cancel", args: args1, sub_invokes: &[] };
    fails(t.relayer.mock_auths(&[MockAuth { address: &g, invoke: &invoke1 }]).try_cancel(&PARAMETER, &1), WritError::TooLate);
    t.relayer.execute(&PARAMETER, &1);
    assert_eq!(t.pool.fee(), 14);
}

#[test]
fn guardian_can_skip_a_stuck_layerzero_nonce() {
    let t = setup();
    t.env.set_auths(&[]);
    assert!(t.relayer.try_skip(&SRC_EID, &1).is_err());

    let g = t.guardian.clone();
    let rid = t.relayer.address.clone();
    let args = (SRC_EID, 1u64).into_val(&t.env);
    let invoke = MockAuthInvoke { contract: &rid, fn_name: "skip", args, sub_invokes: &[] };
    // Nothing later is verified, so nonce 1 may not have been sent yet: skipping it would make
    // that future message unverifiable for good.
    fails(t.relayer.mock_auths(&[MockAuth { address: &g, invoke: &invoke }]).try_skip(&SRC_EID, &1), WritError::NothingToSkip);
    assert_eq!(t.endpoint.skipped(&rid, &1), None);

    t.env.mock_all_auths();
    t.endpoint.set_pending(&rid, &Vec::from_array(&t.env, [2u64]));
    t.env.set_auths(&[]);
    t.relayer.mock_auths(&[MockAuth { address: &g, invoke: &invoke }]).skip(&SRC_EID, &1);
    // The Relayer skips as itself, and only on the path from its peer.
    assert_eq!(t.endpoint.skipped(&rid, &1), Some(BytesN::from_array(&t.env, &[7u8; 32])));
    let args = (SRC_EID + 1, 2u64).into_val(&t.env);
    let invoke = MockAuthInvoke { contract: &rid, fn_name: "skip", args, sub_invokes: &[] };
    assert!(t.relayer.mock_auths(&[MockAuth { address: &g, invoke: &invoke }]).try_skip(&(SRC_EID + 1), &2).is_err());
}

#[test]
fn agent_obeys_only_the_relayer() {
    let t = setup();
    t.env.set_auths(&[]);
    let agent = AgentTestClient::new(&t.env, &t.agent);
    let args: Vec<Val> = (99i128, 0i128).into_val(&t.env);
    let mut calls = Vec::new(&t.env);
    calls.push_back(writ_agent::Call { target: t.pool.address.clone(), func: Symbol::new(&t.env, "set_new_fee"), args });
    assert!(agent.try_execute(&calls).is_err());
    assert!(t.pool.try_set_new_fee(&99, &0).is_err());
    assert_eq!(t.pool.fee(), 1_000_000);
}

#[test]
fn constructor_checks() {
    let env = Env::default();
    env.mock_all_auths();
    let owner = Address::generate(&env);
    let endpoint = env.register(MockEndpoint, ());
    let relayer_id = Address::generate(&env);
    let agent = env.register(Agent, (relayer_id.clone(),));
    let other_agent = env.register(Agent, (Address::generate(&env),));
    let pool = env.register(Pool, (agent.clone(),));
    let f = Symbol::new(&env, "set_new_fee");
    let good = Vec::from_array(&env, [Scope { lane: PARAMETER, target: pool.clone(), func: f.clone() }]);
    let try_deploy = |agent: &Address, delays: [u64; 3], scopes: Vec<Scope>| {
        let id = relayer_id.clone();
        std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            env.register_at(&id, Relayer, (&owner, &endpoint, &owner, agent, &owner, Vec::from_array(&env, delays), scopes));
        }))
        .is_ok()
    };
    assert!(!try_deploy(&other_agent, DELAYS, good.clone()));
    assert!(!try_deploy(&agent, [30, 600, 0], good.clone()));
    assert!(!try_deploy(&agent, [3_600, 600, 5], good.clone()));
    assert!(!try_deploy(&agent, [3_600, 15 * DAY_S, 0], good.clone()));
    assert!(!try_deploy(&agent, DELAYS, Vec::new(&env)));
    let to_agent = Vec::from_array(&env, [Scope { lane: OWNERSHIP, target: agent.clone(), func: Symbol::new(&env, "set_relayer") }]);
    assert!(!try_deploy(&agent, DELAYS, to_agent));
    let to_self = Vec::from_array(&env, [Scope { lane: OWNERSHIP, target: relayer_id.clone(), func: f.clone() }]);
    assert!(!try_deploy(&agent, DELAYS, to_self));
    assert!(try_deploy(&agent, DELAYS, good));
}

/// Valid XDR whose elements are not calls: decoded lazily, so the Agent must check each one.
#[contracttype]
#[derive(Clone)]
pub struct BadCall {
    pub target: u32,
    pub func: Symbol,
    pub args: Vec<Val>,
}

#[test]
fn wrong_element_body_is_rejected() {
    let mut t = setup();
    let v: Vec<u32> = Vec::from_array(&t.env, [42u32]);
    t.send(1, 0, &v.to_xdr(&t.env)).unwrap();
    let it = t.relayer.item(&PARAMETER, &0).unwrap();
    assert_eq!(it.status, Status::Rejected);
    assert_eq!(it.reason, WritError::BadBody as u32);
    assert_eq!(t.relayer.nonces(&PARAMETER), (1, 1));

    let mut bad: Vec<BadCall> = Vec::new(&t.env);
    bad.push_back(BadCall { target: 5, func: Symbol::new(&t.env, "set_new_fee"), args: Vec::new(&t.env) });
    t.send(1, 1, &bad.to_xdr(&t.env)).unwrap();
    assert_eq!(t.relayer.item(&PARAMETER, &1).unwrap().reason, WritError::BadBody as u32);

    // The lane is not blocked.
    t.send(1, 2, &t.fee_body(5)).unwrap();
    assert_eq!(t.status(PARAMETER, 2), Status::Queued);
}

#[test]
fn full_path_without_mocked_auth() {
    let mut t = setup();
    t.send(1, 0, &t.fee_body(4_000_000)).unwrap();
    t.warp(DELAYS[1]);
    // No mocks: Relayer -> Agent (invoker auth) -> Pool (admin = Agent, invoker auth).
    t.env.set_auths(&[]);
    t.relayer.execute(&PARAMETER, &0);
    assert_eq!(t.pool.fee(), 4_000_000);
}

#[test]
fn a_second_packet_with_a_used_nonce_is_refused() {
    let mut t = setup();
    t.send(1, 0, &t.fee_body(5)).unwrap();
    // A different verified packet that reuses lane nonce 0.
    let msg = envelope(&t.env, 1, 0, t.now() + DAY_S, &t.fee_body(6));
    fails(t.deliver(&msg), WritError::NonceUsed);
    assert_eq!(t.relayer.nonces(&PARAMETER), (1, 0));
}

#[test]
fn advance_is_bounded_and_resumable() {
    let mut t = setup();
    // Item 0 will be stuck (its call always fails); 40 rejected items queue up behind it.
    let stuck = body(&t.env, &[call(&t.env, &t.pool.address, "boom", Vec::new(&t.env))]);
    let deadline = t.now() + DELAYS[1] + 60;
    t.deliver(&envelope(&t.env, 1, 0, deadline, &stuck)).unwrap();
    let junk = Bytes::from_array(&t.env, &[1, 2, 3]);
    for n in 1..=40u64 {
        t.send(1, n, &junk).unwrap();
    }
    assert_eq!(t.relayer.nonces(&PARAMETER), (41, 0));
    t.warp(DELAYS[1] + 61);
    t.relayer.expire(&PARAMETER, &0);
    assert_eq!(t.relayer.nonces(&PARAMETER).1, MAX_ADVANCE as u64);
    assert_eq!(t.relayer.advance(&PARAMETER), 41);
}
