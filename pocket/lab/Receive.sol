// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {LabUSD} from "./LabUSD.sol";
import {ECDSA} from "./ECDSA.sol";

/// EIP-3009 receive path for the existing, unforked PAY-001 Anvil fixture only.
/// Implements the v/r/s EOA overload. No administrative, cancel or proxy model.
contract Receive is LabUSD {
    string public constant version = "2";
    bytes32 public constant RECEIVE_WITH_AUTHORIZATION_TYPEHASH = keccak256(
        "ReceiveWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)"
    );
    mapping(address => mapping(bytes32 => bool)) public authorizationState;
    event AuthorizationUsed(address indexed authorizer, bytes32 indexed nonce);

    function DOMAIN_SEPARATOR() public view returns (bytes32) {
        return keccak256(abi.encode(
            keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
            keccak256(bytes(name)), keccak256(bytes(version)), block.chainid, address(this)
        ));
    }

    function receiveWithAuthorization(
        address from, address to, uint256 value, uint256 validAfter, uint256 validBefore,
        bytes32 nonce, uint8 v, bytes32 r, bytes32 s
    ) external {
        require(block.chainid == 31337 && msg.sender == to, "Payee only");
        require(block.timestamp > validAfter && block.timestamp < validBefore, "Outside window");
        require(!authorizationState[from][nonce], "Authorization already consumed");
        bytes32 order = keccak256(abi.encode(
            RECEIVE_WITH_AUTHORIZATION_TYPEHASH, from, to, value, validAfter, validBefore, nonce
        ));
        bytes32 digest = keccak256(abi.encodePacked(hex"1901", DOMAIN_SEPARATOR(), order));
        require(ECDSA.recover(digest, v, r, s) == from, "Signer mismatch");

        authorizationState[from][nonce] = true;
        emit AuthorizationUsed(from, nonce);
        balanceOf[from] -= value;
        balanceOf[to] += value;
        emit Transfer(from, to, value);
    }
}
