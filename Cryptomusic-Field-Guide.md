# One payment heard twice

**Field run pending.** One Motorola moto g 5G (2023) plays a signed transaction to a Samsung SM-A115W microphone. The Samsung wallet should receive exactly **1.000000 test USDC**, once. Run this with consenting operators, two fresh wallets and test funds only. A successful run demonstrates this handoff under the recorded conditions. It cannot establish a reliability rate.

## 1 · Prepare two phones

On a trusted private LAN, from the checkout root, use Node 24 and Python 3. Replace the example IP with the host computer’s private IPv4 address.

```sh
npm ci --prefix pay
python3 -m venv .venv
.venv/bin/python -m pip install -r pilot/requirements.lock
ip=192.168.1.50
certs="$(mktemp -d)/phone"
.venv/bin/python -m pilot.dev_https "$ip" "$certs"
printf 'Transfer only %s/test-ca.crt\n' "$certs"
HOST="$ip" PORT=3443 TLS_CERT="$certs/server.crt" TLS_KEY="$certs/server.key" node pay/server.mjs
```

Transfer **only** `test-ca.crt` over a trusted channel. Verify its SHA-256 certificate fingerprint against the terminal. On authorized test phones use Android Settings → Security → Install a certificate → CA certificate. Names vary. Open `https://192.168.1.50:3443/pay` in current Chrome on each phone using your IP. Require trusted HTTPS, no browser warnings and **Base Sepolia · Test only**. Keep both online. Exclude `/pay/lab`, virtual microphones, WAV import and digital routing from field results.

