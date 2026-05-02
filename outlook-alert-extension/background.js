const DEFAULT_SETTINGS = {
  clientId: "1f85b191-36ff-4762-9976-f947f87ef980",
  tenant: "common",
  senderListText: "",
  pollMinutes: 1
};

const STORAGE_KEYS = [
  "settings",
  "auth",
  "user",
  "alerts",
  "seenIds",
  "bootstrapComplete",
  "lastCheckedAt",
  "lastError"
];

chrome.runtime.onInstalled.addListener(async () => {
  await ensureDefaults();
  await ensureAlarm();
  await updateBadge();
});

chrome.runtime.onStartup.addListener(async () => {
  await ensureDefaults();
  await ensureAlarm();
  await updateBadge();
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === "outlookPollAlarm") {
    await pollInbox(false);
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    switch (message?.type) {
      case "GET_STATE":
        sendResponse(await getAppState());
        return;

      case "SAVE_SETTINGS":
        await saveSettings(message.payload || {});
        sendResponse({ ok: true, state: await getAppState() });
        return;

      case "LOGIN":
        await login();
        sendResponse({ ok: true, state: await getAppState() });
        return;

      case "LOGOUT":
        await logout();
        sendResponse({ ok: true, state: await getAppState() });
        return;

      case "REFRESH_NOW":
        await pollInbox(true);
        sendResponse({ ok: true, state: await getAppState() });
        return;

      case "VIEW_MESSAGES":
        await openMessages(message.ids || []);
        sendResponse({ ok: true, state: await getAppState() });
        return;

      case "DELETE_MESSAGES":
        await deleteMessages(message.ids || []);
        sendResponse({ ok: true, state: await getAppState() });
        return;

      default:
        sendResponse({ ok: false, error: "Unknown message type." });
    }
  })().catch(async (error) => {
    console.error(error);
    await setLastError(error.message || String(error));
    sendResponse({ ok: false, error: error.message || String(error) });
  });

  return true;
});

async function ensureDefaults() {
  const data = await chrome.storage.local.get(STORAGE_KEYS);

  if (!data.settings) {
    await chrome.storage.local.set({ settings: { ...DEFAULT_SETTINGS } });
  }

  if (!Array.isArray(data.alerts)) {
    await chrome.storage.local.set({ alerts: [] });
  }

  if (!Array.isArray(data.seenIds)) {
    await chrome.storage.local.set({ seenIds: [] });
  }

  if (typeof data.bootstrapComplete !== "boolean") {
    await chrome.storage.local.set({ bootstrapComplete: false });
  }
}

async function getSettings() {
  const data = await chrome.storage.local.get("settings");
  return { ...DEFAULT_SETTINGS, ...(data.settings || {}) };
}

async function saveSettings(payload) {
  const current = await getSettings();

  const next = {
    ...current,
    clientId: String(payload.clientId || "").trim(),
    tenant: String(payload.tenant || "common").trim() || "common",
    senderListText: String(payload.senderListText || "").trim(),
    pollMinutes: sanitizePollMinutes(payload.pollMinutes)
  };

  await chrome.storage.local.set({
    settings: next,
    seenIds: [],
    bootstrapComplete: false,
    lastError: ""
  });

  await ensureAlarm();
}

function sanitizePollMinutes(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 1;
  return Math.max(1, Math.min(15, Math.round(n)));
}

async function ensureAlarm() {
  const settings = await getSettings();
  const periodInMinutes = sanitizePollMinutes(settings.pollMinutes);

  await chrome.alarms.clear("outlookPollAlarm");
  await chrome.alarms.create("outlookPollAlarm", {
    periodInMinutes
  });
}

function getRedirectUri() {
  return chrome.identity.getRedirectURL("provider_cb");
}

function getScopes() {
  return [
    "openid",
    "profile",
    "offline_access",
    "User.Read",
    "Mail.ReadWrite"
  ];
}

