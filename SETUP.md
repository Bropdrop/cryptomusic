# Cryptomusic Pay · Setup and recovery

**PAY-001 • 12 December 2026 • Test funds only**

[Release and downloads](https://github.com/Bropdrop/cryptomusic/releases/tag/cryptomusic-pay-001) · [Two-phone checklist](https://raw.githubusercontent.com/Bropdrop/cryptomusic/bf92e54c92292e757eccc65cc8919f38548bfac7/pay/docs/phone-card.pdf) · [Full field procedure](https://github.com/Bropdrop/cryptomusic/blob/bf92e54c92292e757eccc65cc8919f38548bfac7/pay/docs/field.md)

The physical Motorola-to-Samsung transfer of 1 test USDC on Base Sepolia and its replay check are **pending**. The existing rehearsal used a private local chain and virtual microphone. GitHub hosts the downloads. Run the web app on a trusted computer.

## 1. Get one copy

Use Linux x86-64 with Node.js 24, npm, Git and Python 3.12. Use a current Chromium browser. The lockfile includes the Linux x86-64 Anvil binary. No external wallet, database or server signing key is required. Never use production keys, seed phrases, real funds or an existing wallet password.

**Fresh checkout** — start in an empty parent directory.

```sh
git clone --branch pay/cryptomusic-001 https://github.com/Bropdrop/cryptomusic.git Cryptomusic
cd Cryptomusic
git switch --detach bf92e54c92292e757eccc65cc8919f38548bfac7
```

**Downloaded ZIP** — use the named archive from the handoff. With the checksum file beside the ZIP, run the following instead.

```sh
grep '  Cryptomusic-Pay-001.zip$' SHA256SUMS | sha256sum -c -
unzip Cryptomusic-Pay-001.zip
cd Cryptomusic
```

**All three Git histories** — use the bundle instructions below instead. In each case continue from the project root, the directory containing `pay/` and `pilot/`.

## 2. Install and choose one server

```sh
python3 pay/catalog.py
npm ci --prefix pay
```

The catalog checks the packaged files. The npm install needs registry access. The server builds the browser assets at startup. On the verified host npm reported an esbuild install-script warning, and the asset build succeeded in all three modes. Optional local tests run with `npm test --prefix pay`.

| Use | Command from project root | Browser on the host |
|---|---|---|
| Base Sepolia test wallet | `npm start --prefix pay` | http://127.0.0.1:3030/pay |
| Private simulated payment | `npm run lab --prefix pay` | http://127.0.0.1:3030/pay/lab |

Press Ctrl+C to stop before switching. Only the lab command enables `/pay/lab`. A 404 there under the default command is intentional. The lab command also serves `/pay`, which still selects Base Sepolia. Check the network label before each run.

For a private rehearsal open `/pay/lab` in two distinct Chromium profiles, create disposable wallets and use **Add lab funds** on the sender. Two tabs in one profile share a wallet. Copy the receiver's request, compare both full addresses and sign 1 LAB-USDC once. Transfer the saved WAV privately to the second profile, use **Read a WAV file**, verify the captured transaction, then submit it. Replay the same WAV and check the same hash and unchanged balances. Record this as a digital lab test. The lab chain (31337) resets at every restart. Anyone who can access it can request lab credits.

## 3. Give both phones trusted HTTPS

Use a private LAN with both authorized test phones and the host on the same network. Plain HTTP at a LAN IP cannot provide the phone's secure microphone context. A phone's loopback address points to the phone itself. Allow the two phones to reach the host on TCP 3443. Restrict access to the test network.

On the host replace the example IP with its own private IPv4 address. Generate the short-lived certificates outside the checkout. Keep the printed directory path for restarts.

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r pilot/requirements.lock
ip=192.168.1.50
certs="$(mktemp -d)/phone"
.venv/bin/python -m pilot.dev_https "$ip" "$certs"
printf 'Certificate directory %s\n' "$certs"
HOST="$ip" PORT=3443 TLS_CERT="$certs/server.crt" TLS_KEY="$certs/server.key" node pay/server.mjs
```

1. Transfer **only** `test-ca.crt` to each authorized phone using a trusted channel such as USB. Check the certificate SHA-256 fingerprint against the host terminal. Keep `server.key` on the host. The generator discards the CA private key.
2. On both phones install the temporary CA under Android **Settings → Security → Install a certificate → CA certificate**. Menu names vary. Respect device policy. Stop if the certificate cannot be verified or Chrome reports a warning.
3. On both phones open **https://192.168.1.50:3443/pay**, substituting your IP. Check **Base Sepolia · Test only**, chain 84532. The Motorola moto g 5G (2023) sends. The Samsung SM-A115W receives. Grant microphone permission on the Samsung when listening. Both need internet access for the network steps. Follow the checklist and field procedure, including the independent post-replay receipt, balance and nonce checks.
4. To rehearse over HTTPS on an isolated LAN instead, stop the server, append ` --lab` to the final command and open `/pay/lab` at that HTTPS origin. Keep lab evidence separate.
5. Stop the server and remove the temporary test CA from both phones at the end. Dispose of the local certificate directory and signed recordings securely when finished. Keep private logs, signed payment files and wallet state out of Git and shared storage.

## 4. Restart after the preview expires

An expired preview URL cannot restart a server. Use a persistent checkout or recover a fresh copy from step 1. Install dependencies again if the machine or checkout is new. Return to the project root and rerun the same server command. For a private forwarded preview on a managed host, use the platform's assigned port and private HTTPS forwarding. For example, on a host with a private port 3000 preview run `HOST=0.0.0.0 PORT=3000 npm start --prefix pay`, reopen the private HTTPS preview for that port and append `/pay`. Use `npm run lab --prefix pay` with the same environment for `/pay/lab`. Only bind all interfaces on a controlled host with restricted ingress. Never expose a lab endpoint publicly.

For the LAN setup, restore `ip` and `certs` to the same IP and saved directory in the new shell and repeat the last server command. The certificates last three days. If they expire or disappear, generate a new directory, remove the old CA and repeat the verification and installation on both phones. Prefer a stable private IP and port for the whole run.

**Wallet continuity.** The encrypted browser wallet is tied to the browser profile, site data and exact origin (scheme, host and port). A new preview address, different browser or cleared site data cannot retrieve the old wallet. A clone or bundle contains no wallet backup. Keep a stable trusted origin from before funding through replay. If a payment was already signed, preserve its hash and use the original public addresses to check status before taking any other action. A timeout is unresolved. Never sign a second payment to retry the first.

## Restore all milestone branches offline

Download `Cryptomusic-Pay-001.bundle` and `SHA256SUMS`. Begin **outside** any working tree in a directory with no existing `restored` folder. Git can restore these branches with no remote or prerequisites. A later npm install still needs packages.

```sh
grep '  Cryptomusic-Pay-001.bundle$' SHA256SUMS | sha256sum -c -
BUNDLE="$PWD/Cryptomusic-Pay-001.bundle"
git init -b recovery restored
cd restored
git bundle verify "$BUNDLE"
git fetch "$BUNDLE" 'refs/heads/*:refs/heads/*'
git switch pay/cryptomusic-001
git fsck --full --strict
git branch --format='%(refname:short) %(objectname)'
git rev-list --all --count
python3 pay/catalog.py
```

Expect 104 unique commits across the three local branches. The default checkout is Pay. The snapshot includes all reachable ancestors, including the original research. Unrelated branches, runtime files and the later packaging tags are outside this three-branch bundle.

| Branch | Expected tip |
|---|---|
| `pilot/cryptomusic-001` | `69359172f5fc4e47b62661a0e9f0e79bff8d0418` |
| `pilot/cryptomusic-002-studio` | `1c3754c6a2ae978d655ac4f9eb8a30ff46b8709c` |
| `pay/cryptomusic-001` | `bf92e54c92292e757eccc65cc8919f38548bfac7` |

For a complete set of the named archive files, run `sha256sum -c SHA256SUMS` from their download directory. The checksum list covers the individual handoff files. GitHub's automatically generated archives have different filenames and bytes.
