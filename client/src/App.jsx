import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { QRScanner } from "./QRScanner.jsx";
import { GuestCamera } from "./GuestCamera.jsx";
import * as db from "./db.js";

// ─────────────────────────────────────────────────────────────────────────────
// SEEDED SHUFFLE — deterministic per voter+position, so a given voter always
// sees the same candidate order on reload, but different voters see different
// orders. Prevents position-1 bias from unfairly favoring one candidate.
// ─────────────────────────────────────────────────────────────────────────────
function hashSeed(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
}

function shuffleForVoter(items, seedKey) {
  if (!items || items.length <= 1) return items || [];
  const rand = hashSeed(`${seedKey}:ballot-slip:v2`);
  const arr = [...items];
  const rounds = Math.max(3, Math.min(6, arr.length));

  for (let round = 0; round < rounds; round++) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
  }

  if (arr.length > 2 && JSON.stringify(arr) === JSON.stringify(items)) {
    [arr[0], arr[arr.length - 1]] = [arr[arr.length - 1], arr[0]];
  }

  return arr;
}

// ─────────────────────────────────────────────────────────────────────────────
// DESIGN TOKENS
// ─────────────────────────────────────────────────────────────────────────────
const T = {
  background: '#edf4f8',
  surface: '#ffffff',
  card: '#ffffff',
  border: '#dfeaf2',
  text: '#132a3d',
  sub: '#45617f',
  muted: '#6c8196',
  gold: '#0d4d7c',
  goldDim: '#eaf4ff',
  green: '#1d7d57',
  greenDim: '#ebfaf2',
  crimson: '#c63f30',
  crimsonDim: '#fff2ef',
  blue: '#2a6fe8',
  accent: '#f0b429',
  shadow: 'rgba(19, 42, 61, 0.08)',
  font: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
};

function Toast({ toast }) {
  if (!toast) return null;
  const c = { success:[T.greenDim,T.green], error:[T.crimsonDim,T.crimson], info:[T.goldDim,T.gold] }[toast.type] || [T.goldDim,T.gold];
  return (
    <div style={{ position:"fixed",top:18,right:18,zIndex:9999,background:c[0],border:`1px solid ${c[1]}`,color:c[1],
      padding:"10px 20px",borderRadius:8,fontSize:13,fontWeight:600,boxShadow:"0 8px 32px #0009",animation:"toastIn .2s ease",maxWidth:320 }}>
      {toast.msg}
    </div>
  );
}

function Badge({ label, color, dim }) {
  return <span style={{ display:"inline-block",padding:"2px 10px",borderRadius:20,background:dim,border:`1px solid ${color}`,
    color,fontSize:10,fontWeight:700,letterSpacing:1.2,textTransform:"uppercase" }}>{label}</span>;
}

function Avatar({ photo, name, size = 56 }) {
  const initials = name ? name.split(" ").map(w => w[0]).join("").slice(0, 2).toUpperCase() : "?";
  return photo
    ? <img src={photo} alt={name} onError={e => e.target.style.display = "none"}
        style={{ width:size,height:size,borderRadius:"50%",objectFit:"cover",border:`2px solid ${T.gold}`,flexShrink:0 }}/>
    : <div style={{ width:size,height:size,borderRadius:"50%",background:T.goldDim,border:`2px solid ${T.gold}`,
        display:"flex",alignItems:"center",justifyContent:"center",fontSize:size*0.32,fontWeight:800,color:T.gold,flexShrink:0 }}>
        {initials}
      </div>;
}

function ProgressRing({ pct, size = 44, stroke = 4, color = T.gold }) {
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} style={{ transform:"rotate(-90deg)" }}>
      <circle cx={size/2} cy={size/2} r={r} fill="none" stroke={T.border} strokeWidth={stroke}/>
      <circle cx={size/2} cy={size/2} r={r} fill="none" stroke={color} strokeWidth={stroke}
        strokeDasharray={circ} strokeDashoffset={circ * (1 - Math.min(pct,100) / 100)}
        style={{ transition:"stroke-dashoffset .6s ease" }}/>
    </svg>
  );
}

function Spinner() {
  return <div style={{ width:40,height:40,border:`3px solid ${T.border}`,borderTop:`3px solid ${T.gold}`,
    borderRadius:"50%",animation:"spin 1s linear infinite" }}/>;
}

