// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IB20Asset {
    function uiMultiplier() external view returns (uint256);
    function toUIAmount(uint256 rawAmount) external view returns (uint256);
    function transferFrom(address from, address to, uint256 value) external returns (bool);
}

interface IAggregatorV3 {
    function latestRoundData()
        external
        view
        returns (
            uint80 roundId,
            int256 answer,
            uint256 startedAt,
            uint256 updatedAt,
            uint80 answeredInRound
        );
}

/**
 * @title StockGuardPolicyVault
 * @notice Bounded-authority vault enforcing ERC-8056 multiplier bounds,
 *         Chainlink NAV staleness limits, canonical B20 asset allowlists,
 *         non-US compliance gating, and 1-tx emergency session revocation on Base.
 */
contract StockGuardPolicyVault {
    address public owner;
    uint256 public constant WAD = 1e18;

    struct AgentPolicy {
        bool active;
        uint256 dailyUsdCap;
        uint256 spentTodayUsd;
        uint256 windowStart;
        uint256 maxStalenessSeconds;
        uint256 maxMultiplierDriftBps;
        uint64 expiresAt;
    }

    mapping(address => AgentPolicy) public agentPolicies;
    mapping(address => bool) public allowedB20Assets;
    mapping(address => address) public navFeeds;
    mapping(address => bool) public usRestrictedAddress;

    event PolicyGranted(address indexed agent, uint256 dailyUsdCap, uint64 expiresAt);
    event PolicyRevoked(address indexed agent);
    event B20AssetConfigured(address indexed asset, address indexed navFeed, bool allowed);
    event RebalanceExecuted(
        address indexed agent,
        address indexed b20Asset,
        uint256 rawAmount,
        uint256 uiShareAmount,
        uint256 navPriceUsdE8
    );

    error NotOwner();
    error SessionInactiveOrExpired();
    error UsJurisdictionBlocked();
    error AssetNotAllowlisted();
    error StaleNavFeed();
    error MultiplierDriftExceeded();
    error DailyCapExceeded();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor() {
        owner = msg.sender;
    }

    function configureB20Asset(address asset, address navFeed, bool allowed) external onlyOwner {
        allowedB20Assets[asset] = allowed;
        navFeeds[asset] = navFeed;
        emit B20AssetConfigured(asset, navFeed, allowed);
    }

    function setUsRestriction(address account, bool restricted) external onlyOwner {
        usRestrictedAddress[account] = restricted;
    }

    function grantAgentPolicy(
        address agent,
        uint256 dailyUsdCap,
        uint256 maxStalenessSeconds,
        uint256 maxMultiplierDriftBps,
        uint64 expiresAt
    ) external onlyOwner {
        agentPolicies[agent] = AgentPolicy({
            active: true,
            dailyUsdCap: dailyUsdCap,
            spentTodayUsd: 0,
            windowStart: block.timestamp,
            maxStalenessSeconds: maxStalenessSeconds,
            maxMultiplierDriftBps: maxMultiplierDriftBps,
            expiresAt: expiresAt
        });
        emit PolicyGranted(agent, dailyUsdCap, expiresAt);
    }

    function revokeAgentPolicy(address agent) external onlyOwner {
        agentPolicies[agent].active = false;
        emit PolicyRevoked(agent);
    }

    function executeGuardedRebalance(
        address beneficiary,
        address b20Asset,
        uint256 rawAmount,
        uint256 expectedUiMultiplierWad
    ) external {
        AgentPolicy storage policy = agentPolicies[msg.sender];
        if (!policy.active || block.timestamp > policy.expiresAt) revert SessionInactiveOrExpired();
        if (usRestrictedAddress[beneficiary]) revert UsJurisdictionBlocked();
        if (!allowedB20Assets[b20Asset]) revert AssetNotAllowlisted();

        address feed = navFeeds[b20Asset];
        (, int256 answer, , uint256 updatedAt, ) = IAggregatorV3(feed).latestRoundData();
        if (answer <= 0 || block.timestamp - updatedAt > policy.maxStalenessSeconds) {
            revert StaleNavFeed();
        }

        uint256 liveMultWad = IB20Asset(b20Asset).uiMultiplier();
        uint256 diff = liveMultWad > expectedUiMultiplierWad
            ? liveMultWad - expectedUiMultiplierWad
            : expectedUiMultiplierWad - liveMultWad;
        if ((diff * 10_000) / expectedUiMultiplierWad > policy.maxMultiplierDriftBps) {
            revert MultiplierDriftExceeded();
        }

        uint256 uiAmount = IB20Asset(b20Asset).toUIAmount(rawAmount);
        // Chainlink NAV is USD per 1 raw B20 token (8 decimals); rawAmount has 8 decimals.
        uint256 notionalUsdE8 = (rawAmount * uint256(answer)) / 1e8;

        if (block.timestamp >= policy.windowStart + 1 days) {
            policy.windowStart = block.timestamp;
            policy.spentTodayUsd = 0;
        }
        if (policy.spentTodayUsd + notionalUsdE8 > policy.dailyUsdCap) revert DailyCapExceeded();

        policy.spentTodayUsd += notionalUsdE8;
        emit RebalanceExecuted(msg.sender, b20Asset, rawAmount, uiAmount, uint256(answer));
    }
}
