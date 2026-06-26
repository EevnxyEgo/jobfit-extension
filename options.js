const $apiKey = document.getElementById("apiKey");
const $saveKey = document.getElementById("saveKey");
const $keyStatus = document.getElementById("keyStatus");
const $model = document.getElementById("model");
const $resumeFile = document.getElementById("resumeFile");
const $portfolioNotes = document.getElementById("portfolioNotes");
const $parseResume = document.getElementById("parseResume");
const $resumeStatus = document.getElementById("resumeStatus");
const $profilePreview = document.getElementById("profilePreview");
const $saveDetails = document.getElementById("saveDetails");
const $detailsStatus = document.getElementById("detailsStatus");

const DETAIL_KEYS = ["fullName", "email", "phone", "location", "linkedin", "github", "website"];

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function renderProfile(profile) {
  $profilePreview.innerHTML = `
    <h3>Parsed profile</h3>
    <p>${profile.summary || ""}</p>
    <p class="muted">${profile.years_experience ?? "?"} years · ${profile.current_or_recent_title || ""}</p>
    <p>${(profile.skills || []).join(", ")}</p>
  `;
}

async function init() {
  const { data } = await chrome.runtime.sendMessage({ type: "GET_SETTINGS" });
  if (data?.apiKey) {
    $apiKey.placeholder = "Key saved (hidden)";
  }
  if (data?.candidateProfile) {
    renderProfile(data.candidateProfile);
  }
  if (data?.model) {
    $model.value = data.model;
  }
  const details = data?.autofillDetails || {};
  DETAIL_KEYS.forEach((key) => {
    const el = document.getElementById(key);
    if (el && details[key]) el.value = details[key];
  });
}

$model.addEventListener("change", async () => {
  await chrome.runtime.sendMessage({ type: "SAVE_SETTINGS", payload: { model: $model.value } });
  $keyStatus.textContent = `Model set to ${$model.value}.`;
  setTimeout(() => ($keyStatus.textContent = ""), 2000);
});

$saveKey.addEventListener("click", async () => {
  if (!$apiKey.value.trim()) return;
  await chrome.runtime.sendMessage({
    type: "SAVE_SETTINGS",
    payload: { apiKey: $apiKey.value.trim() },
  });
  $keyStatus.textContent = "Saved.";
  $apiKey.value = "";
});

$parseResume.addEventListener("click", async () => {
  const file = $resumeFile.files[0];
  if (!file) {
    $resumeStatus.textContent = "Choose a PDF first.";
    return;
  }
  $resumeStatus.textContent = "Parsing…";
  try {
    const base64 = await fileToBase64(file);
    const res = await chrome.runtime.sendMessage({
      type: "SAVE_RESUME",
      payload: {
        base64,
        mimeType: file.type || "application/pdf",
        portfolioNotes: $portfolioNotes.value.trim(),
      },
    });
    if (!res.ok) throw new Error(res.error);
    $resumeStatus.textContent = "Done.";
    renderProfile(res.data);
  } catch (err) {
    $resumeStatus.textContent = `Error: ${err.message}`;
  }
});

$saveDetails.addEventListener("click", async () => {
  const details = {};
  DETAIL_KEYS.forEach((key) => {
    const value = document.getElementById(key).value.trim();
    if (value) details[key] = value;
  });
  await chrome.runtime.sendMessage({
    type: "SAVE_SETTINGS",
    payload: { autofillDetails: details },
  });
  $detailsStatus.textContent = "Saved.";
  setTimeout(() => ($detailsStatus.textContent = ""), 1500);
});

init();
