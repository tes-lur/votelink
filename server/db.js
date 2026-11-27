const initSqlJs = require("sql.js");
const path = require("path");
const fs = require("fs");

const DB_PATH = path.join(__dirname, "votelink.db");

let db;

async function initDB() {
  const SQL = await initSqlJs();

  if (fs.existsSync(DB_PATH)) {
    const fileBuffer = fs.readFileSync(DB_PATH);
    db = new SQL.Database(fileBuffer);
  } else {
    db = new SQL.Database();
  }

  db.run(`PRAGMA foreign_keys = ON;`);

  db.run(`
    CREATE TABLE IF NOT EXISTS settings (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id          TEXT PRIMARY KEY,
      title       TEXT NOT NULL,
      description TEXT DEFAULT '',
      status      TEXT DEFAULT 'setup',
      vote_cap    INTEGER DEFAULT NULL,
      created_at  INTEGER NOT NULL,
      opened_at   INTEGER DEFAULT NULL,
      closed_at   INTEGER DEFAULT NULL
    );
    CREATE TABLE IF NOT EXISTS positions (
      id         TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      title      TEXT NOT NULL,
      sort_order INTEGER DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS candidates (
      id          TEXT PRIMARY KEY,
      position_id TEXT NOT NULL,
      name        TEXT NOT NULL,
      post        TEXT NOT NULL,
      bio         TEXT DEFAULT '',
      photo_path  TEXT DEFAULT NULL
    );
    CREATE TABLE IF NOT EXISTS voters (
      id         TEXT PRIMARY KEY,
      name       TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS votes (
      id           TEXT PRIMARY KEY,
      session_id   TEXT NOT NULL,
      position_id  TEXT NOT NULL,
      candidate_id TEXT NOT NULL,
      voter_id     TEXT NOT NULL,
      cast_at      INTEGER NOT NULL,
      UNIQUE(position_id, voter_id)
    );
    CREATE TABLE IF NOT EXISTS activity (
      id      INTEGER PRIMARY KEY AUTOINCREMENT,
      type    TEXT NOT NULL,
      message TEXT NOT NULL,
      ts      INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS registered_voters (
      qr_code      TEXT PRIMARY KEY,
      full_name    TEXT NOT NULL,
      olevel_class TEXT,
      alevel_class TEXT,
      class        TEXT,
      gender       TEXT,
      reg_no       TEXT,
      has_voted    INTEGER DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS guest_voters (
      id           TEXT PRIMARY KEY,
      name         TEXT,
      photo        TEXT,
      created_at   INTEGER NOT NULL,
      has_voted    INTEGER DEFAULT 0
    );
  `);

  // ─── Migration: add class columns if missing ──────────────────────────
  let tableColumns = [];
  try {
    const result = db.exec(`PRAGMA table_info(registered_voters)`);
    if (result && result.length > 0) {
      tableColumns = result[0].values.map(row => row[1]);
    }
  } catch (e) {
    console.warn("[DB] Could not get table info:", e.message);
  }
  const hasOLevel = tableColumns.includes('olevel_class');
  const hasALevel = tableColumns.includes('alevel_class');
  if (!hasOLevel) {
    console.log("[DB] Adding 'olevel_class' column...");
    db.run(`ALTER TABLE registered_voters ADD COLUMN olevel_class TEXT;`);
    persist();
  }
  if (!hasALevel) {
    console.log("[DB] Adding 'alevel_class' column...");
    db.run(`ALTER TABLE registered_voters ADD COLUMN alevel_class TEXT;`);
    persist();
  }

  // Initialize settings without a built-in admin credential.
  db.run(`INSERT OR IGNORE INTO settings(key,value) VALUES ('network_label','My Voting Network')`);
  db.run(`INSERT OR IGNORE INTO settings(key,value) VALUES ('site_mode','standalone')`);
  const keySetup = db.exec(`SELECT value FROM settings WHERE key='admin_key_setup_complete'`);
  if (keySetup.length === 0 || keySetup[0].values.length === 0) {
    db.run(`DELETE FROM settings WHERE key='admin_key'`);
    db.run(`INSERT INTO settings(key,value) VALUES ('admin_key_setup_complete','1')`);
  }
  const initialAdminKey = process.env.VOTELINK_ADMIN_KEY;
  if (initialAdminKey) {
    if (initialAdminKey.length < 8) {
      throw new Error("VOTELINK_ADMIN_KEY must be at least 8 characters");
    }
    db.run(`INSERT OR IGNORE INTO settings(key,value) VALUES ('admin_key',?)`, [initialAdminKey]);
  }

  persist();
  console.log("[DB] Database ready");
}

