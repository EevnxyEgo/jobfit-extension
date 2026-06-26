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
let autofillDetails = null; // { fullName, email, ... } or null

function escapeHtml(str = "") {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

// A "pick the job text yourself" link, only useful when the content script
// is present on the page (i.e. pageData resolved).
const PICK_LINK = `<button class="link pick" id="pickBtn">Wrong text? Pick the job description manually</button>`;

function wirePick() {
  document.getElementById("pickBtn")?.addEventListener("click", () => {
    chrome.tabs.sendMessage(activeTab.id, { type: "START_PICK" });
    window.close(); // picking happens on the page; the popup would close anyway
  });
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
    ${PICK_LINK}
  `);
  document.getElementById("reanalyze")?.addEventListener("click", runAnalysis);
  wirePick();
}

async function runAnalysis() {
  setMatch(`<p class="muted">Reading the posting…</p>`);
  try {
    const page = await chrome.tabs.sendMessage(activeTab.id, { type: "GET_PAGE_TEXT" });
    pageData = page?.data || pageData;
    if (!page?.data?.isJobPage) {
      setMatch(`<p class="muted">This doesn't look like a job posting page yet.</p>${PICK_LINK}`);
      wirePick();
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
  const sections = [];

  // Autofill works on any page (uses activeTab), so it's always offered if
  // the user has saved details — independent of the job-posting features.
  const hasDetails = autofillDetails && Object.keys(autofillDetails).length > 0;
  if (hasDetails) {
    sections.push(`
      <h3>Autofill application form</h3>
      <p class="muted small">Fills standard fields (name, email, phone, links) on the page you're on. Review before submitting.</p>
      <button id="autofillBtn">Autofill this form</button>
      <div id="autofillStatus" class="muted small"></div>
    `);
  } else {
    sections.push(`
      <h3>Autofill application form</h3>
      <p class="muted small">Add your contact details in Settings to enable one-click autofill on any application page.</p>
    `);
  }

  // Cover letter + Q&A need both a resume and the current posting's text.
  if (!hasProfile) {
    sections.push(`<p class="muted small">Add your resume in Settings to generate cover letters and answers.</p>`);
  } else if (!pageData?.isJobPage || !pageData?.jobText) {
    sections.push(
      `<p class="muted small">Open a job posting on LinkedIn, Indeed, or Glassdoor to write a tailored cover letter or answer an application question.</p>`
    );
  } else {
    sections.push(`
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
  }

  setApply(sections.join(""));

  document.getElementById("autofillBtn")?.addEventListener("click", autofillForm);
  document.getElementById("genLetter")?.addEventListener("click", generateCoverLetter);
  document.getElementById("genAnswer")?.addEventListener("click", answerQuestion);
}

// Injected into the active tab via chrome.scripting (activeTab grants access
// on the user's click, so this works on any application site without a broad
// host permission). Must be fully self-contained — no outer-scope references.
function autofillInPage(details) {
  const parts = (details.fullName || "").trim().split(/\s+/).filter(Boolean);
  const firstName = parts[0] || "";
  const lastName = parts.length > 1 ? parts.slice(1).join(" ") : "";

  const rules = [
    { value: firstName, ac: ["given-name"], any: ["first name", "given name", "firstname", "fname"] },
    { value: lastName, ac: ["family-name"], any: ["last name", "family name", "surname", "lastname", "lname"] },
    { value: details.fullName, ac: ["name"], any: ["full name", "your name"], nameOnly: true },
    { value: details.email, ac: ["email"], any: ["email", "e-mail"] },
    { value: details.phone, ac: ["tel"], any: ["phone", "mobile", "telephone"] },
    { value: details.location, ac: ["address-level2", "address-line1"], any: ["location", "city", "address", "town"] },
    { value: details.linkedin, any: ["linkedin"] },
    { value: details.github, any: ["github"] },
    { value: details.website, any: ["website", "portfolio", "personal site", "personal website"] },
  ];

  function fieldText(el) {
    let label = "";
    if (el.id) {
      const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (l) label = l.innerText;
    }
    const wrap = el.closest("label");
    if (wrap) label += " " + wrap.innerText;
    return [el.name, el.id, el.placeholder, el.getAttribute("aria-label"), el.getAttribute("autocomplete"), label]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
  }

  // Set value via the native setter so frameworks (React/Vue) see the change.
  function setValue(el, value) {
    const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  const inputs = Array.from(
    document.querySelectorAll(
      "input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]):not([type=submit]):not([type=button]):not([type=password]):not([type=search]), textarea"
    )
  ).filter((el) => el.offsetParent !== null && !el.disabled && !el.readOnly);

  let filled = 0;
  const used = new Set();
  for (const rule of rules) {
    if (!rule.value) continue;
    for (const el of inputs) {
      if (used.has(el) || (el.value && el.value.trim())) continue;
      const hay = fieldText(el);
      const acAttr = (el.getAttribute("autocomplete") || "").toLowerCase();
      const acMatch = (rule.ac || []).some((a) => acAttr.includes(a));
      const anyMatch = rule.any.some((s) => hay.includes(s));
      if (!acMatch && !anyMatch) continue;
      if (rule.nameOnly && /(user|company|file|event|first|last|given|family|nick)/.test(hay)) continue;
      if (rule.value === details.website && /(linkedin|github|twitter|facebook)/.test(hay)) continue;
      setValue(el, rule.value);
      used.add(el);
      filled++;
      break;
    }
  }
  return filled;
}

async function autofillForm() {
  const btn = document.getElementById("autofillBtn");
  const status = document.getElementById("autofillStatus");
  btn.disabled = true;
  btn.textContent = "Filling…";
  status.textContent = "";
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: activeTab.id },
      func: autofillInPage,
      args: [autofillDetails || {}],
    });
    const count = results?.[0]?.result ?? 0;
    status.innerHTML = count
      ? `Filled ${count} field${count === 1 ? "" : "s"}. Review before submitting.`
      : `No matching fields found on this page.`;
  } catch {
    status.innerHTML = `<span class="warn">Can't autofill this page (try an actual application form).</span>`;
  } finally {
    btn.disabled = false;
    btn.textContent = "Autofill this form";
  }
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
  autofillDetails = settings.data?.autofillDetails || null;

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
    setMatch(`<p class="muted">This doesn't look like a job posting yet.</p>${PICK_LINK}`);
    wirePick();
    return;
  }

  const last = await chrome.runtime.sendMessage({
    type: "GET_LAST_RESULT",
    payload: { tabId: tab.id },
  });

  if (last?.data) {
    renderResult(last.data);
  } else {
    setMatch(`<button id="analyzeBtn">Analyze this job</button>${PICK_LINK}`);
    document.getElementById("analyzeBtn").addEventListener("click", runAnalysis);
    wirePick();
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
