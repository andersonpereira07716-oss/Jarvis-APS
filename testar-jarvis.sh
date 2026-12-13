#!/data/data/com.termux/files/usr/bin/bash
set -e
API="https://jarvis-aps.onrender.com"
echo "==> [1/4] Acordando/checando /api/health..."
curl -sS -w "\nHTTP_CODE:%{http_code}\n" "$API/api/health"
echo "==> [2/4] Testando modo PESSOAL..."
curl -sS -X POST "$API/api/chat" -H "Content-Type: application/json" \
  -d '{"mode":"pessoal","message":"Responda em 1 frase curta como o JARVIS APS pode ajudar hoje."}'
echo ""
echo "==> [3/4] Testando modo ANDROID..."
curl -sS -X POST "$API/api/chat" -H "Content-Type: application/json" \
  -d '{"mode":"android","message":"Dê 1 dica técnica curta de automação em 1 frase."}'
echo ""
echo "==> [4/4] Testando modo COMERCIAL..."
curl -sS -X POST "$API/api/chat" -H "Content-Type: application/json" \
  -d '{"mode":"comercial","message":"Escreva 1 frase curta de atendimento comercial pronto para WhatsApp."}'
echo ""