function persist() {
  const data = db.export();
  fs.writeFileSync(DB_PATH, Buffer.from(data));
}

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function logActivity(type, message) {
  db.run(`INSERT INTO activity(type,message,ts) VALUES(?,?,?)`, [type, message, Date.now()]);
  persist();
}

function all(sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) rows.push(stmt.getAsObject());
  stmt.free();
  return rows;
}

function get(sql, params = []) {
  const rows = all(sql, params);
  return rows[0] || null;
}

function run(sql, params = []) {
  db.run(sql, params);
  persist();
}

function getSetting(key) {
  const row = get(`SELECT value FROM settings WHERE key=?`, [key]);
  return row ? row.value : null;
}

function setSetting(key, value) {
  run(`INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)`, [key, value]);
}

function getSiteMode() {
  return getSetting('site_mode') || 'standalone';
}

function setSiteMode(mode) {
  setSetting('site_mode', mode);
}

function getFullState() {
  const sessions = all(`SELECT * FROM sessions ORDER BY created_at DESC`);

  const fullSessions = sessions.map(session => {
    const positions = all(`SELECT * FROM positions WHERE session_id=? ORDER BY sort_order`, [session.id]);

    const fullPositions = positions.map(pos => {
      const candidates = all(`SELECT * FROM candidates WHERE position_id=?`, [pos.id]);
      const voteRows = all(`SELECT voter_id, candidate_id FROM votes WHERE position_id=?`, [pos.id]);
      const votesMap = {};
      voteRows.forEach(v => { votesMap[v.voter_id] = v.candidate_id; });

      return {
        id: pos.id,
        title: pos.title,
        candidates: candidates.map(c => ({
          id: c.id,
          name: c.name,
          post: c.post,
          bio: c.bio,
        })),
        votes: votesMap,
      };
    });

    const totalVotes = (get(`SELECT COUNT(DISTINCT voter_id) as cnt FROM votes WHERE session_id=?`, [session.id]) || {}).cnt || 0;

    return {
      id: session.id,
      title: session.title,
      description: session.description,
      status: session.status,
      voteCap: session.vote_cap,
      positions: fullPositions,
      totalVotes,
      createdAt: session.created_at,
      openedAt: session.opened_at,
      closedAt: session.closed_at,
    };
  });

  const voters = all(`SELECT * FROM voters ORDER BY created_at DESC`);
  const votersFull = voters.map(v => {
    const sessionIds = all(`SELECT DISTINCT session_id FROM votes WHERE voter_id=?`, [v.id]).map(r => r.session_id);
    const votedInSession = {};
    sessionIds.forEach(id => { votedInSession[id] = true; });
    return { id: v.id, name: v.name, createdAt: v.created_at, votedInSession };
  });

  const activity = all(`SELECT * FROM activity ORDER BY ts DESC LIMIT 100`);

  return {
    sessions: fullSessions,
    voters: votersFull,
    activity: activity.map(a => ({ ts: a.ts, type: a.type, msg: a.message })),
    networkLabel: getSetting("network_label"),
  };
}

function createSession({ title, description, voteCap }) {
  const id = uid();
  run(`INSERT INTO sessions(id,title,description,status,vote_cap,created_at) VALUES(?,?,?,?,?,?)`,
    [id, title, description || "", "setup", voteCap || null, Date.now()]);
  logActivity("session", `Session "${title}" created`);
  return id;
}

