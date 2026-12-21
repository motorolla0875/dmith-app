#!/bin/bash
# Instala el servidor del Corán de Adhani en el Contabo (como root):
#   cd /var/www/dmith-app && git pull && bash deploy/quran-instalar.sh
# Te pide el Client ID y el Client Secret de Quran Foundation (se escriben acá, en tu terminal, nunca en el chat).
set -e
D=/root/quran-datos; mkdir -p $D; chmod 700 $D
if [ ! -f $D/.env ] || [ "$1" = "--claves" ]; then
  read -p "Client ID de Quran Foundation: " QID
  read -s -p "Client Secret de Quran Foundation (no se ve al escribir): " QSEC; echo
  read -p "Entorno [prelive/production] (Enter = prelive): " QENV; QENV=${QENV:-prelive}
  printf "QF_CLIENT_ID=%s\nQF_CLIENT_SECRET=%s\nQF_ENV=%s\n" "$QID" "$QSEC" "$QENV" > $D/.env
  chmod 600 $D/.env
  echo "Claves guardadas en $D/.env"
fi

# nginx: /api/quran/ -> puerto 8850, y la carpeta del servidor no se puede ver desde la web
F=/etc/nginx/sites-available/dmith.app
if ! grep -q "/api/quran/" $F; then
  cp $F $F.antes-quran
  BLOQUE='    location /api/quran/ { proxy_pass http://127.0.0.1:8850; proxy_set_header Host $host; proxy_set_header X-Real-IP $remote_addr; }\n    location ^~ /quran-servidor/ { deny all; }\n'
  sed -i "0,/^\s*location \/ {/s//${BLOQUE//\//\\/}    location \/ {/" $F
  if nginx -t 2>/dev/null; then systemctl reload nginx; echo "nginx listo"; else cp $F.antes-quran $F; echo "ERROR: nginx no aceptó el cambio, se dejó como estaba"; exit 1; fi
fi

pm2 delete quran >/dev/null 2>&1 || true
pm2 start /var/www/dmith-app/quran-servidor/server.js --name quran --max-memory-restart 200M
pm2 save >/dev/null
sleep 2
echo "Prueba:"; curl -s http://127.0.0.1:8850/api/quran/ok; echo
curl -s "http://127.0.0.1:8850/api/quran/reciters" | head -c 300; echo
