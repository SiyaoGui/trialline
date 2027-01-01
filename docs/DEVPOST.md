# Devpost submission draft (TrialLine)

Status: draft written 2026-12-11 and updated 2026-12-20, before deployment. Lines marked TODO need real numbers from deployed calls. Do not submit them unchanged.

Track: 1, The Voice AI Agent
Twilio product: ConversationRelay
Phone number for judges: TODO (Twilio trial number once connected)
Repository: https://github.com/SiyaoGui/trialline (MIT)
Video: TODO (YouTube, under 3 minutes)

## Tagline

Call a number, say your condition and your city, and hear which clinical trials near you are looking for volunteers.

## Inspiration

Most people who could join a clinical trial never hear about one. The public registry, ClinicalTrials.gov, has the answers, but it is a website written for researchers: long eligibility lists, Latin drug names, a search form with a dozen filters. That works poorly for people who are older, who don't have a smartphone or a data plan, or who would rather ask a question out loud. Spanish speakers have it harder still, and Hispanic and Latino patients are underrepresented in U.S. trials.

Everyone can make a phone call, so we built a phone line.

## What it does

You call TrialLine and say something like "I have type 2 diabetes and I live in Austin." TrialLine checks ClinicalTrials.gov while you wait and tells you:

- how many trials are recruiting within about 75 miles (or anywhere in the country or U.S. state, if that is all you name),
- what the closest few are testing, in everyday words,
- the phase, the nearest site and roughly how far away it is,
- who can join (age, sex, one or two key requirements),
- the study contact's phone number.

If you only say "I'm in Denmark" or "I live in Ohio", TrialLine searches the whole country or state, reads out the local recruiting site for each trial, and offers a closer search once you name a city. You can ask for details on any trial, try another condition or city, or cut in at any point. Press 2, or just start speaking Spanish, and the rest of the call is in Spanish, voice and speech recognition included.

TrialLine is careful about what it won't do. It doesn't diagnose or say whether a trial is right for you; that is a question for your doctor and the study team, and it says so. If a caller describes an emergency, it tells them to hang up and call 911. It never asks for a name, date of birth, address or insurance. Calls aren't stored. Every trial, site and phone number it reads out comes from the registry during the call, never from the model's memory.

## How we built it

- **Twilio ConversationRelay** handles the phone side: speech recognition, text-to-speech and barge-in. Our server only sends and receives text.
- **Cloudflare Workers** answers the incoming-call webhook, checks the Twilio signature and returns TwiML that connects the call to ConversationRelay. The WebSocket URL carries a signed per-call token.
- **A Durable Object per call** holds the WebSocket and the conversation. Each message from Twilio is its own event, so long calls don't hit a plain Worker's per-request limits. If the WebSocket drops, ConversationRelay reconnects (`applicationReconnect`) and the same Durable Object continues the conversation, saying again any answer that was cut off. The conversation lives only in memory and is dropped 20 seconds after the call ends.
- **Gemini** writes the replies and decides when to call tools. Replies stream back to Twilio token by token, so the caller hears the first words quickly. While a tool runs, TrialLine says "One moment while I check the trial registry" so the line isn't silent. If no Gemini key is configured, the same conversation runs on Llama 3.3 70B through Cloudflare Workers AI instead; it needs no API key, but its replies don't stream. With both configured, Workers AI also takes over a call when a Gemini request fails before saying anything, such as when the free Gemini quota runs out.
- **Tools:** `find_trials` geocodes the city (Open-Meteo), queries ClinicalTrials.gov API v2 for recruiting trials within the radius, filters by age and sex if the caller gave them, and sorts by distance to the nearest recruiting site. When the caller names only a country or a U.S. state, it skips the geocoder (there is a Denmark in South Carolina) and searches that whole area instead, keeping only trials with a recruiting site there. `trial_details` fetches one trial by NCT number and picks the site nearest the caller, or a site inside the named country or state; if the trial has none there, the tool says so and the model tells the caller. Each tool result also carries the trial number and phone number written the way they should be spoken ("N C T 0 5 5 4 9 6 0 9"), so text-to-speech never reads them as large numbers. Repeat questions in the same call reuse the earlier answer instead of querying the registry again. `set_language` switches the call between English and Spanish by sending ConversationRelay a `language` message.
- **Barge-in:** if the caller talks over an answer, the reply in progress is cancelled and the history keeps only the part the caller actually heard, so the model doesn't think it said things nobody heard.

The repository has unit tests for registry parsing, the tool loop, interruptions, signatures and TwiML (all network calls mocked), a GitHub Actions CI workflow, and a text-only call simulator that runs the real Gemini and registry calls without a phone. A separate live check runs six typical caller questions against the real ClinicalTrials.gov and geocoding APIs every Monday, so a change on their side shows up before a caller hears it.

## Challenges we ran into

- **Speech is not a web page.** Registry entries are written to be read, not heard. The prompt makes the model keep replies under about 60 words, describe at most three trials, read NCT numbers digit by digit and phone numbers in groups, and ask one question at a time.
- **Grounding.** A voice agent that invents a trial or a phone number could do real harm. The model may only state facts returned by the tools, and when a search comes back empty it has to say so and offer a bigger nearby city or a broader condition name.
- **Two languages, one registry.** The registry is in English. In Spanish calls the model translates the condition into English for the search and translates the results back, keeping trial numbers, site names and phone numbers unchanged.
- TODO: add what we learn from real calls (latency, speech recognition of drug and city names, Twilio trial-account greeting).

## Accomplishments that we're proud of

- It answers from live registry data on every call. Answers are reused only within the same call, so nothing carries over between callers, and nothing is made up.
- The safety rules hold up when callers push: no medical advice, an emergency stop, no personal data.
- Full Spanish support, switched mid-call with one key press.
- TODO: measured time to first word, number of test calls, conditions and cities tested.

## What we learned

TODO after real calls. Draft points: ConversationRelay removes most of the audio plumbing, so the work moves to conversation design; streaming plus a spoken filler line matters more for perceived speed than raw model latency.

## What's next

- Text the trial list to the caller after the call (needs a paid Twilio account to reach unverified numbers).
- More languages, starting with Chinese and Vietnamese.
- Better coverage outside the U.S.: country-wide search already works, but the spoken numbers and the Spanish prompt are tuned for U.S. callers, and many European trials are registered only in the EU registry (CTIS), not on ClinicalTrials.gov.
- A partner version for patient groups and clinics, with their own number.

## Built with

twilio, conversationrelay, cloudflare-workers, durable-objects, gemini, clinicaltrials.gov, typescript, open-meteo

## How AI was used

The code and text were written with Claude (Anthropic). At runtime the conversation is handled by Google Gemini, or by Llama 3.3 70B on Cloudflare Workers AI when no Gemini key is set.
