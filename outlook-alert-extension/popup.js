let selectedIds = new Set();
let initialized = false;

const els = {};

document.addEventListener("DOMContentLoaded", async () => {
  bindElements();
  bindEvents();
  await refreshState();
  setInterval(refreshState, 5000);
});

function bindElements() {
  els.redirectUri = document.getElementById("redirectUri");
  els.clientId = document.getElementById("clientId");
  els.tenant = document.getElementById("tenant");
  els.pollMinutes = document.getElementById("pollMinutes");
  els.senderListText = document.getElementById("senderListText");
  els.saveBtn = document.getElementById("saveBtn");
  els.loginBtn = document.getElementById("loginBtn");
  els.logoutBtn = document.getElementById("logoutBtn");
  els.refreshBtn = document.getElementById("refreshBtn");
  els.status = document.getElementById("status");
  els.accountInfo = document.getElementById("accountInfo");
  els.lastChecked = document.getElementById("lastChecked");
  els.lastError = document.getElementById("lastError");
  els.list = document.getElementById("list");
  els.selectAll = document.getElementById("selectAll");
  els.openSelectedBtn = document.getElementById("openSelectedBtn");
  els.deleteSelectedBtn = document.getElementById("deleteSelectedBtn");
}

function bindEvents() {
  els.saveBtn.addEventListener("click", onSave);
  els.loginBtn.addEventListener("click", onLogin);
  els.logoutBtn.addEventListener("click", onLogout);
  els.refreshBtn.addEventListener("click", onRefresh);
  els.selectAll.addEventListener("change", onSelectAll);
  els.openSelectedBtn.addEventListener("click", onOpenSelected);
  els.deleteSelectedBtn.addEventListener("click", onDeleteSelected);
}

async function onSave() {
  setStatus("Saving settings...", "warn");

  const response = await sendMessage({
    type: "SAVE_SETTINGS",
    payload: {
      clientId: els.clientId.value.trim(),
      tenant: els.tenant.value.trim() || "common",
      senderListText: els.senderListText.value,
      pollMinutes: els.pollMinutes.value
    }
  });

  if (!response.ok) {
    setStatus(response.error || "Save failed.", "error");
    return;
  }

  setStatus("Settings saved.", "ok");
  await refreshState();
}

async function onLogin() {
  setStatus("Starting Outlook login...", "warn");
  const response = await sendMessage({ type: "LOGIN" });

  if (!response.ok) {
    setStatus(response.error || "Login failed.", "error");
    await refreshState();
    return;
  }

  setStatus("Logged in.", "ok");
  await refreshState();
}

async function onLogout() {
  const response = await sendMessage({ type: "LOGOUT" });
  if (!response.ok) {
    setStatus(response.error || "Logout failed.", "error");
    return;
  }

  selectedIds = new Set();
  setStatus("Logged out.", "ok");
  await refreshState();
}

async function onRefresh() {
  setStatus("Checking inbox...", "warn");
  const response = await sendMessage({ type: "REFRESH_NOW" });

  if (!response.ok) {
    setStatus(response.error || "Refresh failed.", "error");
    await refreshState();
    return;
  }

  setStatus("Inbox checked.", "ok");
  await refreshState();
}

function onSelectAll() {
  const checkboxes = Array.from(document.querySelectorAll(".email-checkbox"));
  selectedIds = new Set();

  if (els.selectAll.checked) {
    for (const box of checkboxes) {
      box.checked = true;
      selectedIds.add(box.dataset.id);
    }
  } else {
    for (const box of checkboxes) {
      box.checked = false;
    }
  }
}

async function onOpenSelected() {
  const ids = Array.from(selectedIds);
  if (!ids.length) {
    setStatus("Select at least one email.", "warn");
    return;
  }

  const response = await sendMessage({
    type: "VIEW_MESSAGES",
    ids
  });

  if (!response.ok) {
    setStatus(response.error || "Open failed.", "error");
    return;
  }

  setStatus(`Opened ${ids.length} email(s).`, "ok");
}

async function onDeleteSelected() {
  const ids = Array.from(selectedIds);
  if (!ids.length) {
    setStatus("Select at least one email.", "warn");
    return;
  }

  const confirmed = confirm(`Delete ${ids.length} selected email(s)?`);
  if (!confirmed) return;

  const response = await sendMessage({
    type: "DELETE_MESSAGES",
    ids
  });

  if (!response.ok) {
    setStatus(response.error || "Delete failed.", "error");
    await refreshState();
    return;
  }

  selectedIds = new Set();
  setStatus(`Deleted ${ids.length} email(s).`, "ok");
  await refreshState();
}

