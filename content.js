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
  }
});

maybeAutoAnalyze();