function duplicateSession(sessionId, newTitle) {
  const session = get(`SELECT * FROM sessions WHERE id=?`, [sessionId]);
  if (!session) throw new Error("Session not found");

  const newId = uid();
  run(`INSERT INTO sessions(id,title,description,status,vote_cap,created_at) VALUES(?,?,?,?,?,?)`,
    [newId, newTitle || `${session.title} (Copy)`, session.description, "setup", session.vote_cap, Date.now()]);

  const positions = all(`SELECT * FROM positions WHERE session_id=?`, [sessionId]);
  positions.forEach(pos => {
    const newPosId = uid();
    run(`INSERT INTO positions(id,session_id,title,sort_order) VALUES(?,?,?,?)`,
      [newPosId, newId, pos.title, pos.sort_order]);

    const candidates = all(`SELECT * FROM candidates WHERE position_id=?`, [pos.id]);
    candidates.forEach(c => {
      run(`INSERT INTO candidates(id,position_id,name,post,bio,photo_path) VALUES(?,?,?,?,?,?)`,
        [uid(), newPosId, c.name, c.post, c.bio, c.photo_path]);
    });
  });

  logActivity("session", `Session "${session.title}" duplicated`);
  return newId;
}

function updateSessionStatus(sessionId, status) {
  const session = get(`SELECT * FROM sessions WHERE id=?`, [sessionId]);
  if (!session) throw new Error("Session not found");
  const now = Date.now();
  if (status === "open") run(`UPDATE sessions SET status='open', opened_at=? WHERE id=?`, [now, sessionId]);
  else if (status === "closed") run(`UPDATE sessions SET status='closed', closed_at=? WHERE id=?`, [now, sessionId]);
  else if (status === "archived") run(`UPDATE sessions SET status='archived' WHERE id=?`, [sessionId]);
  else run(`UPDATE sessions SET status=? WHERE id=?`, [status, sessionId]);
  logActivity("session", `Session "${session.title}" ${status}`);
}

function deleteSession(sessionId) {
  const positions = all(`SELECT id FROM positions WHERE session_id=?`, [sessionId]);
  positions.forEach(p => {
    run(`DELETE FROM votes WHERE position_id=?`, [p.id]);
    run(`DELETE FROM candidates WHERE position_id=?`, [p.id]);
  });
  run(`DELETE FROM positions WHERE session_id=?`, [sessionId]);
  run(`DELETE FROM votes WHERE session_id=?`, [sessionId]);
  run(`DELETE FROM sessions WHERE id=?`, [sessionId]);
}

function updateSessionCap(sessionId, voteCap) {
  run(`UPDATE sessions SET vote_cap=? WHERE id=?`, [voteCap || null, sessionId]);
}

function addPosition(sessionId, title) {
  const id = uid();
  const count = (get(`SELECT COUNT(*) as c FROM positions WHERE session_id=?`, [sessionId]) || {}).c || 0;
  run(`INSERT INTO positions(id,session_id,title,sort_order) VALUES(?,?,?,?)`, [id, sessionId, title, count]);
  return id;
}

function deletePosition(positionId) {
  run(`DELETE FROM votes WHERE position_id=?`, [positionId]);
  run(`DELETE FROM candidates WHERE position_id=?`, [positionId]);
  run(`DELETE FROM positions WHERE id=?`, [positionId]);
}

function addCandidate(positionId, { name, post, bio, photoPath }) {
  const id = uid();
  run(`INSERT INTO candidates(id,position_id,name,post,bio,photo_path) VALUES(?,?,?,?,?,?)`,
    [id, positionId, name, post || "", bio || "", photoPath || null]);
  logActivity("candidate", `Candidate "${name}" added`);
  return id;
}

function deleteCandidate(candidateId) {
  const c = get(`SELECT * FROM candidates WHERE id=?`, [candidateId]);
  if (c && c.photo_path) {
    const filePath = path.join(__dirname, "..", "uploads", c.photo_path);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  }
  run(`DELETE FROM candidates WHERE id=?`, [candidateId]);
}

function registerVoter(id, name) {
  run(`INSERT OR IGNORE INTO voters(id,name,created_at) VALUES(?,?,?)`, [id, name, Date.now()]);
  logActivity("voter", `Voter "${name}" checked in`);
}

function removeVoter(voterId) {
  run(`DELETE FROM voters WHERE id=?`, [voterId]);
}

