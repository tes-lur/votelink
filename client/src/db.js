// ─── IndexedDB wrapper for fast offline storage ─────────────────────────────

const DB_NAME = 'VoteLinkDB';
const DB_VERSION = 2;

let db = null;
let dbReady = false;

// ─── Open database ──────────────────────────────────────────────────────────
export function openDB() {
  return new Promise((resolve, reject) => {
    if (db && dbReady) {
      resolve(db);
      return;
    }

    // Delete old version if exists and create fresh
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const database = event.target.result;
      
      // Delete existing stores if they exist (clean slate)
      const stores = ['sessions', 'positions', 'candidates', 'voters', 'votes', 'registered_voters', 'guest_voters', 'activity', 'settings'];
      stores.forEach(storeName => {
        if (database.objectStoreNames.contains(storeName)) {
          database.deleteObjectStore(storeName);
        }
      });
      
      // Create stores with indexes
      const sessionStore = database.createObjectStore('sessions', { keyPath: 'id' });
      sessionStore.createIndex('status', 'status', { unique: false });
      sessionStore.createIndex('created_at', 'created_at', { unique: false });
      
      const positionStore = database.createObjectStore('positions', { keyPath: 'id' });
      positionStore.createIndex('session_id', 'session_id', { unique: false });
      
      const candidateStore = database.createObjectStore('candidates', { keyPath: 'id' });
      candidateStore.createIndex('position_id', 'position_id', { unique: false });
      
      const voterStore = database.createObjectStore('voters', { keyPath: 'id' });
      voterStore.createIndex('created_at', 'created_at', { unique: false });
      
      const voteStore = database.createObjectStore('votes', { keyPath: 'id' });
      voteStore.createIndex('session_id', 'session_id', { unique: false });
      voteStore.createIndex('position_id', 'position_id', { unique: false });
      voteStore.createIndex('voter_id', 'voter_id', { unique: false });
      voteStore.createIndex('position_voter', ['position_id', 'voter_id'], { unique: true });
      
      const regStore = database.createObjectStore('registered_voters', { keyPath: 'qr_code' });
      regStore.createIndex('has_voted', 'has_voted', { unique: false });
      
      const guestStore = database.createObjectStore('guest_voters', { keyPath: 'id' });
      guestStore.createIndex('has_voted', 'has_voted', { unique: false });
      
      database.createObjectStore('activity', { keyPath: 'id', autoIncrement: true });
      database.createObjectStore('settings', { keyPath: 'key' });
      
      console.log('[DB] Database created with all indexes');
    };

    request.onsuccess = (event) => {
      db = event.target.result;
      dbReady = true;
      initSettings().then(() => resolve(db)).catch(reject);
    };

    request.onerror = (event) => {
      console.error('[DB] Open error:', event.target.error);
      reject(event.target.error);
    };
  });
}

// ─── Settings ──────────────────────────────────────────────────────────────
async function initSettings() {
  if (!await getSetting("admin_key_setup_complete")) {
    await deleteSetting("admin_key");
    await setSetting("admin_key_setup_complete", true);
  }

  const defaults = {
    'network_label': 'My Voting Network',
  };
  for (const [key, value] of Object.entries(defaults)) {
    const existing = await getSetting(key);
    if (!existing) {
      await setSetting(key, value);
    }
  }
}

export async function getSetting(key) {
  if (!dbReady) await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('settings', 'readonly');
    const store = tx.objectStore('settings');
    const request = store.get(key);
    request.onsuccess = () => resolve(request.result?.value || null);
    request.onerror = () => reject(request.error);
  });
}

export async function setSetting(key, value) {
  if (!dbReady) await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('settings', 'readwrite');
    const store = tx.objectStore('settings');
    const request = store.put({ key, value });
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

async function deleteSetting(key) {
  if (!dbReady) await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('settings', 'readwrite');
    const request = tx.objectStore('settings').delete(key);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

// ─── Generic helpers ──────────────────────────────────────────────────────
function getAll(storeName) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const request = store.getAll();
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error);
  });
}

function getOne(storeName, id) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const request = store.get(id);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error);
  });
}

function putOne(storeName, data) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const request = store.put(data);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

function deleteOne(storeName, id) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const request = store.delete(id);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

function getByIndex(storeName, indexName, value) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const index = store.index(indexName);
    const request = index.getAll(value);
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error);
  });
}

function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

