#!/data/data/com.termux/files/usr/bin/bash
cd ~/meu-jarvis || exit 1
termux-wake-lock 2>/dev/null || true
pkill -f "server.py" 2>/dev/null || true
pkill -f "worker.js" 2>/dev/null || true
nohup npm start > jarvis.log 2>&1 &
sleep 1
echo "JARVIS APS worker rodando em background em http://127.0.0.1:8080 (log: ~/meu-jarvis/jarvis.log)"