// ─────────────────────────────────────────────────────────────────────────────
// MAIN APP
// ─────────────────────────────────────────────────────────────────────────────
export default function App() {
  const [state, setState] = useState(null);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState(null);
  const [screen, setScreen] = useState("home");
  const [adminLoginOpen, setAdminLoginOpen] = useState(false);
  const [adminKeyConfigured, setAdminKeyConfigured] = useState(false);
  const [activeSessionId, setActiveSessionId] = useState(null);
  const [voterId, setVoterId] = useState(null);
  const [voterName, setVoterName] = useState("");
  const [voterRegistered, setVoterRegistered] = useState(false);
  const [qrCheckError, setQrCheckError] = useState(null);
  const [scannerActive, setScannerActive] = useState(true);
  const [guestMode, setGuestMode] = useState(false);
  const [showCamera, setShowCamera] = useState(false);
  const [guestLoading, setGuestLoading] = useState(false);
  const [scanError, setScanError] = useState(null);
  const [isReloading, setIsReloading] = useState(false);
  const [dbReady, setDbReady] = useState(false);
  const isProcessingQR = useRef(false);

  const showToast = useCallback((msg, type = "info") => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 3000);
  }, []);

  // Initialize DB and load state
  useEffect(() => {
    const init = async () => {
      try {
        await db.openDB();
        setAdminKeyConfigured(Boolean(await db.getSetting("admin_key")));
        setDbReady(true);
        await loadState();
      } catch (err) {
        console.error("DB init error:", err);
        showToast("Failed to initialize database", "error");
        setLoading(false);
      }
    };
    init();
  }, []);

  async function loadState() {
    try {
      const data = await db.getFullState();
      setState(data);
    } catch (e) {
      console.error("State load error:", e);
      showToast("Failed to load data", "error");
    }
    setLoading(false);
  }

  async function authenticateAdmin(key) {
    try {
      const storedKey = await db.getSetting("admin_key");
      if (!storedKey) {
        showToast("Admin key has not been configured", "error");
        return false;
      }
      if (key !== storedKey) {
        showToast("Incorrect admin key", "error");
        return false;
      }
      setAdminLoginOpen(false);
      setScreen("admin");
      return true;
    } catch (error) {
      showToast("Could not verify admin key: " + error.message, "error");
      return false;
    }
  }

  async function configureAdminKey(key) {
    try {
      await db.setSetting("admin_key", key);
      setAdminKeyConfigured(true);
      showToast("Admin key configured", "success");
      return true;
    } catch (error) {
      showToast("Could not save admin key: " + error.message, "error");
      return false;
    }
  }

  async function registerVoter(id, name) {
    try {
      await db.registerVoter(id, name);
      setVoterId(id);
      setVoterName(name);
      setVoterRegistered(true);
      setQrCheckError(null);
      return true;
    } catch (e) {
      showToast(e.message, "error");
      return false;
    }
  }

  async function castVotesBatch(votes) {
    try {
      await db.castVotesBatch(votes);
      return true;
    } catch (e) {
      showToast(e.message, "error");
      throw e;
    }
  }

  async function handleQRScan(decodedText) {
    if (isProcessingQR.current) return;
    isProcessingQR.current = true;
    setScannerActive(false);
    setQrCheckError(null);
    setScanError(null);

    try {
      const trimmed = decodedText.trim();
      const voter = await db.getVoterByQR(trimmed);
      if (!voter) {
        setQrCheckError("Unknown QR code");
        setScannerActive(true);
        isProcessingQR.current = false;
        return;
      }
      if (voter.has_voted === 1) {
        setQrCheckError("Already voted in this election");
        setScannerActive(true);
        isProcessingQR.current = false;
        return;
      }
      const success = await registerVoter(voter.qr_code, voter.full_name);
      if (success) {
        showToast(`Welcome, ${voter.full_name}!`, "success");
        const openSessions = (state.sessions || []).filter(s => s.status === "open");
        if (openSessions.length === 0) {
          showToast("No open sessions available", "error");
          setVoterRegistered(false);
          setScannerActive(true);
          isProcessingQR.current = false;
          return;
        }
        setActiveSessionId(openSessions[0].id);
        setScreen("session");
        setScannerActive(false);
      } else {
        setScannerActive(true);
      }
    } catch (err) {
      setQrCheckError(err.message || "Scan error");
      setScannerActive(true);
      showToast(err.message, "error");
      if (err.message.includes("Already voted")) {
        setScanError("⚠️ You have already voted. Reloading page...");
        setIsReloading(true);
        setTimeout(() => window.location.reload(), 2000);
      }
    }
    isProcessingQR.current = false;
  }

  async function handleGuestRegister(photo, name) {
    if (!photo) {
      showToast("Please take a photo first", "error");
      return;
    }
    setGuestLoading(true);
    const id = `guest_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    try {
      await db.registerGuest(id, name, photo);
      const success = await registerVoter(id, name || "Guest");
      if (success) {
        const openSessions = (state.sessions || []).filter(s => s.status === "open");
        if (openSessions.length === 0) {
          showToast("No open sessions available", "error");
          setVoterRegistered(false);
          setGuestLoading(false);
          return;
        }
        setActiveSessionId(openSessions[0].id);
        setScreen("session");
        setScannerActive(false);
        setShowCamera(false);
        setGuestMode(false);
        showToast(`Welcome, ${name || 'Guest'}!`, "success");
      }
    } catch (e) {
      showToast("Guest registration failed: " + e.message, "error");
    }
    setGuestLoading(false);
  }

  function handleVoteComplete() {
    setVoterRegistered(false);
    setVoterId(null);
    setVoterName("");
    setActiveSessionId(null);
    setScreen("home");
    setScannerActive(true);
    setScanError(null);
    setGuestMode(false);
    loadState();
    showToast("Vote complete! Ready for next voter.", "success");
  }

  if (loading || !dbReady) return (
    <div style={{ minHeight:"100vh",background:T.background,display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",gap:16 }}>
      <Spinner/>
      <div style={{ color:T.muted,fontFamily:T.font,fontSize:13,letterSpacing:2 }}>LOADING DATABASE…</div>
      <GlobalStyles/>
    </div>
  );

  if (!state) return (
    <div style={{ minHeight:"100vh",background:T.background,display:"flex",alignItems:"center",justifyContent:"center",flexDirection:"column",gap:12 }}>
      <GlobalStyles/>
      <div style={{ color:T.crimson,fontSize:16,fontWeight:700 }}>No data available</div>
      <button onClick={() => window.location.reload()} style={goldBtn}>Retry</button>
    </div>
  );

  if (!adminKeyConfigured) {
    return <AdminSetupScreen onSave={configureAdminKey}/>;
  }

  const openCount = (state.sessions || []).filter(s => s.status === "open").length;

  return (
    <div style={{ minHeight:"100vh",background:T.background,fontFamily:T.font,color:T.text,display:"flex",flexDirection:"column",position:"relative",overflow:"hidden" }}>
      <GlobalStyles/>
      <Toast toast={toast}/>
      {adminLoginOpen && <AdminLoginDialog onAuthenticate={authenticateAdmin} onCancel={() => setAdminLoginOpen(false)}/>}

      <div
        style={{
          position: 'fixed',
          inset: 0,
          backgroundImage: "url('/images.jpg')",
          backgroundRepeat: 'no-repeat',
          backgroundPosition: 'center center',
          backgroundSize: 'min(560px, 60vw) auto',
          opacity: 0.08,
          pointerEvents: 'none',
          zIndex: 0,
          userSelect: 'none'
        }}
      />

      <div style={{ flex:1, position:'relative', zIndex:1, display:'flex', flexDirection:'column', width:'100%' }}>
        <header style={{ borderBottom:`1px solid ${T.border}`,background:'linear-gradient(180deg, rgba(255,255,255,0.96), rgba(244,249,255,0.96))',position:"sticky",top:0,zIndex:100,boxShadow:'0 2px 16px rgba(17, 38, 61, 0.08)' }}>
          <div style={{ maxWidth:1160,margin:"0 auto",padding:"12px 20px 8px",display:"flex",alignItems:"center",justifyContent:"center" }}>
            <div style={{ width:"100%", maxWidth:1000, background:T.surface, border:`1px solid ${T.border}`, borderRadius:18, boxShadow:'0 12px 30px rgba(17, 38, 61, 0.06)', padding:"12px 18px", display:"flex", alignItems:"center", gap:16 }}>
              <button onClick={() => { setScreen("home"); setScannerActive(true); setScanError(null); setIsReloading(false); setGuestMode(false); }} style={{ background:"none",border:"none",cursor:"pointer",display:"flex",alignItems:"center",gap:12,padding:0,flex:1,minWidth:0 }}>
                <div style={{ width:52, height:52, borderRadius:14, background:'linear-gradient(135deg, #edf5ff, #dfeeff)', border:`1px solid ${T.border}`, display:"flex", alignItems:"center", justifyContent:"center", flexShrink:0, boxShadow:'inset 0 1px 0 rgba(255,255,255,0.8)', overflow:'hidden' }}>
                  <img src="/images.svg" alt="WANTASCO Logo" style={{ height:36,width:36,objectFit:'contain',display:'block' }} onError={(e) => { e.target.onerror = null; e.target.src = '/images.jpg'; }} />
                </div>
                <div style={{ textAlign:'left', minWidth:0 }}>
                  <div style={{ fontWeight:800,fontSize:17,color:T.text,letterSpacing:'-0.3px',lineHeight:1.15 }}>WANTASCO Election System</div>
                  <div style={{ fontSize:10,color:T.muted,letterSpacing:0.8,fontWeight:700, textTransform:'uppercase' }}>Secure • Real-time • Verified</div>
                </div>
              </button>

              {openCount > 0 && (
                <div style={{ display:"flex",alignItems:"center",gap:6,background:T.greenDim,border:`1px solid ${T.green}`,borderRadius:20,padding:"3px 10px", whiteSpace:"nowrap" }}>
                  <span style={{ width:7,height:7,borderRadius:"50%",background:T.green,display:"inline-block",animation:"livePulse 1.4s ease-in-out infinite" }}/>
                  <span style={{ fontSize:11,fontWeight:700,color:T.green,letterSpacing:1 }}>LIVE · {openCount} SESSION{openCount>1?"S":""}</span>
                </div>
              )}

              <button onClick={() => setAdminLoginOpen(true)} style={{
                background: 'linear-gradient(180deg, #edf6ff, #dfeeff)',
                border:`1px solid ${T.gold}`,
                color: T.gold,
                padding:"7px 14px",
                borderRadius:10,
                fontSize:12,
                fontWeight:700,
                cursor:"pointer",
                letterSpacing:1,
                fontFamily:T.font,
                whiteSpace:"nowrap",
                boxShadow:'0 8px 18px rgba(13, 77, 124, 0.08)'
              }}>🔓 ADMIN</button>
            </div>
          </div>
          <div style={{ background:'linear-gradient(90deg, rgba(234,244,255,0.9), rgba(238,248,249,0.9))',borderTop:`1px solid ${T.border}`,padding:"4px 20px" }}>
            <div style={{ maxWidth:1160,margin:"0 auto",fontSize:11,color:T.gold,fontFamily:T.font,display:"flex",gap:16,alignItems:"center",justifyContent:"center",paddingLeft:4,paddingRight:4 }}>
              <span>📡 OFFLINE MODE</span>
              <span style={{ color:T.muted }}>Data stored locally on this device</span>
              <span style={{ marginLeft:"auto" }}>{state.networkLabel}</span>
            </div>
          </div>
        </header>

        {screen === "home" && (
          <HomeScreen 
            state={state}
            voterRegistered={voterRegistered}
            voterName={voterName}
            qrCheckError={qrCheckError}
            setQrCheckError={setQrCheckError}
            scannerActive={scannerActive}
            setScannerActive={setScannerActive}
            onQRScan={handleQRScan}
            onJoinSession={(id) => { setActiveSessionId(id); setScreen("session"); setScannerActive(false); }}
            onAdminMode={() => setAdminLoginOpen(true)}
            showToast={showToast}
            scanError={scanError}
            setScanError={setScanError}
            isReloading={isReloading}
            guestMode={guestMode}
            setGuestMode={setGuestMode}
            showCamera={showCamera}
            setShowCamera={setShowCamera}
            onGuestRegister={handleGuestRegister}
            guestLoading={guestLoading}
          />
        )}
        {screen === "session" && (
          <SessionVoteScreen 
            state={state} 
            sessionId={activeSessionId} 
            voterId={voterId}
            voterRegistered={voterRegistered} 
            castVotesBatch={castVotesBatch}
            onBack={() => { setScreen("home"); setScannerActive(true); setScanError(null); setGuestMode(false); }} 
            onVoteComplete={handleVoteComplete}
            showToast={showToast}
          />
        )}
        {screen === "admin" && (
          <AdminScreen state={state} showToast={showToast} onBack={() => { setScreen("home"); setScannerActive(true); setScanError(null); }} loadState={loadState} />
        )}
      </div>

      <footer style={{ textAlign:'center', padding:'10px 20px', borderTop:`1px solid ${T.border}`, color:T.muted, fontSize:12, fontFamily:T.font, background:T.surface, position:'relative', zIndex:1, letterSpacing:0.5 }}>
        developed by <strong style={{ color:T.gold }}>Mwesigwa Jesse</strong>
      </footer>
    </div>
  );
}

function AdminSetupScreen({ onSave }) {
  const [key, setKey] = useState("");
  const [confirmKey, setConfirmKey] = useState("");
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setError("");
    if (key.length < 8) {
      setError("Choose an admin key with at least 8 characters.");
      return;
    }
    if (key !== confirmKey) {
      setError("The admin keys do not match.");
      return;
    }

    setSaving(true);
    try {
      if (await onSave(key)) {
        setKey("");
        setConfirmKey("");
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <div style={{ minHeight:"100vh",background:T.background,display:"flex",alignItems:"center",justifyContent:"center",padding:20,fontFamily:T.font }}>
      <GlobalStyles/>
      <form onSubmit={submit} style={{ width:"100%",maxWidth:440,background:T.surface,border:`1px solid ${T.border}`,borderRadius:16,padding:28,boxShadow:"0 20px 60px rgba(10,25,40,0.12)" }}>
        <h1 style={{ margin:"0 0 8px",fontSize:22,fontWeight:800,color:T.text }}>Set up admin access</h1>
        <p style={{ margin:"0 0 20px",fontSize:14,color:T.sub,lineHeight:1.6 }}>
          Create an admin key to protect this browser’s election settings. Use at least 8 characters.
        </p>
        <label htmlFor="initial-admin-key" style={{ display:"block",fontSize:12,fontWeight:700,marginBottom:6 }}>Admin key</label>
        <input id="initial-admin-key" autoFocus autoComplete="new-password" type={visible ? "text" : "password"} value={key} onChange={event => setKey(event.target.value)} style={{ ...inp,width:"100%",boxSizing:"border-box",marginBottom:12 }} />
        <label htmlFor="confirm-initial-admin-key" style={{ display:"block",fontSize:12,fontWeight:700,marginBottom:6 }}>Confirm admin key</label>
        <input id="confirm-initial-admin-key" autoComplete="new-password" type={visible ? "text" : "password"} value={confirmKey} onChange={event => setConfirmKey(event.target.value)} style={{ ...inp,width:"100%",boxSizing:"border-box",marginBottom:10 }} />
        <label style={{ display:"flex",alignItems:"center",gap:8,fontSize:12,color:T.sub,marginBottom:14 }}>
          <input type="checkbox" checked={visible} onChange={event => setVisible(event.target.checked)} />
          Show admin key
        </label>
        {error && <div role="alert" style={{ color:T.crimson,fontSize:12,marginBottom:14 }}>{error}</div>}
        <button type="submit" disabled={saving} style={{ ...goldBtn,width:"100%",opacity:saving ? 0.6 : 1 }}>
          {saving ? "Saving..." : "Save admin key"}
        </button>
      </form>
    </div>
  );
}

function AdminLoginDialog({ onAuthenticate, onCancel }) {
  const [key, setKey] = useState("");
  const [visible, setVisible] = useState(false);
  const [checking, setChecking] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setChecking(true);
    try {
      await onAuthenticate(key);
    } finally {
      setChecking(false);
    }
  }

  return (
    <div role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onCancel(); }} style={{ position:"fixed",inset:0,zIndex:1000,background:"rgba(13,28,43,0.46)",display:"flex",alignItems:"center",justifyContent:"center",padding:20 }}>
      <form onSubmit={submit} role="dialog" aria-modal="true" aria-labelledby="admin-login-title" style={{ width:"100%",maxWidth:390,background:T.surface,border:`1px solid ${T.border}`,borderRadius:14,padding:24,boxShadow:"0 24px 70px rgba(10,25,40,0.24)" }}>
        <h2 id="admin-login-title" style={{ margin:"0 0 6px",fontSize:18,fontWeight:800 }}>Admin access</h2>
        <p style={{ margin:"0 0 18px",fontSize:13,color:T.sub }}>Enter the admin key to continue.</p>
        <label htmlFor="admin-access-key" style={{ display:"block",fontSize:12,fontWeight:700,marginBottom:6 }}>Admin key</label>
        <div style={{ display:"flex",gap:8,marginBottom:18 }}>
          <input id="admin-access-key" autoFocus autoComplete="current-password" type={visible ? "text" : "password"} value={key} onChange={event => setKey(event.target.value)} style={{ ...inp,flex:1,minWidth:0 }} />
          <button type="button" onClick={() => setVisible(value => !value)} style={{ ...ghostBtn,padding:"8px 12px" }} aria-label={visible ? "Hide admin key" : "Show admin key"}>
            {visible ? "Hide" : "Show"}
          </button>
        </div>
        <div style={{ display:"flex",justifyContent:"flex-end",gap:8 }}>
          <button type="button" onClick={onCancel} style={ghostBtn}>Cancel</button>
          <button type="submit" disabled={!key || checking} style={{ ...goldBtn,opacity:!key || checking ? 0.6 : 1 }}>
            {checking ? "Checking..." : "Unlock Admin"}
          </button>
        </div>
      </form>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// HOME SCREEN
// ─────────────────────────────────────────────────────────────────────────────
function HomeScreen({ 
  state, 
  voterRegistered, 
  voterName, 
  qrCheckError,
  setQrCheckError,
  scannerActive, 
  setScannerActive, 
  onQRScan, 
  onJoinSession,
  onAdminMode,
  showToast,
  scanError,
  setScanError,
  isReloading,
  guestMode,
  setGuestMode,
  showCamera,
  setShowCamera,
  onGuestRegister,
  guestLoading
}) {
  const openSessions = (state.sessions || []).filter(s => s.status === "open");
  const closedSessions = (state.sessions || []).filter(s => s.status === "closed");
  const [manualCode, setManualCode] = useState("");
  const [lastScanned, setLastScanned] = useState(null);
  const [isProcessing, setIsProcessing] = useState(false);

  const handleScan = async (code) => {
    if (isProcessing) return;
    setIsProcessing(true);
    setLastScanned(code);
    await onQRScan(code);
    setIsProcessing(false);
  };

  const handleManualTest = async () => {
    if (isProcessing) return;
    if (!manualCode.trim()) return;
    setIsProcessing(true);
    setLastScanned(manualCode.trim());
    await onQRScan(manualCode.trim());
    setIsProcessing(false);
  };

  const handleReset = () => {
    setScanError(null);
    setScannerActive(true);
    if (setQrCheckError) setQrCheckError(null);
  };

  const toggleGuestMode = () => {
    if (!guestMode) {
      setGuestMode(true);
      setShowCamera(true);
      setScannerActive(false);
    } else {
      setGuestMode(false);
      setShowCamera(false);
      setScannerActive(true);
    }
  };

  if (showCamera) {
    return (
      <GuestCamera 
        onBack={() => { setShowCamera(false); setGuestMode(false); setScannerActive(true); }}
        onRegister={onGuestRegister}
        loading={guestLoading}
      />
    );
  }

  return (
    <div style={{ maxWidth:760, margin:"18px auto 0", padding:"16px 16px 28px", width:"100%" }}>
      <div style={{ background:'linear-gradient(180deg, rgba(255,255,255,0.98), rgba(246,250,255,0.98))', border:`1px solid ${T.border}`, borderRadius:22, padding:22, marginBottom:20, boxShadow:'0 18px 38px rgba(12, 31, 52, 0.05)' }}>
        <div style={{ display:"flex", alignItems:"center", gap:12, marginBottom:14 }}>
          <div style={{ width:42,height:42,borderRadius:12,background:T.goldDim,border:`1px solid ${T.border}`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:22 }}> {guestMode ? "📸" : "📷"} </div>
          <div>
            <h2 style={{ fontSize:18, fontWeight:800, margin:0 }}>{guestMode ? "Guest Voting" : "Scan Your QR Code"}</h2>
            <div style={{ color:T.sub, fontSize:13, marginTop:3 }}>
              {guestMode ? "Take a photo to identify yourself" : "Hold your student QR code in front of the camera"}
            </div>
          </div>
        </div>

        <div role="note" style={{ display:"flex",alignItems:"center",justifyContent:"space-between",gap:14,flexWrap:"wrap",padding:"14px 16px",marginBottom:18,background:"linear-gradient(105deg, #fff8e7, #fffdf5)",border:"1px solid #ead18a",borderLeft:`4px solid ${T.accent}`,borderRadius:10 }}>
          <div style={{ flex:1,minWidth:220,textAlign:"left" }}>
            <div style={{ fontSize:13,fontWeight:800,color:T.text }}>QR code not being detected?</div>
            <div style={{ fontSize:12,color:T.sub,marginTop:3,lineHeight:1.45 }}>Use photo registration to continue through the guest-voting route without scanning a code.</div>
            <div style={{ fontSize:10,color:T.muted,marginTop:3 }}>Photo registration does not verify an existing student QR identity.</div>
          </div>
          <button onClick={toggleGuestMode} style={{ ...goldBtn,padding:"8px 14px",fontSize:12,whiteSpace:"nowrap" }}>
            📸 Use photo route
          </button>
        </div>

        {voterRegistered ? (
          <div style={{ padding:"16px 20px", background:T.greenDim, border:`1px solid ${T.green}`, borderRadius:8, textAlign:"center" }}>
            <span style={{ fontSize:20 }}>✓</span>
            <div style={{ fontWeight:700, color:T.green, fontSize:16, marginTop:4 }}>Voter identified: {voterName}</div>
            <div style={{ color:T.sub, fontSize:13, marginTop:4 }}>
              {openSessions.length > 0 
                ? `Entering session: ${openSessions[0].title}` 
                : "Waiting for an open session..."}
            </div>
          </div>
        ) : (
          <>
            {scanError && (
              <div style={{ marginBottom:16, padding:"12px 16px", background: isReloading ? T.goldDim : T.crimsonDim, border:`2px solid ${isReloading ? T.gold : T.crimson}`, borderRadius:8, textAlign:"center" }}>
                <div style={{ color: isReloading ? T.gold : T.crimson, fontWeight:700, fontSize:16 }}>
                  {isReloading ? "🔄 " : "⚠️ "}{scanError}
                </div>
                {!isReloading && (
                  <button 
                    onClick={handleReset}
                    style={{ marginTop:8, ...goldBtn, padding:"6px 20px", fontSize:13 }}
                  >
                    🔄 Scan Again
                  </button>
                )}
                {isReloading && (
                  <div style={{ marginTop:8, fontSize:13, color:T.muted }}>Page will reload automatically...</div>
                )}
              </div>
            )}
            {!scanError && !guestMode && (
              <div style={{ width: '100%', maxWidth: '100%', margin: '0 auto' }}>
                <QRScanner 
                  onScanSuccess={handleScan} 
                  isActive={scannerActive}
                  onError={(err) => console.error("Scanner error", err)}
                />
              </div>
            )}
            {qrCheckError && !scanError && (
              <div style={{ marginTop:12, color:T.crimson, fontSize:13, textAlign:"center", padding:"8px 12px", background:T.crimsonDim, borderRadius:6 }}>
                ⚠️ {qrCheckError}
              </div>
            )}
            <div style={{ marginTop:16, padding:"12px 16px", background:T.surface, border:`1px solid ${T.border}`, borderRadius:8 }}>
              <div style={{ fontSize:12, fontWeight:700, color:T.muted, marginBottom:4 }}>🔍 DEBUG</div>
              <div style={{ fontSize:13, display:"flex", alignItems:"center", gap:8, flexWrap:"wrap" }}>
                <span style={{ color:T.sub }}>Last scanned:</span>
                <code style={{ background:T.background, padding:"2px 8px", borderRadius:4, fontSize:12, color:T.text }}>
                  {lastScanned || "(none)"}
                </code>
              </div>
              <div style={{ display:"flex", gap:8, marginTop:8 }}>
                <input 
                  value={manualCode} 
                  onChange={e => setManualCode(e.target.value)} 
                  placeholder="Enter QR code manually"
                  style={{...inp, flex:1, fontSize:12, padding:"6px 12px"}}
                  onKeyDown={e => e.key === "Enter" && handleManualTest()}
                  disabled={isProcessing || !!scanError || guestMode}
                />
                <button onClick={handleManualTest} style={{...ghostBtn, padding:"6px 14px", fontSize:12}} disabled={isProcessing || !!scanError || guestMode}>
                  {isProcessing ? "Processing…" : "Test QR"}
                </button>
              </div>
              <div style={{ fontSize:11, color:T.muted, marginTop:6 }}>
                Use this if the camera isn't scanning — enter the student ID from your CSV (e.g. 11555)
              </div>
            </div>

            <div style={{ marginTop:12, display:"flex", justifyContent:"center", gap:12 }}>
              {!guestMode && (
                <button 
                  onClick={() => setScannerActive(!scannerActive)} 
                  style={{
                    background: scannerActive ? T.gold : T.surface,
                    border: `1px solid ${scannerActive ? T.gold : T.border}`,
                    color: scannerActive ? '#000' : T.muted,
                    padding: "8px 20px",
                    borderRadius: 8,
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                  disabled={!!scanError}
                >
                  {scannerActive ? "⏹ Stop Camera" : "▶ Start Camera"}
                </button>
              )}
              <button 
                onClick={onAdminMode} 
                style={{
                  background: T.surface,
                  border: `1px solid ${T.border}`,
                  color: T.muted,
                  padding: "8px 20px",
                  borderRadius: 8,
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                🔑 Admin Panel
              </button>
            </div>
          </>
        )}
      </div>

      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:14, paddingTop:8 }}>
        <h2 style={{ fontSize:13, letterSpacing:2, color:T.muted, fontFamily:T.font, margin:0 }}>OPEN SESSIONS</h2>
        <span style={{ fontSize:12, color:T.muted }}>{openSessions.length} active</span>
      </div>
      {openSessions.length === 0 && (
        <div style={{ textAlign:"center", padding:"48px 0", color:T.muted, fontSize:14 }}>
          No sessions are currently open.<br/>
          <span style={{ fontSize:12, opacity:.6 }}>An admin will open a session when voting begins.</span>
        </div>
      )}
      <div style={{ display:"grid", gap:16, marginBottom:40 }}>
        {openSessions.map(s => (
          <SessionCard 
            key={s.id} 
            session={s} 
            onJoin={() => onJoinSession(s.id)} 
            voterRegistered={voterRegistered}
            disabled={!voterRegistered}
          />
        ))}
      </div>

      {closedSessions.length > 0 && (
        <>
          <h2 style={{ fontSize:13, letterSpacing:2, color:T.muted, fontFamily:T.font, marginBottom:14 }}>CLOSED SESSIONS</h2>
          <div style={{ display:"grid", gap:12 }}>
            {closedSessions.map(s => (
              <SessionCard key={s.id} session={s} onJoin={() => onJoinSession(s.id)} voterRegistered={voterRegistered} closed disabled={!voterRegistered} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function SessionCard({ session, onJoin, voterRegistered, closed, disabled }) {
  const total = session.totalVotes || 0;
  const cap = session.voteCap;
  const pct = cap ? Math.min(100, Math.round(total / cap * 100)) : null;
  const canJoin = voterRegistered && !disabled;

  return (
    <div style={{ background:'linear-gradient(180deg, #ffffff, #f7fbff)',border:`1px solid ${closed?T.border:T.gold}`,borderRadius:18,padding:22,display:"flex",alignItems:"center",gap:20, opacity: disabled ? 0.6 : 1, boxShadow:'0 12px 28px rgba(18, 32, 51, 0.05)', transition:'all .2s ease' }}>
      {!closed && (
        <div style={{ width:52,height:52,borderRadius:"50%",background:T.goldDim,border:`2px solid ${T.gold}`,
          display:"flex",alignItems:"center",justifyContent:"center",animation:"ringPulse 2s ease-in-out infinite",flexShrink:0 }}>
          <span style={{ fontSize:22 }}>🗳</span>
        </div>
      )}
      <div style={{ flex:1 }}>
        <div style={{ display:"flex",alignItems:"center",gap:10,marginBottom:4 }}>
          <span style={{ fontWeight:800,fontSize:16 }}>{session.title}</span>
          {closed ? <Badge label="CLOSED" color={T.muted} dim={T.surface}/> : <Badge label="LIVE" color={T.green} dim={T.greenDim}/>}
        </div>
        {session.description && <div style={{ color:T.sub,fontSize:13,marginBottom:6 }}>{session.description}</div>}
        <div style={{ display:"flex",gap:16,fontSize:12,color:T.muted }}>
          <span>{session.positions.length} position{session.positions.length!==1?"s":""}</span>
          <span>{total} vote{total!==1?"s":""} cast</span>
          {cap && <span style={{ color:pct>=100?T.crimson:T.gold }}>Cap: {total}/{cap}</span>}
        </div>
        {cap && <div style={{ marginTop:8,background:T.border,borderRadius:4,height:4,overflow:"hidden",maxWidth:260 }}>
          <div style={{ width:`${pct}%`,height:"100%",background:pct>=100?T.crimson:T.gold,transition:"width .5s" }}/>
        </div>}
      </div>
      <button 
        onClick={canJoin ? onJoin : undefined} 
        style={{ 
          background: closed ? T.surface : (canJoin ? 'linear-gradient(180deg, #0f5d94, #0d4d7c)' : T.surface),
          border: `1px solid ${closed ? T.border : (canJoin ? T.gold : T.border)}`,
          color: closed ? T.sub : (canJoin ? "#fff" : T.muted),
          padding:"10px 22px",
          borderRadius:10,
          fontSize:13,
          fontWeight:700,
          cursor: canJoin ? "pointer" : "default",
          opacity: canJoin ? 1 : 0.5,
          boxShadow: canJoin ? '0 10px 18px rgba(13,77,124,0.16)' : 'none'
        }}>
        {closed ? "View Results" : (canJoin ? "Enter Session" : (voterRegistered ? "Scan to vote" : "Scan QR first"))}
      </button>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// SESSION VOTE SCREEN
// ─────────────────────────────────────────────────────────────────────────────
function SessionVoteScreen({ state, sessionId, voterId, voterRegistered, castVotesBatch, onBack, onVoteComplete, showToast }) {
  const session = (state.sessions || []).find(s => s.id === sessionId);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [selections, setSelections] = useState({});
  const [timer, setTimer] = useState(210);
  const [submitted, setSubmitted] = useState(false);
  const selectionsRef = useRef({});
  const timerRef = useRef(null);
  const isVotingComplete = useRef(false);
  const hasAutoConfirmed = useRef(false);

  if (!session) return (
    <div style={{ maxWidth:700, margin:"60px auto", textAlign:"center", color:T.sub }}>
      Session not found. <button onClick={onBack} style={linkBtn}>Go back</button>
    </div>
  );

  const positions = useMemo(
    () => shuffleForVoter(session.positions || [], `${voterId}:${session.id}:position-order:v1`),
    [session.positions, session.id, voterId]
  );
  const totalPositions = positions.length;

  useEffect(() => {
    setCurrentIndex(0);
    setSelections({});
    selectionsRef.current = {};
    setTimer(210);
    setSubmitted(false);
    isVotingComplete.current = false;
    hasAutoConfirmed.current = false;
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = setInterval(() => {
      setTimer(prev => {
        if (prev <= 1) {
          clearInterval(timerRef.current);
          if (!isVotingComplete.current) {
            handleAutoSubmit();
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timerRef.current);
  }, [sessionId]);

  const currentPosition = positions[currentIndex] || null;
  const totalSelected = Object.keys(selections).length;
  const ballotSlipId = `${(voterId || "guest").slice(-6)}-${session.id.slice(0, 4)}-${currentPosition?.id?.slice(0, 4) || "pos"}`.toUpperCase();

  // Randomize candidate order per ballot slip: same voter sees the same order
  // for a given session/position, but different voters get a different ordering.
  const candidates = useMemo(
    () => currentPosition ? shuffleForVoter(currentPosition.candidates, `${voterId}:${session.id}:${currentPosition.id}:candidate-order:v1`) : [],
    [currentPosition, session.id, voterId]
  );

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (submitted) return;
      if (e.key >= '1' && e.key <= '9') {
        const num = parseInt(e.key, 10);
        if (num <= candidates.length && num >= 1) {
          const candidate = candidates[num - 1];
          if (candidate && currentPosition) {
            handleSelect(currentPosition.id, candidate.id);
          }
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [currentPosition, candidates, submitted]);

  const handleSelect = (posId, candidateId) => {
    if (submitted) return;
    const pos = positions.find(p => p.id === posId);
    if (pos && pos.votes?.[voterId]) return;

    const newSelections = { ...selectionsRef.current, [posId]: candidateId };
    selectionsRef.current = newSelections;
    setSelections(newSelections);
    const newTotal = Object.keys(newSelections).length;

    if (currentIndex === totalPositions - 1 || newTotal === totalPositions) {
      if (!hasAutoConfirmed.current) {
        hasAutoConfirmed.current = true;
        setTimeout(async () => {
          const entries = Object.entries(selectionsRef.current);
          if (entries.length === 0 || isVotingComplete.current) return;

          isVotingComplete.current = true;
          clearInterval(timerRef.current);
          setSubmitted(true);

          const votes = entries.map(([selectedPositionId, selectedCandidateId]) => ({
            sessionId: session.id,
            positionId: selectedPositionId,
            candidateId: selectedCandidateId,
            voterId
          }));

          try {
            await castVotesBatch(votes);
            showToast(`✅ Successfully voted in ${entries.length} position${entries.length > 1 ? 's' : ''}!`, "success");
            onVoteComplete();
          } catch (e) {
            showToast("Error casting votes: " + e.message, "error");
            setSubmitted(false);
            isVotingComplete.current = false;
            hasAutoConfirmed.current = false;
          }
        }, 500);
      }
    } else {
      setTimeout(() => setCurrentIndex(index => Math.min(index + 1, totalPositions - 1)), 300);
    }
  };

  const handleAutoSubmit = async () => {
    if (isVotingComplete.current) return;
    isVotingComplete.current = true;
    clearInterval(timerRef.current);
    setSubmitted(true);
    
    const entries = Object.entries(selectionsRef.current);
    if (entries.length === 0) {
      showToast("No votes were cast. Time ran out.", "error");
      onVoteComplete();
      return;
    }
    
    const votes = entries.map(([posId, candId]) => ({
      sessionId: session.id,
      positionId: posId,
      candidateId: candId,
      voterId: voterId
    }));
    
    try {
      await castVotesBatch(votes);
      showToast(`✅ Time's up! ${entries.length} vote${entries.length > 1 ? 's' : ''} recorded.`, "success");
      onVoteComplete();
    } catch (e) {
      showToast("Error submitting votes. Please try again.", "error");
      isVotingComplete.current = false;
      setSubmitted(false);
      hasAutoConfirmed.current = false;
    }
  };

  const minutes = Math.floor(timer / 60);
  const seconds = timer % 60;
  const timeoutWarningActive = timer <= 30;
  const timeoutCritical = timer <= 10;
  const timerColor = timeoutWarningActive ? T.crimson : T.gold;

  if (session.status === "closed") {
    return (
      <div style={{ padding: "32px 40px", width: "100%" }}>
        <button onClick={onBack} style={linkBtn}>← Back to Scanner</button>
        <div style={{ textAlign:"center", padding:"40px 0" }}>
          <h2 style={{ fontSize:24, fontWeight:800 }}>Session Closed</h2>
          <div style={{ color:T.sub, fontSize:14 }}>Results are available in the admin panel.</div>
        </div>
      </div>
    );
  }

  if (submitted) {
    return (
      <div style={{ padding: "32px 40px", width: "100%", textAlign:"center" }}>
        <Spinner/>
        <div style={{ marginTop:20, color:T.sub }}>Submitting your votes...</div>
      </div>
    );
  }

  if (!currentPosition) {
    return (
      <div style={{ padding: "32px 40px", width: "100%", textAlign:"center" }}>
        <div style={{ color:T.muted }}>No positions in this session.</div>
        <button onClick={onBack} style={linkBtn}>← Back to Scanner</button>
      </div>
    );
  }

  const selectedId = selections[currentPosition.id];
  const canVote = voterRegistered && session.status === "open" && !submitted;

  return (
    <div style={{ padding: "20px 30px", width: "100%", maxWidth: 1100, margin: "0 auto", position:"relative" }}>
      {timeoutWarningActive && (
        <div role="status" aria-live="polite" style={{ display:"flex",alignItems:"center",gap:12,background:timeoutCritical?T.crimsonDim:"#fff8e7",border:`1px solid ${timeoutCritical?T.crimson:T.accent}`,borderLeft:`4px solid ${timeoutCritical?T.crimson:T.accent}`,borderRadius:10,padding:"12px 16px",marginBottom:16,animation:timeoutCritical?"timerWarningPulse 1.2s ease-in-out infinite":"ballotEntrance .35s ease both" }}>
          <span aria-hidden="true" style={{ fontSize:20 }}>⏳</span>
          <div>
            <div style={{ fontSize:13,fontWeight:800,color:timeoutCritical?T.crimson:T.text }}>{timeoutCritical?"Time is almost up":"30 seconds remaining"}</div>
            <div style={{ fontSize:12,color:T.sub,marginTop:2 }}>Your selected choices will be submitted automatically when time runs out.</div>
          </div>
        </div>
      )}
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", gap:18, marginBottom:20 }}>
        <div style={{ flex:1,minWidth:0 }}>
          <div style={{ display:"flex",justifyContent:"space-between",alignItems:"baseline",gap:12,marginBottom:8 }}>
            <div>
              <div style={{ fontSize:10,fontWeight:800,color:T.muted,letterSpacing:1.2,textTransform:"uppercase" }}>Position {currentIndex+1} of {totalPositions}</div>
              <div style={{ fontSize:18,fontWeight:800,color:T.text,marginTop:2 }}>{currentPosition.title}</div>
            </div>
            <span style={{ fontSize:11,color:T.sub,whiteSpace:"nowrap" }}>{totalSelected} of {totalPositions} selected</span>
          </div>
          <div role="progressbar" aria-label="Positions selected" aria-valuemin={0} aria-valuemax={totalPositions} aria-valuenow={totalSelected} style={{ display:"flex",gap:4,width:"100%" }}>
            {positions.map((position,index) => {
              const selected = Boolean(selections[position.id]);
              const active = index === currentIndex;
              return <span key={position.id} aria-hidden="true" title={`${position.title}${selected ? " selected" : active ? " current" : " not selected"}`} style={{ flex:1,minWidth:3,height:6,borderRadius:4,background:selected?T.green:active?T.gold:T.border,transition:"background .2s ease" }}/>;
            })}
          </div>
        </div>
        <div style={{ display:"flex", alignItems:"center", gap:8 }}>
          <span role="timer" aria-label={`${minutes} minutes and ${seconds} seconds remaining`} style={{ fontSize:18, fontWeight:700, color:timerColor,animation:timeoutCritical?"timerTextPulse .9s ease-in-out infinite":"none" }}>
            ⏱ {String(minutes).padStart(2,'0')}:{String(seconds).padStart(2,'0')}
          </span>
          <ProgressRing pct={(totalSelected / totalPositions) * 100} size={36} stroke={4} color={T.green} />
        </div>
      </div>

      <div style={{ marginBottom:20 }}>
        <div style={{ display:"inline-flex", alignItems:"center", gap:8, padding:"7px 12px", background:'linear-gradient(180deg, #edf6ff, #ebf3ff)', border:`1px solid ${T.gold}`, borderRadius:999, color:T.gold, fontSize:11, fontWeight:800, letterSpacing:1, textTransform:"uppercase", marginBottom:10 }}>
          <span>🎯</span>
          <span>Randomized ballot slip • {ballotSlipId}</span>
        </div>
        {currentPosition.description && <div style={{ color:T.sub, fontSize:15 }}>{currentPosition.description}</div>}
        <div style={{ marginTop:8, color:T.green, fontSize:13, fontWeight:700 }}>Position and candidate order are randomized for this voter.</div>
        {selectedId && <div style={{ marginTop:8, color:T.green, fontSize:14, fontWeight:600 }}>✓ Selected</div>}
      </div>

      <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fit, minmax(220px, 1fr))", gap:18, alignItems:"stretch" }}>
        {candidates.map((candidate, idx) => {
          const isSelected = selectedId === candidate.id;
          return (
            <button
              key={candidate.id}
              onClick={() => {
                if (canVote && !isSelected) {
                  handleSelect(currentPosition.id, candidate.id);
                }
              }}
              disabled={!canVote || isSelected || submitted}
              style={{
                background: isSelected ? 'linear-gradient(180deg, #edf6ff, #e8f1ff)' : T.surface,
                border: `2px solid ${isSelected ? T.gold : T.border}`,
                borderRadius: 24,
                padding: 0,
                cursor: (canVote && !isSelected) ? "pointer" : "default",
                textAlign: "left",
                position: "relative",
                overflow: "hidden",
                minHeight: 430,
                boxShadow: isSelected ? "0 16px 36px rgba(18, 32, 51, 0.08)" : "0 10px 28px rgba(18, 32, 51, 0.05)",
                opacity: (!canVote || submitted) ? .65 : 1,
                transform: isSelected ? 'scale(1.01)' : 'scale(1)',
                transition: "transform .15s ease, border-color .15s ease, box-shadow .15s ease",
                animation: isSelected ? "candidateSelected .42s ease both" : "ballotEntrance .48s cubic-bezier(.2,.75,.25,1) both",
                animationDelay: isSelected ? "0ms" : `${Math.min(idx, 8) * 65}ms`,
              }}
            >
              <div style={{
                position: "absolute",
                inset: 0,
                background: candidate.photo
                  ? `linear-gradient(180deg, rgba(9,18,34,0.10), rgba(9,18,34,0.72)), url(${candidate.photo}) center/cover no-repeat`
                  : `linear-gradient(180deg, rgba(20,48,77,0.18), rgba(9,18,34,0.72)), linear-gradient(135deg, ${T.goldDim}, ${T.border})`,
              }} />

              <div style={{ position:"absolute", top:14, left:14, width:30, height:30, borderRadius:"50%",
                background:"rgba(255,255,255,0.18)", border:`1px solid rgba(255,255,255,0.45)`,
                display:"flex", alignItems:"center", justifyContent:"center", fontSize:14, fontWeight:800, color:"#fff", backdropFilter:"blur(8px)" }}>
                {idx+1}
              </div>

              {isSelected && (
                <div style={{ position:"absolute", top:14, right:14, width:32, height:32, borderRadius:"50%",
                  background:T.gold, display:"flex", alignItems:"center", justifyContent:"center",
                  fontSize:16, color:"#fff", fontWeight:800, boxShadow:"0 8px 18px rgba(13,76,125,0.35)" }}>✓</div>
              )}

              <div style={{ position:"absolute", left:18, right:18, bottom:18, color:"#fff" }}>
                <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", gap:10, marginBottom:8 }}>
                  <div style={{ fontWeight:800, fontSize:24, lineHeight:1.15, letterSpacing:"-0.5px" }}>{candidate.name}</div>
                  <span style={{ background:"rgba(255,255,255,0.18)", border:`1px solid rgba(255,255,255,0.25)`, borderRadius:999, padding:"6px 10px", fontSize:11, fontWeight:700, letterSpacing:1.2 }}>{idx+1}</span>
                </div>
                <div style={{ fontSize:14, fontWeight:700, color:"#eaf3ff", marginBottom:8 }}>{candidate.post}</div>
                {candidate.bio && (
                  <div style={{ fontSize:13, color:"rgba(255,255,255,0.9)", lineHeight:1.5, maxHeight:72, overflow:"hidden" }}>
                    {candidate.bio}
                  </div>
                )}
                <div style={{ marginTop:12, fontSize:12, fontWeight:700, letterSpacing:1.2, color:"rgba(255,255,255,0.8)", textTransform:"uppercase" }}>
                  Press {idx+1} to select
                </div>
              </div>
            </button>
          );
        })}
      </div>
      {candidates.length === 0 && (
        <div style={{ textAlign:"center", padding:40, color:T.muted }}>No candidates for this position.</div>
      )}

      <div style={{ display:"flex", justifyContent:"space-between", marginTop:30 }}>
        <button 
          onClick={() => { if (currentIndex > 0) setCurrentIndex(currentIndex-1); }}
          disabled={currentIndex === 0}
          style={{...ghostBtn, opacity: currentIndex === 0 ? 0.4 : 1}}
        >
          ← Previous
        </button>
        <button 
          onClick={() => {
            if (currentIndex < totalPositions-1) {
              setCurrentIndex(currentIndex+1);
            } else {
              if (totalSelected < totalPositions) {
                showToast("Please select a candidate for each position.", "error");
              }
            }
          }}
          style={goldBtn}
        >
          {currentIndex < totalPositions-1 ? "Next →" : "Review Votes"}
        </button>
      </div>

      <div style={{ marginTop:20, fontSize:13, color:T.muted, textAlign:"center" }}>
        Press <kbd style={{ background:T.surface, padding:"2px 10px", border:`1px solid ${T.border}`, borderRadius:4, fontWeight:700 }}>1</kbd>–<kbd style={{ background:T.surface, padding:"2px 10px", border:`1px solid ${T.border}`, borderRadius:4, fontWeight:700 }}>9</kbd> to select • Auto‑confirms after last selection
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// ADMIN PANEL
// ─────────────────────────────────────────────────────────────────────────────
const RESULTS_EXPORT_FORMAT = "wantasco-election-results";
const RESULTS_IMPORTS_SETTING = "external_results_v1";
const RESULTS_STATION_SETTING = "results_station_id";

