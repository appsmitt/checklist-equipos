# Check list de equipos MITT — contexto del proyecto

Responder siempre en español, directo y breve. Usuario: Diego Galleguillos (supervisor MITT, faena DMH).

## Qué es
App web para el check list diario de equipos con el cuestionario de Fatiga y Somnolencia.
- Página: **https://apps.mitt.cl/checklist/** (carpeta `app/` de este repo).
- API: Google Apps Script vinculado al Sheet "Registro check list camionetas", cuenta **apps@mitt.cl**.
  Copia del código en `apps-script/Codigo.gs` (se pega a mano en el editor; no se publica solo).
- Implementación web: Ejecutar como apps@ · Acceso: Cualquier usuario.
  URL /exec (no cambiar; actualizar siempre con *Gestionar implementaciones → ✏️ → Nueva versión*):
  `https://script.google.com/macros/s/AKfycbx9kzYX2-oZAm2eOZ9CE0gjC-kL3wSdW_nbPmqohCmPcGbfKpsefNeB-9O3TFuvduKV/exec`

## Publicación
- Cada push a `main` que toque `app/**` se sube por FTP (GitHub Actions, `.github/workflows/publicar.yml`).
- Cuenta FTP `checklist@apps.mitt.cl`, limitada a `/home/mitt/apps.mitt.cl/checklist`, servidor `ftp.mitt.cl` (FTPS, puerto 21).
  Secrets del repo: `FTP_SERVIDOR`, `FTP_USUARIO`, `FTP_CLAVE`.
- Es el sitio de la empresa: no tocar nada fuera de `apps.mitt.cl/checklist`.

- En cada cambio de `app/index.html` subir `APP_VER` (al final del script): la app compara su versión con la del
  servidor y se recarga sola (el ícono de inicio del celular guardaba versiones viejas).

