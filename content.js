// content.js — runs on job board pages.
//
// Extracts visible job-posting text and answers requests from the popup
// or background worker. Deliberately dumb: no API calls, no reading the
// API key, no decisions about whether to show anything to the user.

const SITE_SELECTORS = [
  {
    hostIncludes: "linkedin.com",
    urlIncludes: "/jobs/",
    selector: ".jobs-description__content, .jobs-box__html-content",
  },
  {
    hostIncludes: "indeed.com",
    urlIncludes: "",
    selector: "#jobDescriptionText",
  },
  {
    hostIncludes: "glassdoor.com",
    urlIncludes: "job-listing",
    selector: '[data-test="jobDescriptionContent"], .JobDetails_jobDescription___1',
  },
];
// NOTE: job boards change their markup often. Treat this list as something
// to maintain, not a finished asset — see ultraprompt.md, Phase 2, for a
// "click to select manually" fallback when a selector goes stale.

function isLikelyJobPage() {
  const host = location.hostname;
  const url = location.href;
  return SITE_SELECTORS.some(
    (s) => host.includes(s.hostIncludes) && (s.urlIncludes === "" || url.includes(s.urlIncludes))
  );
}

// document.title on job boards is noisy ("(13) Software Engineer | Acme |
// LinkedIn"). Prefer a clean on-page heading, then og:title, then a tidied
// document.title — this is what shows up in the history view.
function extractJobTitle() {
  const h1 = document.querySelector("h1");
  if (h1 && h1.innerText.trim().length > 2 && h1.innerText.trim().length < 140) {
    return h1.innerText.trim();
  }
  const og = document.querySelector('meta[property="og:title"]')?.content;
  if (og && og.trim()) return og.trim();
  return document.title
    .replace(/^\(\d+\)\s*/, "") // strip "(13) " unread-count prefix
    .replace(/\s*[|\-–]\s*(LinkedIn|Indeed|Glassdoor).*$/i, "")
    .trim();
}

function extractJobText() {
  const host = location.hostname;
  const site = SITE_SELECTORS.find((s) => host.includes(s.hostIncludes));
  if (site) {
    for (const sel of site.selector.split(",").map((s) => s.trim())) {
      const el = document.querySelector(sel);
      if (el && el.innerText.trim().length > 200) {
        return el.innerText.trim();
      }
    }
  }
  // Generic fallback: pick the largest reasonably-sized text block on the
  // page. Crude on purpose — it's a safety net, not the primary path.
  let best = null;
  let bestLen = 0;
  document.querySelectorAll("main, article, section, div").forEach((el) => {
    const len = el.innerText?.trim().length || 0;
    if (len > bestLen && len < 20000) {
      bestLen = len;
      best = el;
    }
  });
  return best ? best.innerText.trim() : document.body.innerText.trim().slice(0, 8000);
}

async function maybeAutoAnalyze() {
  if (!isLikelyJobPage()) return;
  let settings;
  try {
    settings = await chrome.runtime.sendMessage({ type: "GET_SETTINGS" });
  } catch {
    return; // background worker not ready yet — the popup path still works
  }
  if (!settings?.ok || !settings.data.autoDetect) return;

  chrome.runtime.sendMessage({
    type: "ANALYZE_JOB",
    payload: { jobText: extractJobText(), jobUrl: location.href, jobTitle: extractJobTitle() },
  });
}

// --- Manual "pick the job text" fallback --------------------------------
// When a site changes its markup, the selectors above go stale and the
// generic fallback can grab the wrong block. Rather than silently scoring
// garbage, the popup can put the page into pick mode: the user clicks the
// element that actually holds the job description, and we analyze that.

let picking = false;
let hoverEl = null;
let highlightBox = null;

function showToast(msg, ms = 3500) {
  const t = document.createElement("div");
  t.textContent = msg;
  t.style.cssText =
    "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483647;" +
    "background:#1f1e1b;color:#faf9f6;padding:10px 16px;border-radius:8px;font:13px/1.4 -apple-system,Segoe UI,Roboto,sans-serif;" +
    "box-shadow:0 4px 16px rgba(0,0,0,.25);max-width:80vw;text-align:center;";
  document.documentElement.appendChild(t);
  setTimeout(() => t.remove(), ms);
  return t;
}

function onPickMove(e) {
  hoverEl = e.target;
  const r = hoverEl.getBoundingClientRect();
  Object.assign(highlightBox.style, {
    top: `${r.top}px`,
    left: `${r.left}px`,
    width: `${r.width}px`,
    height: `${r.height}px`,
  });
}

async function onPickClick(e) {
  e.preventDefault();
  e.stopPropagation();
  const el = hoverEl || e.target;
  const text = (el.innerText || "").trim();
  stopPick();
  if (text.length < 60) {
    showToast("That selection looks too short — try clicking a larger block.");
    return;
  }
  const toast = showToast("JobFit: analyzing your selection…", 60000);
  try {
    const res = await chrome.runtime.sendMessage({
      type: "ANALYZE_JOB",
      payload: { jobText: text, jobUrl: location.href, jobTitle: extractJobTitle() },
    });
    toast.remove();
    if (res?.ok) showToast(`JobFit: ${res.data.score}/100 — open the extension for details.`);
    else showToast(`JobFit: ${res?.error || "couldn't analyze that."}`, 5000);
  } catch (err) {
    toast.remove();
    showToast(`JobFit: ${err.message}`, 5000);
  }
}

function onPickKey(e) {
  if (e.key === "Escape") {
    stopPick();
    showToast("JobFit: selection cancelled.");
  }
}

function startPick() {
  if (picking) return;
  picking = true;
  highlightBox = document.createElement("div");
  highlightBox.style.cssText =
    "position:fixed;z-index:2147483646;pointer-events:none;border:2px solid #0f6e56;" +
    "background:rgba(15,110,86,.12);border-radius:4px;transition:all .04s ease;";
  document.documentElement.appendChild(highlightBox);
  document.addEventListener("mousemove", onPickMove, true);
  document.addEventListener("click", onPickClick, true);
  document.addEventListener("keydown", onPickKey, true);
  showToast("JobFit: click the job description. Press Esc to cancel.", 4000);
}

function stopPick() {
  picking = false;
  document.removeEventListener("mousemove", onPickMove, true);
  document.removeEventListener("click", onPickClick, true);
  document.removeEventListener("keydown", onPickKey, true);
  highlightBox?.remove();
  highlightBox = null;
  hoverEl = null;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "GET_PAGE_TEXT") {
    sendResponse({
      ok: true,
      data: {
        isJobPage: isLikelyJobPage(),
        jobText: extractJobText(),
        jobUrl: location.href,
        jobTitle: extractJobTitle(),
      },
    });
  } else if (message.type === "START_PICK") {
    startPick();
    sendResponse({ ok: true });
  }
});

maybeAutoAnalyze();
