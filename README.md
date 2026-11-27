# WANTASCO ELECTION SYSTEM
### Self-hosted real-time network voting system

---

## What this is

WANTASCO ELECTION SYSTEM serves its page from one machine over your local network. Each
browser stores its own election data locally. Opening the network link on another device
does not share sessions or votes with the host browser.

---

## Requirements

- **Node.js** (version 18 or higher) — download from https://nodejs.org (choose LTS)
- **Python 3.12** — used by `convert_roster.py` to convert Excel rosters; `setup.bat` installs it on Windows
- A Windows, Mac, or Linux computer
- WiFi network (for other devices to connect)

The voting server needs Node.js. Python is only used by the optional roster conversion
utility. No separate database software is needed.

---

## First-time setup

### Windows
```
1. Copy the project folder to the new PC.
2. Connect to the internet for the first setup.
3. Double-click setup.bat. It sets the current user's PowerShell execution policy to
  RemoteSigned only if the effective policy is Restricted, installs Node.js LTS (18
  or later) and Python 3.12 with winget if needed, then installs the locked
  server/client dependencies and Python packages used by the roster conversion tool.
4. When setup finishes, choose **Y** to start the system now, or **N** to start it later
   by double-clicking start.bat. The browser opens automatically when the system is ready.
5. On first open, create an admin key with at least 8 characters. The key is stored in that
   browser’s local database; each browser/device has its own local data and key.
```

If winget is not available, install Node.js LTS (18 or later) from https://nodejs.org
and Python 3.12 from https://www.python.org/downloads/, reopen the terminal, and run
setup.bat again. Installers may request administrator approval depending on the PC's
Windows configuration.

### Mac / Linux
```bash
chmod +x start.sh
./start.sh
```

### Manual (any OS)
```bash
# Install server dependencies
cd server
npm install

# Install client dependencies
cd ../client
npm install

# Build the client
npm run build

# Start the server
cd ../server
node index.js
```

---

## Running the system

After starting, you will see something like:

```
WANTASCO ELECTION SYSTEM — Server Ready
Local:   http://localhost:3000
Network: http://192.168.1.5:3000
```

