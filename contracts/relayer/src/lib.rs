//! Writ Relayer: receives governance messages over LayerZero, holds them for a delay,
//! and hands them to the Agent once the delay is over.
//!
//! Message = 18-byte header + body.
//!   byte 0      version (1)
//!   byte 1      lane: 0 OWNERSHIP, 1 PARAMETER, 2 EMERGENCY
//!   bytes 2-9   nonce, big-endian u64, one sequence per lane
//!   bytes 10-17 deadline, big-endian u64, unix seconds
//!   bytes 18-   body: XDR of Vec<Call>
//!
//! The generated `lz_receive` (see `#[oapp]`) checks the executor's auth, checks that the
//! sender is the peer for the source chain, and clears the payload at the endpoint before
//! `__lz_receive` runs, so each verified message is processed once.
#![no_std]

use common_macros::{contract_impl, lz_contract};
use endpoint_v2::{MessagingChannelClient, Origin};
use oapp::{
    oapp_core::{get_peer_or_panic, init_ownable_oapp, OAppCore},
    oapp_receiver::LzReceiveInternal,
};
use oapp_macros::oapp;
use soroban_sdk::{
    contractclient, contracterror, contractevent, contracttype, panic_with_error, Address, Bytes, BytesN, Env,
    Symbol, Val, Vec,
};

pub const VERSION: u32 = 1;
pub const HEADER_LEN: u32 = 18;
pub const LANES: u32 = 3;
pub const OWNERSHIP: u32 = 0;
pub const PARAMETER: u32 = 1;
pub const EMERGENCY: u32 = 2;
pub const MAX_CALLS: u32 = 8;
pub const MAX_BODY: u32 = 8_192;
pub const MIN_DELAY: u64 = 60;
/// Below the Broadcaster's longest message lifetime (MAX_TTL), so a lane's messages can outlive its delay.
pub const MAX_DELAY: u64 = 14 * 86_400;
/// The Broadcaster's longest message lifetime. A later deadline can only come from a forged message.
pub const MAX_TTL: u64 = 21 * 86_400;
/// How many final items one call moves the execution pointer past. `advance` continues.
pub const MAX_ADVANCE: u32 = 32;

// Ledgers close about every 5 s. The instance, items and scope entries are extended to 30 days
// when written or used; `npm run keepalive` extends everything before a long quiet period.
const TTL_THRESHOLD: u32 = 17_280 * 25;
const TTL_EXTEND: u32 = 17_280 * 30;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Call {
    pub target: Address,
    pub func: Symbol,
    pub args: Vec<Val>,
}

