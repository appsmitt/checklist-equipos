---
name: app-instalable-pwa
description: Convertir una app web (HTML en hosting propio, p. ej. apps.mitt.cl o sitio del Museo) en una app instalable en el celular con botón INSTALAR, sin que quede pegada en versiones viejas. Usar cuando Diego pida "que se pueda instalar como app", un botón instalar, cambiar el ícono de la app, o cuando el celular siga mostrando una versión antigua.
---

# App web instalable (PWA) sin versiones viejas

Plantillas en `assets/`: `manifest.json`, `sw.js`, `.htaccess`, `instalar.html` (banner, modal, JS de instalación y de versión).

## Requisitos para que Chrome (Android) ofrezca instalar
- HTTPS.
- `manifest.json` con `name`, `short_name`, `start_url`, `display: standalone` e íconos de 192 y 512 px.
- Un service worker con manejador `fetch`. Usar `assets/sw.js`: **no guarda nada en caché**, solo pasa las
  navegaciones a la red. Nunca agregar caché offline salvo que se pida explícitamente: es la causa típica de
  "en el celular sigue igual".

## Pasos
1. Copiar `assets/manifest.json` a la carpeta de la app y completar nombre, descripción y colores.
2. Copiar `assets/sw.js` y `assets/.htaccess` (el `.htaccess` hace que html/json/js se revaliden siempre; vale en cPanel/Apache).
3. Integrar `assets/instalar.html`: las etiquetas del `<head>`, el CSS, el banner (visible **después de ingresar**),
   el modal y el JS. Adaptar a los helpers de la app (`$()`, `save()`, `toast()`).
4. Poner `APP_VER` y **subirlo en cada cambio publicado**. La app compara su versión con la del servidor al abrir y
   al volver a primer plano, y se recarga una sola vez (sessionStorage evita bucles).
5. Íconos: 512, 192, `apple-touch-icon` 180 y `favicon-32`, sin transparencia, con el contenido dentro del
   80 % central (Android recorta en círculo; por eso `purpose: "any maskable"`).
   Mostrar 3–4 propuestas con simulación de pantalla de inicio (fondo oscuro y claro) antes de aplicar.
   Para MITT usar la skill `identidad-mitt`; el ícono vigente de check list es hoja blanca con logo y check
   naranjo sobre fondo tierra #1C0F01.
6. Probar con Playwright sirviendo la carpeta en `http://localhost` (el service worker solo se registra en HTTPS,
   así que no aparecerá el diálogo nativo en la prueba): revisar que el banner aparece, que el modal muestra los
   pasos y que no hay errores en consola. Probar la recarga cambiando `APP_VER` en la copia servida.

## Qué explicar al usuario
- **Android/Chrome**: INSTALAR abre el diálogo nativo; queda como app (WebAPK) y Chrome actualiza solo el ícono y
  el nombre (puede pedir confirmación, tarda hasta unos días).
- **iPhone**: Apple no permite botón de instalación; se muestran los pasos Safari → Compartir → Agregar a inicio.
  iOS **nunca** actualiza el ícono: hay que borrar y volver a agregar.
- Un acceso directo creado **antes** de que la app fuera instalable no se actualiza nunca (ni ícono ni versión
  si no tenía la recarga por versión): borrarlo y reinstalar desde INSTALAR.

## Si se cambia el ícono más adelante
Renombrar los archivos (`icon-512-v2.png`, etc.) y actualizar manifest e `index.html`, para que ningún celular se
quede con la imagen anterior guardada.

## Diagnóstico "en el celular sigue igual"
1. Abrir `<url>/?v=N` en el navegador. Si ahí se ve bien, el problema es la copia del ícono o del navegador.
2. Revisar que se haya subido `APP_VER` y que el `.htaccess` esté en el servidor.
3. Si el ícono es anterior a la recarga por versión: borrar y reinstalar una vez.
