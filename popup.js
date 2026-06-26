const $autoDetect = document.getElementById("autoDetect");
const $settingsBtn = document.getElementById("settingsBtn");
const $historyBtn = document.getElementById("historyBtn");
const $matchContent = document.getElementById("content");
const $applyContent = document.getElementById("apply");
const $tabs = document.querySelectorAll(".tab");

// Shared popup state, resolved once in init().
let activeTab = null;
let pageData = null; // { isJobPage, jobText, jobUrl, jobTitle } or null
let hasProfile = false;

function escapeHtml(str = "") {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

function setMatch(html) {
  $matchContent.innerHTML = html;
}
function setApply(html) {
  $applyContent.innerHTML = html;
}

// --- Tabs ---------------------------------------------------------------

function switchTab(name) {
  $tabs.forEach((t) => t.classList.toggle("active", t.dataset.tab === name));
  document.getElementById("panel-match").classList.toggle("hidden", name !== "match");
  document.getElementById("panel-apply").classList.toggle("hidden", name !== "apply");
}

$tabs.forEach((t) => t.addEventListener("click", () => switchTab(t.dataset.tab)));

// --- Match tab ----------------------------------------------------------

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

  setMatch(`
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
  setMatch(`<p class="muted">Reading the posting…</p>`);
  try {
    const page = await chrome.tabs.sendMessage(activeTab.id, { type: "GET_PAGE_TEXT" });
    pageData = page?.data || pageData;
    if (!page?.data?.isJobPage) {
      setMatch(`<p class="muted">This doesn't look like a job posting page yet.</p>`);
      return;
    }
    setMatch(`<p class="muted">Comparing against your resume…</p>`);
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
    setMatch(`<p class="warn">${escapeHtml(err.message)}</p>`);
  }
}

// --- Apply tab ----------------------------------------------------------

function renderApplyPanel() {
  if (!hasProfile) {
    setApply(`<p class="muted">Add your resume in Settings to generate tailored application text.</p>`);
    return;
  }
  if (!pageData?.isJobPage || !pageData?.jobText) {
    setApply(
      `<p class="muted">Open a job posting on LinkedIn, Indeed, or Glassdoor, then come back here to write a tailored cover letter or answer an application question.</p>`
    );
    return;
  }

  setApply(`
    <h3>Cover letter</h3>
    <p class="muted small">Tailored to this posting and your resume. Edit before you send it.</p>
    <button id="genLetter">Generate cover letter</button>
    <div id="letterOut"></div>

    <h3>Answer a question</h3>
    <p class="muted small">Paste an application question and get a first-person draft.</p>
    <textarea id="question" placeholder="e.g. Why do you want to work here?"></textarea>
    <button id="genAnswer">Draft an answer</button>
    <div id="answerOut"></div>
  `);

  document.getElementById("genLetter").addEventListener("click", generateCoverLetter);
  document.getElementById("genAnswer").addEventListener("click", answerQuestion);
}

// Output block with an editable textarea + a copy button.
function renderOutput(containerId, text) {
  const container = document.getElementById(containerId);
  container.innerHTML = `
    <textarea class="output">${escapeHtml(text)}</textarea>
    <button class="secondary copyBtn">Copy</button>
  `;
  const btn = container.querySelector(".copyBtn");
  const ta = container.querySelector(".output");
  btn.addEventListener("click", async () => {
    await navigator.clipboard.writeText(ta.value);
    btn.textContent = "Copied!";
    setTimeout(() => (btn.textContent = "Copy"), 1500);
  });
}

async function generateCoverLetter() {
  const btn = document.getElementById("genLetter");
  btn.disabled = true;
  btn.textContent = "Writing…";
  try {
    const res = await chrome.runtime.sendMessage({
      type: "GENERATE_COVER_LETTER",
      payload: { jobText: pageData.jobText, jobTitle: pageData.jobTitle, jobUrl: pageData.jobUrl },
    });
    if (!res.ok) throw new Error(res.error);
    renderOutput("letterOut", res.data);
  } catch (err) {
    document.getElementById("letterOut").innerHTML = `<p class="warn">${escapeHtml(err.message)}</p>`;
  } finally {
    btn.disabled = false;
    btn.textContent = "Generate cover letter";
  }
}

async function answerQuestion() {
  const question = document.getElementById("question").value;
  const btn = document.getElementById("genAnswer");
  btn.disabled = true;
  btn.textContent = "Drafting…";
  try {
    const res = await chrome.runtime.sendMessage({
      type: "ANSWER_QUESTION",
      payload: { jobText: pageData.jobText, jobTitle: pageData.jobTitle, question },
    });
    if (!res.ok) throw new Error(res.error);
    renderOutput("answerOut", res.data);
  } catch (err) {
    document.getElementById("answerOut").innerHTML = `<p class="warn">${escapeHtml(err.message)}</p>`;
  } finally {
    btn.disabled = false;
    btn.textContent = "Draft an answer";
  }
}

// --- Init ---------------------------------------------------------------

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTab = tab;

  const settings = await chrome.runtime.sendMessage({ type: "GET_SETTINGS" });
  $autoDetect.checked = !!settings.data?.autoDetect;
  hasProfile = !!settings.data?.candidateProfile;

  if (!hasProfile) {
    setMatch(`<p class="muted">Add your resume in Settings to get started.</p>`);
    renderApplyPanel();
    return;
  }

  try {
    const page = await chrome.tabs.sendMessage(tab.id, { type: "GET_PAGE_TEXT" });
    pageData = page?.data || null;
  } catch {
    pageData = null;
  }
  renderApplyPanel();

  if (!pageData) {
    setMatch(`<p class="muted">Open a job posting on LinkedIn, Indeed, or Glassdoor to analyze it.</p>`);
    return;
  }
  if (!pageData.isJobPage) {
    setMatch(`<p class="muted">This doesn't look like a job posting yet.</p>`);
    return;
  }

  const last = await chrome.runtime.sendMessage({
    type: "GET_LAST_RESULT",
    payload: { tabId: tab.id },
  });

  if (last?.data) {
    renderResult(last.data);
  } else {
    setMatch(`<button id="analyzeBtn">Analyze this job</button>`);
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
