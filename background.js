// background.js — service worker (Manifest V3)
//
// This file is the ONLY place that touches chrome.storage and the ONLY
// place that calls the AI model. Content scripts, popup.js, and
// options.js never see the API key and never call the model directly —
// they send messages here. One owner = no race conditions, and exactly
// one place in the codebase that ever handles the key.
//
// Provider: Google Gemini (free tier). Chosen over Anthropic so this stays
// free to run — get a key at https://aistudio.google.com/apikey. The key is
// only ever sent to generativelanguage.googleapis.com and nowhere else.

const API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
// Default model — fast, free-tier eligible, reads PDFs natively. The user can
// pick a different one in Settings (some accounts have more free quota on the
// -lite models), which is stored as `model` and read in callGemini().
const DEFAULT_MODEL = "gemini-2.0-flash";

const MATCH_SYSTEM_PROMPT = `You are helping someone evaluate whether a job posting is worth applying to.
You will be given a structured JSON profile of the candidate, and the raw text of a job posting.

Rules:
- Ground every "matched" and "gap" item in something concrete from the job text and the profile. Don't invent requirements or qualifications that aren't there.
- Job descriptions are wish lists, not hard gates. Don't penalize missing nice-to-have items harshly. Reserve low scores for postings where multiple hard requirements (years of experience, required degree, required clearance, etc.) are clearly unmet.
- Never return a verdict without the breakdown. A bare score is not useful to this person.
- Bias toward encouraging the person to apply when a gap is learnable or minor. Be honest about real gaps, but don't be discouraging about things that are commonly negotiable or unevenly enforced in real hiring.
- "score" is 0-100. "verdict" is "strong" (75+), "partial" (45-74), or "stretch" (below 45).
- Separately, surface "flags" about the POSTING ITSELF — not about the candidate. A "green" flag is something attractive (clear salary range, remote-friendly, well-scoped role, strong benefits). A "red" flag is a caution sign (no salary range, vague or sprawling scope, "wear many hats"/"rockstar"/"family" language, unpaid work, a seniority or years-of-experience bar that's far above the role title, signs of unrealistic expectations). Flags are observations about the job ad's quality and are COMPLETELY SEPARATE from the match score — they must never change the score. If nothing stands out, return an empty flags array.`;

const PROFILE_SYSTEM_PROMPT = `You are extracting a structured candidate profile from a resume (and optional portfolio notes) so it can be compared against job postings later. Be faithful to the resume; do not invent experience, skills, or credentials that aren't present.`;

const COVER_LETTER_SYSTEM_PROMPT = `You write a short, specific cover letter / application note for a job seeker, in their own first-person voice, ready to paste into an application.

Rules:
- Use ONLY real experience, skills, and projects from the candidate profile. Never invent employers, titles, metrics, or credentials.
- Be concrete: connect a couple of the candidate's actual strengths to specific things this posting asks for. No generic filler ("I am a hard worker who is passionate about...").
- Keep it tight: 150-220 words, 3 short paragraphs. Warm and direct, not stiff or grandiose. No buzzword salad.
- Do not invent a hiring manager's name or company details that aren't in the posting. Open with "Dear Hiring Team," if no name is available. Don't leave [bracketed placeholders] except, at most, the candidate's own name as a sign-off if it's unknown.
- Output ONLY the letter text. No preamble, no explanation, no markdown headers.`;

const ANSWER_SYSTEM_PROMPT = `You help a job seeker answer a specific application question, in their own first-person voice, ready to paste into the form.

Rules:
- Ground the answer in the candidate's real background and, where relevant, the specific job/company in the posting. Never fabricate experience or facts.
- Be specific and honest. If the question asks about something the candidate hasn't done, lean on the closest real, transferable experience rather than making something up.
- Match the scope to the question: a couple of sentences for a short prompt, a short paragraph for an open-ended one. No rambling.
- Output ONLY the answer text. No preamble, no restating the question, no markdown.`;

// --- Response schemas (Gemini structured output) ------------------------
// Gemini returns JSON matching these schemas exactly when set as
// generationConfig.responseSchema, so we don't have to babysit the output.

const PROFILE_SCHEMA = {
  type: "OBJECT",
  properties: {
    summary: { type: "STRING" },
    years_experience: { type: "NUMBER" },
    current_or_recent_title: { type: "STRING" },
    skills: { type: "ARRAY", items: { type: "STRING" } },
    roles: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          title: { type: "STRING" },
          company: { type: "STRING" },
          years: { type: "STRING" },
        },
      },
    },
    education: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          degree: { type: "STRING" },
          field: { type: "STRING" },
          school: { type: "STRING" },
        },
      },
    },
    certifications: { type: "ARRAY", items: { type: "STRING" } },
    portfolio_notes: { type: "STRING" },
  },
  required: ["summary", "skills"],
};

