// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// Six-decimal, valueless local rehearsal token. Never deploy on a public chain.
contract LabUSD {
    // Bootstrap installs runtime code directly and initializes only this slot.
    address private faucet;
    string public constant name = "Cryptomusic Lab USD";
    string public constant symbol = "LAB-USDC";
    uint8 public constant decimals = 6;
    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    mapping(address => bool) public funded;

    event Transfer(address indexed from, address indexed to, uint256 amount);
    event Approval(address indexed owner, address indexed spender, uint256 amount);

    function grant(address recipient) external payable {
        require(block.chainid == 31337 && msg.sender == faucet);
        require(msg.value == 0.01 ether && !funded[recipient]);
        require(recipient != address(0) && recipient.code.length == 0);
        funded[recipient] = true;
        totalSupply += 5_000_000;
        balanceOf[recipient] += 5_000_000;
        emit Transfer(address(0), recipient, 5_000_000);
        // One atomic grant. A failed gas credit also rolls back the token credit.
        (bool ok,) = recipient.call{value: msg.value, gas: 2300}("");
        require(ok);
    }

    function transfer(address recipient, uint256 amount) external returns (bool) {
        move(msg.sender, recipient, amount);
        return true;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        require(spender != address(0));
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    function transferFrom(address owner, address recipient, uint256 amount) external returns (bool) {
        uint256 permitted = allowance[owner][msg.sender];
        if (permitted != type(uint256).max) allowance[owner][msg.sender] = permitted - amount;
        move(owner, recipient, amount);
        return true;
    }

    function move(address owner, address recipient, uint256 amount) private {
        require(block.chainid == 31337 && owner != address(0) && recipient != address(0));
        balanceOf[owner] -= amount;
        balanceOf[recipient] += amount;
        emit Transfer(owner, recipient, amount);
    }
}
