# Local payment rehearsal

Use this when a complete payment loop is needed without accounts or assets on any public network. The local token is a six-decimal ERC-20 simulation called **LAB-USDC**. It has no monetary value, backing, issuer or redemption path. Keep the exercise on a trusted computer. Use fresh, dedicated test wallets, never an existing wallet with funds.

## Run

On Linux x86-64 with Node.js 24 and npm, run these commands from the repository root. The lockfile includes the platform-specific Anvil executable, Solidity compiler and JavaScript dependencies.

```sh
cd pay
npm ci
npm run lab
```

Open the local rehearsal at [http://127.0.0.1:3030/pay/lab](http://127.0.0.1:3030/pay/lab). Two fresh browser profiles give separate wallet stores. Use the rehearsal credit action for the sender. It sends only the public address to the local service. One address can receive five lab tokens and 0.01 simulated ETH for gas once in that run. The recipient can begin at zero. Use the recipient's receiving address to review a **1.000000 LAB-USDC** transfer and complete the handoff. A successful receipt moves balances from 5 and 0 to 4 and 1. The sender also pays the local gas cost. Confirm the exact receipt and recipient balance before treating a transfer as complete.

Stop the host with Ctrl+C. Restarting creates another run ID, an empty ledger and a new faucet. Old balances and receipts disappear. Close any stale tabs before restarting. The run ID separates local stores. Local signatures bind to chain 31337 across restarts. Never export a local rehearsal key for use on a different network.

## Check the ledger separately

After installation these commands need no external service. Run them from `pay/`.

```sh
node --test lab/replay.test.mjs
node lab/replay.test.mjs --record
```

The second command replaces [the local record](replay.json). It records the Git revision, hashes, software versions, receipt and accounting observations. Addresses, signed payloads, keys and seed phrases are excluded. The run generates fresh throwaway signers, so the transaction hash changes. Its checks include concurrent funding attempts, a signed EIP-1559 transfer sent twice, sender nonce, exact debited gas, canonical block membership, matching transfer log, both token balances, restricted RPC operations, rejected envelopes and a clean restart. These checks bypass the browser and audio transport. They cannot establish microphone performance, public-chain settlement or any financial value.

## Implementation and boundaries

- Only `--lab` loads the rehearsal helper. The web host handles `POST /lab/fund` with a JSON address and `POST /rpc` with individual JSON-RPC 2.0 requests. The helper takes no endpoint argument. It starts its own unforked Anvil process on an ephemeral IPv4 loopback port with CORS disabled and no unlocked accounts. Keep the raw local Anvil listener private. Processes on the same host could alter this test ledger.
- The helper checks the expected chain and empty starting state, locally compiles [LabUSD.sol](LabUSD.sol) and installs its runtime at `0x1000000000000000000000000000000000000001`. Only the faucet's fresh address is installed in storage slot zero. Its key stays in process memory. A signed grant credits gas and tokens in a single transaction. The contract also enforces the one-time grant. The faucet has no browser signing authority.
- The web-facing RPC accepts a bounded set of read and simulation methods plus `eth_sendRawTransaction`. It checks the local chain, six-decimal token destination, transfer selector, exact amount, zero native value, recipient, access list and fee limits. Rehearsal control methods remain private to the helper. Browser wallet signing and consent stay client-side.
- The helper mines one transaction block followed by two empty blocks. Anvil uses one-block epochs here. Its finalized tag is an intentionally accelerated local simulation. Timing and gas do not predict any public network's behaviour. The host performs no remote RPC to conduct this exercise.