async function login() {
  const settings = await getSettings();

  if (!settings.clientId) {
    throw new Error("Set Client ID first.");
  }

  const tenant = settings.tenant || "common";
  const redirectUri = getRedirectUri();
  const codeVerifier = generateRandomString(64);
  const codeChallenge = await createCodeChallenge(codeVerifier);

  const authUrl = new URL(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize`);
  authUrl.searchParams.set("client_id", settings.clientId);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("response_mode", "query");
  authUrl.searchParams.set("scope", getScopes().join(" "));
  authUrl.searchParams.set("code_challenge", codeChallenge);
  authUrl.searchParams.set("code_challenge_method", "S256");
  authUrl.searchParams.set("prompt", "select_account");

  const responseUrl = await chrome.identity.launchWebAuthFlow({
    url: authUrl.toString(),
    interactive: true
  });

  const code = extractQueryParam(responseUrl, "code");
  const error = extractQueryParam(responseUrl, "error");
  const errorDescription = extractQueryParam(responseUrl, "error_description");

  if (error) {
    throw new Error(errorDescription || error);
  }

  if (!code) {
    throw new Error("No authorization code returned.");
  }

  const tokenData = await exchangeCodeForToken({
    clientId: settings.clientId,
    tenant,
    code,
    codeVerifier,
    redirectUri
  });

  await chrome.storage.local.set({
    auth: normalizeTokenData(tokenData),
    lastError: "",
    bootstrapComplete: false,
    seenIds: []
  });

  const user = await fetchUserProfile();
  await chrome.storage.local.set({ user });

  await pollInbox(true);
}

async function logout() {
  await chrome.storage.local.remove([
    "auth",
    "user",
    "alerts",
    "seenIds",
    "bootstrapComplete",
    "lastCheckedAt",
    "lastError"
  ]);

  await chrome.storage.local.set({
    alerts: [],
    seenIds: [],
    bootstrapComplete: false,
    lastError: ""
  });

  await updateBadge();
}

function normalizeTokenData(tokenData) {
  return {
    accessToken: tokenData.access_token,
    refreshToken: tokenData.refresh_token || "",
    expiresAt: Date.now() + ((tokenData.expires_in || 3600) * 1000) - 60000
  };
}

async function exchangeCodeForToken({ clientId, tenant, code, codeVerifier, redirectUri }) {
  const body = new URLSearchParams();
  body.set("client_id", clientId);
  body.set("grant_type", "authorization_code");
  body.set("code", code);
  body.set("redirect_uri", redirectUri);
  body.set("code_verifier", codeVerifier);
  body.set("scope", getScopes().join(" "));

  const res = await fetch(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body
  });

  const data = await res.json();

  if (!res.ok) {
    throw new Error(data.error_description || "Token exchange failed.");
  }

  return data;
}

async function refreshAccessToken() {
  const settings = await getSettings();
  const data = await chrome.storage.local.get("auth");
  const auth = data.auth;

  if (!auth?.refreshToken) {
    throw new Error("Refresh token missing. Please sign in again.");
  }

  const body = new URLSearchParams();
  body.set("client_id", settings.clientId);
  body.set("grant_type", "refresh_token");
  body.set("refresh_token", auth.refreshToken);
  body.set("scope", getScopes().join(" "));

  const res = await fetch(`https://login.microsoftonline.com/${settings.tenant}/oauth2/v2.0/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body
  });

  const tokenData = await res.json();

  if (!res.ok) {
    throw new Error(tokenData.error_description || "Token refresh failed. Please sign in again.");
  }

  const normalized = normalizeTokenData(tokenData);
  if (!normalized.refreshToken) {
    normalized.refreshToken = auth.refreshToken;
  }

  await chrome.storage.local.set({ auth: normalized });
  return normalized.accessToken;
}

async function getValidAccessToken() {
  const data = await chrome.storage.local.get("auth");
  const auth = data.auth;

  if (!auth?.accessToken) {
    throw new Error("Not signed in.");
  }

  if (Date.now() < (auth.expiresAt || 0)) {
    return auth.accessToken;
  }

  return refreshAccessToken();
}

async function graphRequest(path, options = {}, retry = true) {
  const token = await getValidAccessToken();

  const res = await fetch(`https://graph.microsoft.com/v1.0${path}`, {
    method: options.method || "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(options.headers || {})
    },
    body: options.body
  });

  if (res.status === 401 && retry) {
    await refreshAccessToken();
    return graphRequest(path, options, false);
  }

  if (res.status === 204) {
    return null;
  }

  const text = await res.text();
  const data = text ? JSON.parse(text) : null;

  if (!res.ok) {
    throw new Error(data?.error?.message || `Graph request failed: ${res.status}`);
  }

  return data;
}

async function fetchUserProfile() {
  const me = await graphRequest("/me?$select=displayName,userPrincipalName,id");
  return {
    displayName: me.displayName || "",
    userPrincipalName: me.userPrincipalName || "",
    id: me.id || ""
  };
}

async function fetchInboxMessages() {
  const query = new URLSearchParams({
    "$top": "50",
    "$orderby": "receivedDateTime desc",
    "$select": "id,subject,receivedDateTime,from,webLink,isRead"
  });

  const data = await graphRequest(`/me/mailFolders/inbox/messages?${query.toString()}`);
  return Array.isArray(data?.value) ? data.value : [];
}

function normalizeSenderList(text) {
  return String(text || "")
    .split(/[\n,;]/)
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
}

