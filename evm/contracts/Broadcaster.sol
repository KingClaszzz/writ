// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { OApp, Origin, MessagingFee, MessagingReceipt } from "@layerzerolabs/oapp-evm/contracts/oapp/OApp.sol";
import { OptionsBuilder } from "@layerzerolabs/oapp-evm/contracts/oapp/libs/OptionsBuilder.sol";
import { Ownable } from "@openzeppelin/contracts/access/Ownable.sol";

/// @notice Sends governance decisions from this chain to one Writ Relayer on Stellar over LayerZero.
/// The lane comes from msg.sender: each of the three admins can only speak on its own lane.
/// Message = version (1 byte) | lane (1) | nonce (8, big-endian) | deadline (8, unix s) | body.
/// The body is the XDR of the Soroban calls; this contract treats it as opaque bytes.
contract Broadcaster is OApp {
    using OptionsBuilder for bytes;

    uint8 public constant VERSION = 1;
    uint8 public constant OWNERSHIP = 0;
    uint8 public constant PARAMETER = 1;
    uint8 public constant EMERGENCY = 2;
    uint256 public constant MAX_BODY = 8192;
    uint128 public constant MIN_GAS = 100_000;
    uint128 public constant MAX_GAS = 10_000_000;

    uint32 public immutable dstEid;
    address public immutable ownershipAdmin;
    address public immutable parameterAdmin;
    address public immutable emergencyAdmin;

    /// Next nonce per lane, and what was sent under each nonce.
    mapping(uint8 => uint64) public nonce;
    mapping(uint8 => mapping(uint64 => bytes32)) public bodyHash;
    mapping(uint8 => mapping(uint64 => uint64)) public deadline;

    event Broadcast(uint8 indexed lane, uint64 indexed nonce, bytes32 indexed guid, uint64 deadline, bytes32 bodyHash, bytes body);
    event Resent(uint8 indexed lane, uint64 indexed nonce, bytes32 indexed guid);

    error NotAdmin();
    error SameAdmin();
    error BadTtl();
    error BadBody();
    error BadGas();
    error NoReceive();
    error NotSent();

    constructor(
        address _endpoint,
        address _owner,
        uint32 _dstEid,
        address _ownershipAdmin,
        address _parameterAdmin,
        address _emergencyAdmin
    ) OApp(_endpoint, _owner) Ownable(_owner) {
        if (_ownershipAdmin == address(0) || _parameterAdmin == address(0) || _emergencyAdmin == address(0)) revert NotAdmin();
        if (_ownershipAdmin == _parameterAdmin || _ownershipAdmin == _emergencyAdmin || _parameterAdmin == _emergencyAdmin) {
            revert SameAdmin();
        }
        dstEid = _dstEid;
        ownershipAdmin = _ownershipAdmin;
        parameterAdmin = _parameterAdmin;
        emergencyAdmin = _emergencyAdmin;
    }

    /// @param body XDR of the Soroban calls.
    /// @param ttl Seconds the message stays valid on Stellar. 0 picks the lane default.
    /// @param gas LayerZero executor gas for the Stellar delivery.
    /// Pay at least the fee from `quote`; LayerZero refunds the excess to msg.sender.
    function broadcast(bytes calldata body, uint64 ttl, uint128 gas) external payable returns (bytes32 guid) {
        uint8 lane = laneOf(msg.sender);
        if (body.length == 0 || body.length > MAX_BODY) revert BadBody();
        uint64 dl = uint64(block.timestamp) + _ttl(lane, ttl);
        uint64 n = nonce[lane]++;
        bytes32 h = keccak256(body);
        bodyHash[lane][n] = h;
        deadline[lane][n] = dl;

        MessagingReceipt memory r = _lzSend(
            dstEid,
            abi.encodePacked(VERSION, lane, n, dl, body),
            _options(gas),
            MessagingFee(msg.value, 0),
            payable(msg.sender)
        );
        emit Broadcast(lane, n, r.guid, dl, h, body);
        return r.guid;
    }

    /// @notice Sends an earlier message again: same lane, nonce, deadline and body. Anyone can call it.
    /// The Relayer takes each lane's nonces in order, so a message whose LayerZero nonce was skipped
    /// on Stellar (because no DVN verified it) holds its lane until this copy arrives. A copy of a
    /// message that already arrived is refused there (NonceUsed); a copy past its deadline is
    /// recorded as expired, which also lets the lane move on.
    function resend(uint8 lane, uint64 n, bytes calldata body, uint128 gas) external payable returns (bytes32 guid) {
        if (n >= nonce[lane] || keccak256(body) != bodyHash[lane][n]) revert NotSent();
        MessagingReceipt memory r = _lzSend(
            dstEid,
            abi.encodePacked(VERSION, lane, n, deadline[lane][n], body),
            _options(gas),
            MessagingFee(msg.value, 0),
            payable(msg.sender)
        );
        emit Resent(lane, n, r.guid);
        return r.guid;
    }

    function quote(bytes calldata body, uint128 gas) external view returns (uint256) {
        bytes memory message = abi.encodePacked(VERSION, uint8(0), uint64(0), uint64(0), body);
        return _quote(dstEid, message, _options(gas), false).nativeFee;
    }

    function laneOf(address who) public view returns (uint8) {
        if (who == ownershipAdmin) return OWNERSHIP;
        if (who == parameterAdmin) return PARAMETER;
        if (who == emergencyAdmin) return EMERGENCY;
        revert NotAdmin();
    }

    /// Same bounds as Curve's XYZBroadcaster: EMERGENCY 1 day by default, at most 7;
    /// the others 7 days by default, between 1 and 21.
    function _ttl(uint8 lane, uint64 ttl) internal pure returns (uint64) {
        if (lane == EMERGENCY) {
            if (ttl == 0) return 1 days;
            if (ttl > 7 days) revert BadTtl();
            return ttl;
        }
        if (ttl == 0) return 7 days;
        if (ttl < 1 days || ttl > 21 days) revert BadTtl();
        return ttl;
    }

    function _options(uint128 gas) internal pure returns (bytes memory) {
        if (gas < MIN_GAS || gas > MAX_GAS) revert BadGas();
        return OptionsBuilder.newOptions().addExecutorLzReceiveOption(gas, 0);
    }

    function _lzReceive(Origin calldata, bytes32, bytes calldata, address, bytes calldata) internal pure override {
        revert NoReceive();
    }
}