async function refreshState() {
  const state = await sendMessage({ type: "GET_STATE" });
  renderState(state);
}

function renderState(state) {
  els.redirectUri.value = state.redirectUri || "";

  if (!initialized) {
    els.clientId.value = state.settings?.clientId || "";
    els.tenant.value = state.settings?.tenant || "common";
    els.pollMinutes.value = state.settings?.pollMinutes || 1;
    els.senderListText.value = state.settings?.senderListText || "";
    initialized = true;
  }

  if (state.loggedIn) {
    setStatus("Connected.", "ok");
  } else {
    setStatus("Not connected.", "warn");
  }

  if (state.user) {
    els.accountInfo.textContent = `Signed in: ${state.user.displayName || ""} ${state.user.userPrincipalName ? `(${state.user.userPrincipalName})` : ""}`;
  } else {
    els.accountInfo.textContent = "Signed in: none";
  }

  els.lastChecked.textContent = state.lastCheckedAt
    ? `Last checked: ${new Date(state.lastCheckedAt).toLocaleString()}`
    : "Last checked: not yet";

  els.lastError.textContent = state.lastError || "";

  renderAlerts(Array.isArray(state.alerts) ? state.alerts : []);
}

function renderAlerts(alerts) {
  const existingSelected = new Set(selectedIds);
  els.list.innerHTML = "";

  if (!alerts.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "No matching emails.";
    els.list.appendChild(empty);
    els.selectAll.checked = false;
    return;
  }

  for (const item of alerts) {
    const row = document.createElement("div");
    row.className = "item";

    const top = document.createElement("div");
    top.className = "topline";

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.className = "email-checkbox";
    checkbox.dataset.id = item.id;
    checkbox.checked = existingSelected.has(item.id);

    checkbox.addEventListener("change", () => {
      if (checkbox.checked) {
        selectedIds.add(item.id);
      } else {
        selectedIds.delete(item.id);
        els.selectAll.checked = false;
      }
    });

    const grow = document.createElement("div");
    grow.className = "grow";

    const sender = document.createElement("div");
    sender.className = "sender";
    sender.textContent = item.sender || "(unknown sender)";

    const subject = document.createElement("div");
    subject.className = "subject";
    subject.textContent = item.subject || "(no subject)";

    const time = document.createElement("div");
    time.className = "time";
    time.textContent = item.receivedDateTime
      ? new Date(item.receivedDateTime).toLocaleString()
      : "";

    grow.appendChild(sender);
    grow.appendChild(subject);
    grow.appendChild(time);

    top.appendChild(checkbox);
    top.appendChild(grow);

    const actions = document.createElement("div");
    actions.className = "actions";

    const viewBtn = document.createElement("button");
    viewBtn.textContent = "View";
    viewBtn.addEventListener("click", async () => {
      await sendMessage({
        type: "VIEW_MESSAGES",
        ids: [item.id]
      });
      setStatus("Opened email.", "ok");
    });

    const deleteBtn = document.createElement("button");
    deleteBtn.textContent = "Delete";
    deleteBtn.className = "danger";
    deleteBtn.addEventListener("click", async () => {
      const confirmed = confirm("Delete this email?");
      if (!confirmed) return;

      const response = await sendMessage({
        type: "DELETE_MESSAGES",
        ids: [item.id]
      });

      if (!response.ok) {
        setStatus(response.error || "Delete failed.", "error");
        return;
      }

      selectedIds.delete(item.id);
      setStatus("Email deleted.", "ok");
      await refreshState();
    });

    actions.appendChild(viewBtn);
    actions.appendChild(deleteBtn);

    row.appendChild(top);
    row.appendChild(actions);
    els.list.appendChild(row);
  }

  const total = alerts.length;
  const selectedCount = Array.from(selectedIds).filter((id) => alerts.some((a) => a.id === id)).length;
  els.selectAll.checked = total > 0 && selectedCount === total;
}

function setStatus(message, type) {
  els.status.textContent = message;
  els.status.className = `status ${type || ""}`;
}

async function sendMessage(message) {
  try {
    return await chrome.runtime.sendMessage(message);
  } catch (error) {
    return { ok: false, error: error.message || String(error) };
  }
}
