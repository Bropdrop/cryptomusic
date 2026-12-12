# Luna Cinema • sample inputs

Use these original fictional demonstration assets to make a second offer in Cryptomusic Studio. They are ready for upload. No personal recordings or outside instrumental samples are used.

| Studio field | Value |
| --- | --- |
| Business | Luna Cinema |
| Offer | Free small popcorn |
| Eligibility | One adult cinema ticket |
| Locations | Riverside, Uptown |
| Value and cap | CAD 5 per coupon, CAD 200 total |
| Quantity | 40 |
| Window | Studio defaults, 30 days and a 30-minute reservation |
| Advertising audio | [luna.wav](luna.wav), 8.4 seconds, mono 16-bit PCM at 44.1 kHz |
| Logo | [luna.png](luna.png), square |
| Optional artwork | [popcorn.png](popcorn.png), landscape |

The source recording contains no coupon code. It pairs an original five-chord fanfare with this copy.

> At Luna Cinema, get a free small popcorn with an adult ticket. Tap Listen, then claim your coupon.

## Credits and use

The fictional branding, ad copy, synthesized fanfare, crescent mark and popcorn illustration were created for this project. Reuse and adapt these sample assets for local project demonstrations and testing. There is no relationship to any real cinema. Choose and clear actual brand names and promotion rights before a commercial release.

The wordmark uses [Bricolage Grotesque](../../static/vendor/bricolage-grotesque-LICENSE.txt) under the SIL Open Font License. The included take in `voices/luna.wav` uses the same local [Kokoro ONNX model and af_heart voice](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX) as the Side B project, distributed under [Apache 2.0](https://www.apache.org/licenses/LICENSE-2.0). Model weights are external.

## Rebuild

The source files are ready as shipped. From the checkout root with the pilot Python lock installed, rebuild them with the following commands.

```sh
python pilot/studio-film/sample/build.py
(cd pilot/studio-film/sample && sha256sum -c SHA256SUMS)
```

To recreate the voice separately, follow the [offline voice environment and weights instructions](../../docs/audio.md) through the download step, then substitute `"$T/voice/bin/python" pilot/studio-film/sample/speak.py "$T"` for the Side B speaking step. A different CPU or library build may change the exact samples.