function normalizeResultsLabel(value) {
  return String(value || "").trim().replace(/\s+/g, " ").toLowerCase();
}

function getResultsSessionFingerprint(session) {
  const positions = (session.positions || []).map(position => ({
    title: normalizeResultsLabel(position.title),
    candidates: (position.candidates || []).map(candidate => normalizeResultsLabel(candidate.name)).sort()
  })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

  return JSON.stringify({ title: normalizeResultsLabel(session.title), positions });
}

function parseResultsExport(data) {
  if (data?.format !== RESULTS_EXPORT_FORMAT || data?.version !== 1) {
    throw new Error("Unsupported results file. Export a results JSON file from this system.");
  }
  if (!data.session?.title || !data.session?.fingerprint || !data.source?.stationId || !Array.isArray(data.positions)) {
    throw new Error("The results file is missing session, source, or position data.");
  }

  const positions = data.positions.map(position => {
    if (!position?.title || !Array.isArray(position.candidates)) {
      throw new Error("A position in the results file is invalid.");
    }
    return {
      title: position.title,
      candidates: position.candidates.map(candidate => {
        if (!candidate?.name || !Number.isSafeInteger(candidate.votes) || candidate.votes < 0) {
          throw new Error("A candidate tally in the results file is invalid.");
        }
        return { name: candidate.name, votes: candidate.votes };
      })
    };
  });

  const fingerprint = getResultsSessionFingerprint({ title: data.session.title, positions });
  if (fingerprint !== data.session.fingerprint) {
    throw new Error("The results file's session structure does not match its verification data.");
  }

  return {
    sourceId: `${data.source.stationId}:${fingerprint}`,
    stationId: data.source.stationId,
    exportedAt: data.exportedAt || null,
    sessionTitle: data.session.title,
    fingerprint,
    positions
  };
}

function AdminScreen({ state, showToast, onBack, loadState }) {
  const [tab, setTab] = useState("sessions");
  
  const exportCSV = async () => {
    try {
      const csv = await db.exportResultsCSV();
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = `election_results_${new Date().toISOString().slice(0,10)}.csv`;
      link.click();
      URL.revokeObjectURL(link.href);
      showToast("CSV exported successfully!", "success");
    } catch (e) {
      showToast("Export failed: " + e.message, "error");
    }
  };

  return (
    <div style={{ maxWidth:1060,margin:"0 auto",padding:"32px 20px" }}>
      <div style={{ display:"flex",alignItems:"center",gap:16,marginBottom:28 }}>
        <button onClick={onBack} style={linkBtn}>← Exit Admin</button>
        <h1 style={{ fontSize:20,fontWeight:800,margin:0,color:T.gold }}>Admin Panel</h1>
        <Badge label="OFFLINE MODE" color={T.gold} dim={T.goldDim}/>
        <button onClick={exportCSV} style={{...goldBtn, padding:"6px 16px", fontSize:12, marginLeft:"auto"}}>📊 Export CSV</button>
      </div>
      <div style={{ display:"flex",gap:8,marginBottom:28,flexWrap:"wrap" }}>
        {["sessions","voters","analytics","results","intake","settings"].map(t => (
          <button key={t} onClick={() => setTab(t)} style={{
            background:tab===t?T.goldDim:T.surface,
            border:`1px solid ${tab===t?T.gold:T.border}`,
            color:tab===t?T.gold:T.sub,
            padding:"7px 18px",
            borderRadius:8,
            fontSize:12,
            fontWeight:700,
            cursor:"pointer",
            letterSpacing:.8,
            textTransform:"uppercase"
          }}>{t === "intake" ? "Results Intake" : t}</button>
        ))}
      </div>
      {tab==="sessions"   && <AdminSessions   state={state} showToast={showToast} loadState={loadState}/>}
      {tab==="voters"     && <AdminVoters     state={state} showToast={showToast} loadState={loadState}/>}
      {tab==="analytics"  && <AdminAnalytics  state={state} showToast={showToast}/>}
      {tab==="results"    && <AdminResults    state={state} showToast={showToast}/>}
      {tab==="intake"     && <AdminResultsIntake state={state} showToast={showToast}/>}
      {tab==="settings"   && <AdminSettings   state={state} showToast={showToast} loadState={loadState}/>}
    </div>
  );
}

// ─── ADMIN SESSIONS ──────────────────────────────────────────────────────────
function AdminSessions({ state, showToast, loadState }) {
  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [showArchived, setShowArchived] = useState(false);
  const [duplicatingId, setDuplicatingId] = useState(null);
  const [dupTitle, setDupTitle] = useState("");

  const filteredSessions = (state.sessions || []).filter(s => showArchived ? s.status === 'archived' : s.status !== 'archived');

  async function createSession(title, description, voteCap) {
    try {
      await db.createSession({ title, description, voteCap });
      showToast(`Session "${title}" created`, "success");
      setCreating(false);
      loadState();
    } catch (e) { showToast(e.message, "error"); }
  }

  async function changeStatus(id, status) {
    try {
      await db.updateSessionStatus(id, status);
      showToast(`Session ${status}`, status==="closed"?"error":"success");
      loadState();
    } catch (e) { showToast(e.message, "error"); }
  }

  async function deleteSession(id) {
    try { await db.deleteSession(id); showToast("Session deleted","error"); loadState(); }
    catch (e) { showToast(e.message,"error"); }
  }

  async function duplicateSession(id, title) {
    try {
      await db.duplicateSession(id, title);
      showToast(`Session duplicated successfully!`, "success");
      setDuplicatingId(null);
      setDupTitle("");
      loadState();
    } catch (e) { showToast(e.message, "error"); }
  }

  return (
    <div>
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:20 }}>
        <div>
          <h2 style={{ fontSize:15,fontWeight:700,margin:0,display:"inline-block",marginRight:16 }}>
            {showArchived ? "Archived Sessions" : "Active Sessions"} ({filteredSessions.length})
          </h2>
          <button onClick={() => setShowArchived(!showArchived)} style={{...ghostBtn, padding:"4px 14px", fontSize:11}}>
            {showArchived ? "← Show Active" : "🗂️ Show Archived"}
          </button>
        </div>
        {!showArchived && <button onClick={() => setCreating(true)} style={goldBtn}>+ New Session</button>}
      </div>

      {creating && <NewSessionForm onSubmit={createSession} onCancel={() => setCreating(false)}/>}

      {filteredSessions.map(session =>
        editingId === session.id
          ? <SessionEditor key={session.id} session={session} showToast={showToast} onDone={() => setEditingId(null)} loadState={loadState}/>
          : (
            <div key={session.id}>
              <SessionAdminCard 
                session={session}
                onOpen={() => changeStatus(session.id, "open")}
                onClose={() => changeStatus(session.id, "closed")}
                onArchive={() => changeStatus(session.id, "archived")}
                onUnarchive={() => changeStatus(session.id, "closed")}
                onEdit={() => setEditingId(session.id)}
                onDelete={() => deleteSession(session.id)}
                onDuplicate={() => { setDuplicatingId(session.id); setDupTitle(`${session.title} (Copy)`); }}
              />
              {duplicatingId === session.id && (
                <div style={{ background:T.card, border:`1px solid ${T.gold}`, borderRadius:10, padding:16, marginBottom:12 }}>
                  <div style={{ fontSize:13, fontWeight:700, marginBottom:8 }}>Duplicate Session</div>
                  <div style={{ display:"flex", gap:10 }}>
                    <input 
                      value={dupTitle} 
                      onChange={e => setDupTitle(e.target.value)} 
                      placeholder="New session name"
                      style={{...inp, flex:1, fontSize:13, padding:"6px 12px"}}
                    />
                    <button onClick={() => duplicateSession(session.id, dupTitle)} style={{...goldBtn, padding:"6px 16px", fontSize:12}}>Duplicate</button>
                    <button onClick={() => { setDuplicatingId(null); setDupTitle(""); }} style={{...ghostBtn, padding:"6px 16px", fontSize:12}}>Cancel</button>
                  </div>
                </div>
              )}
            </div>
          )
      )}
      {filteredSessions.length === 0 && !creating && (
        <div style={{ textAlign:"center", padding:48, color:T.muted }}>
          {showArchived ? "No archived sessions." : "No active sessions. Create one to begin."}
        </div>
      )}
    </div>
  );
}