async function pollInbox(userInitiated) {
  const settings = await getSettings();
  const senderList = normalizeSenderList(settings.senderListText);

  await setLastError("");

  if (!settings.clientId) {
    return;
  }

  const storage = await chrome.storage.local.get([
    "auth",
    "alerts",
    "seenIds",
    "bootstrapComplete"
  ]);

  if (!storage.auth?.accessToken) {
    return;
  }

  if (senderList.length === 0) {
    await chrome.storage.local.set({ lastCheckedAt: Date.now() });
    return;
  }

  const allowSet = new Set(senderList);
  const seenSet = new Set(storage.seenIds || []);
  const existingAlerts = Array.isArray(storage.alerts) ? storage.alerts : [];
  const bootstrapComplete = !!storage.bootstrapComplete;

  const messages = await fetchInboxMessages();

  const matching = messages
    .filter((m) => {
      const sender = (m.from?.emailAddress?.address || "").trim().toLowerCase();
      return allowSet.has(sender);
    })
    .map((m) => ({
      id: m.id,
      sender: m.from?.emailAddress?.address || "",
      subject: m.subject || "(no subject)",
      receivedDateTime: m.receivedDateTime || "",
      webLink: m.webLink || "",
      isRead: !!m.isRead
    }));

  if (!bootstrapComplete && !userInitiated) {
    for (const item of matching) {
      seenSet.add(item.id);
    }

    await chrome.storage.local.set({
      seenIds: Array.from(seenSet).slice(-1000),
      bootstrapComplete: true,
      lastCheckedAt: Date.now()
    });

    await updateBadge();
    return;
  }

  const newItems = matching.filter((m) => !seenSet.has(m.id));

  for (const item of newItems) {
    seenSet.add(item.id);
  }

  const mergedAlertsMap = new Map();
  for (const item of [...newItems, ...existingAlerts]) {
    mergedAlertsMap.set(item.id, item);
  }

  const mergedAlerts = Array.from(mergedAlertsMap.values())
    .sort((a, b) => new Date(b.receivedDateTime) - new Date(a.receivedDateTime))
    .slice(0, 100);

  await chrome.storage.local.set({
    alerts: mergedAlerts,
    seenIds: Array.from(seenSet).slice(-1000),
    bootstrapComplete: true,
    lastCheckedAt: Date.now()
  });

  await updateBadge();

  for (const item of newItems) {
    await chrome.notifications.create(`email-${item.id}`, {
      type: "basic",
      iconUrl: "icon128.png",
      title: `New email from ${item.sender}`,
      message: `${item.subject} • ${formatLocalTime(item.receivedDateTime)}`,
      priority: 2
    });
  }
}

async function updateBadge() {
  const data = await chrome.storage.local.get("alerts");
  const count = Array.isArray(data.alerts) ? data.alerts.length : 0;

  await chrome.action.setBadgeBackgroundColor({ color: "#d93025" });
  await chrome.action.setBadgeText({ text: count > 0 ? String(Math.min(count, 99)) : "" });
}

async function openMessages(ids) {
  const data = await chrome.storage.local.get("alerts");
  const alerts = Array.isArray(data.alerts) ? data.alerts : [];
  const selected = alerts.filter((a) => ids.includes(a.id));

  for (const item of selected) {
    if (item.webLink) {
      await chrome.tabs.create({ url: item.webLink });
    }
  }
}

async function deleteMessages(ids) {
  if (!ids.length) return;

  const data = await chrome.storage.local.get(["alerts"]);
  let alerts = Array.isArray(data.alerts) ? data.alerts : [];

  for (const id of ids) {
    await graphRequest(`/me/messages/${encodeURIComponent(id)}`, {
      method: "DELETE"
    });
  }

  alerts = alerts.filter((a) => !ids.includes(a.id));

  await chrome.storage.local.set({ alerts });
  await updateBadge();
}

async function getAppState() {
  const data = await chrome.storage.local.get(STORAGE_KEYS);
  const settings = { ...DEFAULT_SETTINGS, ...(data.settings || {}) };

  return {
    redirectUri: getRedirectUri(),
    settings,
    loggedIn: !!data.auth?.accessToken,
    user: data.user || null,
    alerts: Array.isArray(data.alerts) ? data.alerts : [],
    lastCheckedAt: data.lastCheckedAt || null,
    lastError: data.lastError || ""
  };
}

async function setLastError(message) {
  await chrome.storage.local.set({ lastError: String(message || "") });
}

function extractQueryParam(url, key) {
  const parsed = new URL(url);
  return parsed.searchParams.get(key);
}

function generateRandomString(length) {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~";
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);

  let result = "";
  for (let i = 0; i < bytes.length; i++) {
    result += chars[bytes[i] % chars.length];
  }
  return result;
}

async function createCodeChallenge(verifier) {
  const data = new TextEncoder().encode(verifier);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return base64UrlEncode(digest);
}

function base64UrlEncode(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function formatLocalTime(isoString) {
  if (!isoString) return "";
  try {
    return new Date(isoString).toLocaleString();
  } catch {
    return isoString;
  }
}
