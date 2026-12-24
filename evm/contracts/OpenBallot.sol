// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { EIP712 } from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import { ECDSA } from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import { Broadcaster } from "./Broadcaster.sol";

/// @notice A public vote for the open demo: any address can sign one ballot per round, for free.
/// It is the PARAMETER admin of its own Broadcaster and can only send one of the three bodies fixed
/// here at deploy, so the worst a flood of ballots can do is pick between them.
/// One address, one vote, and addresses are free: this shows the path to Stellar, not a voting system.
contract OpenBallot is EIP712 {
    uint256 public constant CHOICES = 3;
    /// Seconds a round stays open after its first ballot, and the pause before the next one can start.
    uint64 public constant WINDOW = 30;
    uint64 public constant PAUSE = 120;
    /// Caps the gas one round can cost whoever relays the ballots.
    uint32 public constant MAX_BALLOTS = 40;
    uint64 public constant TTL = 1 days;
    bytes32 public constant BALLOT_TYPEHASH = keccak256("Ballot(uint64 round,uint8 choice)");

    Broadcaster public immutable broadcaster;
    uint128 public immutable gas;

    /// The round taking ballots now. It is also the PARAMETER nonce its message will have.
    uint64 public round;
    /// When the current round closes. 0 until its first ballot.
    uint64 public closesAt;
    uint64 public nextOpensAt;
    mapping(uint64 => uint32[CHOICES]) internal _tally;
    mapping(uint64 => mapping(address => bool)) public voted;
    bytes[CHOICES] internal _bodies;

    event Voted(uint64 indexed round, address indexed voter, uint8 choice, uint64 closesAt);
    event Closed(uint64 indexed round, uint8 choice, uint32[CHOICES] tally, bytes32 guid);

    error WrongRound(uint64 current);
    error NotOpenYet(uint64 opensAt);
    error RoundOver();
    error RoundFull();
    error BadChoice();
    error AlreadyVoted();
    error StillOpen();
    error NotFunded(uint256 fee);

    constructor(Broadcaster broadcaster_, uint128 gas_, bytes[CHOICES] memory bodies_) EIP712("Writ Open Ballot", "1") {
        broadcaster = broadcaster_;
        gas = gas_;
        for (uint256 i; i < CHOICES; i++) _bodies[i] = bodies_[i];
    }

    /// LayerZero fees are paid from this balance, and the endpoint's refunds come back to it.
    receive() external payable {}

    /// @notice Counts a signed ballot. Anyone can submit it; the voter needs no ETH.
    function vote(uint64 round_, uint8 choice, bytes calldata signature) external {
        if (round_ != round) revert WrongRound(round);
        if (choice >= CHOICES) revert BadChoice();
        if (closesAt == 0) {
            if (block.timestamp < nextOpensAt) revert NotOpenYet(nextOpensAt);
            closesAt = uint64(block.timestamp) + WINDOW;
        } else if (block.timestamp >= closesAt) {
            revert RoundOver();
        }
        address voter = ECDSA.recover(_hashTypedDataV4(keccak256(abi.encode(BALLOT_TYPEHASH, round_, choice))), signature);
        if (voted[round_][voter]) revert AlreadyVoted();
        uint32[CHOICES] storage t = _tally[round_];
        if (t[0] + t[1] + t[2] >= MAX_BALLOTS) revert RoundFull();
        voted[round_][voter] = true;
        t[choice]++;
        emit Voted(round_, voter, choice, closesAt);
    }

    /// @notice Ends a round and sends its result to Stellar. Anyone can call it. A tie goes to the first choice listed.
    function close() external returns (bytes32 guid) {
        if (closesAt == 0 || block.timestamp < closesAt) revert StillOpen();
        uint64 r = round;
        uint32[CHOICES] memory t = _tally[r];
        uint8 best;
        for (uint8 i = 1; i < CHOICES; i++) if (t[i] > t[best]) best = i;

        // Counted from the end of the vote, so a round nobody closed for a while holds up no one.
        nextOpensAt = closesAt + PAUSE;
        round = r + 1;
        closesAt = 0;

        bytes memory body = _bodies[best];
        uint256 fee = broadcaster.quote(body, gas);
        if (address(this).balance < fee) revert NotFunded(fee);
        guid = broadcaster.broadcast{ value: fee }(body, TTL, gas);
        emit Closed(r, best, t, guid);
    }

    function tally(uint64 round_) external view returns (uint32[CHOICES] memory) {
        return _tally[round_];
    }

    function bodies(uint256 choice) external view returns (bytes memory) {
        return _bodies[choice];
    }
}
