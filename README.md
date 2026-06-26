# JobFit

A personal Chrome extension that makes job hunting and applying faster:

- **Match** — open a job posting and see how well your resume fits it, with concrete evidence
  (what matches, what's missing), plus red/green flags about the posting itself.
- **Apply** — generate a tailored cover letter, draft answers to application questions, and
  one-click autofill your details into any application form.
- **History** — a searchable log of every job you've analyzed, sorted by recency or best match.

It's **free to run**: it uses your own Google Gemini API key on Google's free tier. Nothing is sent
anywhere except Google's Gemini API — no server, no accounts, no analytics, no tracking.

---

## 1. Install (load unpacked)

1. Download or clone this folder.
2. Open `chrome://extensions` in Chrome (or any Chromium browser — Edge, Brave, etc.).
3. Turn on **Developer mode** (top-right).
4. Click **Load unpacked** and select this folder.
5. Pin JobFit from the puzzle-piece menu so its icon stays in the toolbar.

## 2. Get your free Gemini API key

1. Go to **[aistudio.google.com/apikey](https://aistudio.google.com/apikey)** and sign in with a
   Google account.
2. Click **Create API key** and copy it (it starts with `AIza…`).

The free tier is plenty for personal job hunting. The key is stored only in your browser and is only
ever sent to Google's Gemini API.

## 3. Set up JobFit

Click the JobFit icon → **Settings** (or right-click the icon → Options):

1. **API key** — paste your Gemini key and click *Save key*.
2. **Resume** — upload your resume as a PDF and click *Parse resume*. It's read once into a
   structured profile and reused for every job, so you don't re-upload per posting. Add optional
   *Portfolio notes* (a link, side projects, anything your resume doesn't capture). Re-parse whenever
   your resume changes.
3. **Your details (for autofill)** — fill in name, email, phone, location, and your LinkedIn / GitHub
   / website links, then *Save details*. These power the one-click autofill. Leave any field blank to
   skip it.

---

## How to use it

### Check how well you match a job

1. Open a posting on **LinkedIn**, **Indeed**, or **Glassdoor**.
2. Click the JobFit icon → **Match** tab → **Analyze this job**.
   (Or flip on **Auto-detect** in the popup header to analyze supported postings automatically.)

You'll get:

- A **score (0–100)** and verdict (*strong / partial / worth a stretch*). Scores are deliberately
  encouraging — job descriptions are wish lists, not hard gates.
- **What matches** — your qualifications tied to specific requirements.
- **Gaps to consider** — what's missing, how serious it is, and what to do about it.
- **About this posting** — red/green flags about the *ad itself* (clear salary vs. no salary, vague
  scope, "wear many hats" language, seniority mismatches). These never affect your match score.

The score also shows as a badge on the toolbar icon. Re-opening a posting you've already analyzed is
instant and free (results are cached per posting + resume version).

**If it grabs the wrong text** (job boards change their markup often), click
**"Wrong text? Pick the job description manually"** — then click the job-description block on the page
and JobFit will analyze exactly that.

### Write a tailored cover letter or answer

On a supported job posting, open the **Apply** tab:

- **Cover letter** — click *Generate cover letter* for a short, specific letter in your voice, built
  only from your real experience. It opens in an editable box — tweak it, then *Copy*.
- **Answer a question** — paste an application question (e.g. *"Why do you want to work here?"*) and
  click *Draft an answer* for a first-person draft you can edit and copy.

Both are grounded in your resume and the posting — they won't invent experience you don't have.

### Autofill an application form

On **any** application page (Greenhouse, Lever, Workday, a company careers site — anywhere):

1. Open the JobFit popup → **Apply** tab → **Autofill this form**.
2. JobFit fills the standard fields it recognizes (name, email, phone, location, links) from your
   saved details and tells you how many it filled.
3. **Review everything, then submit yourself.** JobFit never auto-submits and never overwrites fields
   you've already filled in.

Autofill uses Chrome's `activeTab` permission, granted only at the moment you click — that's why it
works on any site without JobFit having standing access to your browsing.

### Review what you've looked at

Click **History** in the popup footer for a list of every posting you've analyzed — score badge,
summary, and when. Sort by **Most recent** or **Best match**, click through to re-open a posting, or
**Clear history**. It keeps your most recent 200 analyses.

---

## How it works (and the privacy model)

- **`content.js`** runs only on the three supported job boards. It reads the posting's text straight
  from the page's DOM — no screenshots, no OCR, no polling.
- **`background.js`** is the *only* file that touches storage or calls Gemini. The popup and options
  pages just send it messages, so there's exactly one place that ever handles your key and data.
- Your resume is parsed **once** into a structured profile and reused. Each analysis is cached by a
  hash of the job text + your profile version.
- The **API key and all data stay in `chrome.storage.local`** and are only ever sent to Google's
  Gemini API. There is no JobFit server and no second destination — not for telemetry, not for
  anything.

## Known limitations

- Only **LinkedIn, Indeed, and Glassdoor** have tuned extractors. On other sites the matcher won't
  auto-run, but you can still use **manual pick** on supported boards and **autofill** anywhere.
- Selectors for those boards **will go stale** when the sites change — that's what manual pick is for.
- The Gemini **free tier has rate limits**. Heavy use in one sitting can return a `429`; just wait a
  minute. Cached postings re-open for free.
- The API key sits in `chrome.storage.local` in plaintext. Fine for a single-user local tool; not
  fine to publish or share.

## Developer notes

- **No build step.** It's plain JS/HTML/CSS — load it unpacked and go. (Manifest V3's CSP forbids
  remote scripts, so if you ever add an npm dependency you'll need to bundle it in.)
- **Change the model:** edit `MODEL` in `background.js` (default `gemini-2.0-flash`; try
  `gemini-2.5-flash` for higher quality).
- **Regenerate icons:** `python tools/make_icons.py` (no dependencies).