// ─── Session functions ──────────────────────────────────────────────────────
export async function getSessions() {
  if (!dbReady) await openDB();
  const sessions = await getAll('sessions');
  return sessions.sort((a, b) => b.created_at - a.created_at);
}

export async function createSession({ title, description, voteCap }) {
  if (!dbReady) await openDB();
  const id = generateId();
  const session = {
    id,
    title,
    description: description || '',
    status: 'setup',
    vote_cap: voteCap || null,
    created_at: Date.now(),
    opened_at: null,
    closed_at: null
  };
  await putOne('sessions', session);
  await putOne('activity', { type: 'session', message: `Session "${title}" created`, ts: Date.now() });
  return id;
}

export async function duplicateSession(sessionId, newTitle) {
  if (!dbReady) await openDB();
  const session = await getOne('sessions', sessionId);
  if (!session) throw new Error('Session not found');

  const newId = generateId();
  const newSession = {
    id: newId,
    title: newTitle || `${session.title} (Copy)`,
    description: session.description,
    status: 'setup',
    vote_cap: session.vote_cap,
    created_at: Date.now(),
    opened_at: null,
    closed_at: null
  };
  await putOne('sessions', newSession);

  const positions = await getByIndex('positions', 'session_id', sessionId);
  for (const pos of positions) {
    const newPosId = generateId();
    await putOne('positions', {
      id: newPosId,
      session_id: newId,
      title: pos.title,
      sort_order: pos.sort_order
    });
    
    const candidates = await getByIndex('candidates', 'position_id', pos.id);
    for (const c of candidates) {
      await putOne('candidates', {
        id: generateId(),
        position_id: newPosId,
        name: c.name,
        post: c.post,
        bio: c.bio,
        photo_path: c.photo_path
      });
    }
  }

  await putOne('activity', { type: 'session', message: `Session "${session.title}" duplicated`, ts: Date.now() });
  return newId;
}

export async function updateSessionStatus(sessionId, status) {
  if (!dbReady) await openDB();
  const session = await getOne('sessions', sessionId);
  if (!session) throw new Error('Session not found');
  
  const now = Date.now();
  session.status = status;
  if (status === 'open') session.opened_at = now;
  if (status === 'closed') session.closed_at = now;
  if (status === 'archived') session.closed_at = now;
  
  await putOne('sessions', session);
  await putOne('activity', { type: 'session', message: `Session "${session.title}" ${status}`, ts: Date.now() });
}

export async function deleteSession(sessionId) {
  if (!dbReady) await openDB();
  const session = await getOne('sessions', sessionId);
  if (!session) throw new Error('Session not found');
  
  const positions = await getByIndex('positions', 'session_id', sessionId);
  for (const pos of positions) {
    const votes = await getByIndex('votes', 'position_id', pos.id);
    for (const v of votes) await deleteOne('votes', v.id);
    const candidates = await getByIndex('candidates', 'position_id', pos.id);
    for (const c of candidates) await deleteOne('candidates', c.id);
    await deleteOne('positions', pos.id);
  }
  await deleteOne('sessions', sessionId);
  await putOne('activity', { type: 'session', message: `Session "${session.title}" deleted`, ts: Date.now() });
}

// ─── Position functions ─────────────────────────────────────────────────────
export async function addPosition(sessionId, title) {
  if (!dbReady) await openDB();
  const id = generateId();
  const positions = await getByIndex('positions', 'session_id', sessionId);
  await putOne('positions', {
    id,
    session_id: sessionId,
    title,
    sort_order: positions.length
  });
  return id;
}

export async function deletePosition(positionId) {
  if (!dbReady) await openDB();
  const votes = await getByIndex('votes', 'position_id', positionId);
  for (const v of votes) await deleteOne('votes', v.id);
  const candidates = await getByIndex('candidates', 'position_id', positionId);
  for (const c of candidates) await deleteOne('candidates', c.id);
  await deleteOne('positions', positionId);
}

// ─── Candidate functions ────────────────────────────────────────────────────
export async function addCandidate(positionId, { name, post, bio, photoPath }) {
  if (!dbReady) await openDB();
  const id = generateId();
  await putOne('candidates', {
    id,
    position_id: positionId,
    name,
    post: post || '',
    bio: bio || '',
    photo_path: photoPath || null
  });
  await putOne('activity', { type: 'candidate', message: `Candidate "${name}" added`, ts: Date.now() });
  return id;
}