- Diseño según identidad MITT (skill identidad-mitt): Montserrat, naranjo #FA8600 solo como acento, logo real (LOGO_MITT),
  verde/rojo solo como estado. Fondos negros y grises iguales a Abastecimiento y Flota
  (claro #E5E8E6/#FFFFFF/#F1F3F2, oscuro #12181B/#1B2328/#222C32, barra #1C2930/#0B1013 con LOGO_MITT_NEG), esquinas de 6 a 8 px. Modo oscuro:
  automático según el celular, botón ☾/☀ en la barra y selector en Mis datos (S.tema auto/claro/oscuro). PDF siempre claro.

- Instalable (PWA): `sw.js` mínimo sin caché (solo para permitir instalar). Banner "Instala la app" tras ingresar:
  Android/Chrome abre el diálogo nativo; iPhone muestra pasos (Compartir → Agregar a inicio). Se oculta si ya está instalada.
  Ícono: B2 con fondo tierra (icon-192/512, apple-touch-icon, favicon-32). Si se cambia: renombrar los archivos
  (p. ej. icon-512-v2.png) y actualizar manifest e index; Android (WebAPK) lo actualiza solo, iPhone requiere reinstalar.

## Sheet (pestañas)
- `Usuarios`: Nombre | RUT | PIN | Activo | Alta. Usuario nuevo se auto-registra en la app (nombre, RUT, PIN propio):
  queda Activo SI, columna Alta = "Auto-registro <fecha>" y llega correo de aviso (propiedad `CORREO_AVISO`, si no a apps@).
  RUT ya existente (activo o con NO) no se puede re-registrar. También se puede agregar a mano con PIN `1234`
  (al entrar crea uno propio, se guarda cifrado `h:…`).
  Columna F `Rol`: Operador / Supervisor (solo Supervisor puede firmar como supervisor).
  PIN olvidado: escribir `1234` en su celda. Baja: Activo = NO. Bloqueo 15 min tras 5 intentos.
- `Equipos`: ID | Tipo | Patente | Marca | Modelo | Año | Faena | Medidor (km/horas) | Venc. revisión técnica |
  Venc. permiso circulación | Venc. seguro obligatorio | Próxima mantención | Activo.
  Faena se elige de una lista (constante `FAENAS`, igual en `app/index.html` y `Codigo.gs`; la columna tiene lista desplegable).
  El filtro de horómetros del Tracker agrupa por ese nombre. Faena nueva: agregarla en los tres lugares.
- Registros: `Camioneta`, `Grúa horquilla`, `Retroexcavadora`, `Camión pluma`, `Camión de Transporte` (una fila por check list;
  la pestaña de un tipo nuevo se crea sola al primer guardado).
  Columnas S–W: Estado firma (Pendiente / Firmado / Firmado (mismo supervisor)) | Supervisor | Firmado el | Código firma | Enviado a.
- `Historial equipos`: cambios de fechas y altas de equipos hechos desde la app (con quién y cuándo).
- `Registro`: historial antiguo de camioneta (antes de la v2).
- `Config`: Clave | Valor | Descripción (se crea sola): Destinatarios informe, CC informe, Correo avisos, Umbral mantención km/horas,
  Días aviso documentos. Valor vacío = por defecto. Manda sobre las propiedades CORREO_AVISO / CORREO_INFORME.
- Propiedades del script: `HOJA_ID`, `CARPETA_ID`, `SAL` (no borrar `SAL`: invalida todos los PIN).

## Drive
Carpeta raíz `Check list camionetas` (CARPETA_ID) → `<Tipo>/<Año>/<MM Mes>/CheckList_<Patente o ID>_<fecha>_<hora>.pdf`
(camioneta, camión pluma y camión de transporte: patente, o ID si no tiene; grúa horquilla y retroexcavadora: ID)
y `Certificados/` (fotos de certificados al actualizar fechas). Solo PDF en Drive; el usuario puede bajar PDF o JPG al celular.

## Reglas de negocio acordadas
- Ingreso con RUT + PIN de 4 dígitos. Datos del conductor (licencias, firma) quedan solo en su celular.
- Equipo: se elige de la lista (etiqueta "Tipo · Patente", o "Tipo · ID" si no tiene patente). El celular recuerda el último.
  Cualquier usuario puede agregar equipos y actualizar fechas (con confirmación, fecha nueva > actual, foto opcional, historial).
- Fatiga y Somnolencia completa (10 preguntas, texto oficial, sin pre-marcar) para TODOS los equipos. Respuestas críticas
  (1 SÍ, 2 SÍ, 3 NO, 4 SÍ, 5 NO, 8a NO, 8b NO, 9 SÍ) → NO APTO y no se muestra el check list. Pregunta 10 automática. Sin correo.
- Escala B / M / N/A en todos los equipos, nada pre-marcado; se puede desmarcar tocando de nuevo. M exige describir la falla.
- Camioneta: ítems críticos según formato oficial; M en no crítico = "apto con observaciones". Demás equipos: cualquier M = NO APTO.
- Documentos o licencias vencidos → NO APTO automático.
- Lectura: km entero; horómetro con 1 decimal; acepta . o , y formatea es-CL. Menor que la anterior exige motivo;
  salto > 800 km/día o > 24 h/día genera alerta (se guarda igual y queda marcado en el Sheet).
- Botón "Actualizar documentación" (antes "Actualizar fechas") bajo el equipo. Corregir lectura (botón bajo el equipo): Supervisor cualquiera de las últimas 15; operador solo las suyas de hoy o ayer. Motivo obligatorio;
  debe calzar entre la lectura anterior y la siguiente. Queda en `Historial equipos` y como nota en la celda. Si el check list está
  Pendiente de firma, el PDF firmado sale corregido; un PDF ya firmado no cambia. El Tracker toma la corrección en su próxima copia.
- PDF: pág. 1 check list, pág. 2 Fatiga y Somnolencia.
- Firma del supervisor: al guardar, el servidor crea un código secreto y guarda los datos del check list (incl. firma
  del operador) en Drive `_datos firma/<código>.json`. Botón "Enviar a supervisor" comparte el link `?firmar=<código>`
  (WhatsApp/compartir). El supervisor entra con RUT+PIN (Rol Supervisor), ve el check list, firma; su celular vuelve a
  generar el PDF idéntico con ambas firmas y el servidor reemplaza el PDF en Drive (el viejo a la papelera), marca
  Firmado y borra el JSON. Solo firma (sin rechazo). Link de un solo uso. El operador conserva en su celular la versión
  con solo su firma. Casilla "Soy el supervisor" (solo Rol Supervisor): firma en ambos lados, queda Firmado de inmediato.
- Códigos de formato: Camioneta CHL-VEH-MITT-SGI-01 (Versión 08-2025, Rev. N°04); Camión pluma CH-EM-MITT-SGI-001
  (Rev. 08-2020, Versión 00, lista reducida ~29 ítems); Fatiga Rev. 00. Grúa horquilla (24 ítems) y Retroexcavadora
  (33 ítems agrupados) y Camión de Transporte (34 ítems, km, propuesta propia) no tienen código oficial: pendiente que Prevención lo asigne.

## Informe semanal (jefatura)
- Semana martes a lunes, sale el lunes 18:00 a los "Destinatarios informe" de la pestaña `Config`
  (por defecto denny.torrelio@, Javiera.torrelio@, administrador.dmh@mitt.cl). Enfoque mantención (1 página): por equipo última lectura, uso semanal,
  próxima mantención, faltante y semanas al ritmo actual (umbral próxima 1.500 km / 100 h), días con check list y estado;
  fallas reportadas (ítems M + observaciones, agrupadas, repetidas); documentos vencidos o por vencer (30 días).
- PDF con Chrome en GitHub Actions (`.github/workflows/informe.yml` + `informe/generar.mjs`): pide `informeHtml` al Apps Script,
  imprime y devuelve con `informeGuardar` → Drive `Informes/` + correo. Clave compartida: propiedad del script `INFORME_TOKEN`
  = secret de GitHub `INFORME_TOKEN`. Prueba manual: Actions → "Informe semanal check list" → Run workflow (prueba = solo a CORREO_AVISO,
  queda en `Informes/Pruebas`). Una vez por semana (propiedad `INFORME_ENVIADO`).
- Respaldo: `activarInformeSemanal()` crea el disparador lunes 20:00 `informeRespaldo()` (conversor de Google) si GitHub no envió.
- "Enviar a supervisor" obliga a elegir el supervisor (lista de Rol Supervisor activos, recuerda el último) y lo anota en `Enviado a`.

## Pendientes
- Cargar todos los equipos y usuarios en el Sheet.
- Prevención: asignar código/versión a formatos de grúa horquilla, retroexcavadora y camión pluma reducido.
- El proyecto antiguo "Check List Camionetas" (cuenta personal) y su implementación vieja: archivar.
