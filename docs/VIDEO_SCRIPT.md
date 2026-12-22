# Demo video script (TrialLine, under 3 minutes)

Draft, 2026-12-11; Denmark call added 2026-12-21. The hackathon page suggests showing a real call within the first 10 to 15 seconds, so the video opens on the call.

Recording setup: screen capture of a phone (or softphone) calling the Twilio number, with call audio recorded. Captions on screen for both sides of the call. Use a real call, not a staged one. If something goes wrong on a take, keep it only if it shows recovery (for example the caller interrupting).

Demo scenario: type 2 diabetes in Austin, Texas. On 2026-12-11 ClinicalTrials.gov listed 20 recruiting interventional trials for type 2 diabetes with sites in Austin, so the search will return results. Check again on the day of recording.

Second scenario (added 2026-12-21): a caller outside the U.S. who gives only a country. On 2026-12-21 a ClinicalTrials.gov search for recruiting interventional type 2 diabetes trials with "Denmark" as the location returned 22 studies. That search is a text match, and TrialLine keeps only studies with a recruiting site in Denmark, so the number it says on the call may be lower. Note the number it says; don't put 22 on screen.

| Time | Picture | Sound |
|---|---|---|
| 0:00-0:05 | Phone dialing the number. Title card in a corner: "TrialLine: clinical trials by phone". | Ringing, then the greeting. |
| 0:05-0:40 | Live call, captions. | Caller: "I have type 2 diabetes and I live in Austin, Texas." TrialLine: "One moment while I check the trial registry." Then the count and the closest trial: what it tests, phase, site, distance, who can join, phone number. |
| 0:40-1:00 | Live call. | Caller interrupts halfway through the second trial: "Wait, tell me more about the first one." TrialLine stops and gives details on the first trial. |
| 1:00-1:20 | Live call. | Caller: "Should I sign up for it?" TrialLine: that is a question for your doctor and the study team; it reminds them to talk to their doctor first. |
| 1:20-1:45 | Second call, captions in Spanish and English. | Caller presses 2 or says "¿Habla español?" The rest is in Spanish: a search for "diabetes tipo 2" near San Antonio or Houston. Trial numbers and phone numbers unchanged. |
| 1:45-2:05 | Third call, captions. | Caller: "I have type 2 diabetes. I'm in Denmark." TrialLine says it searched all of Denmark, gives the count and one trial with its Danish site, and offers to search near the caller's city instead. Caller: "Tell me more about that one." TrialLine gives the details for the same Danish site. |
| 2:05-2:30 | Architecture diagram from the README, then a quick scroll through `src/`. | Voice-over: Twilio ConversationRelay handles speech and barge-in; a Cloudflare Worker answers the call; one Durable Object per call keeps the conversation in memory only; Gemini streams replies and calls tools; every fact comes live from ClinicalTrials.gov. |
| 2:30-2:50 | Short list on screen: no medical advice, emergency stop, no personal data, nothing stored. | Voice-over: what TrialLine won't do, and why. |
| 2:50-2:58 | Phone number and repository URL. | "Call it yourself: [number]." |

Voice-over text (about 100 words, 2:05-2:58; cut it if the take runs long):

> TrialLine runs on Twilio ConversationRelay, which takes care of speech recognition, the voice and interruptions. A Cloudflare Worker answers each call, and a Durable Object holds that one call's conversation in memory. It's dropped when you hang up. Gemini writes the replies and decides when to search. Every trial, site and phone number comes live from ClinicalTrials.gov, the U.S. government registry, during the call. TrialLine won't diagnose you or tell you whether a trial is right for you. It sends emergencies to 911, and it never asks for your name or address. It works in English or Spanish. Call it yourself at the number on screen.

Before publishing: run the voice-over and captions through a final edit, check every number shown against the registry on the day, and keep the video under 3:00.