function castVote(sessionId, positionId, candidateId, voterId) {
  const session = get(`SELECT * FROM sessions WHERE id=?`, [sessionId]);
  if (!session) throw new Error("Session not found");
  if (session.status !== "open") throw new Error("Session is not open");

  if (session.vote_cap) {
    const total = (get(`SELECT COUNT(DISTINCT voter_id) as cnt FROM votes WHERE session_id=?`, [sessionId]) || {}).cnt || 0;
    if (total >= session.vote_cap) throw new Error("Vote cap reached");
  }

  const voter = get(`SELECT * FROM voters WHERE id=?`, [voterId]);
  if (!voter) throw new Error("Voter not registered");

  const existing = get(`SELECT id FROM votes WHERE position_id=? AND voter_id=?`, [positionId, voterId]);
  if (existing) {
    run(`UPDATE votes SET candidate_id=?, cast_at=? WHERE id=?`, [candidateId, Date.now(), existing.id]);
  } else {
    run(`INSERT INTO votes(id,session_id,position_id,candidate_id,voter_id,cast_at) VALUES(?,?,?,?,?,?)`,
      [uid(), sessionId, positionId, candidateId, voterId, Date.now()]);
  }

  const registered = get(`SELECT * FROM registered_voters WHERE qr_code=?`, [voterId]);
  if (registered) {
    run(`UPDATE registered_voters SET has_voted=1 WHERE qr_code=?`, [voterId]);
  }

  // Also check if guest
  const guest = get(`SELECT * FROM guest_voters WHERE id=?`, [voterId]);
  if (guest) {
    run(`UPDATE guest_voters SET has_voted=1 WHERE id=?`, [voterId]);
  }

  logActivity("vote", `Vote cast by "${voter.name}"`);
}

function clearRegisteredVoters() {
  run(`DELETE FROM registered_voters`);
}

function upsertVoter(qr_code, full_name, olevel_class, alevel_class, class_name, gender, reg_no) {
  run(`INSERT OR REPLACE INTO registered_voters(qr_code, full_name, olevel_class, alevel_class, class, gender, reg_no, has_voted)
       VALUES(?,?,?,?,?,?,?,0)`, 
       [qr_code, full_name, olevel_class || "", alevel_class || "", class_name || "", gender || "", reg_no || ""]);
}

function getVoterByQR(qr_code) {
  return get(`SELECT * FROM registered_voters WHERE qr_code=?`, [qr_code]);
}

function markVoterVoted(qr_code) {
  run(`UPDATE registered_voters SET has_voted=1 WHERE qr_code=?`, [qr_code]);
}

function resetVoterVoted(qr_code) {
  run(`UPDATE registered_voters SET has_voted=0 WHERE qr_code=?`, [qr_code]);
}

function getAllRegisteredVoters() {
  return all(`SELECT * FROM registered_voters ORDER BY full_name`);
}

function getRegisteredVoters() {
  return all(`SELECT qr_code, full_name, olevel_class, alevel_class, class, gender, reg_no, has_voted FROM registered_voters ORDER BY full_name`);
}

function resetAllVotes() {
  run(`DELETE FROM votes`);
  run(`UPDATE registered_voters SET has_voted=0`);
  run(`UPDATE guest_voters SET has_voted=0`);
  run(`DELETE FROM voters`);
  logActivity("admin", "All votes reset");
}

// ─── Guest Voters ──────────────────────────────────────────────────────────
function registerGuest(id, name, photo) {
  run(`INSERT OR IGNORE INTO guest_voters(id, name, photo, created_at, has_voted) 
       VALUES(?,?,?,?,0)`, [id, name || "Guest", photo || "", Date.now()]);
  logActivity("guest", `Guest voter "${name || 'Guest'}" registered`);
}

function getGuestVoter(id) {
  return get(`SELECT * FROM guest_voters WHERE id=?`, [id]);
}

function markGuestVoted(id) {
  run(`UPDATE guest_voters SET has_voted=1 WHERE id=?`, [id]);
}

function getGuestVoters() {
  return all(`SELECT * FROM guest_voters ORDER BY created_at DESC`);
}

module.exports = {
  initDB, getSetting, setSetting, getFullState,
  createSession, duplicateSession, updateSessionStatus, deleteSession, updateSessionCap,
  addPosition, deletePosition,
  addCandidate, deleteCandidate,
  registerVoter, removeVoter,
  castVote,
  clearRegisteredVoters, upsertVoter, getVoterByQR, markVoterVoted, resetVoterVoted,
  getAllRegisteredVoters, getRegisteredVoters, resetAllVotes,
  getSiteMode, setSiteMode,
  registerGuest, getGuestVoter, markGuestVoted, getGuestVoters,
};