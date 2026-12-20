# Three payments with a disconnected payer

The [funded Linux run](funded.md) finalized three Base Sepolia payments with test assets. Use `node pocket/public/check-funded.mjs` to recheck the existing receipts without spending. The [empty-account controls](base-trials.md) and [three local payments](../results/three-local.json) are separate runs. Physical trials require two devices and remain pending.

## Local reproduction

From the checkout root with the [prerequisites](../README.md) installed, run the following.

~~~sh
npm ci --prefix pocket --ignore-scripts
node pocket/public/series.mjs --lab
~~~

This creates two disposable profiles on a fresh, unforked local Anvil. It scripts approval of three invoices for exactly one LAB-USDC each. The payer process cannot create sockets or connect. Each run checks this before invoice creation and again after storing the status. The connected merchant receives a digital file or message over private pipes and calls the real test contract. Each authorization is delivered twice. A separate connected reader checks the canonical receipt, events, gas, exact balances and nonce after each checkout. The local payer ended at 2 and merchant at 8 after both started at 5. The initial customer gas balance was unchanged.

| Order | Request | Approved operation | Merchant report |
|---|---|---|---|
| 1 | Full QR text | Musical WAV | Full QR text |
| 2 | Musical WAV | Musical WAV | Musical WAV |
| 3 | Musical WAV | Truncated 14-second recording rejected, original approval by QR | Musical WAV |

The local CLI uses QR payload text directly. The browser and the separate Base simulations also exercised QR pixels. The public negative control uses a separate 12-second interruption. These are file tests with no room, phone or human timing. The three local orders are distinct. Two other browser runs and a separate post-quantum run have their own ledgers.

## Base Sepolia operator path

Use dedicated private storage on one trusted Linux computer with libseccomp2 and a real terminal. The host operator controls both test vaults. Do not use this single-host arrangement with real accounts or for custody. No user key import is supported. The public mode sends **only** after a separate confirmation of the full request ID and a confirmation of the authorization and fee review. It never spends on a timer.

The following Bash commands avoid entering a secret into shell history. Keep the directory and passphrase outside the checkout and never upload either one. Both demo profiles use the same operator passphrase. PWA vaults on phones are independent.

~~~sh
umask 077
dir="$HOME/.local/share/pocket-demo-001"
read -r -s -p "Unique test passphrase (12+ characters) " secret
printf '%s' "$secret" | node pocket/public/accounts.mjs init "$dir"
unset secret
node pocket/public/accounts.mjs balance "$dir"
~~~

1. Use the two addresses returned by **this initialization**. The payer needs at least 3 test USDC and the merchant needs Base Sepolia test ETH. See the [official faucets and account setup](base.md). Never fund addresses from archived simulations or local runs. No ETH is needed in the payer account.
2. Recheck both balances. When funded, use the following command from an interactive terminal. The controller uses stdin for the passphrase and the controlling terminal for decisions. Read the full payer, recipient, token, chain, amount and deadline before authorizing. Reject any unexpected address. Inspect the separate merchant quote including gas estimates.

~~~sh
read -r -s -p "Test passphrase " secret
printf '%s' "$secret" | node pocket/public/series.mjs --base "$dir"
unset secret
~~~

3. Check the returned merchant report and the later independent RPC result. The tool stops with exit 3 when funding or finality is missing. Running the same command again reopens the original saved hash. Only an independently finalized checkout can advance to a new slot. Successful public slots also produce `observed-1.json`, `observed-2.json` and `observed-3.json` in that private directory. Keep them private until reviewed. Use the separate [observer](base.md) against the receipt inside each file.
4. A crash can leave a lock file. Check that the PID in `running.lock` is no longer using the journal before removing that lock only. If an order expires or a transaction remains unresolved, preserve both journals and reconcile the original hash and EIP-3009 nonce. The CLI intentionally stops on dead orders and does not silently replace them. The installed terminal also provides explicit same-byte retry for its own stored unresolved payments.

The vault files and pending raw transaction are sensitive. The test controller spawns the network-restricted payer locally. The merchant application and public provider receive only the order information or contract call. Neither can request private signing credentials. There is no cloud account recovery. A demo operator who loses the profile or its passphrase cannot resume it.
