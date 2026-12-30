#!/bin/bash
# Configura los mails de Bandas (Gmail con contraseña de aplicación). La contraseña queda solo en el servidor.
set -e
F=/srv/bandas/privado/config.json
read -rp "Mail de Gmail que envía los avisos [dmith.builds@gmail.com]: " U; U=${U:-dmith.builds@gmail.com}
read -rsp "Contraseña de aplicación de Gmail (16 letras, no se muestra): " P; echo
P=$(echo "$P" | tr -d ' ')
[ ${#P} -ge 16 ] || { echo ">> La contraseña tiene que tener 16 letras. No cambié nada."; exit 1; }
SMTP_U="$U" SMTP_P="$P" python3 - "$F" <<'PY'
import json, os, sys
f = sys.argv[1]
try: c = json.load(open(f))
except Exception: c = {}
c["smtpUser"] = os.environ["SMTP_U"]; c["smtpPass"] = os.environ["SMTP_P"]
c.setdefault("admins", ["dmith.builds@gmail.com"])
json.dump(c, open(f, "w")); os.chmod(f, 0o600)
PY
pm2 restart bandas >/dev/null && echo ">> Mails configurados. Entrá a dmith.app/bandas/admin y tocá 'Probar mail'."