function NewSessionForm({ onSubmit, onCancel }) {
  const [title,setTitle]=useState(""); const [desc,setDesc]=useState(""); const [cap,setCap]=useState("");
  return (
    <div style={{ background:T.card,border:`1px solid ${T.gold}`,borderRadius:14,padding:24,marginBottom:20 }}>
      <h3 style={{ margin:"0 0 16px",fontSize:14,fontWeight:700,color:T.gold }}>NEW SESSION</h3>
      <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr",gap:12,marginBottom:12 }}>
        <input value={title} onChange={e=>setTitle(e.target.value)} placeholder="Session title*" style={inp}/>
        <input value={cap} onChange={e=>setCap(e.target.value)} type="number" min="1" placeholder="Vote cap (optional)" style={inp}/>
      </div>
      <textarea value={desc} onChange={e=>setDesc(e.target.value)} placeholder="Description (optional)…" rows={2}
        style={{...inp,width:"100%",resize:"vertical",marginBottom:14,boxSizing:"border-box"}}/>
      <div style={{ display:"flex",gap:10 }}>
        <button onClick={() => onSubmit(title,desc,parseInt(cap)||null)} disabled={!title.trim()} style={goldBtn}>Create</button>
        <button onClick={onCancel} style={ghostBtn}>Cancel</button>
      </div>
    </div>
  );
}

