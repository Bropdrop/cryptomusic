# Hear the offer. Claim your coupon.

[Watch the Side B Coffee film](Cryptomusic.mp4) · [Capture details, hashes and stream probe](Cryptomusic.json)

The browser used a fresh local demo database. The [capture record](Cryptomusic.json) identifies the checkout and hashes the application, ad and export. Playwright operates Chromium at a 394 × 828 CSS pixel viewport. Two separate browser sessions play the same ad and claim independently. A third signs into the till and a fourth opens the manager’s view. The database is discarded. Codes visible in the film belong only to that discarded demonstration.

The film uses **direct digital injection**. The in-page demo plays the 15-second MP3 while feeding its decoded samples to the browser detector. The soundtrack lays the original 15-second WAV over this sequence. The opening and closing music use the instrumental stem. Captions reproduce the synthetic voiceover. The film uses the app’s original sleeve and mark, bundled fonts and programmatically drawn artwork.

Screen captures during playback are sampled in real time. Other views hold on the actual screens for readability. Animated circles mark the actual button locations. A viewport pan joins two dashboard captures at matching pixels. Cuts omit staff sign-in, the second session’s repeat playback, typing and some waiting. The 15-second ad section cuts to the offer after the track ends. On the capture run, the claim button became visible 16.145 seconds after the play action. Treat the film as a product walkthrough. It provides no physical microphone, human usability, real purchase or timing evidence.

The final 79.8-second film itself carries the invitation. The reference decoder found the expected ID in the complete AAC soundtrack, with a preamble at 11.4 seconds and zero corrected symbols. The wallet checks decoded three QR appearances from the compressed video frames, confirming that the first code reappears and the second differs. These are digital checks on this export.

## Live presentation and shot list

| Film time | Show or do | Talking point |
| --- | --- | --- |
| 0–4.8 s | Show Side B Coffee’s sleeve. | The fictional counter offer is a free oatcake with an eligible brewed coffee. |
| 4.8–9.6 s | Open the listener at `/`. | At a real counter, a customer scans the listener QR shown at `/play`, taps Listen and grants access before hearing the ad from a separate speaker. This demonstration uses digital injection. |
| 9.6–24.6 s | Press the ad demo control and let the 15-second track play. | The notes identify a public invitation. No coupon has been issued yet. |
| 24.6–30.6 s | Review terms, availability and locations. Tap Claim. | The service checks the campaign and this session’s eligibility. |
| 30.6–42.6 s | Show the QR and code. Repeat in a new browser context and compare coupons. | Two sessions received different credentials. The campaign reserves stock and maximum discount on each claim. |
| 42.6–49.8 s | Open `/merchant` in a new context, sign in for the demo and enter the first code. Validate, confirm the fictional eligible coffee purchase and redeem. | The merchant attests to the purchase. This standalone till requires an online response. |
| 49.8–61.8 s | Show success. Start another validation with the same code. | One redemption was committed. The second validation reports that the coupon was already used. |
| 61.8–75 s | Sign in at `/campaign`, then open settings. | One redeemed and one reserved leaves 98 available. CAD 3.50 settled plus CAD 3.50 still held leaves CAD 343 in the cap. A pause protects existing reservations. |
| 75–79.8 s | Return to the sleeve. | Next, measure capture with physical phones and compare the experience with a conventional QR offer. |

## Rebuild locally

From the repository root on Linux, use Python 3.12, Chromium on PATH as `chromium`, and FFmpeg with libx264, AAC and ffprobe. The checked build used Debian 13 with FFmpeg 7.1.5. The commands below build a disposable virtual environment.

```sh
work=$(mktemp -d)
python3 -m venv "$work/venv"
"$work/venv/bin/python" -m pip install -r pilot/requirements.lock -r pilot/film/requirements.lock
"$work/venv/bin/python" -m pilot.film.capture "$work/shots"
"$work/venv/bin/python" -m pilot.film.render "$work/shots"
ffmpeg -v error -i "$work/shots/Cryptomusic.mp4" -f null -
printf '%s\n' "$work/shots/Cryptomusic.mp4"
```

The renderer extracts the complete AAC soundtrack to a WAV, searches the first 35 seconds with the reference decoder, then compares the result to the source ad. It also checks both stream lengths. To repeat just the audio check on the delivered file, run the following.

```sh
ffmpeg -v error -i pilot/film/Cryptomusic.mp4 -vn -ac 1 -ar 44100 "$work/check.wav"
"$work/venv/bin/python" -m pilot.audio.transport "$work/check.wav" pilot/audio/side-b-15.wav
```

To verify the QR sequence at 33 and 39 seconds from the delivered MP4, use the web project’s locked Node dependencies.

```sh
npm ci --prefix pilot
node pilot/film/check-wallets.mjs
```

Capture starts its own four-worker Gunicorn service on a free loopback port. It asserts separate credentials and the resulting allocation and budget. No running demo or deployment is modified. Use a fresh shots directory on each capture. Add `--stills` to the render command to inspect the chapter frames before encoding. The timestamps, codes and browser frame times change on a fresh run. Keep only the reviewed MP4 and adjacent JSON if replacing the release.
