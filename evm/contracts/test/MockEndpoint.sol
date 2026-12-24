// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { MessagingParams, MessagingFee, MessagingReceipt } from "@layerzerolabs/lz-evm-protocol-v2/contracts/interfaces/ILayerZeroEndpointV2.sol";

/// Test double for the LayerZero EndpointV2: fixed fee, records the last message, refunds excess.
contract MockEndpoint {
    uint256 public constant FEE = 0.0001 ether;
    uint64 public sent;
    MessagingParams public last;

    function setDelegate(address) external {}

    function quote(MessagingParams calldata, address) external pure returns (MessagingFee memory) {
        return MessagingFee(FEE, 0);
    }

    function send(MessagingParams calldata p, address refund) external payable returns (MessagingReceipt memory r) {
        require(msg.value >= FEE, "fee");
        last = p;
        sent++;
        if (msg.value > FEE) payable(refund).transfer(msg.value - FEE);
        r = MessagingReceipt(keccak256(abi.encode(sent, p.message)), sent, MessagingFee(FEE, 0));
    }
}