- **This machine**: open `http://localhost:3000`
- **Other devices on WiFi**: open `http://192.168.1.5:3000` (use YOUR machine's IP)
- The IP shown in your terminal is the one to share

---

## How to find your IP address

**Windows**: Open Command Prompt → type `ipconfig` → look for "IPv4 Address"

**Mac**: System Settings → Network → your WiFi connection → shows IP

**Linux**: Open terminal → type `hostname -I`

It will look like `192.168.x.x` or `10.0.x.x`

---

## How the system works

### For voters (any device on the network)
1. Open the URL in a browser
2. Enter your name to check in
3. Click "Enter Session" on any open session
4. Select your candidate for each position
5. Votes are stored in the current browser's local database; they do not sync to other devices

### For admins (requires admin key)
1. Click the 🔒 ADMIN button (top right)
2. Enter the admin key you configured on first launch
3. You now have access to:

---

## Admin features

### Sessions
- Create a session with a title, description, and optional **vote cap**
- Vote cap = maximum total votes allowed (e.g. set to 500 to cap at 500)
- Move sessions through: **Setup → Open → Closed**
- Only "Open" sessions accept votes
- Multiple sessions can run simultaneously

### Positions & Candidates
- Inside each session, add positions (e.g. "President", "Secretary General")
- For each position, add candidates with:
  - Full name
  - Post being contested
  - Short bio
  - Photo (uploaded from your computer, stored in `/uploads` folder)
- Candidates display as photo cards on the voting screen

### Real-time analytics
- Live vote counts per candidate
- Progress bars showing vote distribution
- Vote cap progress ring
- Voter participation tracker
- Full activity log

### Voter management
- See all checked-in voters
- See which sessions each voter has participated in
- Remove voters if needed

### Results Intake
- Export a station's local tally as a JSON file from **Results Intake**.
- On the receiving station, choose the matching session and import the JSON file.
- The election title, position names, and candidate names must match the source session.
- Importing the same station's file again replaces its earlier tally; it does not add it twice.
- Imported files contain candidate totals only, not voter identities. The system cannot detect
  the same voter voting at more than one station, so assign non-overlapping voter groups.
- Exported results contain only votes recorded locally on that browser, not tallies imported
  from other stations. Import each station's file once into the results station.

---

## Changing the admin key

**From the UI**:
Admin Panel → Settings → "Change Admin Key" → enter and confirm the new key → Save.

The browser app stores its key in that browser’s IndexedDB. The separate server API uses
`VOTELINK_ADMIN_KEY` to initialize its admin key on first database creation. Set it in the
server process environment before starting the server; do not put the value in source code.
On the first server startup after upgrading, any previous server API key is cleared; set
`VOTELINK_ADMIN_KEY` before starting if you use those API routes.

---

## File structure

```
votelink/
├── server/
│   ├── index.js          ← Express + WebSocket server
│   ├── db.js             ← All database logic (SQLite)
│   ├── package.json
│   └── votelink.db       ← Created automatically on first run
├── client/
│   ├── src/
│   │   ├── App.jsx       ← Full React UI
│   │   ├── api.js        ← All API calls + WebSocket
│   │   └── main.jsx
│   ├── dist/             ← Built files (created by npm run build)
│   ├── index.html
│   ├── vite.config.js
│   └── package.json
├── uploads/              ← Candidate photos stored here
├── setup.bat             ← First-time setup (Windows)
├── start.bat             ← Launch server (Windows)
├── start.sh              ← Launch server (Mac/Linux)
├── dev.bat               ← Development mode with hot reload
└── README.md
```

---

## Network access and data sync

The Node.js server hosts the website and makes it reachable to devices on the local network.
The current frontend stores sessions and votes in browser IndexedDB, separately for each
device and browser origin. Using the same network URL does not synchronize those databases.

For a multi-station election, use **Results Intake** to combine exported station tallies.

---

## Data storage and backup

The active browser app stores election sessions, candidates, voter records, settings, and votes
in that browser's IndexedDB. Candidate photos uploaded through the active frontend are stored
with its local browser data. The server's SQLite database and API routes are separate from the
current frontend data path.

Use the session JSON export to transfer session definitions and **Results Intake** to export
station tallies. Results JSON is an aggregate tally, not a full database backup: it does not
contain voter identities or enough information to restore the original browser database.

---

## Running on XAMPP

If you prefer to use XAMPP:

1. Install XAMPP and start Apache
2. Copy the entire `votelink` folder to `C:\xampp\htdocs\votelink`
3. Open XAMPP Shell and navigate there:
   ```
   cd C:\xampp\htdocs\votelink
   ```
4. Follow the manual setup steps above (Node.js still required for the server)
5. The server runs on port 3000, not Apache's port 80 — that's fine

Note: WANTASCO ELECTION SYSTEM uses Node.js for its server, not PHP/Apache. XAMPP's Apache is not
used. You're just using XAMPP as a convenient place to store and run it.

---

## Firewall note

If other devices can't connect, Windows Firewall may be blocking port 3000.

**Fix**: Windows Security → Firewall → Advanced Settings → Inbound Rules →
New Rule → Port → TCP → 3000 → Allow

Or temporarily: `netsh advfirewall firewall add rule name="WANTASCO ELECTION SYSTEM" dir=in action=allow protocol=TCP localport=3000`

---

## Development mode

To run with hot reload (code changes apply instantly without rebuild):

```
dev.bat           (Windows)
```

Or manually:
```bash
# Terminal 1
cd server && npm run dev

# Terminal 2
cd client && npm run dev
# Then open http://localhost:5173
```

---

---

*WANTASCO ELECTION SYSTEM — Built for local network deployment*
