#!/bin/bash
# Instala/actualiza el ranking mundial de Piano Game 3. Se puede correr las veces que haga falta.
set -e
mkdir -p /root/piano3-datos && chmod 700 /root/piano3-datos
NG=/etc/nginx/sites-available/dmith.app
if ! grep -q piano3-ranking-api.conf $NG; then
  cp $NG /root/dmith.app.nginx.bak
  sed -i 's#^\(\s*\)location /voxws {#\1include /var/www/dmith-app/deploy/piano3-ranking-api.conf;\n&#' $NG
  if nginx -t; then systemctl reload nginx; echo ">> nginx listo"; else cp /root/dmith.app.nginx.bak $NG; echo ">> ERROR en nginx, dejé todo como estaba"; exit 1; fi
fi
cd /var/www/dmith-app/piano3-ranking
pm2 describe piano3rank >/dev/null 2>&1 && pm2 restart piano3rank || pm2 start server.js --name piano3rank
pm2 save >/dev/null
sleep 1
curl -s https://dmith.app/api/piano3/salud && echo && echo ">> Ranking de Piano Game 3 funcionando"
