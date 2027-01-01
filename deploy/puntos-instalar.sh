#!/bin/bash
# Instala/actualiza PuntosYa (prueba). Se puede correr las veces que haga falta.
set -e
mkdir -p /root/puntos-datos && chmod 700 /root/puntos-datos
NG=/etc/nginx/sites-available/dmith.app
if ! grep -q puntos-api.conf $NG; then
  cp $NG /root/dmith.app.nginx.bak
  sed -i 's#^\(\s*\)location /voxws {#\1include /var/www/dmith-app/deploy/puntos-api.conf;\n&#' $NG
  if nginx -t; then systemctl reload nginx; echo ">> nginx listo"; else cp /root/dmith.app.nginx.bak $NG; echo ">> ERROR en nginx, dejé todo como estaba"; exit 1; fi
fi
cd /var/www/dmith-app/puntos-servidor
pm2 describe puntos >/dev/null 2>&1 && pm2 restart puntos || pm2 start server.js --name puntos
pm2 save >/dev/null
sleep 1
curl -s https://dmith.app/api/puntos/salud && echo
echo ">> PuntosYa funcionando. Tu clave del panel:"
node -e 'console.log(require("/root/puntos-datos/config.json").adminClave)'