function SessionAdminCard({ session, onOpen, onClose, onArchive, onUnarchive, onEdit, onDelete, onDuplicate }) {
  const total = session.totalVotes||0;
  const sc = { setup:[T.muted,T.surface], open:[T.green,T.greenDim], closed:[T.muted,T.surface], archived:[T.muted,T.surface] }[session.status] || [T.muted,T.surface];
  const isArchived = session.status === 'archived';
  const canDuplicate = !isArchived;

  return (
    <div style={{ background:T.card,border:`1px solid ${isArchived ? T.border : T.gold}`,borderRadius:12,padding:20,marginBottom:12, opacity: isArchived ? 0.7 : 1 }}>
      <div style={{ display:"flex",alignItems:"flex-start",gap:16 }}>
        <div style={{ flex:1 }}>
          <div style={{ display:"flex",alignItems:"center",gap:10,marginBottom:4 }}>
            <span style={{ fontWeight:800,fontSize:15 }}>{session.title}</span>
            <Badge label={session.status.toUpperCase()} color={sc[0]} dim={sc[1]}/>
          </div>
          {session.description && <div style={{ color:T.sub,fontSize:13,marginBottom:6 }}>{session.description}</div>}
          <div style={{ display:"flex",gap:16,fontSize:12,color:T.muted }}>
            <span>{session.positions.length} positions</span>
            <span>{total} votes</span>
            {session.voteCap && <span style={{ color:T.gold }}>Cap: {total}/{session.voteCap}</span>}
          </div>
        </div>
        <div style={{ display:"flex",gap:8,flexWrap:"wrap",justifyContent:"flex-end" }}>
          {!isArchived && session.status === "setup" && <button onClick={onOpen} style={{...goldBtn,padding:"6px 14px",fontSize:12}}>Open Voting</button>}
          {!isArchived && session.status === "open" && <button onClick={onClose} style={{...dangerBtn,padding:"6px 14px",fontSize:12}}>Close Session</button>}
          {!isArchived && session.status === "closed" && <button onClick={onArchive} style={{...ghostBtn,padding:"6px 14px",fontSize:12}}>🗂️ Archive</button>}
          {isArchived && <button onClick={onUnarchive} style={{...ghostBtn,padding:"6px 14px",fontSize:12}}>↩️ Unarchive</button>}
          {canDuplicate && (
            <button onClick={onDuplicate} style={{...ghostBtn,padding:"6px 14px",fontSize:12}}>📋 Duplicate</button>
          )}
          {!isArchived && <button onClick={onEdit} style={{...ghostBtn,padding:"6px 14px",fontSize:12}}>Edit / Candidates</button>}
          {session.status !== "open" && <button onClick={onDelete} style={{...dangerBtn,padding:"6px 14px",fontSize:12}}>Delete</button>}
        </div>
      </div>
    </div>
  );
}

