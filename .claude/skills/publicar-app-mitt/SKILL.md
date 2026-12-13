---
name: publicar-app-mitt
description: Publicar cambios de una app web de MITT alojada en apps.mitt.cl (cPanel por FTP con GitHub Actions) y su backend en Google Apps Script. Usar siempre que Diego pida aplicar, publicar o subir un cambio a la app de check list u otra app en apps.mitt.cl, o cuando diga que no ve un cambio en el celular.
---

# Publicar app MITT (apps.mitt.cl)

## Cómo está armado
- Frontend: carpeta `app/` del repo. Cada push a `main` que toque `app/**` se sube por FTP con
  `.github/workflows/publicar.yml` (FTPS a `ftp.mitt.cl`, cuenta limitada a la carpeta de la app).
- Backend: Google Apps Script (cuenta apps@mitt.cl). La copia está en `apps-script/Codigo.gs` y **no se publica sola**.
- Es el sitio de la empresa: nunca tocar nada fuera de la carpeta de la app (p. ej. `apps.mitt.cl/checklist`).

## Pasos para publicar un cambio del frontend
1. Editar `app/index.html` (u otros archivos de `app/`).
2. **Subir `APP_VER`** (constante al final del script, formato `AAAA-MM-DD` + letra: `2026-12-12a`, `…b`).
   Sin esto, los celulares con la app instalada no se enteran del cambio.
3. Probar antes de publicar (Playwright con la API simulada; Chromium ya está instalado). Si hay PDF, generar uno de ejemplo
   sirviendo html2canvas/jspdf desde npm, porque cdnjs está bloqueado en el entorno.
4. Commit en la rama de trabajo, push, y push a `main`: `git push origin <rama>:main`.
5. Esperar el despliegue y confirmar que terminó bien (no usar `sleep` suelto):
   ```bash
   until s=$(gh api "repos/<owner>/<repo>/actions/runs?per_page=1" --jq '.workflow_runs[0]|"\(.head_sha[0:7]) \(.status) \(.conclusion)"'); [[ $s == $(git rev-parse --short=7 HEAD)*completed* ]]; do sleep 5; done; echo $s
   ```
   Debe terminar en `completed success`.
6. Actualizar `CLAUDE.md` si cambió una regla de negocio o la estructura.
7. Avisar a Diego en pocas líneas qué cambió y si debe hacer algo él.

## Si el cambio toca el backend (Apps Script)
- Editar `apps-script/Codigo.gs`, validar sintaxis: `node -e "new Function(require('fs').readFileSync('apps-script/Codigo.gs','utf8'))"`.
- Mandarle el archivo a Diego (SendUserFile) con estos pasos:
  1. Pegar el contenido en el editor del proyecto (cuenta apps@) y guardar.
  2. *Implementar → Gestionar implementaciones → ✏️ → Versión: Nueva versión → Implementar*.
     **Nunca crear una implementación nueva**: cambia la URL /exec y la app deja de conectarse.
  3. Si usa un servicio nuevo (MailApp, Drive…), aceptar el permiso que pide.
- Si el frontend depende del backend nuevo, decirle que la función no andará hasta que actualice el script.

## "No veo el cambio en el celular"
1. Confirmar que el despliegue terminó en `success`.
2. Pedir que abra `apps.mitt.cl/<app>/?v=N` en el navegador (no el ícono).
   - Si ahí se ve: es una copia vieja guardada en el celular o en el ícono de inicio. Revisar que `APP_VER` se haya subido.
     Si el ícono se instaló antes de la recarga automática por versión, hay que borrarlo y reinstalar desde el botón INSTALAR.
   - Si tampoco se ve: está abriendo otra dirección (app antigua); pedir la URL que aparece en el navegador.

## Reglas
- Pasar a `main` solo cuando Diego pidió aplicar o publicar el cambio. Para demos, trabajar en una copia en el scratchpad y mostrar capturas.
- No subir archivos de prueba (PDF de ejemplo, capturas) al repo: dejarlos en el scratchpad.
- Si se cambian íconos, renombrar los archivos (`icon-512-v2.png`) y actualizar manifest e index.
