#!/bin/bash
# Instala/actualiza el sistema de bandas de Piano Game 3. Se puede correr las veces que haga falta.
set -e
mkdir -p /srv/bandas/privado /srv/bandas/publico
chmod 700 /srv/bandas/privado; chmod 755 /srv/bandas /srv/bandas/publico
command -v ffmpeg >/dev/null || { apt-get update -qq && apt-get install -y -qq ffmpeg; }
if [ ! -x /srv/bandas/venv/bin/python3 ]; then
  apt-get install -y -qq python3-venv >/dev/null 2>&1 || true
  python3 -m venv /srv/bandas/venv
fi
/srv/bandas/venv/bin/python3 -c "import librosa, PIL" 2>/dev/null || /srv/bandas/venv/bin/pip install -q numpy librosa soundfile pillow
[ -f /srv/bandas/privado/config.json ] || echo '{"googleClientId":"","admins":["dmith.builds@gmail.com"]}' > /srv/bandas/privado/config.json
NG=/etc/nginx/sites-available/dmith.app
if ! grep -q bandas-api.conf $NG; then
  cp $NG /root/dmith.app.nginx.bak
  sed -i 's#^\(\s*\)location /voxws {#\1include /var/www/dmith-app/deploy/bandas-api.conf;\n&#' $NG
  if ! nginx -t; then cp /root/dmith.app.nginx.bak $NG; echo ">> ERROR en nginx, dejé todo como estaba"; exit 1; fi
fi
nginx -t && systemctl reload nginx && echo ">> nginx listo"
cd /var/www/dmith-app/bandas-servidor
npm install --omit=dev --no-audit --no-fund -s
git checkout -- package-lock.json 2>/dev/null || true
pm2 describe bandas >/dev/null 2>&1 && pm2 restart bandas || pm2 start server.js --name bandas
pm2 save >/dev/null
sleep 1
curl -s https://dmith.app/api/bandas/salud && echo && echo ">> Bandas funcionando"
