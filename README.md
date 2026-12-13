# My Turn

[Try the silent rehearsal](https://my-turn-kyumin.vercel.app/) · [Compare 24 simulated turns](https://my-turn-kyumin.vercel.app/#inside)

**Let me decide when I’m finished speaking.**  
A voice-first dinner reservation demo for the Twilio Voice AI Hackathon, Track 1. KYUMIN KIM.

> “Friday for two at seven …”  
> _Twelve seconds of silence._  
> “… thirty.”

Seven is already a perfectly plausible answer. A longer timeout just chooses a different point at which to guess. My Turn lets a caller press **star** to keep talking across multiple speech recognizer endpoints. **Pound** hands over the combined request. **1** is a separate decision to save a reviewed draft. The rest of the call can use normal conversation.

## Try it

**On a phone** use the project number provided with the submission once the gateway has been provisioned. Give only fictional dinner details. The English demo accepts weekdays, quarter hours from 5 to 9:45 PM and one to six diners. It writes to its own test schedule. No restaurant is contacted.

1. Press * and say “Friday for two at seven.” Pause for twelve seconds.
2. Say “thirty” and press #. Listen for Friday at 7:30 PM for two.
3. Interrupt the readback with “Actually, make it three.” Wait for the revised readback.
4. Press 1. The final receipt should say Friday, 7:30 PM, three people. A second 1 cannot create another row. Press 9 to repeat. Hang up.

To compare, start a fresh call and ask for “Sunday at eight for two” without pressing star. Interrupt with “Saturday instead.” Use 0 to discard a draft before committing. A caller who forgets # gets a reminder after 30 seconds of inactivity. A session ends after four minutes, or 14 seconds after a successful write. There is no transfer to a human.

**In a browser** open [index.html](./index.html) directly and choose **Play the scenario**. Select **Take control** to take over. Try the phrase buttons, keypad, editable text field, or the timing experiment below the transcript. The silent rehearsal shares the phone state machine and uses [a small English fixture](./grammar.js). A rehearsal booking exists only in page memory. The page makes no requests for a microphone or inference service.

## Why this particular control?

In [STAMMA’s 2025 phone accessibility report, appendix p. 10](https://stamma.org/sites/default/files/2025-10/2025%20Report%20on%20phone%20accessibility_0.pdf#page=10), 163 of the 249 respondents who described a recent call in detail reported difficulties tied to stammering and how the call was handled. The survey had 356 respondents overall. This motivates giving people another way to signal completion. It does not establish how often voice AI gets turn boundaries wrong or whether callers will prefer these controls.

A keypad can be awkward, especially on speakerphone or for someone with limited dexterity. Natural conversation stays available. The extra two keys and the grace window are the cost of choosing a held turn.

## What happens on the line

~~~mermaid
flowchart TD
  A[Caller] -->|speech or keypad| B[Twilio ConversationRelay]
  B -->|final words| C{Held turn}
  C -->|yes| D[Buffer fragments]
  D -->|pound and late transcript window| E[Model proposes draft]
  C -->|no| E
  E --> F[Validate fields and read back]
  F -->|interruption or correction| C
  F -->|key 1| G[900 ms pending approval]
  G -->|new input cancels approval| C
  G -->|still current| H[SQLite test schedule]
  H --> I[Speak receipt]
~~~

- [gateway.cjs](server/gateway.cjs) verifies the incoming form and WebSocket handshake against a fixed external origin. The initial webhook issues a random single-use 60-second relay URL. A setup message must match the authorized account, call and dialed number. The gateway binds only inbound calls.
- [turn.js](turn.js) keeps one revision per call. New speech, a cancellation or an interruption can revoke pending work. Only final transcript fragments enter the buffer. In held mode # normally allows 1.7 seconds for a late final prompt on the phone. A final arriving during that window shortens the remaining wait to 300 ms. A pending partial with no final triggers a retry. Timing limits still matter when the network is slow.
- [model.cjs](server/model.cjs) streams a structured answer from an OpenAI-compatible chat endpoint. The server waits for a complete response, checks the proposed fields, and speaks a constrained readback through ConversationRelay. The model has no write tool. The phone uses Twilio semantic turn detection for natural turns, with a 1,000 ms fallback. Explicit held turns combine multiple finalized prompts.
- [ledger.cjs](server/ledger.cjs) inserts a single row under the SHA-256 digest of the call ID. Saved data are the digest, weekday, time, guest count and UTC timestamp. A correction received before the 900 ms approval timer expires invalidates that approval. Once saved, the receipt is final for that call. The demo does not manage restaurant capacity, calendar dates or real inventory.

## Reproduce the evidence

With Node.js 24 or later in the repository root run the following. Tests use only built-in modules, synthetic call data, an in-memory database and a virtual clock.

~~~sh
node --test server/test.cjs
~~~

The 24 held-turn scenarios combine four requests with pauses of 0.5, 1.5, 3, 5.5, 8 and 12 seconds. In every case the first fragment arrives as a final prompt. A fixed silence rule triggers early when the pause reaches the configured delay.

| Rule | Early responses in this simulation | Trade-off |
| --- | ---: | --- |
| 2-second timer | 16 / 24 | Two seconds after each completed phrase |
| 5-second timer | 12 / 24 | Five seconds of waiting |
| 15-second timer | 0 / 24 | Every completed phrase waits fifteen seconds |
| Held turn with # | 0 / 24 | Two keys and a brief allowance for late words |
| Held turn without # | 0 / 24 | All 24 need another cue or reminder |

The timer comparison uses arithmetic. The held-turn tests exercise the controller. Other tests cover changes 899 ms into approval, duplicate saves, a late model result, interrupted prompts, abandoned calls, a signed in-process webhook, simulated Relay events, streamed response fixtures, real SQLite writes and the rehearsal with a lightweight DOM stand-in. No measured speech recognition, network latency, live Twilio performance or usability result is implied.

## Run the gateway

**A static site serves only the rehearsal.** Publish just index.html, design.css, turn.js, grammar.js and rehearsal.js for that surface. The phone requires a separate, long-running Node process with WebSocket upgrades, HTTPS termination and writable persistent storage. Keep one process or add shared ticket/replay storage before scaling.

1. Check [Twilio’s onboarding](https://www.twilio.com/docs/voice/conversationrelay/onboarding) and the [official rules](https://twilio.devpost.com/rules). Confirm that the account can use ConversationRelay, the AI/ML addendum is accepted, the number supports inbound voice and the available allowance covers operation throughout judging. A trial alone does not include ConversationRelay under the posted contest rules. Voice, number rental and hosting may incur charges. No account or number is created by this repository. Do not enable a paid service without confirmed coverage.
2. Use an authorized local model with the [OpenAI-compatible streaming interface](https://docs.ollama.com/api/openai-compatibility). The default is Ollama running a preinstalled qwen2.5:3b on the same host. Warm it before testing. The service must support JSON object responses and streamed chat completions. The inference timeout is 11 seconds.
3. From the repository root run the following two commands. The smoke test talks to the default loopback model alone and checks both the first draft and an amendment.

~~~sh
cd server
node check-model.cjs
~~~

4. Install the WebSocket library with npm. Create a private server/.env outside your published static bundle or use a secret manager. Replace every angle-bracket value locally. Never paste a token in an issue or a video.

~~~ini
ENABLE_VOICE=yes
PUBLIC_ORIGIN=https://<your-secured-gateway-host>
TWILIO_ACCOUNT_SID=<account-sid>
TWILIO_AUTH_TOKEN=<account-auth-token>
TWILIO_NUMBER=<your-inbound-number-in-E164-format>
HOST=127.0.0.1
PORT=8787
MODEL_URL=http://127.0.0.1:11434/v1/chat/completions
MODEL_NAME=qwen2.5:3b
~~~

~~~sh
npm install --omit=dev --ignore-scripts
node --env-file=.env launch.cjs
~~~

5. Forward HTTPS and WSS on the same host to this process. Preserve the exact URL, signed form body, X-Twilio-Signature and WebSocket headers. The external origin has no trailing slash. Forward POST /voice and WebSocket upgrades under /relay/ without redirects, query strings or path rewrites. Support four-minute sessions. Disable proxy request-body and relay-path logging. GET /health reports process availability only. Configure the Twilio number’s incoming Voice webhook to POST to the public origin followed by /voice. No outbound trigger is used.
6. Make the two calls under “Try it” on a physical handset. Verify that early input, readback, late corrections and duplicate keypresses work over the actual connection. From the server directory inspect the ten latest rows with the following command. Compare the count before and after each call using a clean test ledger.

~~~sh
node --env-file=.env ledger.cjs
~~~

### Operations and limits

- By default the ledger is server/demo.sqlite. For an external private volume set MY_TURN_DB to an absolute path. Rows older than 24 hours are pruned on startup, insert and inspection. This is lazy cleanup. Remove stale test data from the private volume when retiring the demo.
- The application logs only phase, revision and a booking flag. It keeps call identifiers in memory for replay checks for up to one hour with lazy eviction. The app requests no recording. Voice providers may process audio and keep metadata under their own terms. Use synthetic requests only.
- A remote model requires ALLOW_REMOTE_MODEL=yes and an HTTPS MODEL_URL. Set MODEL_KEY privately only when the authorized endpoint requires it. That choice sends draft and transcript data to that provider. The default local endpoint avoids this additional transfer.
- With one origin, a webhook retry for the same call ID is rejected. A dropped socket ends the session. Rehearse reconnects as a fresh call. The four-minute limit constrains individual sessions and cannot cap total account spend.
- If no greeting plays, check account/number permissions, webhook routing and the signature URL. If the call stops after the greeting, check WSS upgrade handling and the preserved signature header. If drafts keep failing, run the local model check and verify response formatting. Do not disable verification to make a test pass.

[ConversationRelay TwiML](https://www.twilio.com/docs/voice/twiml/connect/conversationrelay) · [Relay messages](https://www.twilio.com/docs/voice/conversationrelay/websocket-messages) · [Twilio signature validation](https://www.twilio.com/docs/usage/security)

Development used OpenAI Codex assistance. Original project code is released under the [MIT license](LICENSE). Service access, third-party libraries and model weights have their own terms.
