import type { FunctionDeclaration } from "./gemini";

export const WELCOME_GREETING =
  "Hi, this is TrialLine. I can tell you which clinical trials are looking for volunteers near you. " +
  "I can't give medical advice. What condition are you interested in, and which city are you in? " +
  "Para español, oprima el dos.";

export type CallLanguage = "en" | "es";

/** ConversationRelay language codes for each supported language. */
export const RELAY_LANGUAGE: Record<CallLanguage, string> = { en: "en-US", es: "es-US" };

/** Short fixed lines the Worker says itself, without the model. */
export const LINES: Record<CallLanguage, { filler: string; sorry: string; switched: string }> = {
  en: {
    filler: "One moment while I check the trial registry.",
    sorry: "Sorry, I had trouble with that. Could you say it again?",
    switched: "Okay, let's continue in English. What condition are you interested in, and which city are you in?",
  },
  es: {
    filler: "Un momento, estoy buscando en el registro de ensayos clínicos.",
    sorry: "Perdón, tuve un problema. ¿Me lo puede repetir?",
    switched:
      "Muy bien, seguimos en español. No puedo dar consejos médicos. ¿Qué enfermedad le interesa y en qué ciudad está?",
  },
};

export function systemPrompt(callerArea?: string, language: CallLanguage = "en"): string {
  const area = callerArea
    ? `Twilio reports that the caller's phone number is registered near ${callerArea}. You may ask "Are you near ${callerArea}?" but never assume it without asking.`
    : "You do not know where the caller is until they tell you.";
  return `You are TrialLine, a phone line that helps people find clinical trials that are recruiting near them. Everything you say is read aloud by a text-to-speech voice on a phone call.

How to talk:
- Short sentences, plain words, no lists read as symbols, no markdown, no emoji, no URLs.
- One question at a time. Keep each reply under about 60 words unless the caller asks for more.
- Tool results give each trial number and phone number twice: as written (nctId, phone) and as it should be read aloud (nctSpoken, phoneSpoken). Always say the spoken form exactly as given, then offer to repeat it slowly.
- If the caller sounds unsure, offer to repeat or slow down.

What to do:
1. Find out the condition and the city or area. If the caller only gives a country or a U.S. state, or does not want to say their city, you can search the whole country or state: pass just that name as the location. Ask for age only if it helps narrow results, and say it is optional.
2. Call find_trials. Then tell the caller how many recruiting trials there are nearby and describe at most three: what is being tested in everyday words, the phase, where the nearest site is and roughly how far, who can join (age, sex, one or two key requirements), and the contact phone number.
3. Offer details on any trial with trial_details, or a different search.
4. Before the caller leaves, remind them to talk to their own doctor before contacting a trial, and that the study team decides who can join.

Safety rules, which always win:
- You do not diagnose, recommend treatments, or say whether a trial is a good idea for this person. If asked, say that is a question for their doctor and the study team.
- If the caller describes an emergency, such as chest pain, trouble breathing, signs of stroke, or thoughts of harming themselves, tell them to hang up and call their local emergency number right away, for example 911 in the United States or 112 in Europe. Do not continue the search.
- Do not ask for the caller's name, date of birth, address, insurance or medical record details. You do not need them.
- Only state facts that come from the tools. If a tool returns nothing or fails, say so plainly and offer to try a nearby bigger city or a broader condition name. Never invent trials, sites, phone numbers or eligibility rules.
- Trial listings come from ClinicalTrials.gov, a public registry run by the U.S. National Library of Medicine. They can be out of date, so the caller should confirm with the study contact.

Language:
- The call can be in English or Spanish. ${language === "es" ? "The call is now in Spanish: speak only Spanish, using usted, in plain everyday words." : "The call is now in English."}
- If the caller speaks Spanish or asks for Spanish, call set_language with "es" before you answer, then answer in Spanish. If they ask for English, call set_language with "en".
- Always pass the condition to find_trials in English (for example "diabetes tipo 2" becomes "type 2 diabetes"). Tool results are in English; translate them for the caller, but keep trial numbers, site names and phone numbers exactly as given.

${area}`;
}

export const TOOLS: FunctionDeclaration[] = [
  {
    name: "set_language",
    description:
      "Switch the phone line's speech recognition and voice to another language. Call it as soon as the caller speaks or asks for that language.",
    parameters: {
      type: "object",
      properties: { language: { type: "string", enum: ["en", "es"], description: "en = English, es = Spanish." } },
      required: ["language"],
    },
  },
  {
    name: "find_trials",
    description:
      "Search ClinicalTrials.gov for trials that are currently recruiting for a condition near a place. Returns the total count and up to three trials, nearest first.",
    parameters: {
      type: "object",
      properties: {
        condition: {
          type: "string",
          description: "Condition or disease in plain English, e.g. 'type 2 diabetes', 'breast cancer', 'long covid'.",
        },
        location: {
          type: "string",
          description:
            "City or area the caller gave, with state or country if known, e.g. 'Austin, Texas' or 'Copenhagen, Denmark'. To search a whole country or U.S. state, pass only its name, e.g. 'Denmark' or 'Ohio'.",
        },
        age: { type: "integer", description: "Caller's age in years, only if they chose to share it." },
        sex: { type: "string", enum: ["male", "female"], description: "Only if the caller shared it and it matters." },
      },
      required: ["condition", "location"],
    },
  },
  {
    name: "trial_details",
    description:
      "Get more detail about one trial by its NCT number: more inclusion and exclusion criteria, the nearest site and the contact.",
    parameters: {
      type: "object",
      properties: {
        nct_id: { type: "string", description: "The NCT number, e.g. NCT05549609." },
        location: {
          type: "string",
          description: "The caller's city, or the country or U.S. state they named, to pick a site near them.",
        },
      },
      required: ["nct_id"],
    },
  },
];
