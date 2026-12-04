// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

interface IMockToken {
    function transferFrom(address from, address to, uint256 value) external returns (bool);
    function mint(address to, uint256 value) external;
}

/// @title MockReactor: PayLadder SANDBOX stand-in for Textile's reactor (Celo Sepolia 11142220 only).
/// @notice Textile FX does not run on Celo Sepolia. This contract plays its part in the same call shape
///         PayLadder uses on mainnet (approve the reactor, call the reactor, the bought token lands in the
///         taker's wallet). It is a SIMULATED swap: there is no maker and no price check. The amounts come
///         from PayLadder's sandbox quote, priced at Textile's real mainnet rate (GET /tickers).
contract MockReactor {
    event Swapped(
        address indexed taker,
        address sellToken,
        uint256 sellAmount,
        address buyToken,
        uint256 buyAmount,
        bytes32 indexed quoteId
    );

    function swap(address sellToken, uint256 sellAmount, address buyToken, uint256 buyAmount, bytes32 quoteId) external {
        require(sellAmount > 0 && buyAmount > 0, "MockReactor: zero amount");
        require(IMockToken(sellToken).transferFrom(msg.sender, address(this), sellAmount), "MockReactor: pull failed");
        IMockToken(buyToken).mint(msg.sender, buyAmount);
        emit Swapped(msg.sender, sellToken, sellAmount, buyToken, buyAmount, quoteId);
    }
}
