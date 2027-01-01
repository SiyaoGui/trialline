# TrialLine

Call a phone number, say what condition you have and where you live, and TrialLine tells you which clinical trials near you are looking for volunteers: what each trial tests, where the nearest site is, who can join and which number to call. It runs on Twilio ConversationRelay, a Cloudflare Worker and Gemini, and it reads live data from the ClinicalTrials.gov registry.

TrialLine does not give medical advice. It points people to trials and tells them to talk to their own doctor before they call a study team.

## Why a phone line

Trial registries are websites full of medical language. Many patients who could join a trial never search them, for example older people or anyone without a smartphone or data plan, and some people would simply rather talk than type. A phone call works on any phone.

## What a call sounds like

An example of the intended flow:

> **TrialLine:** Hi, this is TrialLine. I can tell you which clinical trials are looking for volunteers near you. I can't give medical advice. What condition are you interested in, and which city are you in?
>
> **Caller:** Type 2 diabetes. I live in Austin, Texas.
>
> **TrialLine:** One moment while I check the trial registry. ... I found several recruiting trials within about 75 miles of Austin. The closest is a phase 2 study of a once-a-week pill ...

The caller can ask for more detail on a trial, try another condition or city, or interrupt at any time.

### In Spanish

Hispanic and Latino patients are underrepresented in U.S. trials, and for many of them English is the harder language. The greeting ends with "Para español, oprima el dos." Pressing 2, or just speaking Spanish, switches the call: ConversationRelay gets a `language` message, so speech recognition and the voice both move to Spanish (`es-US`), and the agent answers in Spanish from then on. The registry is still searched in English; trial numbers, site names and phone numbers are read out exactly as listed.

## What it will not do

- Diagnose, recommend treatments, or say whether a trial suits the caller.
- Keep going when the caller describes an emergency. It tells them to hang up and call their local emergency number.
- Ask for name, date of birth, address or insurance. Age is optional and used only to filter trials.
- Store calls. The conversation lives in memory for the length of the call and is dropped when the call ends.
- Make up trials. Every trial, site and phone number it reads out comes from ClinicalTrials.gov during the call.

## How it works

```mermaid
flowchart LR
  caller([Caller]) -- phone call --> twilio[Twilio number]
  twilio -- "POST /incoming-call" --> worker[Cloudflare Worker]
  worker -- "TwiML: Connect / ConversationRelay" --> twilio
  twilio <-- "WebSocket /relay (text in, text out)" --> session[Durable Object: one per call]
  session -- "streaming + function calls" --> gemini[Gemini API]
  session -- find_trials / trial_details --> ctgov[ClinicalTrials.gov API v2]
  session -- city to coordinates --> geo[Open-Meteo geocoding]
```

1. Twilio receives the call and asks the Worker what to do. The Worker checks the Twilio signature and answers with TwiML that connects the call to ConversationRelay. The caller's area as reported by Twilio (`FromCity`, `FromState`) is passed along, so the agent can ask "Are you near Austin?" instead of assuming.
2. ConversationRelay handles speech recognition, text-to-speech and barge-in. It opens a WebSocket to the Worker, and the Worker hands that socket to a Durable Object created for this call. Every message from Twilio is a separate Durable Object event, so a long call doesn't hit the per-request CPU limit of a plain Worker. If the WebSocket drops (a Worker redeploy or a network blip), the call stays up. The TwiML sets `applicationReconnect`, so ConversationRelay connects to the same URL again and the same Durable Object picks the conversation back up, generating any answer that was cut off again. The history stays in memory for 20 seconds after a socket closes and is then dropped.
3. For each thing the caller says, the Durable Object streams a Gemini reply back to Twilio token by token, so speech starts quickly. When Gemini asks for a tool, TrialLine says "One moment while I check the trial registry", runs the lookup, and gives Gemini the result.
4. `find_trials` turns the city into coordinates, asks ClinicalTrials.gov for recruiting trials within 75 miles (`filter.geo`), filters them by the caller's age and sex if they shared them, and sorts them by the distance to the nearest recruiting site. `trial_details` fetches one trial by its NCT number.
5. Language switching: the TwiML declares English and Spanish with `<Language>` elements. When the caller presses 2 or the model calls `set_language`, the Durable Object sends ConversationRelay a `language` message and puts the call's system prompt into Spanish. Fixed lines such as the "one moment" filler are written in both languages.
6. If the caller talks over the answer, the reply in progress is cancelled, and the history keeps only the part the caller actually heard.

