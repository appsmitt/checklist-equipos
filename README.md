# Check list de equipos MITT

App web para el check list diario de equipos (camioneta, grúa horquilla, retroexcavadora, camión pluma)
con el cuestionario de Fatiga y Somnolencia. Publicada en **https://apps.mitt.cl/checklist/**.

- `app/` — la página (se publica sola en el cPanel con cada cambio en `main`).
- `apps-script/Codigo.gs` — la API en Google Apps Script (cuenta apps@mitt.cl). Se pega a mano en el editor
  del Sheet "Registro check list camionetas" y se publica con *Gestionar implementaciones → Nueva versión*.
- `.github/workflows/publicar.yml` — sube `app/` por FTP. Requiere los secrets `FTP_SERVIDOR`, `FTP_USUARIO`
  y `FTP_CLAVE` de una cuenta FTP limitada a la carpeta `apps.mitt.cl/checklist`.
