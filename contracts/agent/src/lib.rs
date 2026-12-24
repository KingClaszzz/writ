//! Writ Agent: the address that holds admin roles on target contracts.
//!
//! It runs calls only when the Writ Relayer is its direct caller. Soroban treats the
//! direct invoker as authorized, so a target that checks `admin.require_auth()` accepts
//! the call. The Agent never authorizes anything deeper in the call stack.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, xdr::FromXdr, Address,
    Bytes, Env, Symbol, Val, Vec,
};

/// One call the Agent makes: `target.func(args...)`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Call {
    pub target: Address,
    pub func: Symbol,
    pub args: Vec<Val>,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum AgentError {
    /// The body is not the XDR of a list of calls.
    BadBody = 201,
}

#[contracttype]
enum Key {
    Relayer,
}

// Ledgers close about every 5 s. Entries are kept alive for 30 days and topped up whenever
// they are touched; `npm run keepalive` extends everything before a long quiet period.
const TTL_THRESHOLD: u32 = 17_280 * 25;
const TTL_EXTEND: u32 = 17_280 * 30;

#[contract]
pub struct Agent;

#[contractimpl]
impl Agent {
    pub fn __constructor(env: Env, relayer: Address) {
        env.storage().instance().set(&Key::Relayer, &relayer);
    }

    pub fn relayer(env: Env) -> Address {
        env.storage().instance().get(&Key::Relayer).unwrap()
    }

    /// Runs every call in order. Any failure reverts all of them.
    pub fn execute(env: Env, calls: Vec<Call>) {
        Self::relayer(env.clone()).require_auth();
        for call in calls.iter() {
            env.invoke_contract::<Val>(&call.target, &call.func, call.args);
        }
        bump(&env);
    }

    /// Decodes a message body. The Relayer calls this with `try_` so that a body that is
    /// not valid XDR becomes a recorded rejection instead of a transaction that always fails.
    pub fn decode(env: Env, body: Bytes) -> Vec<Call> {
        let calls = Vec::<Call>::from_xdr(&env, &body).unwrap_or_else(|_| panic_with_error!(&env, AgentError::BadBody));
        // from_xdr only checks the outer list; each element is converted lazily, so check them
        // here, inside the try-call, where a failure becomes a rejection instead of a revert.
        for c in calls.try_iter() {
            if c.is_err() {
                panic_with_error!(&env, AgentError::BadBody);
            }
        }
        bump(&env);
        calls
    }
}

fn bump(env: &Env) {
    env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
}
