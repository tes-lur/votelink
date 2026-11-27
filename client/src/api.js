// ─────────────────────────────────────────────────────────────────────────────
// API client
// ─────────────────────────────────────────────────────────────────────────────

const BASE = ""; // uses Vite proxy

async function request(method, path, body, adminKey) {
  const headers = { "Content-Type": "application/json" };
  if (adminKey) headers["x-admin-key"] = adminKey;

  const opts = { method, headers };
  if (body) opts.body = JSON.stringify(body);

  const res = await fetch(`${BASE}${path}`, opts);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}

// ─── API methods ──────────────────────────────────────────────────────────────

export const api = {
  async getState() {
    const res = await fetch(`${BASE}/api/state`);
    if (!res.ok) throw new Error("Failed to fetch state");
    return res.json();
  },

  async verifyAdmin(key) {
    const res = await request("POST", "/api/auth", { key });
    return res.success;
  },

  async registerVoter(id, name) {
    return request("POST", "/api/voters/register", { id, name });
  },

  async removeVoter(id, adminKey) {
    return request("DELETE", `/api/voters/${id}`, null, adminKey);
  },

  async createSession(data, adminKey) {
    return request("POST", "/api/sessions", data, adminKey);
  },

  async duplicateSession(id, title, adminKey) {
    return request("POST", `/api/sessions/${id}/duplicate`, { title }, adminKey);
  },

  async setSessionStatus(id, status, adminKey) {
    return request("PATCH", `/api/sessions/${id}/status`, { status }, adminKey);
  },

  async setSessionCap(id, cap, adminKey) {
    return request("PATCH", `/api/sessions/${id}/cap`, { cap }, adminKey);
  },

  async deleteSession(id, adminKey) {
    return request("DELETE", `/api/sessions/${id}`, null, adminKey);
  },

  async addPosition(sessionId, title, adminKey) {
    return request("POST", `/api/sessions/${sessionId}/positions`, { title }, adminKey);
  },

  async deletePosition(id, adminKey) {
    return request("DELETE", `/api/positions/${id}`, null, adminKey);
  },

  async addCandidate(positionId, formData, adminKey) {
    const headers = {};
    if (adminKey) headers["x-admin-key"] = adminKey;
    const res = await fetch(`${BASE}/api/positions/${positionId}/candidates`, {
      method: "POST",
      headers,
      body: formData,
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || "Upload failed");
    }
    return res.json();
  },

  async deleteCandidate(id, adminKey) {
    return request("DELETE", `/api/candidates/${id}`, null, adminKey);
  },

  async castVote(sessionId, positionId, candidateId, voterId) {
    return request("POST", "/api/votes", { sessionId, positionId, candidateId, voterId });
  },

  async getSettings(adminKey) {
    return request("GET", "/api/settings", null, adminKey);
  },

  async saveSettings(data, adminKey) {
    return request("POST", "/api/settings", data, adminKey);
  },

  // ─── QR system ──────────────────────────────────────────────────────────────
  async validateQR(code) {
    const trimmed = code.trim();
    console.log(`[QR] Sending: "${trimmed}"`);
    const res = await fetch(`${BASE}/api/validate-qr?code=${encodeURIComponent(trimmed)}`);
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || "QR validation failed");
    }
    return res.json();
  },

  async uploadVotersCSV(file, adminKey) {
    const formData = new FormData();
    formData.append("csv", file);
    const headers = {};
    if (adminKey) headers["x-admin-key"] = adminKey;
    const res = await fetch(`${BASE}/api/admin/upload-voters`, {
      method: "POST",
      headers,
      body: formData,
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || "Upload failed");
    }
    return res.json();
  },

  async getRegisteredVoters(adminKey) {
    return request("GET", "/api/admin/registered-voters", null, adminKey);
  },

  async resetAllVotes(adminKey) {
    return request("POST", "/api/admin/reset-votes", null, adminKey);
  },

  // ─── Site Mode ──────────────────────────────────────────────────────────────
  async getSiteMode(adminKey) {
    return request("GET", "/api/site-mode", null, adminKey);
  },

  async setSiteMode(mode, adminKey) {
    return request("POST", "/api/site-mode", { mode }, adminKey);
  },

  // ─── Guest Voters ──────────────────────────────────────────────────────────
  async registerGuest(id, name, photo) {
    return request("POST", "/api/guest/register", { id, name, photo });
  },

  async validateGuest(id) {
    const res = await fetch(`${BASE}/api/guest/validate?id=${encodeURIComponent(id)}`);
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || "Guest validation failed");
    }
    return res.json();
  },

  async getGuestVoters(adminKey) {
    return request("GET", "/api/admin/guest-voters", null, adminKey);
  },

  // ─── Results ────────────────────────────────────────────────────────────────
  async getResults(adminKey) {
    return request("GET", "/api/admin/results", null, adminKey);
  },

  // ─── Merge Results ──────────────────────────────────────────────────────────
  async uploadMergeCSV(site, file, adminKey) {
    const formData = new FormData();
    formData.append("csv", file);
    const headers = {};
    if (adminKey) headers["x-admin-key"] = adminKey;
    const res = await fetch(`${BASE}/api/admin/merge/${site}`, {
      method: "POST",
      headers,
      body: formData,
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || "Upload failed");
    }
    return res.json();
  },

  async getMergedResults(view, adminKey) {
    return request("GET", `/api/admin/merge/results?view=${view}`, null, adminKey);
  },

  async clearMergedData(adminKey) {
    return request("POST", "/api/admin/merge/clear", null, adminKey);
  },

  async exportMergedCSV(view, adminKey) {
    const res = await fetch(`${BASE}/api/admin/merge/export?view=${view}`, {
      headers: { "x-admin-key": adminKey }
    });
    if (!res.ok) throw new Error("Export failed");
    const blob = await res.blob();
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `merged_results_${new Date().toISOString().slice(0,10)}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  },
};

// ─── WebSocket connection ────────────────────────────────────────────────────

export function connectWS(onStateUpdate) {
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const host = window.location.host;
  const ws = new WebSocket(`${proto}//${host}`);

  let reconnectTimer = null;

  ws.onmessage = (e) => {
    try {
      const msg = JSON.parse(e.data);
      if (msg.type === "STATE_UPDATE" && msg.payload) {
        onStateUpdate(msg.payload);
      }
    } catch (err) { /* ignore */ }
  };

  ws.onclose = () => {
    reconnectTimer = setTimeout(() => {
      connectWS(onStateUpdate);
    }, 3000);
  };

  ws.onerror = () => {
    // will trigger onclose
  };

  return () => {
    clearTimeout(reconnectTimer);
    if (ws.readyState === WebSocket.OPEN) ws.close();
  };
}