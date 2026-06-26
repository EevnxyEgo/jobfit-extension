const $content = document.getElementById("content");
const $autoDetect = document.getElementById("autoDetect");
const $settingsBtn = document.getElementById("settingsBtn");
const $historyBtn = document.getElementById("historyBtn");

let activeTab = null;

function render(html) {
  $content.innerHTML = html;
}

function escapeHtml(str = "") {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

function renderResult(result) {
  const verdictLabel =
    { strong: "Strong match", partial: "Partial match", stretch: "Worth a stretch" }[result.verdict] ||
    result.verdict;

  const matched = (result.matched || [])
    .map(
      (m) =>
        `<li><strong>${escapeHtml(m.requirement)}</strong><span class="muted">${escapeHtml(
          m.evidence
        )}</span></li>`
    )
    .join("");

  const gaps = (result.gaps || [])
    .map(
      (g) =>
        `<li><strong>${escapeHtml(g.requirement)}</strong><span class="${
          g.severity === "major" ? "warn" : "muted"
        }">${escapeHtml(g.suggestion)}</span></li>`
    )
    .join("");

  // Flags describe the POSTING, not the candidate, and never affect the
  // score — keep them in their own clearly-separated section.
  const flags = (result.flags || [])
    .map(
      (f) =>
        `<li class="flag flag-${f.type === "red" ? "red" : "green"}">
           <span class="flag-dot">${f.type === "red" ? "▲" : "●"}</span>
           <span><strong>${escapeHtml(f.label)}</strong><span class="muted">${escapeHtml(
          f.detail
        )}</span></span>
         </li>`
    )
    .join("");

  render(`
    <div class="score-row">
      <div class="score-circle">${result.score}</div>
      <div>
        <div class="verdict">${escapeHtml(verdictLabel)}</div>
        <div class="muted">${escapeHtml(result.summary)}</div>
      </div>
    </div>
    ${matched ? `<h3>What matches</h3><ul class="list">${matched}</ul>` : ""}
    ${gaps ? `<h3>Gaps to consider</h3><ul class="list">${gaps}</ul>` : ""}
    ${flags ? `<h3>About this posting</h3><ul class="list flags">${flags}</ul>` : ""}
    <button id="reanalyze" class="secondary">Re-analyze</button>
  `);
  document.getElementById("reanalyze")?.addEventListener("click", runAnalysis);
}

async function runAnalysis() {
  render(`<p class="muted">Reading the posting…</p>`);
  try {
    const page = await chrome.tabs.sendMessage(activeTab.id, { type: "GET_PAGE_TEXT" });
    if (!page?.data?.isJobPage) {
      render(`<p class="muted">This doesn't look like a job posting page yet.</p>`);
      return;
    }
    render(`<p class="muted">Comparing against your resume…</p>`);
    const res = await chrome.runtime.sendMessage({
      type: "ANALYZE_JOB",
      payload: {
        jobText: page.data.jobText,
        jobUrl: page.data.jobUrl,
        jobTitle: page.data.jobTitle,
        tabId: activeTab.id,
      },
    });
    if (!res.ok) throw new Error(res.error);
    renderResult(res.data);
  } catch (err) {
    render(`<p class="warn">${escapeHtml(err.message)}</p>`);
  }
}

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTab = tab;

  const settings = await chrome.runtime.sendMessage({ type: "GET_SETTINGS" });
  $autoDetect.checked = !!settings.data?.autoDetect;

  if (!settings.data?.candidateProfile) {
    render(`<p class="muted">Add your resume in Settings to get started.</p>`);
    return;
  }

  let page;
  try {
    page = await chrome.tabs.sendMessage(tab.id, { type: "GET_PAGE_TEXT" });
  } catch {
    render(`<p class="muted">Open a job posting on LinkedIn, Indeed, or Glassdoor to analyze it.</p>`);
    return;
  }

  if (!page?.data?.isJobPage) {
    render(`<p class="muted">This doesn't look like a job posting yet.</p>`);
    return;
  }

  const last = await chrome.runtime.sendMessage({
    type: "GET_LAST_RESULT",
    payload: { tabId: tab.id },
  });

  if (last?.data) {
    renderResult(last.data);
  } else {
    render(`<button id="analyzeBtn">Analyze this job</button>`);
    document.getElementById("analyzeBtn").addEventListener("click", runAnalysis);
  }
}

$autoDetect.addEventListener("change", () => {
  chrome.runtime.sendMessage({ type: "SAVE_SETTINGS", payload: { autoDetect: $autoDetect.checked } });
});

$settingsBtn.addEventListener("click", () => chrome.runtime.openOptionsPage());

$historyBtn.addEventListener("click", () =>
  chrome.tabs.create({ url: chrome.runtime.getURL("history.html") })
);

init();