export async function deleteCandidate(candidateId) {
  if (!dbReady) await openDB();
  await deleteOne('candidates', candidateId);
}

// ─── Voter functions ──────────────────────────────────────────────────────
export async function registerVoter(id, name) {
  if (!dbReady) await openDB();
  await putOne('voters', { id, name, created_at: Date.now() });
  await putOne('activity', { type: 'voter', message: `Voter "${name}" checked in`, ts: Date.now() });
}

export async function removeVoter(voterId) {
  if (!dbReady) await openDB();
  await deleteOne('voters', voterId);
}

// ─── Vote functions ────────────────────────────────────────────────────────
export async function castVote(sessionId, positionId, candidateId, voterId) {
  if (!dbReady) await openDB();
  
  const session = await getOne('sessions', sessionId);
  if (!session) throw new Error('Session not found');
  if (session.status !== 'open') throw new Error('Session is not open');
  
  if (session.vote_cap) {
    const votes = await getByIndex('votes', 'session_id', sessionId);
    const uniqueVoters = new Set(votes.map(v => v.voter_id));
    if (uniqueVoters.size >= session.vote_cap) throw new Error('Vote cap reached');
  }
  
  const voter = await getOne('voters', voterId);
  if (!voter) throw new Error('Voter not registered');
  
  // Check if already voted for this position
  const allVotes = await getByIndex('votes', 'position_id', positionId);
  const existing = allVotes.find(v => v.voter_id === voterId);
  
  if (existing) {
    existing.candidate_id = candidateId;
    existing.cast_at = Date.now();
    await putOne('votes', existing);
  } else {
    await putOne('votes', {
      id: generateId(),
      session_id: sessionId,
      position_id: positionId,
      candidate_id: candidateId,
      voter_id: voterId,
      cast_at: Date.now()
    });
  }
  
  const registered = await getOne('registered_voters', voterId);
  if (registered) {
    registered.has_voted = 1;
    await putOne('registered_voters', registered);
  }
  
  const guest = await getOne('guest_voters', voterId);
  if (guest) {
    guest.has_voted = 1;
    await putOne('guest_voters', guest);
  }
  
  await putOne('activity', { type: 'vote', message: `Vote cast by "${voter.name}"`, ts: Date.now() });
}

export async function castVotesBatch(votes) {
  if (!dbReady) await openDB();
  for (const v of votes) {
    await castVote(v.sessionId, v.positionId, v.candidateId, v.voterId);
  }
}

// ─── Registered voters ─────────────────────────────────────────────────────
export async function clearRegisteredVoters() {
  if (!dbReady) await openDB();
  const all = await getAll('registered_voters');
  for (const v of all) {
    await deleteOne('registered_voters', v.qr_code);
  }
}

export async function upsertVoter(qr_code, full_name, olevel_class, alevel_class, class_name, gender, reg_no) {
  if (!dbReady) await openDB();
  await putOne('registered_voters', {
    qr_code,
    full_name,
    olevel_class: olevel_class || '',
    alevel_class: alevel_class || '',
    class: class_name || '',
    gender: gender || '',
    reg_no: reg_no || '',
    has_voted: 0
  });
}

export async function getVoterByQR(qr_code) {
  if (!dbReady) await openDB();
  return await getOne('registered_voters', qr_code);
}

export async function getRegisteredVoters() {
  if (!dbReady) await openDB();
  const voters = await getAll('registered_voters');
  return voters.sort((a, b) => a.full_name.localeCompare(b.full_name));
}

export async function resetAllVotes() {
  if (!dbReady) await openDB();
  const allVotes = await getAll('votes');
  for (const v of allVotes) await deleteOne('votes', v.id);
  
  const registered = await getAll('registered_voters');
  for (const v of registered) {
    v.has_voted = 0;
    await putOne('registered_voters', v);
  }
  
  const guests = await getAll('guest_voters');
  for (const v of guests) {
    v.has_voted = 0;
    await putOne('guest_voters', v);
  }
  
  const voters = await getAll('voters');
  for (const v of voters) await deleteOne('voters', v.id);
  
  await putOne('activity', { type: 'admin', message: 'All votes reset', ts: Date.now() });
}

// ─── Guest voters ──────────────────────────────────────────────────────────
export async function registerGuest(id, name, photo) {
  if (!dbReady) await openDB();
  await putOne('guest_voters', { id, name: name || 'Guest', photo: photo || '', created_at: Date.now(), has_voted: 0 });
  await putOne('activity', { type: 'guest', message: `Guest voter "${name || 'Guest'}" registered`, ts: Date.now() });
}