| File | What it does |
|---|---|
| `src/index.ts` | Worker entry: Twilio webhook, TwiML, WebSocket routing |
| `src/session.ts` | Durable Object that owns one call's WebSocket |
| `src/brain.ts` | Conversation engine: relay messages, streaming, tool loop, interruptions |
| `src/gemini.ts` | Gemini streaming client with function calling |
| `src/workers-ai.ts` | Fallback model client for Cloudflare Workers AI (no API key needed) |
| `src/model.ts` | Picks the model for a call, and moves a call from Gemini to Workers AI if Gemini fails |
| `src/trials.ts` | ClinicalTrials.gov search, distance sorting, eligibility summary |
| `src/geo.ts` | Geocoding and distance |
| `src/twilio.ts` | Signature checks, signed WebSocket URLs, TwiML |
| `src/prompt.ts` | System prompt, safety rules, tool declarations |

## Run it yourself

You need a Cloudflare account (the free plan works) and a Twilio account with a voice-capable number. A Gemini API key from Google AI Studio is optional: without one, the Worker uses Llama 3.3 70B on Cloudflare Workers AI through the `AI` binding in `wrangler.toml`, which needs no key and is covered by Workers AI's free daily allowance for light use. With both set up, Gemini answers first and Workers AI takes over a call if a Gemini request fails before it has said anything, for example when the free Gemini quota runs out.

1. `npm install`, then `npx wrangler deploy`.
2. Set these secrets on the Worker, in the Cloudflare dashboard or with `npx wrangler secret put <NAME>`:
   - `GEMINI_API_KEY` (optional): your Google AI Studio key
   - `TWILIO_AUTH_TOKEN`: from the Twilio console, used to verify webhooks
   - `RELAY_SECRET`: any long random string
3. In the Twilio console, open your phone number and set "A call comes in" to Webhook, `https://<your-worker>.workers.dev/incoming-call`, HTTP POST. ConversationRelay may require you to accept Twilio's AI/ML features addendum in the console first.
4. Call the number.

Optional settings (`wrangler.toml` vars): `GEMINI_MODEL` (default `gemini-flash-latest`), `SEARCH_RADIUS_MILES` (default 75), `TTS_PROVIDER` and `TTS_VOICE` (ConversationRelay voice), `TTS_PROVIDER_ES` and `TTS_VOICE_ES` (voice for Spanish), `GEMINI_THINKING_BUDGET`, `WORKERS_AI_MODEL` (default `@cf/meta/llama-3.3-70b-instruct-fp8-fast`), `LLM_PROVIDER` (set to `workers-ai` to use Workers AI even when a Gemini key is set).

## Development

```bash
npm install
npm test               # unit tests: registry parsing, tool loop, interruptions, signatures, TwiML
npm run typecheck
npm run check:bundle   # wrangler dry-run build
```

The tests mock all network calls, so they run offline.

To try the conversation without a phone, run a text-only call against the real Gemini API and ClinicalTrials.gov. Each argument is one thing the caller says:

```bash
GEMINI_API_KEY=... npm run simulate -- "I have type 2 diabetes and live in Austin, Texas" "Tell me more about the first one"
```

The "Simulated call" GitHub Actions workflow does the same with the repository secret `GEMINI_API_KEY`.

## Data sources

