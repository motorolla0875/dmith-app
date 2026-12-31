#!/bin/bash
# Instala/actualiza el pasador de canales de Mi Tele. Se puede correr las veces que haga falta.
set -e
NG=/etc/nginx/sites-available/dmith.app
if ! grep -q tv-proxy-api.conf $NG; then
  cp $NG /root/dmith.app.nginx.bak
  sed -i 's#^\(\s*\)location /voxws {#\1include /var/www/dmith-app/deploy/tv-proxy-api.conf;\n&#' $NG
  if nginx -t; then systemctl reload nginx; echo ">> nginx listo"; else cp /root/dmith.app.nginx.bak $NG; echo ">> ERROR en nginx, dejé todo como estaba"; exit 1; fi
fi
cd /var/www/dmith-app/tv-proxy
pm2 describe tvproxy >/dev/null 2>&1 && pm2 restart tvproxy || pm2 start server.js --name tvproxy
pm2 save >/dev/null
sleep 1
curl -s https://dmith.app/api/tv/salud && echo && echo ">> Pasador de Mi Tele funcionando"