function SessionEditor({ session, showToast, onDone, loadState }) {
  const [posTitle, setPosTitle] = useState("");
  const importInputRef = useRef(null);

  async function addPos() {
    if (!posTitle.trim()) return;
    try { await db.addPosition(session.id, posTitle); setPosTitle(""); showToast("Position added","success"); loadState(); }
    catch (e) { showToast(e.message,"error"); }
  }

  async function delPos(id) {
    try { await db.deletePosition(id); showToast("Position removed","error"); loadState(); }
    catch (e) { showToast(e.message,"error"); }
  }

  function downloadJSON(data, filename) {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  function exportSessionJSON() {
    const candidateData = (session.positions || []).map(position => ({
      title: position.title,
      candidates: (position.candidates || []).map(c => ({
        name: c.name,
        post: c.post || '',
        bio: c.bio || '',
        photo: c.photo || ''
      }))
    }));

    downloadJSON({
      session: {
        title: session.title,
        description: session.description || '',
        exportedAt: new Date().toISOString()
      },
      positions: candidateData
    }, `${(session.title || 'session').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-candidates.json`);
    showToast("Session data exported", "success");
  }

  async function importSessionJSON(event) {
    const files = Array.from(event.target.files || []);
    if (!files.length) return;

    try {
      let importedCount = 0;
      let positionCount = 0;

      for (const file of files) {
        const text = await file.text();
        const parsed = JSON.parse(text);
        const sourcePositions = Array.isArray(parsed) ? parsed : (parsed.positions || [parsed]);

        for (const item of sourcePositions) {
          const positionTitle = item.title || item.position || `Imported Position ${positionCount + 1}`;
          const candidates = Array.isArray(item.candidates) ? item.candidates : [];
          if (!candidates.length && item.name) {
            candidates.push(item);
          }

          const positionId = await db.addPosition(session.id, positionTitle);
          positionCount += 1;

          for (const candidate of candidates) {
            if (!candidate || !candidate.name || !String(candidate.name).trim()) continue;
            const candidatePayload = {
              name: candidate.name,
              post: candidate.post || positionTitle,
              bio: candidate.bio || '',
              photoPath: candidate.photo || candidate.photo_path || candidate.image || null
            };
            await db.addCandidate(positionId, candidatePayload);
            importedCount += 1;
          }
        }
      }

      if (importedCount === 0) {
        throw new Error('No valid candidates were found in the uploaded JSON file.');
      }

      showToast(`Imported ${importedCount} candidates across ${positionCount} positions`, "success");
      if (importInputRef.current) importInputRef.current.value = "";
      loadState();
    } catch (e) {
      showToast('Import failed: ' + e.message, 'error');
      if (importInputRef.current) importInputRef.current.value = "";
    }
  }

  return (
    <div style={{ background:T.card,border:`1px solid ${T.border}`,borderRadius:16,padding:24,marginBottom:20, boxShadow:'0 12px 26px rgba(18, 32, 51, 0.06)' }}>
      <div style={{ display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:20, gap:12, flexWrap:"wrap" }}>
        <div><div style={{ fontWeight:800,fontSize:16 }}>{session.title}</div>
          <div style={{ color:T.sub,fontSize:12 }}>Editing positions & candidates</div></div>
        <div style={{ display:"flex", gap:8, marginLeft:"auto", flexWrap:"wrap" }}>
          <button onClick={exportSessionJSON} style={{...ghostBtn, padding:"6px 14px", fontSize:12}}>📦 Export JSON</button>
          <button onClick={() => importInputRef.current?.click()} style={{...ghostBtn, padding:"6px 14px", fontSize:12}}>📥 Import JSON</button>
          <input ref={importInputRef} type="file" accept="application/json,.json" multiple onChange={importSessionJSON} style={{ display:'none' }} />
          <button onClick={onDone} style={goldBtn}>Done Editing</button>
        </div>
      </div>
      <div style={{ display:"flex",gap:10,marginBottom:20,flexWrap:"wrap" }}>
        <input value={posTitle} onChange={e=>setPosTitle(e.target.value)} onKeyDown={e=>e.key==="Enter"&&addPos()}
          placeholder="New position title (e.g. President)…" style={{...inp,flex:1,minWidth:220}}/>
        <button onClick={addPos} disabled={!posTitle.trim()} style={goldBtn}>+ Add Position</button>
      </div>
      {session.positions.length===0 && (
        <div style={{ color:T.muted,fontSize:13,textAlign:"center",padding:20 }}>No positions yet. Add one above.</div>
      )}
      {session.positions.map(pos =>
        <PositionEditor key={pos.id} pos={pos} showToast={showToast} onDelete={() => delPos(pos.id)} loadState={loadState}/>
      )}
    </div>
  );
}

function PositionEditor({ pos, showToast, onDelete, loadState }) {
  const [open, setOpen] = useState(true);
  const [name,setName]=useState(""); const [post,setPost]=useState(pos.title); const [bio,setBio]=useState(""); const [photo,setPhoto]=useState(null);
  const fileRef = useRef();

  function handlePhoto(e) {
    const file = e.target.files[0]; if (!file) return;
    const reader = new FileReader(); reader.onload = ev => setPhoto(ev.target.result); reader.readAsDataURL(file);
  }

  async function addCandidate() {
    if (!name.trim()) return;
    try {
      const photoData = fileRef.current?.files[0] ? await new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = (e) => resolve(e.target.result);
        reader.readAsDataURL(fileRef.current.files[0]);
      }) : null;
      await db.addCandidate(pos.id, { name, post, bio, photoPath: photoData });
      showToast(`${name} added`,"success");
      setName(""); setBio(""); setPhoto(null); if (fileRef.current) fileRef.current.value="";
      loadState();
    } catch (e) { showToast(e.message,"error"); }
  }

  async function removeCandidate(cid) {
    try { await db.deleteCandidate(cid); showToast("Candidate removed","error"); loadState(); }
    catch (e) { showToast(e.message,"error"); }
  }

  return (
    <div style={{ border:`1px solid ${T.border}`,borderRadius:12,marginBottom:14,overflow:"hidden" }}>
      <div style={{ background:T.surface,padding:"12px 18px",display:"flex",alignItems:"center",gap:12,cursor:"pointer" }} onClick={()=>setOpen(o=>!o)}>
        <span style={{ color:T.gold,fontWeight:700,fontSize:14,flex:1 }}>{pos.title}</span>
        <span style={{ color:T.sub,fontSize:12 }}>{pos.candidates.length} candidate{pos.candidates.length!==1?"s":""}</span>
        <button onClick={e=>{e.stopPropagation();onDelete();}} style={{...dangerBtn,padding:"3px 10px",fontSize:11}}>Remove</button>
        <span style={{ color:T.muted,fontSize:12 }}>{open?"▲":"▼"}</span>
      </div>
      {open && (
        <div style={{ padding:18 }}>
          <div style={{ display:"grid", gridTemplateColumns:"minmax(0, 1.3fr) minmax(290px, 0.9fr)", gap:18, alignItems:"start" }}>
            <div>
              <div style={{ display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(150px,1fr))",gap:12 }}>
                {pos.candidates.map(c => (
                  <div key={c.id} style={{ background:T.surface,border:`1px solid ${T.border}`,borderRadius:10,padding:14,textAlign:"center",position:"relative" }}>
                    <button onClick={()=>removeCandidate(c.id)} style={{ position:"absolute",top:6,right:6,background:T.crimsonDim,border:`1px solid ${T.crimson}`,
                      color:T.crimson,borderRadius:4,width:18,height:18,cursor:"pointer",fontSize:10,padding:0 }}>✕</button>
                    <Avatar photo={c.photo} name={c.name} size={48}/>
                    <div style={{ fontWeight:700,fontSize:13,marginTop:8 }}>{c.name}</div>
                    <div style={{ fontSize:11,color:T.gold }}>{c.post}</div>
                    {c.bio&&<div style={{ fontSize:10,color:T.sub,marginTop:4,lineHeight:1.4 }}>{c.bio}</div>}
                  </div>
                ))}
              </div>
              {pos.candidates.length === 0 && (
                <div style={{ color:T.muted,fontSize:12,padding:"20px 12px 8px",textAlign:"center" }}>No candidates yet for this position.</div>
              )}
            </div>

            <div style={{ background:T.card,border:`1px solid ${T.border}`,borderRadius:10,padding:16 }}>
              <div style={{ fontSize:12,fontWeight:700,color:T.gold,marginBottom:12,letterSpacing:1 }}>ADD CANDIDATE</div>
              <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,marginBottom:10 }}>
                <input value={name} onChange={e=>setName(e.target.value)} placeholder="Full name*" style={inp}/>
                <input value={post} onChange={e=>setPost(e.target.value)} placeholder="Post contested for" style={inp}/>
              </div>
              <textarea value={bio} onChange={e=>setBio(e.target.value)} placeholder="Short bio (optional)…" rows={2}
                style={{...inp,width:"100%",resize:"none",marginBottom:10,boxSizing:"border-box"}}/>
              <div style={{ display:"flex",alignItems:"center",gap:12,marginBottom:12 }}>
                {photo
                  ? <img src={photo} style={{ width:48,height:48,borderRadius:"50%",objectFit:"cover",border:`2px solid ${T.gold}` }}/>
                  : <div style={{ width:48,height:48,borderRadius:"50%",background:T.goldDim,border:`2px dashed ${T.gold}`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:20 }}>+</div>}
                <div>
                  <button onClick={()=>fileRef.current.click()} style={{...ghostBtn,fontSize:12,padding:"6px 14px"}}>{photo?"Change Photo":"Upload Photo"}</button>
                  {photo&&<button onClick={()=>{setPhoto(null);if(fileRef.current)fileRef.current.value="";}} style={{ background:"none",border:"none",color:T.muted,cursor:"pointer",fontSize:11,marginLeft:8 }}>Remove</button>}
                  <input ref={fileRef} type="file" accept="image/*" onChange={handlePhoto} style={{ display:"none" }}/>
                </div>
              </div>
              <button onClick={addCandidate} disabled={!name.trim()} style={goldBtn}>Add Candidate</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── ADMIN VOTERS ────────────────────────────────────────────────────────────
function AdminVoters({ state, showToast, loadState }) {
  const [uploading, setUploading] = useState(false);
  const [registeredVoters, setRegisteredVoters] = useState([]);
  const [guestVoters, setGuestVoters] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadingGuests, setLoadingGuests] = useState(false);
  const fileInputRef = useRef();

  useEffect(() => {
    loadRegisteredVoters();
    loadGuestVoters();
  }, []);

  async function loadRegisteredVoters() {
    setLoading(true);
    try {
      const data = await db.getRegisteredVoters();
      setRegisteredVoters(data || []);
    } catch (e) {
      console.error("Failed to load registered voters:", e);
    } finally {
      setLoading(false);
    }
  }

  async function loadGuestVoters() {
    setLoadingGuests(true);
    try {
      const data = await db.getGuestVoters();
      setGuestVoters(data || []);
    } catch (e) {
      console.error("Failed to load guest voters:", e);
    } finally {
      setLoadingGuests(false);
    }
  }

  async function handleUpload(e) {
    const file = e.target.files[0];
    if (!file) return;
    setUploading(true);
    const reader = new FileReader();
    reader.onload = async (ev) => {
      try {
        const text = ev.target.result;
        const lines = text.split('\n');
        const headers = lines[0].split(',').map(h => h.trim().toLowerCase());
        let count = 0;
        await db.clearRegisteredVoters();
        for (let i = 1; i < lines.length; i++) {
          if (!lines[i].trim()) continue;
          const values = lines[i].split(',').map(v => v.trim());
          const row = {};
          headers.forEach((h, idx) => { row[h] = values[idx] || ''; });
          const qr_code = row.qr_code || row.code || row.id || '';
          const full_name = row.full_name || row.name || '';
          const olevel_class = row.olevel_class || row.o_level_class || '';
          const alevel_class = row.alevel_class || row.a_level_class || '';
          const class_name = row.class || '';
          const gender = row.gender || '';
          const reg_no = row.reg_no || row.regno || '2026';
          if (qr_code && full_name) {
            await db.upsertVoter(qr_code, full_name, olevel_class, alevel_class, class_name, gender, reg_no);
            count++;
          }
        }
        showToast(`✅ ${count} voters uploaded!`, "success");
        await loadRegisteredVoters();
        loadState();
      } catch (err) {
        showToast("Upload failed: " + err.message, "error");
      } finally {
        setUploading(false);
        if (fileInputRef.current) fileInputRef.current.value = "";
      }
    };
    reader.readAsText(file);
  }

  async function remove(id) {
    try { await db.removeVoter(id); showToast("Voter removed","error"); loadState(); }
    catch (e) { showToast(e.message,"error"); }
  }

  async function resetAllVotes() {
    if (!confirm("⚠️ Are you sure? This will delete ALL votes and reset voter status.")) return;
    try {
      await db.resetAllVotes();
      showToast("All votes have been reset", "success");
      await loadRegisteredVoters();
      await loadGuestVoters();
      loadState();
    } catch (e) { showToast(e.message, "error"); }
  }

  return (
    <div>
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:16 }}>
        <h2 style={{ fontSize:15,fontWeight:700,margin:0 }}>Registered Voters</h2>
        <div style={{ display:"flex", gap:8 }}>
          <button onClick={resetAllVotes} style={{...dangerBtn, padding:"6px 14px", fontSize:12}}>🔄 Reset All Votes</button>
          <button 
            onClick={() => fileInputRef.current?.click()} 
            disabled={uploading}
            style={{...goldBtn, padding:"6px 14px", fontSize:12, opacity: uploading ? 0.6 : 1 }}
          >
            {uploading ? "Uploading…" : "📤 Upload CSV"}
          </button>
          <input 
            ref={fileInputRef} 
            type="file" 
            accept=".csv" 
            onChange={handleUpload} 
            style={{ display:"none" }}
          />
        </div>
      </div>
      <div style={{ fontSize:12, color:T.muted, marginBottom:16 }}>
        CSV format: <code>qr_code, full_name, olevel_class, alevel_class, gender, reg_no</code>
      </div>

      {loading ? (
        <div style={{ textAlign:"center", padding:40, color:T.muted }}>Loading voters…</div>
      ) : registeredVoters.length === 0 ? (
        <div style={{ color:T.muted, textAlign:"center", padding:40 }}>
          No registered voters. Upload a CSV or add voters manually.
        </div>
      ) : (
        <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fill, minmax(280px, 1fr))", gap:12 }}>
          {registeredVoters.map(v => {
            const hasVoted = v.has_voted === 1;
            return (
              <div key={v.qr_code} style={{ 
                background: hasVoted ? T.greenDim : T.card, 
                border: `1px solid ${hasVoted ? T.green : T.border}`,
                borderRadius: 12, 
                padding: 16, 
                display: "flex", 
                alignItems: "center", 
                gap: 12
              }}>
                <div style={{ 
                  width: 40, 
                  height: 40, 
                  borderRadius: "50%", 
                  background: hasVoted ? T.green : T.goldDim,
                  display: "flex", 
                  alignItems: "center", 
                  justifyContent: "center",
                  fontSize: 16,
                  fontWeight: 700,
                  color: hasVoted ? T.green : T.gold,
                  flexShrink: 0
                }}>
                  {hasVoted ? "✓" : v.qr_code.slice(0, 2)}
                </div>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>{v.full_name}</div>
                  <div style={{ fontSize: 11, color: T.muted }}>
                    ID: {v.qr_code}
                    {v.olevel_class && ` · O-Level: ${v.olevel_class}`}
                    {v.alevel_class && ` · A-Level: ${v.alevel_class}`}
                    {v.class && ` · Class: ${v.class}`}
                    {v.gender && ` · ${v.gender}`}
                  </div>
                </div>
                <Badge 
                  label={hasVoted ? "VOTED" : "PENDING"} 
                  color={hasVoted ? T.green : T.muted} 
                  dim={hasVoted ? T.greenDim : T.surface}
                />
              </div>
            );
          })}
        </div>
      )}

      {!loading && registeredVoters.length > 0 && (
        <div style={{ marginTop: 20, display: "flex", gap: 20, fontSize: 13, color: T.muted, flexWrap: "wrap" }}>
          <span>Total: <strong style={{ color: T.text }}>{registeredVoters.length}</strong></span>
          <span>Voted: <strong style={{ color: T.green }}>{registeredVoters.filter(v => v.has_voted === 1).length}</strong></span>
          <span>Pending: <strong style={{ color: T.gold }}>{registeredVoters.filter(v => v.has_voted === 0).length}</strong></span>
        </div>
      )}

      <hr style={{ border: `1px solid ${T.border}`, margin: "28px 0 20px" }} />

      <h2 style={{ fontSize: 14, fontWeight: 700, marginBottom: 16 }}>
        Checked-in Voters ({state.voters?.length || 0})
      </h2>
      {(!state.voters || state.voters.length === 0) && (
        <div style={{ color: T.muted, textAlign: "center", padding: 20 }}>
          No voters have checked in yet.
        </div>
      )}
      {state.voters && state.voters.length > 0 && (
        <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fill, minmax(240px, 1fr))", gap:12 }}>
          {state.voters.map(v => {
            const n = Object.keys(v.votedInSession || {}).length;
            return (
              <div key={v.id} style={{ background:T.card, border:`1px solid ${T.border}`, borderRadius:12, padding:18, display:"flex", alignItems:"center", gap:12 }}>
                <Avatar name={v.name} size={40}/>
                <div style={{ flex:1 }}>
                  <div style={{ fontWeight:700, fontSize:14 }}>{v.name}</div>
                  <div style={{ fontSize:11, color:n>0 ? T.green : T.muted, marginTop:2 }}>
                    {n > 0 ? `✓ Voted in ${n} session${n !== 1 ? "s" : ""}` : "No votes yet"}
                  </div>
                </div>
                <button onClick={() => remove(v.id)} style={{ ...dangerBtn, padding:"4px 10px", fontSize:11 }}>Remove</button>
              </div>
            );
          })}
        </div>
      )}

      <hr style={{ border: `1px solid ${T.border}`, margin: "28px 0 20px" }} />
      
      <h2 style={{ fontSize: 14, fontWeight: 700, marginBottom: 16 }}>
        Guest Voters ({guestVoters.length})
      </h2>
      {loadingGuests ? (
        <div style={{ textAlign: "center", padding: 20, color: T.muted }}>Loading guests...</div>
      ) : guestVoters.length === 0 ? (
        <div style={{ color: T.muted, textAlign: "center", padding: 20 }}>No guest voters yet.</div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))", gap: 12 }}>
          {guestVoters.map(v => (
            <div key={v.id} style={{ background: T.card, border: `1px solid ${T.border}`, borderRadius: 12, padding: 18, display: "flex", alignItems: "center", gap: 12 }}>
              {v.photo ? (
                <img src={v.photo} alt="Guest" style={{ width: 40, height: 40, borderRadius: "50%", objectFit: "cover" }} />
              ) : (
                <div style={{ width: 40, height: 40, borderRadius: "50%", background: T.goldDim, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 20 }}>👤</div>
              )}
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 700, fontSize: 14 }}>{v.name || "Guest"}</div>
                <div style={{ fontSize: 11, color: v.has_voted ? T.green : T.muted }}>
                  {v.has_voted ? "✅ Voted" : "⏳ Pending"}
                </div>
                <div style={{ fontSize: 10, color: T.muted }}>
                  {new Date(v.created_at).toLocaleString()}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── ADMIN ANALYTICS ─────────────────────────────────────────────────────────
function AdminAnalytics({ state, showToast }) {
  const [registeredVoters, setRegisteredVoters] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadRegisteredVoters();
  }, []);

  async function loadRegisteredVoters() {
    setLoading(true);
    try {
      const data = await db.getRegisteredVoters();
      setRegisteredVoters(data || []);
    } catch (e) {
      console.error("Failed to load registered voters:", e);
    } finally {
      setLoading(false);
    }
  }

  const totalVotes = (state.sessions||[]).reduce((s,sess)=>s+(sess.totalVotes||0),0);

  const voterMap = {};
  registeredVoters.forEach(v => {
    voterMap[v.qr_code] = v;
  });

  const sessionsWithVoters = (state.sessions||[]).map(session => {
    const allVotes = [];
    session.positions.forEach(pos => {
      Object.entries(pos.votes || {}).forEach(([voterId, candidateId]) => {
        const voter = voterMap[voterId] || { full_name: voterId, class: "Unknown", gender: "Unknown" };
        const candidate = pos.candidates.find(c => c.id === candidateId);
        allVotes.push({
          voterId,
          voterName: voter.full_name || voterId,
          voterClass: voter.class || "Unknown",
          voterGender: voter.gender || "Unknown",
          candidateName: candidate?.name || "Unknown",
          positionTitle: pos.title,
        });
      });
    });
    return { ...session, detailedVotes: allVotes };
  });

  const exportCSV = async () => {
    const csv = await db.exportResultsCSV();
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `election_details_${new Date().toISOString().slice(0,10)}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
    showToast("CSV exported successfully!", "success");
  };

  return (
    <div>
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:20 }}>
        <h2 style={{ fontSize:15,fontWeight:700,margin:0 }}>Analytics Dashboard</h2>
        <button onClick={exportCSV} style={{...goldBtn, padding:"6px 16px", fontSize:12}}>📊 Export Full Report</button>
      </div>

      <div style={{ display:"grid", gridTemplateColumns:"repeat(4,1fr)", gap:14, marginBottom:28 }}>
        {[
          { label:"Sessions",   val:(state.sessions||[]).length,  sub:`${(state.sessions||[]).filter(s=>s.status==="open").length} open` },
          { label:"Registered",  val:registeredVoters.length,      sub:"students on list" },
          { label:"Total Votes", val:totalVotes,                   sub:"across all sessions" },
          { label:"Positions",   val:(state.sessions||[]).reduce((s,sess)=>s+sess.positions.length,0), sub:"being contested" },
        ].map(c => (
          <div key={c.label} style={{ background:T.card,border:`1px solid ${T.border}`,borderRadius:12,padding:"18px 20px" }}>
            <div style={{ fontSize:30,fontWeight:800,color:T.gold }}>{c.val}</div>
            <div style={{ fontSize:13,fontWeight:700,marginTop:2 }}>{c.label}</div>
            <div style={{ fontSize:11,color:T.muted }}>{c.sub}</div>
          </div>
        ))}
      </div>

      {sessionsWithVoters.map(session => (
        <div key={session.id} style={{ background:T.card,border:`1px solid ${T.border}`,borderRadius:12,padding:22,marginBottom:16 }}>
          <div style={{ display:"flex",alignItems:"center",gap:10,marginBottom:14 }}>
            <span style={{ fontWeight:800,fontSize:15 }}>{session.title}</span>
            <Badge label={session.status.toUpperCase()} color={session.status==="open"?T.green:session.status==="closed"?T.crimson:T.muted}
              dim={session.status==="open"?T.greenDim:session.status==="closed"?T.crimsonDim:T.surface}/>
            <span style={{ marginLeft:"auto",fontSize:12,color:T.muted }}>
              {session.totalVotes||0} voters{session.voteCap?` / ${session.voteCap} cap`:""}
            </span>
          </div>

          {session.positions.map(pos => {
            const posTotal = Object.keys(pos.votes||{}).length;
            const sorted = [...pos.candidates].map(c=>({
              ...c,
              count: Object.values(pos.votes||{}).filter(v=>v===c.id).length,
              voters: Object.entries(pos.votes||{})
                .filter(([vid, cid]) => cid === c.id)
                .map(([vid]) => {
                  const v = voterMap[vid];
                  return v ? `${v.full_name}${v.class ? ` (${v.class})` : ''}${v.gender ? ` [${v.gender}]` : ''}` : vid;
                })
            })).sort((a,b)=>b.count-a.count);

            return (
              <div key={pos.id} style={{ marginBottom:14 }}>
                <div style={{ fontSize:12,fontWeight:700,color:T.gold,marginBottom:8,letterSpacing:.8 }}>
                  {pos.title.toUpperCase()} ({posTotal} voters)
                </div>
                {sorted.map((c,rank) => {
                  const pct = posTotal?Math.round(c.count/posTotal*100):0;
                  return (
                    <div key={c.id} style={{ marginBottom:10 }}>
                      <div style={{ display:"flex",alignItems:"center",gap:12,marginBottom:4 }}>
                        <Avatar photo={c.photo} name={c.name} size={30}/>
                        <div style={{ flex:1 }}>
                          <div style={{ display:"flex",justifyContent:"space-between",flexWrap:"wrap" }}>
                            <span style={{ fontSize:13,fontWeight:600 }}>
                              {rank===0&&c.count>0?"🏆 ":""}{c.name}
                            </span>
                            <span style={{ fontSize:12,color:T.muted }}>{c.count} votes · {pct}%</span>
                          </div>
                          {c.voters.length > 0 && (
                            <div style={{ fontSize:10, color:T.sub, marginTop:2, display:"flex", flexWrap:"wrap", gap:"2px 8px" }}>
                              {c.voters.map((v, i) => (
                                <span key={i} style={{ background:T.goldDim, padding:"0 6px", borderRadius:3 }}>
                                  {v}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                      <div style={{ background:T.border,borderRadius:4,height:6 }}>
                        <div style={{ width:`${pct}%`,height:"100%",background:rank===0?T.gold:T.blue,borderRadius:4,transition:"width .6s" }}/>
                      </div>
                    </div>
                  );
                })}
                {sorted.length===0&&<div style={{ color:T.muted,fontSize:12 }}>No candidates yet.</div>}
              </div>
            );
          })}
        </div>
      ))}

      <h2 style={{ fontSize:14,fontWeight:700,margin:"24px 0 12px" }}>Activity Log</h2>
      <div style={{ background:T.card,border:`1px solid ${T.border}`,borderRadius:12,padding:18,maxHeight:280,overflowY:"auto" }}>
        {(state.activity||[]).length===0&&<div style={{ color:T.muted,fontSize:13 }}>No activity yet.</div>}
        {(state.activity||[]).map((a,i)=>(
          <div key={i} style={{ display:"flex",gap:12,padding:"7px 0",borderBottom:`1px solid ${T.border}`,alignItems:"flex-start" }}>
            <span style={{ fontSize:13 }}>{a.type==="vote"?"🗳":a.type==="session"?"📋":"👤"}</span>
            <div style={{ flex:1,fontSize:13 }}>{a.msg}</div>
            <div style={{ fontSize:10,color:T.muted,fontFamily:T.font,flexShrink:0 }}>{new Date(a.ts).toLocaleTimeString()}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── ADMIN RESULTS ───────────────────────────────────────────────────────────
function AdminResults({ state, showToast }) {
  const [results, setResults] = useState([]);
  const [selectedSession, setSelectedSession] = useState(null);

  useEffect(() => {
    loadResults();
  }, []);

  async function loadResults() {
    try {
      const data = await db.getResults();
      setResults(data || []);
      if (data && data.length > 0 && !selectedSession) {
        setSelectedSession(data[0].id);
      }
    } catch (e) {
      showToast("Failed to load results: " + e.message, "error");
    }
  }

  const exportResultsCSV = () => {
    if (!results || results.length === 0) return;
    let csv = "Session,Position,Candidate,Votes,Percentage\n";
    results.forEach(session => {
      session.positions.forEach(pos => {
        pos.candidates.forEach(c => {
          csv += `"${session.title}","${pos.title}","${c.name}",${c.votes},${c.percentage}%\n`;
        });
      });
    });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `results_tally_${new Date().toISOString().slice(0,10)}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
    showToast("Results exported!", "success");
  };

  if (!results || results.length === 0) {
    return (
      <div style={{ textAlign: "center", padding: 60, color: T.muted }}>
        No results available yet. Start voting to see results here.
      </div>
    );
  }

  const currentSession = results.find(s => s.id === selectedSession) || results[0];

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
        <h2 style={{ fontSize: 15, fontWeight: 700, margin: 0 }}>📊 Vote Tally</h2>
        <button onClick={exportResultsCSV} style={{...goldBtn, padding:"6px 16px", fontSize:12}}>
          📥 Export Results CSV
        </button>
      </div>

      <div style={{ display: "flex", gap: 10, marginBottom: 20, flexWrap: "wrap" }}>
        {results.map(session => (
          <button
            key={session.id}
            onClick={() => setSelectedSession(session.id)}
            style={{
              background: selectedSession === session.id ? T.goldDim : T.surface,
              border: `2px solid ${selectedSession === session.id ? T.gold : T.border}`,
              borderRadius: 10,
              padding: "8px 16px",
              cursor: "pointer",
              fontSize: 13,
              fontWeight: selectedSession === session.id ? 700 : 600,
              color: selectedSession === session.id ? T.gold : T.text,
            }}
          >
            {session.title}
            <span style={{ fontSize: 11, color: T.muted, marginLeft: 6 }}>
              ({session.totalVotes} votes)
            </span>
            {session.status === "open" && (
              <span style={{ marginLeft: 6, fontSize: 10, color: T.green }}>● LIVE</span>
            )}
          </button>
        ))}
      </div>

      {currentSession.positions.map((pos, idx) => (
        <div key={pos.id} style={{ background:T.card,border:`1px solid ${T.border}`,borderRadius:12,padding:20,marginBottom:16 }}>
          <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:12 }}>
            <div style={{ display:"flex", alignItems:"center", gap:10 }}>
              <div style={{ width:28,height:28,borderRadius:"50%",background:T.goldDim,border:`2px solid ${T.gold}`,
                display:"flex",alignItems:"center",justifyContent:"center",fontSize:12,fontWeight:800,color:T.gold }}>
                {idx+1}
              </div>
              <h3 style={{ fontSize:16, fontWeight:700, margin:0 }}>{pos.title}</h3>
            </div>
            <span style={{ fontSize:13, color:T.muted }}>Total: {pos.totalVotes} votes</span>
          </div>

          {pos.candidates.map((candidate, rank) => {
            const isWinner = rank === 0 && candidate.votes > 0;
            const barWidth = pos.totalVotes > 0 ? (candidate.votes / pos.totalVotes) * 100 : 0;

            return (
              <div key={candidate.id} style={{ display:"flex", alignItems:"center", gap:12, padding:"8px 0",
                borderBottom: rank < pos.candidates.length - 1 ? `1px solid ${T.border}` : "none" }}>
                <div style={{ width:30, textAlign:"center" }}>
                  {isWinner ? <span style={{ fontSize:22 }}>🏆</span> : <span style={{ fontSize:14, fontWeight:700, color:T.muted }}>{rank+1}</span>}
                </div>
                <Avatar photo={candidate.photo} name={candidate.name} size={36} />
                <div style={{ flex:1 }}>
                  <div style={{ display:"flex", justifyContent:"space-between", marginBottom:4 }}>
                    <span style={{ fontWeight:600, fontSize:14 }}>{candidate.name}<span style={{ fontSize:12, color:T.muted, marginLeft:8 }}>{candidate.post}</span></span>
                    <span style={{ fontWeight:700, fontSize:14, color:T.gold }}>{candidate.votes} vote{candidate.votes!==1?"s":""}<span style={{ fontSize:12, color:T.muted, marginLeft:6 }}>({candidate.percentage}%)</span></span>
                  </div>
                  <div style={{ background:T.border, borderRadius:4, height:8, overflow:"hidden" }}>
                    <div style={{ width:`${Math.max(barWidth, candidate.votes>0?2:0)}%`, height:"100%", background:isWinner?T.gold:T.blue, borderRadius:4, transition:"width .6s ease" }} />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ))}

      <div style={{ display:"flex", gap:16, flexWrap:"wrap", marginTop:8 }}>
        <div style={{ background:T.card,border:`1px solid ${T.border}`,borderRadius:10,padding:"12px 18px" }}>
          <span style={{ fontSize:12, color:T.muted }}>Total Votes</span>
          <div style={{ fontSize:22, fontWeight:800, color:T.gold }}>{currentSession.totalVotes}</div>
        </div>
        <div style={{ background:T.card,border:`1px solid ${T.border}`,borderRadius:10,padding:"12px 18px" }}>
          <span style={{ fontSize:12, color:T.muted }}>Positions</span>
          <div style={{ fontSize:22, fontWeight:800, color:T.gold }}>{currentSession.positions.length}</div>
        </div>
        {currentSession.voteCap && (
          <div style={{ background:T.card,border:`1px solid ${T.border}`,borderRadius:10,padding:"12px 18px" }}>
            <span style={{ fontSize:12, color:T.muted }}>Vote Cap</span>
            <div style={{ fontSize:22, fontWeight:800, color:T.gold }}>{currentSession.totalVotes}/{currentSession.voteCap}</div>
          </div>
        )}
        <div style={{ background:T.card,border:`1px solid ${T.border}`,borderRadius:10,padding:"12px 18px" }}>
          <span style={{ fontSize:12, color:T.muted }}>Status</span>
          <div style={{ fontSize:16, fontWeight:700, color:currentSession.status==="open"?T.green:T.muted }}>{currentSession.status.toUpperCase()}</div>
        </div>
      </div>
    </div>
  );
}

