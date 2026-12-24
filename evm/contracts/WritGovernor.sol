// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import { Governor } from "@openzeppelin/contracts/governance/Governor.sol";
import { GovernorSettings } from "@openzeppelin/contracts/governance/extensions/GovernorSettings.sol";
import { GovernorCountingSimple } from "@openzeppelin/contracts/governance/extensions/GovernorCountingSimple.sol";
import { GovernorVotes } from "@openzeppelin/contracts/governance/extensions/GovernorVotes.sol";
import { GovernorVotesQuorumFraction } from "@openzeppelin/contracts/governance/extensions/GovernorVotesQuorumFraction.sol";
import { IVotes } from "@openzeppelin/contracts/governance/utils/IVotes.sol";

/// @notice OpenZeppelin Governor used as the demo DAO on testnet.
/// A passed proposal calls Broadcaster.broadcast, which is the only way to reach Stellar.
/// Without a timelock, OpenZeppelin keeps a passed proposal executable forever, so an old decision
/// could be sent long after a newer one and override it. Here it expires after `executionWindow`.
contract WritGovernor is Governor, GovernorSettings, GovernorCountingSimple, GovernorVotes, GovernorVotesQuorumFraction {
    /// @notice Clock units (blocks) after the vote ends during which a passed proposal can run.
    uint256 public immutable executionWindow;

    constructor(string memory name_, IVotes token, uint48 delay, uint32 period, uint256 quorumPercent, uint256 executionWindow_)
        Governor(name_)
        GovernorSettings(delay, period, 0)
        GovernorVotes(token)
        GovernorVotesQuorumFraction(quorumPercent)
    {
        executionWindow = executionWindow_;
    }

    /// @notice Proposals are numbered as they are made. One made before the last executed proposal
    /// can no longer run, so passed decisions cannot be executed out of order inside the window.
    uint256 public proposalCount;
    uint256 public lastExecuted;
    mapping(uint256 => uint256) public proposalNumber;

    error OlderThanLastExecuted(uint256 proposalId);

    function _propose(address[] memory targets, uint256[] memory values, bytes[] memory calldatas, string memory description, address proposer)
        internal
        override
        returns (uint256 proposalId)
    {
        proposalId = super._propose(targets, values, calldatas, description, proposer);
        proposalNumber[proposalId] = ++proposalCount;
    }

    function _executeOperations(uint256 proposalId, address[] memory targets, uint256[] memory values, bytes[] memory calldatas, bytes32 descriptionHash)
        internal
        override
    {
        uint256 n = proposalNumber[proposalId];
        if (n <= lastExecuted) revert OlderThanLastExecuted(proposalId);
        lastExecuted = n;
        super._executeOperations(proposalId, targets, values, calldatas, descriptionHash);
    }

    function state(uint256 proposalId) public view override returns (ProposalState) {
        ProposalState s = super.state(proposalId);
        if (s == ProposalState.Succeeded && clock() > proposalDeadline(proposalId) + executionWindow) {
            return ProposalState.Expired;
        }
        return s;
    }

    function proposalThreshold() public view override(Governor, GovernorSettings) returns (uint256) {
        return super.proposalThreshold();
    }

    function votingDelay() public view override(Governor, GovernorSettings) returns (uint256) {
        return super.votingDelay();
    }

    function votingPeriod() public view override(Governor, GovernorSettings) returns (uint256) {
        return super.votingPeriod();
    }

    function quorum(uint256 blockNumber) public view override(Governor, GovernorVotesQuorumFraction) returns (uint256) {
        return super.quorum(blockNumber);
    }
}
