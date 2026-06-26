# JobFit (personal build, v0 skeleton)

A Chrome extension that compares the job posting you're viewing against your resume and tells you
how strong a match it is — with evidence, not just a bare percentage.

This is a v0 skeleton: it works end to end, but it's deliberately minimal. See `ultraprompt.md`
(shipped alongside this folder) for the full roadmap if you're handing this to Claude Code to keep
building it out.

## Load it locally

1. Open `chrome://extensions`
2. Turn on "Developer mode" (top right)
3. Click "Load unpacked" and select this folder
4. Chrome will show a default puzzle-piece icon until you add real ones — see "Known limitations" below

## Set up

1. Click the extension icon → Settings
2. Get a **free** API key from [aistudio.google.com/apikey](https://aistudio.google.com/apikey),
   paste it in, save
   - This is a personal-use, bring-your-own-key design. The key lives only in your browser's local
     storage and is only ever sent to Google's Gemini API. The free tier is enough for personal
     job-hunting use.
3. Upload your resume as a PDF, add any portfolio notes, click "Parse resume"
4. Open a job posting on LinkedIn, Indeed, or Glassdoor and click "Analyze this job" in the popup
   (or turn on "Auto-detect" to have it run automatically on supported pages)

## How it works, briefly

- `content.js` extracts the job posting text straight from the page's DOM — no screen capture, no
  OCR, no continuous polling. It only runs on the three domains listed in `manifest.json`.
- `background.js` is the only file that touches `chrome.storage` or calls the Gemini API. Your
  resume is parsed into a structured profile once and reused; each job analysis is cached by a hash
  of the job text + your profile version, so re-opening the same posting doesn't cost another API call.
- The match result is always evidence-grounded — a score on its own is never returned without the
  matched/gap breakdown behind it.

## Known limitations of this v0

- Only LinkedIn, Indeed, and Glassdoor are wired up, and the CSS selectors used to find the job
  description on each site **will go stale** — job boards change their markup without warning.
  There's a generic fallback extractor, but treat it as a safety net, not a real plan.
- No icons included — add `icons/16.png`, `48.png`, `128.png` and reference them in
  `manifest.json` if you want a real icon instead of Chrome's default.
- No build step — everything is plain JS so you can load it unpacked with zero setup. Fine for
  personal use; you'd want a bundler (esbuild, etc.) the moment this needs an npm package, since
  Manifest V3's CSP won't let you load scripts from a CDN.
- The API key sits in `chrome.storage.local` in plaintext. Fine for a single-user local tool. Not
  fine if this is ever published or shared with anyone else.
- Uses the Gemini free tier, which has per-minute and per-day request limits. Heavy use in one
  sitting can hit a `429` — just wait a minute. Results are cached per posting, so re-opening a job
  you already analyzed is free.