1. Copy [the blank log](https://github.com/Bropdrop/cryptomusic/blob/bf92e54c92292e757eccc65cc8919f38548bfac7/pay/docs/field-template.json) outside Git. Record the commit, actual device models, Android and Chrome versions, synchronized UTC clocks, room, orientation and speaker volume step. Assign an observer to log each attempt, including failures.
2. Each operator taps **Create test wallet** once with a different fresh passphrase of at least 12 characters. Decline password saving. Never enter a seed, a private key or an existing wallet password. Keep the same browser profile, URL and site data. Losing them or the passphrase loses access. After auto-lock, unlock and reopen the existing payment.
3. Record each full public address independently from its wallet. Reserve both accounts exclusively for this run. Keep their local data private. The browser encrypts the key but also stores signed payments. **Anyone with a signed recording can submit that exact payment to the fixed recipient.** There is no expiry. Stop if the room or devices are untrusted.

## 2 · Fund only the Motorola

[Base Sepolia](https://docs.base.org/get-started/connect-to-base) is chain **84532**. [Circle’s native test USDC](https://developers.circle.com/stablecoins/usdc-contract-addresses) is `0x036CbD53842c5426634e7929541eC2318f3dCF7e` with six decimals. Use **Copy address** on the Motorola. Human operators choose **Base Sepolia** and paste only that public sender address on the faucet sites.

| Asset | Free human-operated route and published limits |
|---|---|
| Test ETH for gas | Sign in to the [Coinbase Developer Platform faucet](https://portal.cdp.coinbase.com/products/faucet). Select ETH and claim 0.0001 test ETH. [CDP lists](https://docs.cdp.coinbase.com/faucets/introduction/welcome) up to 1,000 claims per 24 hours. [Portal steps](https://docs.cdp.coinbase.com/faucets/introduction/quickstart#ui-cdp-portal) require no API key. |
| Test USDC | In that portal choose USDC and claim 1 test USDC, up to 10 claims per 24 hours. Alternatively the [Circle faucet](https://faucet.circle.com/) offers 20 test USDC every two hours per address on this network. Choose USDC, complete any reCAPTCHA and tap **Send 20 USDC**. No account required. Circle’s public faucet supplies no gas. |

Sources checked 12 December 2026. Availability and limits may change. [Base lists alternatives](https://docs.base.org/get-started/get-funds), including Chainstack with sign-in. A free, accountless gas path for a new empty address was not confirmed. Never use real funds to qualify. If gas is unavailable, pause the field run.

Tap **Refresh**. Record the initial balances after funding settles. Require at least one test USDC and enough test ETH for the current quote. Samsung can start empty. The Motorola signer pays [network fees](https://docs.base.org/specifications/transactions/network-fees) even though Samsung submits the bytes. The execution cap covers L2 gas. Additional L1 data fees and any operator fee may vary.

## 3 · Sign once and listen

1. Samsung taps **Receive**. Motorola taps **Send → Scan request** or pastes the Samsung request or full address. Tap **Review payment**. Compare all 42 recipient characters across the phones. Check the sender, chain, token, amount, nonce and fees under **From, contract & fee details**. Only then tap **Approve & sign** once. Record the full transaction hash and nonce. Save the signed WAV privately on Motorola for replay.
2. In a quiet room, start 0.5 m apart with Motorola’s speaker facing Samsung’s microphone. Use moderate audible volume, no Bluetooth or headphones. Keep both tabs visible. Samsung taps **Listen for payment**, grants microphone access and waits for **Listening · Play now**. Within 1–2 seconds Motorola taps **Play payment**. Play the full 17.82 seconds within the 25-second window. Record errors. Retry a missed frame by listening afresh to the same payment.
3. Samsung checks **Payment captured**, microphone source, both addresses, token, nonce and full hash against the Motorola. Stop on any discrepancy. If already submitted externally, record the interruption. Otherwise Samsung deliberately taps **Submit to network** once. Mark the time. Use **Check status** on both phones. A timeout remains unresolved. Recheck by hash and only retry the identical transaction. Never sign again for this run.
4. Wait for **Finalized** on both phones. Under **Transfer proof & test log**, save both public records separately. Keep the initial Samsung record before replay. [Receipt](https://docs.base.org/base-chain/api-reference/ethereum-json-rpc-api/eth_getTransactionReceipt) status `0x0` means a revert that can still cost gas. A missing receipt is inconclusive. [Finality](https://docs.base.org/specifications/transactions/transaction-finality) can take many minutes. Elapsed time alone cannot establish settlement.

## 4 · Independently verify and replay

On the observer’s computer with dependencies installed, use public values recorded **before** submission. Set the three shell variables to those full values. Store the output outside the repository.

```sh
proof="$(mktemp -d)"
node pay/verify.mjs "$TX_HASH" "$MOTOROLA_ADDRESS" "$SAMSUNG_ADDRESS" > "$proof/first.json"
cat "$proof/first.json"
```

The CLI independently reconstructs the [signed type-2 transaction](https://eips.ethereum.org/EIPS/eip-1559), checks the exact transfer calldata and zero ETH value, [ERC-20 event](https://eips.ethereum.org/EIPS/eip-20), canonical block and [finalized checkpoint](https://docs.base.org/base-chain/api-reference/ethereum-json-rpc-api/eth_getBlockByNumber). Exit 0 means a finalized matching transfer, 1 incorrect invocation, 2 mismatch and 3 unresolved. It trusts the same public Base RPC as the app. Cross-check on [BaseScan](https://sepolia.basescan.org). Addresses and hashes are public, and provider queries expose network metadata.

**Replay the recording.** Start a fresh Samsung microphone capture. On Motorola, play the previously saved signed WAV once through its speaker with a local player. Never import the file on Samsung. Require **Already captured**, the original hash and nonce, a repeated microphone observation, and no second submission. Save Samsung’s new public record separately. Log the replay end in UTC.

```sh
node pay/verify.mjs "$TX_HASH" "$MOTOROLA_ADDRESS" "$SAMSUNG_ADDRESS" > "$proof/replay.json"
cat "$proof/replay.json"
```

Keep each observation. Recheck with a fresh filename until `finalized_utc` is later than replay end. Record the following gates independently.

- Both results must be finalized with the same canonical block hash and **one** matching Transfer from Motorola to Samsung for 1,000,000 units.
- Compare `balances.before` and `after`. Require sender −1,000,000 and recipient +1,000,000 units, next sender nonce N → N+1 for signed nonce N. Require unchanged post-transfer balances and next nonce at both `balances.finalized` checkpoints after settlement.
- A missing snapshot, competing account activity, failed replay decode or uncertain timing leaves the corresponding claim unproven. Block-end balances include every transaction in that block. Preserve discrepancies. A repeated hash alone cannot establish a microphone path. The ledger consumes the sender nonce once. A new signed transfer with another nonce would be a different authorization.

Lock both phones, stop the server, remove the temporary CA from both devices and dispose of local test keys and WAVs when finished. Keep only the agreed evidence, with consent. Do not publish wallet data, signed bytes, recordings or passphrases.
