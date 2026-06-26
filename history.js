const $list = document.getElementById("list");
const $sort = document.getElementById("sort");
const $clear = document.getElementById("clear");

let entries = [];

function escapeHtml(str = "") {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

function timeAgo(ts) {
  const diff = Date.now() - ts;
  const mins = Math.round(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(ts).toLocaleDateString();
}

function render() {
  if (!entries.length) {
    $list.innerHTML = `<p class="muted">No analyses yet. Open a job posting and analyze it to start building your list.</p>`;
    return;
  }

  const sorted = [...entries];
  if ($sort.value === "score") {
    sorted.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  } else {
    sorted.sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0));
  }

  $list.innerHTML = sorted
    .map(
      (e) => `
      <a class="entry" href="${escapeHtml(e.url)}" target="_blank" rel="noopener">
        <div class="badge ${e.verdict || "stretch"}">${e.score ?? "?"}</div>
        <div class="entry-main">
          <div class="entry-title">${escapeHtml(e.title)}</div>
          <div class="entry-summary">${escapeHtml(e.summary || "")}</div>
          <div class="entry-meta">${timeAgo(e.ts)}</div>
        </div>
      </a>`
    )
    .join("");
}

async function init() {
  const res = await chrome.runtime.sendMessage({ type: "GET_HISTORY" });
  entries = res?.data || [];
  render();
}

$sort.addEventListener("change", render);

$clear.addEventListener("click", async () => {
  if (!confirm("Clear all saved analyses? This can't be undone.")) return;
  await chrome.runtime.sendMessage({ type: "CLEAR_HISTORY" });
  entries = [];
  render();
});

init();