export async function getGuestVoter(id) {
  if (!dbReady) await openDB();
  return await getOne('guest_voters', id);
}

export async function getGuestVoters() {
  if (!dbReady) await openDB();
  return await getAll('guest_voters');
}

// ─── Get full state ────────────────────────────────────────────────────────
export async function getFullState() {
  if (!dbReady) await openDB();
  
  const sessions = await getSessions();
  const voters = await getAll('voters');
  const activity = await getAll('activity');
  const networkLabel = await getSetting('network_label');
  
  const fullSessions = [];
  for (const session of sessions) {
    const positions = await getByIndex('positions', 'session_id', session.id);
    const fullPositions = [];
    
    for (const pos of positions) {
      const candidates = await getByIndex('candidates', 'position_id', pos.id);
      const votes = await getByIndex('votes', 'position_id', pos.id);
      const votesMap = {};
      votes.forEach(v => { votesMap[v.voter_id] = v.candidate_id; });
      
      fullPositions.push({
        id: pos.id,
        title: pos.title,
        candidates: candidates.map(c => ({
          id: c.id,
          name: c.name,
          post: c.post,
          bio: c.bio,
          photo: c.photo_path
        })),
        votes: votesMap
      });
    }
    
    const allVotes = await getByIndex('votes', 'session_id', session.id);
    const totalVotes = new Set(allVotes.map(v => v.voter_id)).size;
    
    fullSessions.push({
      id: session.id,
      title: session.title,
      description: session.description,
      status: session.status,
      voteCap: session.vote_cap,
      positions: fullPositions,
      totalVotes,
      createdAt: session.created_at,
      openedAt: session.opened_at,
      closedAt: session.closed_at
    });
  }
  
  const votersFull = voters.map(v => ({
    id: v.id,
    name: v.name,
    createdAt: v.created_at,
    votedInSession: {}
  }));
  
  return {
    sessions: fullSessions,
    voters: votersFull,
    activity: activity.sort((a, b) => b.ts - a.ts).slice(0, 100),
    networkLabel: networkLabel || 'My Voting Network'
  };
}

// ─── Export results CSV ─────────────────────────────────────────────────────
export async function exportResultsCSV() {
  if (!dbReady) await openDB();
  
  const state = await getFullState();
  const registered = await getAll('registered_voters');
  const guestVoters = await getAll('guest_voters');
  
  const voterMap = {};
  registered.forEach(v => { voterMap[v.qr_code] = v; });
  guestVoters.forEach(v => { voterMap[v.id] = v; });
  
  let csv = "Session,Position,Voter Name,Voter Class,Voter Gender,Candidate\n";
  
  for (const session of state.sessions) {
    for (const pos of session.positions) {
      for (const [voterId, candidateId] of Object.entries(pos.votes || {})) {
        const voter = voterMap[voterId] || { full_name: voterId, class: 'Unknown', gender: 'Unknown' };
        const candidate = pos.candidates.find(c => c.id === candidateId);
        csv += `"${session.title}","${pos.title}","${voter.full_name || voterId}","${voter.class || 'Unknown'}","${voter.gender || 'Unknown'}","${candidate?.name || 'Unknown'}"\n`;
      }
    }
  }
  
  if (csv === "Session,Position,Voter Name,Voter Class,Voter Gender,Candidate\n") {
    csv += "No votes recorded\n";
  }
  
  return csv;
}

// ─── Get results ────────────────────────────────────────────────────────────
export async function getResults() {
  if (!dbReady) await openDB();
  const state = await getFullState();
  
  return state.sessions.map(session => {
    const positions = session.positions.map(pos => {
      const candidateVotes = {};
      pos.candidates.forEach(c => {
        candidateVotes[c.id] = 0;
      });
      Object.values(pos.votes || {}).forEach(candidateId => {
        if (candidateVotes[candidateId] !== undefined) candidateVotes[candidateId]++;
      });
      const candidates = pos.candidates.map(c => ({
        id: c.id,
        name: c.name,
        post: c.post,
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
}

// ─── Get activity ───────────────────────────────────────────────────────────
export async function getActivity() {
  if (!dbReady) await openDB();
  const activity = await getAll('activity');
  return activity.sort((a, b) => b.ts - a.ts).slice(0, 100);
}