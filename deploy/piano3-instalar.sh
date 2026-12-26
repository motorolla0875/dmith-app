#!/bin/bash
# Música de Piano Game 3: deja que el juego (web y app) descargue las canciones de dmith.app/piano3/
#   cd /var/www/dmith-app && git pull && bash deploy/piano3-instalar.sh
set -e
F=/etc/nginx/sites-available/dmith.app
if ! grep -q "location /piano3/" $F; then
  cp $F $F.antes-piano3
  BLOQUE='    location /piano3/ { add_header Access-Control-Allow-Origin * always; add_header Cache-Control "public, max-age=2592000"; try_files $uri =404; }\n'
  sed -i "0,/^\s*location \/ {/s//${BLOQUE//\//\\/}    location \/ {/" $F
  if nginx -t 2>/dev/null; then systemctl reload nginx; echo "Listo: música de Piano Game 3 habilitada"; else cp $F.antes-piano3 $F; echo "ERROR: nginx no aceptó el cambio, se dejó como estaba"; exit 1; fi
else
  echo "Ya estaba habilitado"
fi
curl -sI https://dmith.app/piano3/music/drive.mp3 | grep -i -e "^HTTP" -e access-control
