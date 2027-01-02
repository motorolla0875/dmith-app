#!/bin/bash
# Instala/actualiza Tokka (antes PuntosYa). Se puede correr las veces que haga falta.
set -e
mkdir -p /root/puntos-datos && chmod 700 /root/puntos-datos
NG=/etc/nginx/sites-available/dmith.app
cp $NG /root/dmith.app.nginx.bak
if ! grep -q puntos-api.conf $NG; then
  sed -i 's#^\(\s*\)location /voxws {#\1include /var/www/dmith-app/deploy/puntos-api.conf;\n&#' $NG
fi
if nginx -t; then systemctl reload nginx; echo ">> nginx listo"; else cp /root/dmith.app.nginx.bak $NG; echo ">> ERROR en nginx, dejé todo como estaba"; exit 1; fi
cd /var/www/dmith-app/puntos-servidor
pm2 describe puntos >/dev/null 2>&1 && pm2 restart puntos || pm2 start server.js --name puntos
pm2 save >/dev/null
sleep 1
curl -s https://dmith.app/api/tokka/salud && echo
echo ">> Tokka funcionando en https://dmith.app/tokka/  Tu clave del panel:"
node -e 'console.log(require("/root/puntos-datos/config.json").adminClave)'