- Trial data: [ClinicalTrials.gov API v2](https://clinicaltrials.gov/data-api/api), U.S. National Library of Medicine. Listings can be out of date; callers are told to confirm with the study contact.
- Geocoding: [Open-Meteo Geocoding API](https://open-meteo.com/en/docs/geocoding-api), based on GeoNames data (CC BY 4.0).

## How it was built

TrialLine is an entry in the Twilio Voice AI Hackathon (Track 1, The Voice AI Agent). The code was written with Claude, Anthropic's AI model, under Siyao Gui's account.

## License

MIT. See [LICENSE](LICENSE).

## Development log

- **2026-12-02**: First version. Chose ConversationRelay over Media Streams because it does speech recognition, text-to-speech and interruption handling itself, so the Worker only exchanges text. Agent Connect (listed as recommended by the hackathon) is still to be compared once its documentation has been read. Built the Worker, the per-call Durable Object, the Gemini streaming client with function calling, the ClinicalTrials.gov search with distance sorting and age and sex filters, Twilio signature checks and signed WebSocket URLs. 20 unit tests pass, the TypeScript check is clean, and the wrangler dry-run build is 29 KiB. Added a text-only call simulator (`scripts/simulate.ts`) and a manual GitHub Actions workflow for it, so the Gemini and registry calls can be checked before Twilio is connected. Not yet deployed, and no real call yet.
  - Next: run the simulated call in GitHub Actions to check the model name, function calling and the registry query, then deploy to Cloudflare, connect a Twilio trial number, make the first real call, measure the delay before the first word, tune the prompt on real speech, and test common conditions in a few US cities. After that: Spanish, and an option to text the trial list to the caller.
- **2026-12-08**: Spanish. The greeting offers Spanish on key 2, and the model can switch the call with a new `set_language` tool when the caller speaks Spanish. Both send ConversationRelay a `language` message (`es-US` for speech recognition and voice); the TwiML now declares both languages with `<Language>` elements, and the Spanish voice can be set with `TTS_PROVIDER_ES` and `TTS_VOICE_ES`. The prompt tells the model to search the registry in English and translate the results without changing numbers or names. The filler and error lines exist in both languages. 24 unit tests pass; the dry-run build is 33 KiB. Later the same day the repository went up on GitHub. Not deployed yet. Decided against texting the trial list for now, because as far as I know a Twilio trial account can only send SMS to verified numbers, so judges would not receive it.
  - Next: run the simulated call in Actions, deploy, connect a Twilio trial number and make the first real call, plus check on the first real call that the default Spanish voice sounds right and that switching mid-call keeps the conversation.
- **2026-12-13**: Added two drafts under `docs/`: the Devpost write-up (`DEVPOST.md`) and a script for the 3-minute demo video (`VIDEO_SCRIPT.md`). Both describe only what the code already does; the judge phone number, the video link and anything that needs real calls (latency, number of test calls) are marked TODO. Still not deployed: there is no Twilio trial account and no Gemini key in the repository secrets yet.
  - Next: once the Gemini key is in, run the simulated call in Actions; then deploy to Cloudflare, connect a Twilio trial number, make real test calls and fill in the TODOs.
- **2026-12-15**: The tool results now include each trial number and phone number in the form the voice should read: `nctSpoken` ("N C T 0 5 5 4 9 6 0 9") and `phoneSpoken` ("5 1 2, 5 5 5, 0 1 9 9", with "plus" and "extension" where the registry has them). Until now the prompt only asked the model to read numbers digit by digit, and if it forgot, text-to-speech could read a long digit string as "five million...". The prompt now tells it to say the spoken form exactly and to offer to repeat it. 26 unit tests pass and the dry-run build is 34 KiB. Still not deployed.
  - Next: unchanged. Put the Gemini key in the repository secrets, run the simulated call in Actions, deploy to Cloudflare, connect a Twilio trial number and make real calls.
- **2026-12-15 (later)**: Repeat questions no longer hit the registry twice. Callers often ask "can you say that again?" or "what was the second one?", and the model then runs the same search. The tool runner now keeps each call's search and trial-detail answers (up to 20) and reuses them when the condition, place, age and sex match; failed lookups are not kept, so a retry really retries. The cache lives only as long as the call. 27 unit tests pass and the dry-run build is 35 KiB. Still not deployed.
  - Next: unchanged. Put the Gemini key in the repository secrets, run the simulated call in Actions, deploy to Cloudflare, connect a Twilio trial number and make real calls.
- **2026-12-18**: Callers who give only a country or a U.S. state now get a search of that whole area. Until now "I'm in Denmark" went to the geocoder, which can return a town with the same name (there is a Denmark in South Carolina), and the search would then look 75 miles around that town. A new `src/areas.ts` recognises answers that are just a country (about 50 names, plus a few in Spanish) or a U.S. state, and `find_trials` then queries ClinicalTrials.gov by location name instead of by radius. That query is a text match, so the results are filtered again: a study counts only if it has a recruiting site in that country or state, and the site read out is the local one. The tool result says the search covered "anywhere in Denmark" and tells the model to say so and offer a search near the caller's city. "New York" and "Washington" still mean the city unless the caller says "state". An empty location now gets a plain request for a place. 36 unit tests pass and the dry-run build is 40 KiB. Still not deployed.
  - Next: unchanged. Put the Gemini key in the repository secrets, run the simulated call in Actions, deploy to Cloudflare, connect a Twilio trial number and make real calls.
- **2026-12-19**: `trial_details` now handles a whole country or state as well. After a whole-area search the model asks for details on one trial and passes the caller's location along. That location still went to the geocoder, so "Denmark" could again become a small U.S. town, and when no place was found the site read out was the first recruiting site in the registry record, which may be in another country. `trial_details` now applies the same `wholeArea` rule as `find_trials`: for a country or state it skips the geocoder and picks a recruiting site in that area. If the trial has no site there, the site is marked `outsideArea` and the tool result tells the model to say so and to offer the listed site only as the closest one on record. The area is part of the cache key, so a later question about the same trial from a city gets its own answer. 40 unit tests pass and the dry-run build is 41 KiB. Still not deployed.
  - Next: unchanged. Put the Gemini key in the repository secrets, run the simulated call in Actions (including "I'm in Denmark"), deploy to Cloudflare, connect a Twilio trial number and make real calls.
- **2026-12-20**: Brought the Devpost draft (`docs/DEVPOST.md`) up to date with the code. It now describes the country and state search, the spoken form of trial and phone numbers, and the per-call answer cache. It also fixes one line that had become wrong: it said nothing is cached, but answers are now reused within a call, though never between callers. No code changes; 40 unit tests pass. Still not deployed.
  - Next: unchanged. Put the Gemini key in the repository secrets, run the simulated call in Actions, deploy to Cloudflare, connect a Twilio trial number and make real calls.
- **2026-12-21**: Added a Denmark call to the demo video script (`docs/VIDEO_SCRIPT.md`): the caller gives only a country, TrialLine searches all of Denmark, then gives details for the same Danish site. It takes 5 seconds from the Spanish call and 20 from the architecture section, so the video stays under 3 minutes. On 2026-12-21 the registry listed 22 recruiting interventional type 2 diabetes studies for the location "Denmark". TrialLine's own count can be lower because it keeps only studies with a recruiting site in Denmark, so the script says to take the number from the call. No code changes; 40 unit tests pass. Still not deployed.
  - Next: unchanged. Put the Gemini key in the repository secrets, run the simulated call in Actions, deploy to Cloudflare, connect a Twilio trial number and make real calls.
- **2026-12-24**: Added a live check of the data path that does not need the Gemini key: `scripts/registry-check.ts` (`npm run check:registry`). It runs the tool runner a phone call uses against the real ClinicalTrials.gov and Open-Meteo APIs, with six questions a caller might ask: type 2 diabetes near Austin, type 2 diabetes anywhere in Denmark, breast cancer in Ohio for a 52-year-old woman, asthma near Copenhagen, a place that does not exist, and details for the first Danish trial found. For each answer it checks that results come back where they should, that the site read out is inside the 75-mile radius or the named country or state, that trial and phone numbers are in their spoken form, and that a repeat question comes from the call's cache. It prints a table with the time each lookup took. A new workflow (`.github/workflows/registry.yml`) runs it on demand and every Monday, so a change in either API shows up before a caller hears it. 6 new unit tests run the checker against fixtures; 46 tests pass. Still not deployed.
  - Next: run the live check in Actions. Once the Gemini key is in the repository secrets, run the simulated call, then deploy, connect a Twilio trial number and make real calls.
- **2026-12-25**: First run of the live registry check in Actions (started by hand). All seven checks passed against the real ClinicalTrials.gov and Open-Meteo APIs. For type 2 diabetes near Austin, TrialLine kept 50 of the registry's 60 studies; for type 2 diabetes anywhere in Denmark, 32 of 33; for breast cancer in Ohio for a 52-year-old woman, 44 of 125; for asthma near Copenhagen, 14 of 14. The made-up place returned the expected error, the details lookup worked for a Danish trial, and the repeat question came from the call's cache. The first lookup (Austin) took 991 ms and every other one under 350 ms. No code changes.
  - Next: unchanged. Put the Gemini key in the repository secrets, run the simulated call, then deploy, connect a Twilio trial number and make real calls.
- **2026-12-26**: Read the current ConversationRelay WebSocket and TwiML docs and checked them against the code. The message formats we send and handle still match. One gap: a dropped WebSocket used to end the call with a failed status. The TwiML now sets `applicationReconnect="true"`, and the Durable Object keeps the conversation for 20 seconds after a socket closes. When a `setup` message arrives with `connectionType: "reconnect"`, the same call continues. An answer that was cut off is generated again and the Spanish setting is sent again. If the Durable Object itself was restarted, the model is told the earlier part of the call was lost, so it asks the caller to repeat instead of greeting them a second time. Left Twilio's Turn Detection off, because the docs say it isn't a HIPAA-eligible service and callers here describe their health. 5 new tests; all 51 pass.
  - Next: unchanged. Put the Gemini key in the repository secrets, run the simulated call, then deploy, connect a Twilio trial number and make real calls.
- **2026-12-27**: The Worker no longer needs a Gemini key to answer calls. The missing Gemini key has held up deployment for three weeks, so there is now a second model client, `src/workers-ai.ts`, that runs Llama 3.3 70B on Cloudflare Workers AI through the Worker's `AI` binding. A binding needs no API key, only the Cloudflare account the Worker is deployed to. `src/model.ts` picks Gemini when `GEMINI_API_KEY` is set and Workers AI otherwise (`LLM_PROVIDER=workers-ai` forces it). The call history stays in Gemini's format; the new client turns it into chat messages, gives each tool call an id and matches each tool response to it, then turns the model's answer back into Gemini-style parts, so `CallBrain` is unchanged. It reads both reply formats Workers AI uses for tool calls, and when the model writes a tool call as JSON text instead, that text is run as the tool call and never read out to the caller. This client does not stream, so the first words of a reply come later than with Gemini. The filler line still covers the wait during registry lookups. 7 new tests (58 in total) pass, including a full turn through `CallBrain` with a fake binding. Not deployed yet, so nothing here has been tried against the real Workers AI service.
  - Next: deploy to Cloudflare and check one simulated turn against real Workers AI, then connect a Twilio trial number and make real calls. With a Gemini key, compare time to first word between the two models.
- **2026-12-31**: Calls now switch to Workers AI when Gemini fails. Gemini's free tier has a daily quota and answers HTTP 429 once it is used up; until now every turn after that got the "Sorry, I had trouble with that" line, which could easily happen during judging if several people call on the same day. When both a Gemini key and the Workers AI binding are present, `src/model.ts` now wraps them in a `FallbackStreamer`: if Gemini fails before returning anything, the same request goes to Workers AI, and the rest of that call stays on Workers AI so later turns don't wait on Gemini again. If Gemini fails partway through a reply, the error is passed on as before, because retrying would make the caller hear the start of the answer twice. A request the caller interrupted is never retried. Each switch is written to the Worker log. 6 new tests (64 in total) pass, including a whole turn where Gemini answers 429 and the caller still hears the trial count. The dry-run build is 50 KiB. Still not deployed.
  - Next: deploy to Cloudflare and check one simulated turn against real Workers AI, then connect a Twilio trial number and make real calls.
