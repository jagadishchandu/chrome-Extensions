let settings = {
  targetText: "Jane Doe",
  exactMatch: false,
  soundEnabled: true
};

const seenKeysThisPage = new Set();
const originalTitle = document.title;
let scanTimer = null;

const CANDIDATE_SELECTORS = [
  "tr",
  "[role='row']",
  ".list-group-item",
  ".card",
  ".panel",
  ".sn-card-component",
  ".table tr",
  "tbody tr"
];

init();

async function init() {
  await loadSettings();
  observePage();
  scanPage();

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") return;

    if (changes.targetText) settings.targetText = changes.targetText.newValue || "";
    if (changes.exactMatch) settings.exactMatch = !!changes.exactMatch.newValue;
    if (changes.soundEnabled) settings.soundEnabled = !!changes.soundEnabled.newValue;

    scheduleScan();
  });
}

async function loadSettings() {
  const result = await chrome.storage.local.get([
    "targetText",
    "exactMatch",
    "soundEnabled"
  ]);

  settings.targetText = result.targetText || "Jane Doe";
  settings.exactMatch = !!result.exactMatch;
  settings.soundEnabled = result.soundEnabled !== false;
}

function observePage() {
  const observer = new MutationObserver(() => {
    scheduleScan();
  });

  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true
  });
}

function scheduleScan() {
  clearTimeout(scanTimer);
  scanTimer = setTimeout(scanPage, 500);
}

function scanPage() {
  const target = normalize(settings.targetText);
  if (!target) return;

  const candidates = getCandidateElements();

  for (const element of candidates) {
    if (!isElementVisible(element)) continue;

    const text = cleanText(element.innerText || element.textContent || "");
    if (!text) continue;

    if (!matchesTarget(text, settings.targetText, settings.exactMatch)) continue;

    const key = buildTicketKey(text);

    if (seenKeysThisPage.has(key)) continue;
    seenKeysThisPage.add(key);

    decoratePage(text);

    chrome.runtime.sendMessage({
      type: "MATCH_FOUND",
      key,
      text: text.slice(0, 220),
      url: location.href
    }).catch((error) => {
      console.error("Failed to send MATCH_FOUND message:", error);
    });
  }
}

function getCandidateElements() {
  const unique = new Set();

  for (const selector of CANDIDATE_SELECTORS) {
    document.querySelectorAll(selector).forEach((el) => unique.add(el));
  }

  return Array.from(unique);
}

function matchesTarget(text, targetText, exactMatch) {
  const haystack = normalize(text);
  const needle = normalize(targetText);

  if (!needle) return false;

  if (!exactMatch) {
    return haystack.includes(needle);
  }

  const pattern = new RegExp(`(^|\\b)${escapeRegExp(targetText.trim())}(\\b|$)`, "i");
  return pattern.test(text);
}

function buildTicketKey(text) {
  const ticketMatch = text.match(/\b(?:INC|REQ|RITM|TASK|CHG|PRB|SCTASK|KB)\d+\b/i);
  const ticketId = ticketMatch ? ticketMatch[0].toUpperCase() : text.slice(0, 180).toLowerCase();
  return `${location.pathname}::${ticketId}`;
}

function decoratePage(text) {
  if (!document.title.startsWith("🔔 ")) {
    document.title = `🔔 ${originalTitle}`;
  }

  let badge = document.getElementById("sn-ticket-alert-badge");

  if (!badge) {
    badge = document.createElement("div");
    badge.id = "sn-ticket-alert-badge";
    badge.style.position = "fixed";
    badge.style.top = "16px";
    badge.style.right = "16px";
    badge.style.zIndex = "2147483647";
    badge.style.background = "#d93025";
    badge.style.color = "#ffffff";
    badge.style.padding = "10px 14px";
    badge.style.borderRadius = "8px";
    badge.style.fontSize = "13px";
    badge.style.fontWeight = "700";
    badge.style.boxShadow = "0 2px 10px rgba(0,0,0,0.2)";
    badge.textContent = "Matching ticket detected";
    document.body.appendChild(badge);
  }

  badge.title = text.slice(0, 200);
}

function isElementVisible(element) {
  const style = window.getComputedStyle(element);
  return style.display !== "none" && style.visibility !== "hidden";
}

function cleanText(text) {
  return text.replace(/\s+/g, " ").trim();
}

function normalize(text) {
  return cleanText(String(text || "")).toLowerCase();
}

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
