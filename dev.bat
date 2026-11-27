@echo off
title WANTASCO ELECTION SYSTEM - Dev Mode
echo.
echo  Starting WANTASCO ELECTION SYSTEM in DEVELOPMENT mode...
echo  (Hot reload enabled - changes apply instantly)
echo.

:: Start backend in new window
start "WANTASCO ELECTION SYSTEM Server" cmd /k "cd server && npm run dev"

:: Wait a moment then start frontend dev server
timeout /t 2 >nul
start "WANTASCO ELECTION SYSTEM Client" cmd /k "cd client && npm run dev"

echo.
echo  Two windows opened:
echo  - Server running on port 3000
echo  - Client dev server on port 5173
echo.
echo  Open http://localhost:5173 in your browser for development
echo  (The Vite dev server proxies API calls to port 3000)
echo.
pause