/// One allowed (lane, target, function) triple.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Scope {
    pub lane: u32,
    pub target: Address,
    pub func: Symbol,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Status {
    Queued,
    Executed,
    Cancelled,
    Expired,
    Rejected,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Item {
    pub status: Status,
    /// Error code when `Rejected`, 0 otherwise.
    pub reason: u32,
    pub guid: BytesN<32>,
    /// keccak256 of the body, the same hash the Broadcaster stores on the EVM side.
    pub body_hash: BytesN<32>,
    pub calls: Vec<Call>,
    pub deadline: u64,
    pub eta: u64,
    pub queued_at: u64,
    pub queued_ledger: u32,
    pub done_at: u64,
    pub done_ledger: u32,
}

/// A message arrived and is waiting for its eta.
#[contractevent]
pub struct Queued {
    #[topic]
    pub lane: u32,
    #[topic]
    pub nonce: u64,
    pub guid: BytesN<32>,
    pub body_hash: BytesN<32>,
    pub eta: u64,
    pub deadline: u64,
}

/// An item reached a final status: Executed, Cancelled, Expired or Rejected.
#[contractevent]
pub struct Settled {
    #[topic]
    pub lane: u32,
    #[topic]
    pub nonce: u64,
    pub status: Status,
    pub reason: u32,
    pub guid: BytesN<32>,
    pub body_hash: BytesN<32>,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum WritError {
    BadEnvelope = 101,
    NonceUsed = 102,
    NonceGap = 103,
    NotQueued = 104,
    NotReady = 105,
    Expired = 106,
    OutOfOrder = 107,
    FunctionNotAllowed = 108,
    BadBody = 109,
    TooManyCalls = 110,
    TooLate = 111,
    NotExpired = 112,
    DelayOutOfBounds = 113,
    BadScope = 114,
    AgentMismatch = 115,
    NoItem = 116,
    DeadlineTooFar = 117,
    NothingToSkip = 118,
}

#[contracttype]
enum Key {
    Agent,
    Guardian,
    Delay(u32),
    NextQueue(u32),
    NextExec(u32),
    Allowed(u32, Address, Symbol),
    Item(u32, u64),
}

#[contractclient(name = "AgentClient")]
pub trait AgentApi {
    fn relayer(env: Env) -> Address;
    fn execute(env: Env, calls: Vec<Call>);
    fn decode(env: Env, body: Bytes) -> Vec<Call>;
}

#[lz_contract]
#[oapp]
pub struct Relayer;

#[contract_impl]
impl Relayer {
    /// `owner` and `delegate` are LayerZero roles (peers, endpoint config). The deploy script
    /// sets the peer and receive config, then removes both so no key can change them.
    /// `delays` is [OWNERSHIP, PARAMETER, EMERGENCY] in seconds; EMERGENCY must be 0.
    pub fn __constructor(
        env: &Env,
        owner: &Address,
        endpoint: &Address,
        delegate: &Address,
        agent: &Address,
        guardian: &Address,
        delays: &Vec<u64>,
        scopes: &Vec<Scope>,
    ) {
        init_ownable_oapp::<Self>(env, owner, endpoint, delegate);

        let me = env.current_contract_address();
        if AgentClient::new(env, agent).relayer() != me {
            panic_with_error!(env, WritError::AgentMismatch);
        }
        if delays.len() != LANES {
            panic_with_error!(env, WritError::DelayOutOfBounds);
        }
        for lane in 0..LANES {
            let d = delays.get_unchecked(lane);
            let ok = if lane == EMERGENCY { d == 0 } else { (MIN_DELAY..=MAX_DELAY).contains(&d) };
            if !ok {
                panic_with_error!(env, WritError::DelayOutOfBounds);
            }
        }
        if scopes.is_empty() {
            panic_with_error!(env, WritError::BadScope);
        }
        for s in scopes.iter() {
            if s.lane >= LANES || s.target == me || s.target == *agent || s.target == *endpoint {
                panic_with_error!(env, WritError::BadScope);
            }
            let k = Key::Allowed(s.lane, s.target, s.func);
            env.storage().persistent().set(&k, &true);
            env.storage().persistent().extend_ttl(&k, TTL_THRESHOLD, TTL_EXTEND);
        }

        let st = env.storage().instance();
        st.set(&Key::Agent, agent);
        st.set(&Key::Guardian, guardian);
        for lane in 0..LANES {
            st.set(&Key::Delay(lane), &delays.get_unchecked(lane));
            st.set(&Key::NextQueue(lane), &0u64);
            st.set(&Key::NextExec(lane), &0u64);
        }
        bump_instance(env);
    }

    // ---------- views ----------

    pub fn agent(env: &Env) -> Address {
        env.storage().instance().get(&Key::Agent).unwrap()
    }

    pub fn guardian(env: &Env) -> Address {
        env.storage().instance().get(&Key::Guardian).unwrap()
    }

    pub fn delay(env: &Env, lane: u32) -> u64 {
        env.storage().instance().get(&Key::Delay(lane)).unwrap_or_else(|| panic_with_error!(env, WritError::BadEnvelope))
    }

    /// (next nonce to queue, lowest nonce not yet final) for a lane.
    pub fn nonces(env: &Env, lane: u32) -> (u64, u64) {
        (next_queue(env, lane), next_exec(env, lane))
    }

    pub fn allowed(env: &Env, lane: u32, target: &Address, func: &Symbol) -> bool {
        env.storage().persistent().has(&Key::Allowed(lane, target.clone(), func.clone()))
    }

    pub fn item(env: &Env, lane: u32, nonce: u64) -> Option<Item> {
        env.storage().persistent().get(&Key::Item(lane, nonce))
    }

    // ---------- actions ----------

    /// Runs a queued item once its delay is over. Anyone can call this.
    /// If any call fails, nothing changes and the item stays queued until its deadline.
    pub fn execute(env: &Env, lane: u32, nonce: u64) {
        let mut item = load(env, lane, nonce);
        if item.status != Status::Queued {
            panic_with_error!(env, WritError::NotQueued);
        }
        if nonce != next_exec(env, lane) {
            panic_with_error!(env, WritError::OutOfOrder);
        }
        let now = env.ledger().timestamp();
        if now < item.eta {
            panic_with_error!(env, WritError::NotReady);
        }
        if now > item.deadline {
            panic_with_error!(env, WritError::Expired);
        }
        AgentClient::new(env, &Self::agent(env)).execute(&item.calls);
        finish(env, lane, nonce, &mut item, Status::Executed, 0);
    }

    /// The guardian can stop a queued item before its eta. It cannot start or change anything.
    pub fn cancel(env: &Env, lane: u32, nonce: u64) {
        Self::guardian(env).require_auth();
        let mut item = load(env, lane, nonce);
        if item.status != Status::Queued {
            panic_with_error!(env, WritError::NotQueued);
        }
        if env.ledger().timestamp() >= item.eta {
            panic_with_error!(env, WritError::TooLate);
        }
        finish(env, lane, nonce, &mut item, Status::Cancelled, 0);
    }

    /// The guardian can skip the next LayerZero nonce from the peer on `src_eid`. A message the
    /// DVN never verifies holds back every later message on every lane, and once the Relayer is
    /// locked nobody else can skip it. The endpoint lets an OApp skip a nonce that was never sent,
    /// which would make that future message unverifiable, so this only works while a later nonce is
    /// already verified: then the skipped nonce is a message that was sent and is stuck. Its lane
    /// waits for it until anyone sends the same bytes again with `Broadcaster.resend`.
    pub fn skip(env: &Env, src_eid: u32, nonce: u64) {
        Self::guardian(env).require_auth();
        let sender = get_peer_or_panic::<Self>(env, src_eid);
        let me = env.current_contract_address();
        let ep = MessagingChannelClient::new(env, &<Self as OAppCore>::endpoint(env));
        if ep.pending_inbound_nonces(&me, &src_eid, &sender).is_empty() {
            panic_with_error!(env, WritError::NothingToSkip);
        }
        ep.skip(&me, &me, &src_eid, &sender, &nonce);
    }

    /// Moves a lane's execution pointer past up to MAX_ADVANCE final items. Anyone can call it;
    /// it is only needed after a long run of rejected or expired items. Returns the new pointer.
    pub fn advance(env: &Env, lane: u32) -> u64 {
        if lane >= LANES {
            panic_with_error!(env, WritError::BadEnvelope);
        }
        let n = advance_pointer(env, lane);
        bump_instance(env);
        n
    }

    /// Marks a queued item whose deadline has passed as expired, so later items can run.
    pub fn expire(env: &Env, lane: u32, nonce: u64) {
        let mut item = load(env, lane, nonce);
        if item.status != Status::Queued {
            panic_with_error!(env, WritError::NotQueued);
        }
        if env.ledger().timestamp() <= item.deadline {
            panic_with_error!(env, WritError::NotExpired);
        }
        finish(env, lane, nonce, &mut item, Status::Expired, 0);
    }
}

impl LzReceiveInternal for Relayer {
    fn __lz_receive(
        env: &Env,
        _origin: &Origin,
        guid: &BytesN<32>,
        message: &Bytes,
        _extra_data: &Bytes,
        _executor: &Address,
        _value: i128,
    ) {
        let (lane, nonce, deadline, body) = parse(env, message);

        let expected = next_queue(env, lane);
        if nonce < expected {
            panic_with_error!(env, WritError::NonceUsed);
        }
        if nonce > expected {
            // Reverting keeps the message verified at the endpoint, so it can be delivered
            // again after the earlier nonce arrives, or after it is resent if it was skipped.
            panic_with_error!(env, WritError::NonceGap);
        }
        env.storage().instance().set(&Key::NextQueue(lane), &(nonce + 1));

        let now = env.ledger().timestamp();
        let eta = now + Relayer::delay(env, lane);
        let mut item = Item {
            status: Status::Queued,
            reason: 0,
            guid: guid.clone(),
            body_hash: env.crypto().keccak256(&body).into(),
            calls: Vec::new(env),
            deadline,
            eta,
            queued_at: now,
            queued_ledger: env.ledger().sequence(),
            done_at: 0,
            done_ledger: 0,
        };

        // A deadline the Broadcaster never stamps would keep a failing item queued for good.
        let checked = if deadline > now + MAX_TTL { Err(WritError::DeadlineTooFar) } else { check_body(env, lane, &body) };
        match checked {
            Err(code) => finish(env, lane, nonce, &mut item, Status::Rejected, code as u32),
            Ok(calls) => {
                item.calls = calls;
                if deadline < eta {
                    finish(env, lane, nonce, &mut item, Status::Expired, 0);
                } else {
                    save(env, lane, nonce, &item);
                    Queued { lane, nonce, guid: guid.clone(), body_hash: item.body_hash.clone(), eta, deadline }
                        .publish(env);
                }
            }
        }
        bump_instance(env);
    }
}

fn parse(env: &Env, message: &Bytes) -> (u32, u64, u64, Bytes) {
    if message.len() < HEADER_LEN || message.get_unchecked(0) as u32 != VERSION {
        panic_with_error!(env, WritError::BadEnvelope);
    }
    let lane = message.get_unchecked(1) as u32;
    if lane >= LANES {
        panic_with_error!(env, WritError::BadEnvelope);
    }
    let nonce = be_u64(message, 2);
    let deadline = be_u64(message, 10);
    (lane, nonce, deadline, message.slice(HEADER_LEN..))
}

fn be_u64(b: &Bytes, at: u32) -> u64 {
    let mut v = 0u64;
    for i in 0..8 {
        v = (v << 8) | b.get_unchecked(at + i) as u64;
    }
    v
}

/// Decodes the body and checks every call against the lane's scope.
fn check_body(env: &Env, lane: u32, body: &Bytes) -> Result<Vec<Call>, WritError> {
    if body.is_empty() || body.len() > MAX_BODY {
        return Err(WritError::BadBody);
    }
    let agent = AgentClient::new(env, &Relayer::agent(env));
    let calls = match agent.try_decode(body) {
        Ok(Ok(calls)) => calls,
        _ => return Err(WritError::BadBody),
    };
    if calls.is_empty() || calls.len() > MAX_CALLS {
        return Err(WritError::TooManyCalls);
    }
    for c in calls.iter() {
        let k = Key::Allowed(lane, c.target, c.func);
        if !env.storage().persistent().has(&k) {
            return Err(WritError::FunctionNotAllowed);
        }
        env.storage().persistent().extend_ttl(&k, TTL_THRESHOLD, TTL_EXTEND);
    }
    Ok(calls)
}

fn next_queue(env: &Env, lane: u32) -> u64 {
    env.storage().instance().get(&Key::NextQueue(lane)).unwrap_or_else(|| panic_with_error!(env, WritError::BadEnvelope))
}

fn next_exec(env: &Env, lane: u32) -> u64 {
    env.storage().instance().get(&Key::NextExec(lane)).unwrap_or_else(|| panic_with_error!(env, WritError::BadEnvelope))
}

fn load(env: &Env, lane: u32, nonce: u64) -> Item {
    Relayer::item(env, lane, nonce).unwrap_or_else(|| panic_with_error!(env, WritError::NoItem))
}

fn save(env: &Env, lane: u32, nonce: u64, item: &Item) {
    let key = Key::Item(lane, nonce);
    env.storage().persistent().set(&key, item);
    env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
}

/// Records a final status, then moves the lane's execution pointer past every final item.
fn finish(env: &Env, lane: u32, nonce: u64, item: &mut Item, status: Status, reason: u32) {
    item.status = status;
    item.reason = reason;
    item.done_at = env.ledger().timestamp();
    item.done_ledger = env.ledger().sequence();
    save(env, lane, nonce, item);

    advance_pointer(env, lane);

    Settled { lane, nonce, status, reason, guid: item.guid.clone(), body_hash: item.body_hash.clone() }.publish(env);
    bump_instance(env);
}

/// Moves the lane's execution pointer past final items, at most MAX_ADVANCE per call.
fn advance_pointer(env: &Env, lane: u32) -> u64 {
    let end = next_queue(env, lane);
    let mut n = next_exec(env, lane);
    let mut steps = 0;
    while n < end && steps < MAX_ADVANCE {
        match Relayer::item(env, lane, n) {
            Some(i) if i.status != Status::Queued => n += 1,
            _ => break,
        }
        steps += 1;
    }
    env.storage().instance().set(&Key::NextExec(lane), &n);
    n
}

fn bump_instance(env: &Env) {
    env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
}

#[cfg(test)]
mod test;
