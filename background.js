// background.js — service worker (Manifest V3)
//
// This file is the ONLY place that touches chrome.storage and the ONLY
// place that calls the Anthropic API. Content scripts, popup.js, and
// options.js never see the API key and never call the API directly —
// they send messages here. One owner = no race conditions, and exactly
// one place in the codebase that ever handles the key.

const API_URL = "https://api.anthropic.com/v1/messages";
const MODEL = "claude-sonnet-4-6"; // swap to "claude-haiku-4-5-20251001" for a cheaper/faster pass

const MATCH_SYSTEM_PROMPT = `You are helping someone evaluate whether a job posting is worth applying to.
You will be given a structured JSON profile of the candidate, and the raw text of a job posting.

Rules:
- Ground every "matched" and "gap" item in something concrete from the job text and the profile. Don't invent requirements or qualifications that aren't there.
- Job descriptions are wish lists, not hard gates. Don't penalize missing nice-to-have items harshly. Reserve low scores for postings where multiple hard requirements (years of experience, required degree, required clearance, etc.) are clearly unmet.
- Never return a verdict without the breakdown. A bare score is not useful to this person.
- Bias toward encouraging the person to apply when a gap is learnable or minor. Be honest about real gaps, but don't be discouraging about things that are commonly negotiable or unevenly enforced in real hiring.
- Output ONLY valid JSON, no prose outside the JSON, in exactly this shape:
{
  "score": <integer 0-100>,
  "verdict": "<strong | partial | stretch>",
  "summary": "<one or two plain-language sentences>",
  "matched": [{"requirement": "...", "evidence": "..."}],
  "gaps": [{"requirement": "...", "severity": "minor | major", "suggestion": "..."}]
}`;

const PROFILE_SYSTEM_PROMPT = `You are extracting a structured candidate profile from a resume (and optional portfolio notes) so it can be compared against job postings later.

Output ONLY valid JSON, no prose outside the JSON, in exactly this shape:
{
  "summary": "<2-3 sentence professional summary>",
  "years_experience": <number, best estimate>,
  "current_or_recent_title": "...",
  "skills": ["...", "..."],
  "roles": [{"title": "...", "company": "...", "years": "..."}],
  "education": [{"degree": "...", "field": "...", "school": "..."}],
  "certifications": ["..."],
  "portfolio_notes": "<short summary of notable projects/work, or empty string>"
}`;

async function getSettings() {
  const data = await chrome.storage.local.get([
    "apiKey",
    "autoDetect",
    "candidateProfile",
    "profileVersion",
  ]);
  return {
    apiKey: data.apiKey || null,
    autoDetect: !!data.autoDetect,
    candidateProfile: data.candidateProfile || null,
    profileVersion: data.profileVersion || null,
  };
}

async function sha256(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function callClaude({ apiKey, system, content, maxTokens = 1500 }) {
  const res = await fetch(API_URL, {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
      // Required by Anthropic for any request made directly from a browser
      // context (bring-your-own-key client apps). Not a workaround — this
      // is the documented way to call the API without a backend proxy.
      "anthropic-dangerous-direct-browser-access": "true",
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: maxTokens,
      system,
      messages: [{ role: "user", content }],
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Anthropic API error ${res.status}: ${errText}`);
  }

  const data = await res.json();
  const textBlock = data.content?.find((b) => b.type === "text");
  if (!textBlock) throw new Error("No text in Claude's response");

  // Claude is told to return JSON only, but strip code-fences defensively
  // in case it wraps the output anyway.
  const cleaned = textBlock.text.replace(/```json|```/g, "").trim();
  return JSON.parse(cleaned);
}

async function parseResume({ base64, mimeType, portfolioNotes }) {
  const { apiKey } = await getSettings();
  if (!apiKey) throw new Error("No API key saved yet — add one in Settings.");

  const content = [
    {
      type: "document",
      source: { type: "base64", media_type: mimeType, data: base64 },
    },
    {
      type: "text",
      text: portfolioNotes
        ? `Also fold in this portfolio context: ${portfolioNotes}`
        : "No additional portfolio notes provided.",
    },
  ];

  const profile = await callClaude({
    apiKey,
    system: PROFILE_SYSTEM_PROMPT,
    content,
    maxTokens: 2000,
  });
  const profileVersion = await sha256(JSON.stringify(profile));

  await chrome.storage.local.set({ candidateProfile: profile, profileVersion });
  return profile;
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
    return cached[cacheKey];
  }

  const content = [
    {
      type: "text",
      text: `Candidate profile:\n${JSON.stringify(candidateProfile)}\n\nJob posting (${
        jobTitle || "untitled"
      }, ${jobUrl}):\n${jobText}`,
    },
  ];

  const result = await callClaude({ apiKey, system: MATCH_SYSTEM_PROMPT, content, maxTokens: 1500 });

  await chrome.storage.local.set({ [cacheKey]: result });
  await setBadgeAndCacheLast(tabId, result);
  return result;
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
        default:
          sendResponse({ ok: false, error: `Unknown message type: ${message.type}` });
      }
    } catch (err) {
      sendResponse({ ok: false, error: err.message });
    }
  })();
  return true; // keep the message channel open for the async response above
});