const MATCH_SCHEMA = {
  type: "OBJECT",
  properties: {
    score: { type: "INTEGER" },
    verdict: { type: "STRING", enum: ["strong", "partial", "stretch"] },
    summary: { type: "STRING" },
    matched: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          requirement: { type: "STRING" },
          evidence: { type: "STRING" },
        },
        required: ["requirement", "evidence"],
      },
    },
    gaps: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          requirement: { type: "STRING" },
          severity: { type: "STRING", enum: ["minor", "major"] },
          suggestion: { type: "STRING" },
        },
        required: ["requirement", "severity", "suggestion"],
      },
    },
    flags: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          type: { type: "STRING", enum: ["green", "red"] },
          label: { type: "STRING" },
          detail: { type: "STRING" },
        },
        required: ["type", "label", "detail"],
      },
    },
  },
  required: ["score", "verdict", "summary", "matched", "gaps"],
};

async function getSettings() {
  const data = await chrome.storage.local.get([
    "apiKey",
    "autoDetect",
    "candidateProfile",
    "profileVersion",
    "autofillDetails",
    "model",
  ]);
  return {
    apiKey: data.apiKey || null,
    autoDetect: !!data.autoDetect,
    candidateProfile: data.candidateProfile || null,
    profileVersion: data.profileVersion || null,
    autofillDetails: data.autofillDetails || null,
    model: data.model || DEFAULT_MODEL,
  };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function sha256(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// Pull the useful bits out of Gemini's structured 429 body: the suggested
// retry delay, whether it's a per-minute vs per-day limit, and whether the
// free-tier quota is simply 0 (key/project has no free access — retrying or a
// new key of the same kind won't help).
function summarizeQuota(errObj) {
  const details = errObj?.error?.details || [];
  let retrySec = null;
  let perMinute = false;
  let perDay = false;
  for (const d of details) {
    const type = d["@type"] || "";
    if (type.includes("RetryInfo") && d.retryDelay) {
      const m = /([\d.]+)s/.exec(d.retryDelay);
      if (m) retrySec = Math.ceil(parseFloat(m[1]));
    }
    if (type.includes("QuotaFailure")) {
      for (const v of d.violations || []) {
        const id = `${v.quotaId || ""} ${v.quotaMetric || ""}`.toLowerCase();
        if (/minute|per_?min|\brpm\b/.test(id)) perMinute = true;
        if (/per_?day|\brpd\b|free.?tier/.test(id)) perDay = true;
      }
    }
  }
  const msg = (errObj?.error?.message || "").toLowerCase();
  const zeroLimit = /limit:\s*0|free.?quota|enable billing|billing account|doesn'?t have/.test(msg);
  return { retrySec, perMinute, perDay, zeroLimit };
}

// Turn Gemini's HTTP errors into something a human can act on. The raw Google
// message is always appended so the real cause is never hidden.
function humanizeGeminiError(status, bodyText) {
  let errObj = null;
  try {
    errObj = JSON.parse(bodyText);
  } catch {
    /* non-JSON body */
  }
  const detail = errObj?.error?.message || bodyText || "(no detail)";

  if (status === 400 && /api.?key.?not.?valid|api key/i.test(detail)) {
    return "That API key looks invalid. Get one at aistudio.google.com/apikey (it starts with 'AIza').";
  }
  if (status === 403) {
    return `Gemini rejected the key (403). Make sure it's a Generative Language API key from aistudio.google.com/apikey. Raw: ${detail}`;
  }
  if (status === 429) {
    const q = summarizeQuota(errObj);
    if (q.zeroLimit || q.perDay) {
      return (
        "Gemini quota error (429): this key's Google project has no free quota available for this model right now" +
        (q.perDay ? " (daily free limit reached)" : "") +
        ". Try, in order: (1) confirm the key is from aistudio.google.com/apikey; (2) in Settings, switch the model (gemini-2.0-flash-lite or gemini-2.5-flash-lite often have free quota); (3) if a brand-new key still fails, enable billing on the key's Google Cloud project — Gemini stays free within the limits. " +
        `Raw: ${detail}`
      );
    }
    return (
      "Hit a Gemini rate limit (429)" +
      (q.retrySec ? `; suggested wait ~${q.retrySec}s` : "") +
      ". It retried automatically and still failed — wait a bit, or switch the model in Settings. " +
      `Raw: ${detail}`
    );
  }
  if (status >= 500) {
    return `Gemini is having a moment (${status}). Try again shortly.`;
  }
  return `Gemini API error ${status}: ${detail}`;
}

// Low-level call. `parts` is the Gemini "contents" parts array (text and/or
// inline_data). Pass a `schema` to force structured JSON output.
async function callGemini({ apiKey, system, parts, schema, maxTokens = 2000, temperature = 0.4 }) {
  const { model } = await getSettings();
  const body = {
    contents: [{ role: "user", parts }],
    generationConfig: { temperature, maxOutputTokens: maxTokens },
  };
  if (system) body.system_instruction = { parts: [{ text: system }] };
  if (schema) {
    body.generationConfig.responseMimeType = "application/json";
    body.generationConfig.responseSchema = schema;
  }

  const url = `${API_BASE}/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const MAX_ATTEMPTS = 3;
  let lastStatus = 0;
  let lastErrText = "";

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

    if (res.ok) {
      const data = await res.json();
      const candidate = data.candidates?.[0];
      if (!candidate) {
        // Usually means the prompt or response tripped a safety filter.
        const blocked = data.promptFeedback?.blockReason;
        throw new Error(blocked ? `Request blocked by Gemini (${blocked}).` : "Gemini returned no response.");
      }
      const text = (candidate.content?.parts || [])
        .map((p) => p.text)
        .filter(Boolean)
        .join("")
        .trim();
      if (!text) throw new Error("Gemini returned an empty response. Try again.");
      return text;
    }

    lastStatus = res.status;
    lastErrText = await res.text();

    // Retry transient failures (rate limits, 5xx) with backoff. A 429 caused
    // by an exhausted daily/zero free quota won't clear by retrying, so bail
    // early and let humanizeGeminiError explain it.
    const transient = res.status === 429 || res.status >= 500;
    if (!transient || attempt === MAX_ATTEMPTS) break;

    let errObj = null;
    try {
      errObj = JSON.parse(lastErrText);
    } catch {
      /* non-JSON */
    }
    const q = summarizeQuota(errObj);
    if (res.status === 429 && (q.zeroLimit || q.perDay)) break;

    const waitMs = Math.min((q.retrySec || 2 ** attempt) * 1000, 12000);
    await sleep(waitMs);
  }

  throw new Error(humanizeGeminiError(lastStatus, lastErrText));
}

// Same as callGemini but parses the JSON for you (schema responses come back
// as a JSON string). Strips stray code fences defensively.
async function callGeminiJSON(opts) {
  const text = await callGemini(opts);
  const cleaned = text.replace(/```json|```/g, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    throw new Error("Couldn't parse Gemini's response as JSON. Try again.");
  }
}

async function parseResume({ base64, mimeType, portfolioNotes }) {
  const { apiKey } = await getSettings();
  if (!apiKey) throw new Error("No API key saved yet — add one in Settings.");

  const parts = [
    {
      inline_data: { mime_type: mimeType || "application/pdf", data: base64 },
    },
    {
      text: portfolioNotes
        ? `Also fold in this portfolio context: ${portfolioNotes}`
        : "No additional portfolio notes provided.",
    },
  ];

  const profile = await callGeminiJSON({
    apiKey,
    system: PROFILE_SYSTEM_PROMPT,
    parts,
    schema: PROFILE_SCHEMA,
    maxTokens: 2000,
  });
  const profileVersion = await sha256(JSON.stringify(profile));

  await chrome.storage.local.set({ candidateProfile: profile, profileVersion });
  return profile;
}

const HISTORY_KEY = "jobHistory";
const HISTORY_CAP = 200;

// Keep a capped, de-duplicated log of jobs the user has analyzed so they can
// review "what have I looked at" sorted by score, instead of relying on a
// popup per posting. De-dupe by URL: re-analyzing a posting updates its entry
// and moves it to the top rather than adding a duplicate.
async function recordHistory({ jobUrl, jobTitle, result }) {
  if (!jobUrl) return;
  const data = await chrome.storage.local.get(HISTORY_KEY);
  const history = (data[HISTORY_KEY] || []).filter((e) => e.url !== jobUrl);
  history.unshift({
    url: jobUrl,
    title: jobTitle || "Untitled posting",
    score: result.score,
    verdict: result.verdict,
    summary: result.summary,
    ts: Date.now(),
  });
  await chrome.storage.local.set({ [HISTORY_KEY]: history.slice(0, HISTORY_CAP) });
}

async function setBadgeAndCacheLast(tabId, result) {
  if (tabId == null) return;
  await chrome.action.setBadgeText({ tabId, text: `${result.score}` });
  await chrome.action.setBadgeBackgroundColor({
    tabId,
    color:
      result.verdict === "strong"
        ? "#0F6E56"
        : result.verdict === "partial"
        ? "#854F0B"
        : "#5F5E5A",
  });
  // Service workers get killed and restarted constantly in MV3 — don't rely
  // on an in-memory Map surviving between messages. chrome.storage.session
  // persists for the browser session (not written to disk) without that risk.
  const sessionData = await chrome.storage.session.get("lastResultByTab");
  const byTab = sessionData.lastResultByTab || {};
  byTab[tabId] = result;
  await chrome.storage.session.set({ lastResultByTab: byTab });
}

async function analyzeJob({ jobText, jobUrl, jobTitle, tabId }) {
  const { apiKey, candidateProfile, profileVersion } = await getSettings();
  if (!apiKey) throw new Error("No API key saved yet — add one in Settings.");
  if (!candidateProfile) throw new Error("No resume parsed yet — add one in Settings.");

  const cacheKey = await sha256(`${profileVersion}::${jobText}`);
  const cached = await chrome.storage.local.get(cacheKey);
  if (cached[cacheKey]) {
    await setBadgeAndCacheLast(tabId, cached[cacheKey]);
    await recordHistory({ jobUrl, jobTitle, result: cached[cacheKey] });
    return cached[cacheKey];
  }

  const parts = [
    {
      text: `Candidate profile:\n${JSON.stringify(candidateProfile)}\n\nJob posting (${
        jobTitle || "untitled"
      }, ${jobUrl}):\n${jobText}`,
    },
  ];

  const result = await callGeminiJSON({
    apiKey,
    system: MATCH_SYSTEM_PROMPT,
    parts,
    schema: MATCH_SCHEMA,
    maxTokens: 2000,
  });

  await chrome.storage.local.set({ [cacheKey]: result });
  await setBadgeAndCacheLast(tabId, result);
  await recordHistory({ jobUrl, jobTitle, result });
  return result;
}

async function generateCoverLetter({ jobText, jobTitle, jobUrl }) {
  const { apiKey, candidateProfile } = await getSettings();
  if (!apiKey) throw new Error("No API key saved yet — add one in Settings.");
  if (!candidateProfile) throw new Error("No resume parsed yet — add one in Settings.");
  if (!jobText) throw new Error("No job posting text to work from.");

  const parts = [
    {
      text: `Candidate profile:\n${JSON.stringify(candidateProfile)}\n\nJob posting (${
        jobTitle || "untitled"
      }, ${jobUrl || ""}):\n${jobText}`,
    },
  ];
  return callGemini({
    apiKey,
    system: COVER_LETTER_SYSTEM_PROMPT,
    parts,
    maxTokens: 1200,
    temperature: 0.6,
  });
}

async function answerQuestion({ jobText, jobTitle, question }) {
  const { apiKey, candidateProfile } = await getSettings();
  if (!apiKey) throw new Error("No API key saved yet — add one in Settings.");
  if (!candidateProfile) throw new Error("No resume parsed yet — add one in Settings.");
  if (!question || !question.trim()) throw new Error("Type the application question first.");

  const parts = [
    {
      text: `Candidate profile:\n${JSON.stringify(candidateProfile)}\n\nJob posting (${
        jobTitle || "untitled"
      }):\n${jobText || "(not available)"}\n\nApplication question to answer:\n${question.trim()}`,
    },
  ];
  return callGemini({
    apiKey,
    system: ANSWER_SYSTEM_PROMPT,
    parts,
    maxTokens: 800,
    temperature: 0.6,
  });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    try {
      switch (message.type) {
        case "SAVE_SETTINGS": {
          await chrome.storage.local.set(message.payload);
          sendResponse({ ok: true });
          break;
        }
        case "GET_SETTINGS": {
          sendResponse({ ok: true, data: await getSettings() });
          break;
        }
        case "SAVE_RESUME": {
          const profile = await parseResume(message.payload);
          sendResponse({ ok: true, data: profile });
          break;
        }
        case "ANALYZE_JOB": {
          const tabId = sender.tab?.id ?? message.payload.tabId;
          const result = await analyzeJob({ ...message.payload, tabId });
          sendResponse({ ok: true, data: result });
          break;
        }
        case "GET_LAST_RESULT": {
          const sessionData = await chrome.storage.session.get("lastResultByTab");
          const byTab = sessionData.lastResultByTab || {};
          sendResponse({ ok: true, data: byTab[message.payload.tabId] || null });
          break;
        }
        case "GET_HISTORY": {
          const data = await chrome.storage.local.get(HISTORY_KEY);
          sendResponse({ ok: true, data: data[HISTORY_KEY] || [] });
          break;
        }
        case "CLEAR_HISTORY": {
          await chrome.storage.local.set({ [HISTORY_KEY]: [] });
          sendResponse({ ok: true });
          break;
        }
        case "GENERATE_COVER_LETTER": {
          const text = await generateCoverLetter(message.payload);
          sendResponse({ ok: true, data: text });
          break;
        }
        case "ANSWER_QUESTION": {
          const text = await answerQuestion(message.payload);
          sendResponse({ ok: true, data: text });
          break;
        }
        default:
          sendResponse({ ok: false, error: `Unknown message type: ${message.type}` });
      }
    } catch (err) {
      sendResponse({ ok: false, error: err.message });
    }
  })();
  return true; // keep the message channel open for the async response above
});
