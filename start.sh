#!/bin/bash

echo ""
echo "WANTASCO ELECTION SYSTEM - Starting"
echo ""

# Check Node.js
if ! command -v node &> /dev/null; then
    echo "[ERROR] Node.js is not installed."
    echo "Download from: https://nodejs.org (LTS version)"
    exit 1
fi

echo "[OK] Node.js $(node --version)"

# Install if needed
if [ ! -d "server/node_modules" ]; then
    echo ""
    echo "[1/2] Installing server dependencies..."
    cd server && npm install && cd ..
fi

if [ ! -d "client/node_modules" ]; then
    echo ""
    echo "[2/2] Installing client dependencies..."
    cd client && npm install && cd ..
fi

# Build client
echo ""
echo "Building client..."
cd client && npm run build && cd ..

# Get local IP
if [[ "$OSTYPE" == "darwin"* ]]; then
    LOCAL_IP=$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || echo "YOUR-IP")
else
    LOCAL_IP=$(hostname -I | awk '{print $1}')
fi

echo ""
echo "WANTASCO ELECTION SYSTEM is running!"
echo "Local:    http://localhost:3000"
echo "Network:  http://$LOCAL_IP:3000"
echo "Share the Network URL with devices on your WiFi to let them vote."
echo "│  Admin Key: VOTE-2026-ADMIN             │"
echo "└─────────────────────────────────────────┘"
echo ""

# Open browser (Mac)
if [[ "$OSTYPE" == "darwin"* ]]; then
    sleep 1 && open "http://localhost:3000" &
fi

cd server && node index.js
