const express = require("express");
const http = require("http");
const https = require("https");
const WebSocket = require("ws");
const cors = require("cors");
const path = require("path");
const fs = require("fs");
const multer = require("multer");
const csv = require("csv-parser");
const db = require("./db.js");

const app = express();
const PORT = process.env.PORT || 3000;

// ─── SSL ──────────────────────────────────────────────────────────────────────
const CERT_PATH = path.join(__dirname, "cert.pem");
const KEY_PATH = path.join(__dirname, "cert-key.pem");
const useHTTPS = fs.existsSync(CERT_PATH) && fs.existsSync(KEY_PATH);

if (!useHTTPS) {
  console.warn("⚠️  SSL certificates not found. Running in HTTP mode.");
}

// ─── Uploads ──────────────────────────────────────────────────────────────────
const UPLOADS_DIR = path.join(__dirname, "..", "uploads");
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const TEMP_DIR = path.join(__dirname, "tmp");
if (!fs.existsSync(TEMP_DIR)) fs.mkdirSync(TEMP_DIR, { recursive: true });

// ─── Multer (photos) ────────────────────────────────────────────────────────
const storage = multer.diskStorage({
  destination: (req, file, cb) => { cb(null, UPLOADS_DIR); },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `photo_${Date.now()}_${Math.random().toString(36).slice(2,6)}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith("image/")) cb(null, true);
    else cb(new Error("Only image files allowed"));
  },
});

// ─── Multer (CSV) ────────────────────────────────────────────────────────────
const csvStorage = multer.diskStorage({
  destination: (req, file, cb) => { cb(null, TEMP_DIR); },
  filename: (req, file, cb) => {
    cb(null, `csv_${Date.now()}.csv`);
  },
});

const csvUpload = multer({
  storage: csvStorage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['text/csv', 'application/vnd.ms-excel', 'text/plain'];
    if (allowed.includes(file.mimetype)) cb(null, true);
    else cb(new Error('Only CSV files allowed'));
  },
});

// ─── Middleware ──────────────────────────────────────────────────────────────
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));
app.use("/uploads", express.static(UPLOADS_DIR));

// ─── WebSocket ──────────────────────────────────────────────────────────────
const clients = new Set();

function broadcastState() {
  try {
    const state = db.getFullState();
    const msg = JSON.stringify({ type: "STATE_UPDATE", payload: state });
    clients.forEach(ws => {
      if (ws.readyState === WebSocket.OPEN) ws.send(msg);
    });
  } catch (e) { console.error("[Broadcast]", e.message); }
}

// ─── Admin middleware ──────────────────────────────────────────────────────
function requireAdmin(req, res, next) {
  const key = req.headers["x-admin-key"];
  const stored = db.getSetting("admin_key");
  if (!stored) return res.status(503).json({ error: "Admin key is not configured. Set VOTELINK_ADMIN_KEY and restart the server." });
  if (!key || key !== stored) return res.status(401).json({ error: "Invalid admin key" });
  next();
}

// ─── API routes ──────────────────────────────────────────────────────────────
app.get("/api/health", (req, res) => res.json({ status: "ok" }));

app.get("/api/state", (req, res) => {
  try { res.json(db.getFullState()); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

app.post("/api/auth", (req, res) => {
  const { key } = req.body;
  const stored = db.getSetting("admin_key");
  if (!stored) return res.status(503).json({ error: "Admin key is not configured" });
  if (key === stored) return res.json({ success: true });
  res.status(401).json({ success: false });
});


const sharp = require('sharp');

// ── Update the candidate upload route ──
app.post("/api/positions/:id/candidates", requireAdmin, upload.single("photo"), async (req, res) => {
  try {
    const { name, post, bio } = req.body;
    if (!name) return res.status(400).json({ error: "Name required" });
    
    let photoPath = null;
    if (req.file) {
      // Resize image to 150x150 (optimized for display)
      const filename = `photo_${Date.now()}_${Math.random().toString(36).slice(2,6)}.jpg`;
      const outputPath = path.join(UPLOADS_DIR, filename);
      
      await sharp(req.file.path)
        .resize(150, 150, { fit: 'cover' })
        .jpeg({ quality: 80 })
        .toFile(outputPath);
      
      // Delete original file
      fs.unlinkSync(req.file.path);
      photoPath = filename;
    }
    
    const id = db.addCandidate(req.params.id, { name, post, bio, photoPath });
    broadcastState();
    res.json({ id });
  } catch (e) { 
    res.status(500).json({ error: e.message }); 
  }
});
// ── Voters ──
app.post("/api/voters/register", (req, res) => {
  try {
    const { id, name } = req.body;
    if (!id || !name) return res.status(400).json({ error: "Missing id or name" });
    db.registerVoter(id, name);
    broadcastState();
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete("/api/voters/:id", requireAdmin, (req, res) => {
  try { db.removeVoter(req.params.id); broadcastState(); res.json({ success: true }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Sessions ──
app.post("/api/sessions", requireAdmin, (req, res) => {
  try {
    const { title, description, voteCap } = req.body;
    if (!title) return res.status(400).json({ error: "Title required" });
    const id = db.createSession({ title, description, voteCap });
    broadcastState();
    res.json({ id });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post("/api/sessions/:id/duplicate", requireAdmin, (req, res) => {
  try {
    const { title } = req.body;
    const id = db.duplicateSession(req.params.id, title);
    broadcastState();
    res.json({ id, title: title || "Copied Session" });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.patch("/api/sessions/:id/status", requireAdmin, (req, res) => {
  try {
    const { status } = req.body;
    if (!["setup","open","closed","archived"].includes(status))
      return res.status(400).json({ error: "Invalid status" });
    db.updateSessionStatus(req.params.id, status);
    broadcastState();
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.patch("/api/sessions/:id/cap", requireAdmin, (req, res) => {
  try {
    const { cap } = req.body;
    db.updateSessionCap(req.params.id, cap);
    broadcastState();
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete("/api/sessions/:id", requireAdmin, (req, res) => {
  try { db.deleteSession(req.params.id); broadcastState(); res.json({ success: true }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Positions ──
app.post("/api/sessions/:id/positions", requireAdmin, (req, res) => {
  try {
    const { title } = req.body;
    if (!title) return res.status(400).json({ error: "Title required" });
    const id = db.addPosition(req.params.id, title);
    broadcastState();
    res.json({ id });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete("/api/positions/:id", requireAdmin, (req, res) => {
  try { db.deletePosition(req.params.id); broadcastState(); res.json({ success: true }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Candidates ──
app.post("/api/positions/:id/candidates", requireAdmin, upload.single("photo"), (req, res) => {
  try {
    const { name, post, bio } = req.body;
    if (!name) return res.status(400).json({ error: "Name required" });
    const photoPath = req.file ? req.file.filename : null;
    const id = db.addCandidate(req.params.id, { name, post, bio, photoPath });
    broadcastState();
    res.json({ id });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete("/api/candidates/:id", requireAdmin, (req, res) => {
  try { db.deleteCandidate(req.params.id); broadcastState(); res.json({ success: true }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Votes ──
app.post("/api/votes", (req, res) => {
  try {
    const { sessionId, positionId, candidateId, voterId } = req.body;
    if (!sessionId || !positionId || !candidateId || !voterId)
      return res.status(400).json({ error: "Missing fields" });
    db.castVote(sessionId, positionId, candidateId, voterId);
    broadcastState();
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Settings ──
app.get("/api/settings", requireAdmin, (req, res) => {
  try { res.json({ networkLabel: db.getSetting("network_label") }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

app.post("/api/settings", requireAdmin, (req, res) => {
  try {
    const { networkLabel, adminKey } = req.body;
    if (networkLabel) db.setSetting("network_label", networkLabel);
    if (adminKey && adminKey.length >= 4) db.setSetting("admin_key", adminKey);
    broadcastState();
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Site Mode ──────────────────────────────────────────────────────────────
app.get("/api/site-mode", requireAdmin, (req, res) => {
  try { res.json({ mode: db.getSiteMode() }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

app.post("/api/site-mode", requireAdmin, (req, res) => {
  try {
    const { mode } = req.body;
    if (!['standalone', 'boys', 'girls'].includes(mode)) {
      return res.status(400).json({ error: "Invalid mode. Use: standalone, boys, or girls" });
    }
    db.setSiteMode(mode);
    res.json({ success: true, mode });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── Guest Voters ──────────────────────────────────────────────────────────
app.post("/api/guest/register", (req, res) => {
  try {
    const { id, name, photo } = req.body;
    if (!id) return res.status(400).json({ error: "Missing guest ID" });
    db.registerGuest(id, name, photo);
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get("/api/guest/validate", (req, res) => {
  try {
    const { id } = req.query;
    if (!id) return res.status(400).json({ error: "Missing guest ID" });
    const guest = db.getGuestVoter(id);
    if (!guest) return res.status(404).json({ error: "Guest not found" });
    if (guest.has_voted === 1) return res.status(400).json({ error: "Already voted" });
    res.json({ valid: true, guest });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get("/api/admin/guest-voters", requireAdmin, (req, res) => {
  try { res.json(db.getGuestVoters()); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── Results Tally ──────────────────────────────────────────────────────────
app.get("/api/admin/results", requireAdmin, (req, res) => {
  try {
    const state = db.getFullState();
    const sessions = state.sessions || [];
    
    const results = sessions.map(session => {
      const positions = session.positions.map(pos => {
        const candidateVotes = {};
        pos.candidates.forEach(c => {
          candidateVotes[c.id] = 0;
        });
        
        Object.values(pos.votes || {}).forEach(candidateId => {
          if (candidateVotes[candidateId] !== undefined) {
            candidateVotes[candidateId]++;
          }
        });
        
        const candidates = pos.candidates.map(c => ({
          id: c.id,
          name: c.name,
          post: c.post,
          // ─── NO PHOTO DATA ───
          votes: candidateVotes[c.id] || 0,
          percentage: 0
        }));
        
        const totalVotes = candidates.reduce((sum, c) => sum + c.votes, 0);
        candidates.forEach(c => {
          c.percentage = totalVotes > 0 ? Math.round((c.votes / totalVotes) * 100) : 0;
        });
        
        candidates.sort((a, b) => b.votes - a.votes);
        
        return {
          id: pos.id,
          title: pos.title,
          candidates,
          totalVotes,
        };
      });
      
      return {
        id: session.id,
        title: session.title,
        status: session.status,
        positions,
        totalVotes: session.totalVotes || 0,
        voteCap: session.voteCap,
      };
    });
    
    res.json({ results });
  } catch (e) {
    console.error("[Results] Error:", e);
    res.status(500).json({ error: e.message });
  }
});

// ─── QR / Registered Voters ──────────────────────────────────────────────────
app.post("/api/admin/upload-voters", requireAdmin, csvUpload.single("csv"), (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No CSV file uploaded" });

  const results = [];
  const filePath = req.file.path;

  fs.createReadStream(filePath, { encoding: 'utf8' })
    .pipe(csv({
      mapHeaders: ({ header }) => {
        let clean = header.replace(/^\uFEFF/, '').trim().toLowerCase();
        const aliasMap = {
          'qr_code': 'qr_code', 'code': 'qr_code', 'id': 'qr_code',
          'student id': 'qr_code', 'nid': 'qr_code',
          'full_name': 'full_name', 'name': 'full_name',
          'olevel_class': 'olevel_class', 'o_level_class': 'olevel_class',
          'alevel_class': 'alevel_class', 'a_level_class': 'alevel_class',
          'gender': 'gender', 'sex': 'gender',
          'reg_no': 'reg_no', 'reg no': 'reg_no', 'year': 'reg_no',
          'class': 'class'
        };
        return aliasMap[clean] || clean;
      }
    }))
    .on("data", (row) => {
      const qr_code = row.qr_code || "";
      const full_name = row.full_name || "";
      const olevel_class = row.olevel_class || "";
      const alevel_class = row.alevel_class || "";
      const class_name = row.class || "";
      const gender = row.gender || "";
      const reg_no = row.reg_no || "2026";
      if (qr_code && full_name) {
        results.push({ qr_code, full_name, olevel_class, alevel_class, class: class_name, gender, reg_no });
      }
    })
    .on("end", () => {
      fs.unlinkSync(filePath);
      if (results.length === 0) {
        return res.status(400).json({ error: "No valid rows found. Expected columns: qr_code, full_name" });
      }
      try {
        db.clearRegisteredVoters();
        results.forEach(v => db.upsertVoter(v.qr_code, v.full_name, v.olevel_class, v.alevel_class, v.class, v.gender, v.reg_no));
        broadcastState();
        res.json({ success: true, count: results.length });
      } catch (e) {
        res.status(500).json({ error: e.message });
      }
    })
    .on("error", (err) => {
      fs.unlinkSync(filePath);
      res.status(500).json({ error: err.message });
    });
});

app.get("/api/validate-qr", (req, res) => {
  try {
    const { code } = req.query;
    if (!code) return res.status(400).json({ error: "Missing QR code" });
    const trimmed = code.trim();
    const voter = db.getVoterByQR(trimmed);
    if (!voter) return res.status(404).json({ error: "Unknown QR code" });
    if (voter.has_voted === 1) return res.status(400).json({ error: "Already voted in this election" });
    res.json({
      valid: true,
      voter: {
        qr_code: voter.qr_code,
        full_name: voter.full_name,
        olevel_class: voter.olevel_class,
        alevel_class: voter.alevel_class,
        class: voter.class,
        gender: voter.gender
      }
    });
  } catch (e) {
    console.error("[QR] Error:", e);
    res.status(500).json({ error: e.message });
  }
});

app.get("/api/admin/registered-voters", requireAdmin, (req, res) => {
  try { res.json(db.getRegisteredVoters()); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

app.post("/api/admin/reset-votes", requireAdmin, (req, res) => {
  try {
    db.resetAllVotes();
    broadcastState();
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── MERGE RESULTS ──────────────────────────────────────────────────────────
let mergedData = { boys: null, girls: null };

app.post("/api/admin/merge/boys", requireAdmin, csvUpload.single("csv"), (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No CSV file uploaded" });
  const results = [];
  const filePath = req.file.path;
  fs.createReadStream(filePath, { encoding: 'utf8' })
    .pipe(csv({
      mapHeaders: ({ header }) => {
        let clean = header.replace(/^\uFEFF/, '').trim().toLowerCase();
        const aliasMap = {
          'session': 'session',
          'position': 'position',
          'voter name': 'voter_name',
          'voter_name': 'voter_name',
          'voter class': 'voter_class',
          'voter_class': 'voter_class',
          'voter gender': 'voter_gender',
          'voter_gender': 'voter_gender',
          'candidate': 'candidate'
        };
        return aliasMap[clean] || clean;
      }
    }))
    .on("data", (row) => {
      if (row.session && row.position && row.candidate) {
        results.push({
          session: row.session,
          position: row.position,
          voter_name: row.voter_name || "",
          voter_class: row.voter_class || "",
          voter_gender: row.voter_gender || "",
          candidate: row.candidate
        });
      }
    })
    .on("end", () => {
      fs.unlinkSync(filePath);
      if (results.length === 0) return res.status(400).json({ error: "No valid rows found" });
      mergedData.boys = results;
      res.json({ success: true, count: results.length, site: "boys" });
    })
    .on("error", (err) => { fs.unlinkSync(filePath); res.status(500).json({ error: err.message }); });
});

app.post("/api/admin/merge/girls", requireAdmin, csvUpload.single("csv"), (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No CSV file uploaded" });
  const results = [];
  const filePath = req.file.path;
  fs.createReadStream(filePath, { encoding: 'utf8' })
    .pipe(csv({
      mapHeaders: ({ header }) => {
        let clean = header.replace(/^\uFEFF/, '').trim().toLowerCase();
        const aliasMap = {
          'session': 'session',
          'position': 'position',
          'voter name': 'voter_name',
          'voter_name': 'voter_name',
          'voter class': 'voter_class',
          'voter_class': 'voter_class',
          'voter gender': 'voter_gender',
          'voter_gender': 'voter_gender',
          'candidate': 'candidate'
        };
        return aliasMap[clean] || clean;
      }
    }))
    .on("data", (row) => {
      if (row.session && row.position && row.candidate) {
        results.push({
          session: row.session,
          position: row.position,
          voter_name: row.voter_name || "",
          voter_class: row.voter_class || "",
          voter_gender: row.voter_gender || "",
          candidate: row.candidate
        });
      }
    })
    .on("end", () => {
      fs.unlinkSync(filePath);
      if (results.length === 0) return res.status(400).json({ error: "No valid rows found" });
      mergedData.girls = results;
      res.json({ success: true, count: results.length, site: "girls" });
    })
    .on("error", (err) => { fs.unlinkSync(filePath); res.status(500).json({ error: err.message }); });
});

app.get("/api/admin/merge/results", requireAdmin, (req, res) => {
  try {
    const { view } = req.query;
    let data = [];
    if (view === 'boys' && mergedData.boys) {
      data = mergedData.boys.map(row => ({ ...row, site: 'Boys' }));
    } else if (view === 'girls' && mergedData.girls) {
      data = mergedData.girls.map(row => ({ ...row, site: 'Girls' }));
    } else {
      const boys = mergedData.boys ? mergedData.boys.map(row => ({ ...row, site: 'Boys' })) : [];
      const girls = mergedData.girls ? mergedData.girls.map(row => ({ ...row, site: 'Girls' })) : [];
      data = [...boys, ...girls];
    }
    const stats = { total: data.length, boys: data.filter(r => r.site === 'Boys').length, girls: data.filter(r => r.site === 'Girls').length };
    const candidateTotals = {};
    data.forEach(row => {
      const key = `${row.position}|${row.candidate}`;
      if (!candidateTotals[key]) {
        candidateTotals[key] = { position: row.position, candidate: row.candidate, boys: 0, girls: 0, total: 0 };
      }
      if (row.site === 'Boys') candidateTotals[key].boys++;
      else if (row.site === 'Girls') candidateTotals[key].girls++;
      candidateTotals[key].total++;
    });
    res.json({
      data,
      stats,
      candidateTotals: Object.values(candidateTotals),
      boysLoaded: !!mergedData.boys,
      girlsLoaded: !!mergedData.girls,
    });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post("/api/admin/merge/clear", requireAdmin, (req, res) => {
  mergedData.boys = null;
  mergedData.girls = null;
  res.json({ success: true });
});

app.get("/api/admin/merge/export", requireAdmin, (req, res) => {
  try {
    const { view } = req.query;
    let data = [];
    if (view === 'boys' && mergedData.boys) {
      data = mergedData.boys.map(row => ({ ...row, site: 'Boys' }));
    } else if (view === 'girls' && mergedData.girls) {
      data = mergedData.girls.map(row => ({ ...row, site: 'Girls' }));
    } else {
      const boys = mergedData.boys ? mergedData.boys.map(row => ({ ...row, site: 'Boys' })) : [];
      const girls = mergedData.girls ? mergedData.girls.map(row => ({ ...row, site: 'Girls' })) : [];
      data = [...boys, ...girls];
    }
    let csv = "Site,Session,Position,Voter Name,Voter Class,Voter Gender,Candidate\n";
    data.forEach(row => {
      csv += `"${row.site}","${row.session}","${row.position}","${row.voter_name}","${row.voter_class}","${row.voter_gender}","${row.candidate}"\n`;
    });
    if (csv === "Site,Session,Position,Voter Name,Voter Class,Voter Gender,Candidate\n") {
      csv += "No votes recorded\n";
    }
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `merged_results_${new Date().toISOString().slice(0,10)}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
    res.end();
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── Serve frontend ──────────────────────────────────────────────────────────
const clientBuild = path.join(__dirname, "..", "client", "dist");
if (fs.existsSync(clientBuild)) {
  app.use(express.static(clientBuild));
  app.get("*", (req, res) => {
    if (!req.path.startsWith("/api/") && !req.path.startsWith("/uploads/")) {
      res.sendFile(path.join(clientBuild, "index.html"));
    }
  });
}

// ─── Start server ────────────────────────────────────────────────────────────
function startServer(useSSL) {
  const server = useSSL
    ? https.createServer({ key: fs.readFileSync(KEY_PATH), cert: fs.readFileSync(CERT_PATH) }, app)
    : require("http").createServer(app);

  const wss = new WebSocket.Server({ server });

  wss.on("connection", (ws) => {
    clients.add(ws);
    try {
      const state = db.getFullState();
      ws.send(JSON.stringify({ type: "STATE_UPDATE", payload: state }));
    } catch (e) { console.error("[WS] Initial state error", e.message); }
    ws.on("close", () => clients.delete(ws));
    ws.on("error", () => clients.delete(ws));
  });

  server.listen(PORT, "0.0.0.0", () => {
    const os = require("os");
    const interfaces = os.networkInterfaces();
    let localIP = "localhost";
    Object.values(interfaces).forEach(iface => {
      iface.forEach(details => {
        if (details.family === "IPv4" && !details.internal) localIP = details.address;
      });
    });
    const proto = useSSL ? "https" : "http";
    console.log(`\nWANTASCO ELECTION SYSTEM — Server Ready`);
    console.log(`${useSSL ? '🔒' : '⚠️'}  ${proto}://localhost:${PORT}`);
    console.log(`${useSSL ? '🔒' : '⚠️'}  ${proto}://${localIP}:${PORT}\n`);
  });
}

db.initDB().then(() => {
  startServer(useHTTPS);
}).catch(err => {
  console.error("[DB] Failed to initialize:", err);
  process.exit(1);
});