function AdminResultsIntake({ state, showToast }) {
  const [selectedSessionId, setSelectedSessionId] = useState(state.sessions?.[0]?.id || "");
  const [imports, setImports] = useState([]);
  const [loadingImports, setLoadingImports] = useState(true);
  const fileInputRef = useRef(null);
  const sessions = state.sessions || [];
  const selectedSession = sessions.find(session => session.id === selectedSessionId) || sessions[0] || null;
  const fingerprint = selectedSession ? getResultsSessionFingerprint(selectedSession) : null;
  const matchingImports = imports.filter(record => record.fingerprint === fingerprint);

  useEffect(() => {
    db.getSetting(RESULTS_IMPORTS_SETTING)
      .then(value => setImports(Array.isArray(value) ? value : []))
      .catch(error => showToast("Could not load imported results: " + error.message, "error"))
      .finally(() => setLoadingImports(false));
  }, []);

  async function exportLocalResults() {
    if (!selectedSession) return;
    try {
      let stationId = await db.getSetting(RESULTS_STATION_SETTING);
      if (!stationId) {
        stationId = `station_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
        await db.setSetting(RESULTS_STATION_SETTING, stationId);
      }

      const payload = {
        format: RESULTS_EXPORT_FORMAT,
        version: 1,
        exportedAt: new Date().toISOString(),
        source: { stationId },
        session: {
          title: selectedSession.title,
          fingerprint
        },
        positions: (selectedSession.positions || []).map(position => ({
          title: position.title,
          candidates: (position.candidates || []).map(candidate => ({
            name: candidate.name,
            votes: Object.values(position.votes || {}).filter(candidateId => candidateId === candidate.id).length
          }))
        }))
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${selectedSession.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-results.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 0);
      showToast("This station's results JSON was exported", "success");
    } catch (error) {
      showToast("Export failed: " + error.message, "error");
    }
  }

  async function importResults(event) {
    const files = Array.from(event.target.files || []);
    if (!files.length || !selectedSession) return;

    try {
      const parsedRecords = await Promise.all(files.map(async file => {
        const parsed = parseResultsExport(JSON.parse(await file.text()));
        if (parsed.fingerprint !== fingerprint) {
          throw new Error(`${file.name} does not match the selected session and candidate list.`);
        }
        return { ...parsed, importedAt: new Date().toISOString() };
      }));

      const savedImports = await db.getSetting(RESULTS_IMPORTS_SETTING);
      const importsBySource = new Map(
        (Array.isArray(savedImports) ? savedImports : []).map(record => [record.sourceId, record])
      );
      parsedRecords.forEach(record => importsBySource.set(record.sourceId, record));
      const nextImports = Array.from(importsBySource.values());
      await db.setSetting(RESULTS_IMPORTS_SETTING, nextImports);
      setImports(nextImports);
      showToast(`Imported or refreshed ${parsedRecords.length} station result file${parsedRecords.length === 1 ? "" : "s"}`, "success");
    } catch (error) {
      showToast("Results import failed: " + error.message, "error");
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function removeImportedResults(sourceId) {
    if (!window.confirm("Remove this station's imported results from the combined tally?")) return;
    try {
      const nextImports = imports.filter(record => record.sourceId !== sourceId);
      await db.setSetting(RESULTS_IMPORTS_SETTING, nextImports);
      setImports(nextImports);
      showToast("Imported station results removed", "success");
    } catch (error) {
      showToast("Could not remove imported results: " + error.message, "error");
    }
  }

  function importedVotesFor(positionTitle, candidateName) {
    return matchingImports.reduce((total, record) => {
      const position = record.positions.find(item => normalizeResultsLabel(item.title) === normalizeResultsLabel(positionTitle));
      const candidate = position?.candidates.find(item => normalizeResultsLabel(item.name) === normalizeResultsLabel(candidateName));
      return total + (candidate?.votes || 0);
    }, 0);
  }

  const localVoteCount = selectedSession
    ? selectedSession.positions.reduce((total, position) => total + Object.keys(position.votes || {}).length, 0)
    : 0;
  const importedVoteCount = matchingImports.reduce((total, record) => (
    total + record.positions.reduce((positionTotal, position) => (
      positionTotal + position.candidates.reduce((candidateTotal, candidate) => candidateTotal + candidate.votes, 0)
    ), 0)
  ), 0);

  return (
    <div>
      <div style={{ display:"flex",alignItems:"center",gap:12,flexWrap:"wrap",marginBottom:18 }}>
        <div style={{ flex:1,minWidth:240 }}>
          <h2 style={{ fontSize:16,fontWeight:800,margin:"0 0 4px" }}>Results Intake</h2>
          <div style={{ color:T.sub,fontSize:12 }}>Combine station tallies from the same election session.</div>
        </div>
        <select value={selectedSession?.id || ""} onChange={event => setSelectedSessionId(event.target.value)} style={{ ...inp,width:"auto",minWidth:220 }}>
          {sessions.length === 0 && <option value="">No sessions available</option>}
          {sessions.map(session => <option key={session.id} value={session.id}>{session.title}</option>)}
        </select>
      </div>

      {!selectedSession ? (
        <div style={{ background:T.card,border:`1px solid ${T.border}`,borderRadius:12,padding:24,color:T.muted }}>
          Create or import a session before exporting or importing station results.
        </div>
      ) : (
        <>
          <div style={{ background:T.card,border:`1px solid ${T.border}`,borderRadius:12,padding:20,marginBottom:18 }}>
            <div style={{ display:"flex",gap:10,flexWrap:"wrap",marginBottom:12 }}>
              <button onClick={exportLocalResults} style={goldBtn}>Export This Station's Results JSON</button>
              <button onClick={() => fileInputRef.current?.click()} style={ghostBtn} disabled={loadingImports}>Import Station Results JSON</button>
              <input ref={fileInputRef} type="file" accept="application/json,.json" multiple onChange={importResults} style={{ display:"none" }}/>
            </div>
            <div style={{ color:T.sub,fontSize:12,lineHeight:1.6 }}>
              Import only JSON exports from this tab and only for a matching session structure. Each file contains vote totals, not voter identities. Re-importing a station replaces its previous tally instead of adding it twice. Exports contain this station's local votes only, not already-imported totals.
            </div>
          </div>

          <div style={{ display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(160px,1fr))",gap:12,marginBottom:18 }}>
            {[
              { label:"Local votes", value:localVoteCount },
              { label:"Imported station files", value:matchingImports.length },
              { label:"Imported votes", value:importedVoteCount }
            ].map(item => (
              <div key={item.label} style={{ background:T.card,border:`1px solid ${T.border}`,borderRadius:10,padding:16 }}>
                <div style={{ fontSize:22,fontWeight:800,color:T.gold }}>{item.value}</div>
                <div style={{ fontSize:12,color:T.sub }}>{item.label}</div>
              </div>
            ))}
          </div>

          {selectedSession.positions.map(position => {
            const candidates = (position.candidates || []).map(candidate => {
              const localVotes = Object.values(position.votes || {}).filter(candidateId => candidateId === candidate.id).length;
              const importedVotes = importedVotesFor(position.title, candidate.name);
              return { ...candidate, localVotes, importedVotes, combinedVotes: localVotes + importedVotes };
            }).sort((a, b) => b.combinedVotes - a.combinedVotes);
            const positionTotal = candidates.reduce((total, candidate) => total + candidate.combinedVotes, 0);

            return (
              <section key={position.id} style={{ background:T.card,border:`1px solid ${T.border}`,borderRadius:12,padding:18,marginBottom:14 }}>
                <h3 style={{ fontSize:14,fontWeight:800,margin:"0 0 14px",color:T.gold }}>{position.title}</h3>
                {candidates.length === 0 ? <div style={{ color:T.muted,fontSize:12 }}>No candidates in this position.</div> : candidates.map(candidate => {
                  const percentage = positionTotal ? Math.round(candidate.combinedVotes / positionTotal * 100) : 0;
                  return (
                    <div key={candidate.id} style={{ marginBottom:14 }}>
                      <div style={{ display:"flex",alignItems:"center",gap:10,marginBottom:5 }}>
                        <Avatar photo={candidate.photo} name={candidate.name} size={34}/>
                        <strong style={{ flex:1,fontSize:13 }}>{candidate.name}</strong>
                        <span style={{ fontSize:11,color:T.muted,whiteSpace:"nowrap" }}>
                          {candidate.combinedVotes} total ({candidate.localVotes} local + {candidate.importedVotes} imported) · {percentage}%
                        </span>
                      </div>
                      <div style={{ height:6,background:T.border,borderRadius:4,overflow:"hidden" }}>
                        <div style={{ width:`${percentage}%`,height:"100%",background:T.gold,borderRadius:4 }}/>
                      </div>
                    </div>
                  );
                })}
              </section>
            );
          })}

          <h3 style={{ fontSize:14,fontWeight:800,margin:"24px 0 10px" }}>Imported station files</h3>
          {loadingImports ? (
            <div style={{ color:T.muted,fontSize:13,padding:16 }}>Loading imported results...</div>
          ) : matchingImports.length === 0 ? (
            <div style={{ color:T.muted,fontSize:13,padding:16 }}>No station results imported for this session yet.</div>
          ) : matchingImports.map(record => (
            <div key={record.sourceId} style={{ display:"flex",alignItems:"center",gap:12,background:T.card,border:`1px solid ${T.border}`,borderRadius:10,padding:14,marginBottom:8 }}>
              <div style={{ flex:1,minWidth:0 }}>
                <div style={{ fontWeight:700,fontSize:12 }}>Station {record.stationId}</div>
                <div style={{ color:T.muted,fontSize:11 }}>Imported {record.importedAt ? new Date(record.importedAt).toLocaleString() : "date unavailable"}</div>
              </div>
              <button onClick={() => removeImportedResults(record.sourceId)} style={{ ...dangerBtn,padding:"6px 10px",fontSize:11 }}>Remove</button>
            </div>
          ))}
        </>
      )}
    </div>
  );
}

// ─── ADMIN SETTINGS ──────────────────────────────────────────────────────────
function AdminSettings({ state, showToast, loadState }) {
  const [label, setLabel] = useState(state.networkLabel || "My Voting Network");
  const [newKey, setNewKey] = useState("");
  const [confirmKey, setConfirmKey] = useState("");
  const [showKey, setShowKey] = useState(false);

  async function save() {
    if (newKey && newKey.length < 4) {
      showToast("Admin key must be at least 4 characters", "error");
      return;
    }
    if (newKey && newKey !== confirmKey) {
      showToast("Admin key confirmation does not match", "error");
      return;
    }

    try {
      await db.setSetting("network_label", label);
      if (newKey) await db.setSetting("admin_key", newKey);
      setNewKey("");
      setConfirmKey("");
      showToast("Settings saved", "success");
      loadState();
    } catch (e) { showToast(e.message, "error"); }
  }

  return (
    <div style={{ maxWidth: 600 }}>
      <h2 style={{ fontSize: 15, fontWeight: 700, marginBottom: 20 }}>System Settings</h2>

      <div style={{ background: T.card, border: `1px solid ${T.border}`, borderRadius: 12, padding: 22, marginBottom: 16 }}>
        <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8 }}>Network Label</div>
        <input value={label} onChange={e => setLabel(e.target.value)} style={{ ...inp, marginBottom: 12, boxSizing: "border-box", width: "100%" }} />
        <div style={{ display:"flex",alignItems:"center",justifyContent:"space-between",gap:10,marginTop:8,marginBottom:6 }}>
          <div style={{ fontSize:13,fontWeight:700 }}>Change Admin Key</div>
          <button type="button" onClick={() => setShowKey(value => !value)} style={{ ...ghostBtn,padding:"4px 10px",fontSize:11 }}>
            {showKey ? "Hide keys" : "Show keys"}
          </button>
        </div>
        <div style={{ fontSize:12,color:T.sub,marginBottom:8 }}>Leave both fields blank to keep the current key. New keys must be at least 4 characters.</div>
        <label htmlFor="new-admin-key" style={{ display:"block",fontSize:11,fontWeight:700,color:T.sub,marginBottom:4 }}>New key</label>
        <input id="new-admin-key" type={showKey ? "text" : "password"} autoComplete="new-password" value={newKey} onChange={e => setNewKey(e.target.value)} placeholder="Enter a new admin key" style={{ ...inp, marginBottom:10, fontFamily:T.font, boxSizing:"border-box", width:"100%" }} />
        <label htmlFor="confirm-admin-key" style={{ display:"block",fontSize:11,fontWeight:700,color:T.sub,marginBottom:4 }}>Confirm new key</label>
        <input id="confirm-admin-key" type={showKey ? "text" : "password"} autoComplete="new-password" value={confirmKey} onChange={e => setConfirmKey(e.target.value)} placeholder="Re-enter the new admin key" style={{ ...inp, marginBottom:14, fontFamily:T.font, boxSizing:"border-box", width:"100%" }} />
        <button onClick={save} style={goldBtn}>Save Settings</button>
      </div>

      <div style={{ background: T.card, border: `1px solid ${T.border}`, borderRadius: 12, padding: 22 }}>
        <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 4 }}>Server Info</div>
        <div style={{ fontFamily: T.font, fontSize: 12, color: T.sub, lineHeight: 2 }}>
          <div>Open sessions: {(state.sessions || []).filter(s => s.status === "open").length}</div>
          <div>Total voters: {(state.voters || []).length}</div>
          <div>Database: IndexedDB (local storage)</div>
          <div>Photos: stored in browser</div>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// STYLE CONSTANTS
// ─────────────────────────────────────────────────────────────────────────────
const inp = { background:T.surface,border:`1px solid ${T.border}`,color:T.text,padding:"10px 14px",borderRadius:12,fontSize:13,outline:"none",fontFamily:T.font,width:"100%", boxShadow:"inset 0 1px 3px rgba(18,32,51,0.03)" };
const goldBtn = { background:'linear-gradient(180deg, #0f5d94, #0d4d7c)',border:`1px solid ${T.gold}`,color:"#fff",padding:"9px 20px",borderRadius:12,fontSize:13,fontWeight:800,cursor:"pointer",letterSpacing:.2, boxShadow:"0 10px 18px rgba(13,76,125,0.18)", transition:"transform .15s ease, box-shadow .15s ease" };
const ghostBtn = { background:T.surface,border:`1px solid ${T.border}`,color:T.sub,padding:"9px 20px",borderRadius:12,fontSize:13,fontWeight:600,cursor:"pointer", boxShadow:"0 4px 12px rgba(18,32,51,0.02)" };
const dangerBtn = { background:T.crimsonDim,border:`1px solid ${T.crimson}`,color:T.crimson,padding:"9px 18px",borderRadius:12,fontSize:13,fontWeight:700,cursor:"pointer", boxShadow:"0 6px 14px rgba(180,35,24,0.08)" };
const linkBtn = { background:"none",border:"none",color:T.muted,cursor:"pointer",fontSize:13,padding:"4px 0", fontWeight:600 };

function GlobalStyles() {
  return (
    <style>{`
      * { box-sizing:border-box; }
      html { scroll-behavior: smooth; }
      body { background:${T.background}; color:${T.text}; font-family:${T.font}; }
      button, input, textarea { font-family:${T.font}; }
      button { transition: transform .15s ease, box-shadow .15s ease, border-color .15s ease; }
      button:hover:not(:disabled) { transform: translateY(-1px); }
      @keyframes toastIn { from{opacity:0;transform:translateY(-10px)} to{opacity:1;transform:none} }
      @keyframes ballotEntrance { from{opacity:0;transform:translateY(16px) scale(.985)} to{opacity:1;transform:translateY(0) scale(1)} }
      @keyframes candidateSelected { 0%{transform:scale(.98)} 55%{transform:scale(1.025);box-shadow:0 18px 42px rgba(13,77,124,.22)} 100%{transform:scale(1.01)} }
      @keyframes timerWarningPulse { 0%,100%{box-shadow:0 0 0 0 rgba(198,63,48,.08)} 50%{box-shadow:0 0 0 5px rgba(198,63,48,.12)} }
      @keyframes timerTextPulse { 0%,100%{transform:scale(1);opacity:1} 50%{transform:scale(1.08);opacity:.72} }
      @keyframes livePulse { 0%,100%{opacity:1;transform:scale(1)} 50%{opacity:.4;transform:scale(1.4)} }
      @keyframes ringPulse { 0%,100%{box-shadow:0 0 0 0 ${T.gold}40} 60%{box-shadow:0 0 0 10px transparent} }
      @keyframes shake { 0%,100%{transform:none} 20%,60%{transform:translateX(-6px)} 40%,80%{transform:translateX(6px)} }
      @keyframes spin { to{transform:rotate(360deg)} }
      @media (prefers-reduced-motion: reduce) {
        *, *::before, *::after { animation-duration:.01ms !important; animation-iteration-count:1 !important; scroll-behavior:auto !important; transition-duration:.01ms !important; }
      }
      input::placeholder,textarea::placeholder { color:${T.muted}; }
      ::-webkit-scrollbar{width:4px} ::-webkit-scrollbar-track{background:${T.surface}} ::-webkit-scrollbar-thumb{background:${T.border};border-radius:2px}
    `}</style>
  );
}