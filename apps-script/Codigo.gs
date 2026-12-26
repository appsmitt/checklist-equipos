/**
 * Check list de equipos MITT — API v2 (Apps Script)
 * Cuenta dueña: apps@mitt.cl · Frontend: https://apps.mitt.cl/checklist/
 *
 * Pestañas del Sheet (las crea configurar()):
 *   Usuarios          Nombre | RUT | PIN | Activo   (usuario nuevo: PIN 1234; al entrar crea uno propio, que se guarda cifrado)
 *   Equipos           ID | Tipo | Patente | Marca | Modelo | Año | Faena | Medidor | Venc. revisión técnica |
 *                     Venc. permiso circulación | Venc. seguro obligatorio | Próxima mantención | Activo
 *   Camioneta / Grúa horquilla / Retroexcavadora / Camión pluma / Camión de Transporte   (un registro por check list)
 *   Historial equipos (cambios de fechas hechos desde la app)
 *
 * Propiedades del script:  HOJA_ID, CARPETA_ID, SAL, CORREO_AVISO (a quién avisar de registros nuevos;
 *                          si falta, se avisa a la cuenta dueña del script)
 * Implementación: Aplicación web · Ejecutar como: Yo · Acceso: Cualquier usuario
 */

const TIPOS = {
  camioneta:       { hoja: 'Camioneta',       carpeta: 'Camionetas' },
  grua_horquilla:  { hoja: 'Grúa horquilla',  carpeta: 'Grúas horquilla' },
  retroexcavadora: { hoja: 'Retroexcavadora', carpeta: 'Retroexcavadoras' },
  camion_pluma:    { hoja: 'Camión pluma',    carpeta: 'Camiones pluma' },
  camion_transporte: { hoja: 'Camión de Transporte', carpeta: 'Camiones de Transporte' }
};

const H_USUARIOS = ['Nombre', 'RUT', 'PIN', 'Activo', 'Alta', 'Rol'];
const PIN_INICIAL = '1234';
const H_EQUIPOS = ['ID', 'Tipo', 'Patente', 'Marca', 'Modelo', 'Año', 'Faena', 'Medidor',
  'Venc. revisión técnica', 'Venc. permiso circulación', 'Venc. seguro obligatorio', 'Próxima mantención', 'Activo'];
const H_REGISTRO = ['Fecha', 'Hora', 'Turno', 'Equipo', 'Patente', 'Operador', 'RUT', 'Lectura', 'Unidad',
  'Fatiga', 'Resultado', 'Ítems en M', 'Observaciones', 'Alerta lectura', 'PDF', 'Registrado el',
  'Respuestas fatiga', 'Respuestas check list', 'Estado firma', 'Supervisor', 'Firmado el', 'Código firma'];
// Columnas (1-based) de la firma del supervisor en las hojas de registro
const C_PDF = 15, C_ESTADO = 19, C_SUP = 20, C_FIRMADO = 21, C_CODIGO = 22, C_ENVIADO = 23;
const H_HISTORIAL = ['Fecha', 'Usuario', 'Equipo', 'Campo', 'Anterior', 'Nuevo', 'Respaldo'];

// Campos de Equipos que la app puede actualizar -> columna (1-based)
const CAMPOS_EDITABLES = {
  revTec: 9, permiso: 10, soap: 11, proxMant: 12
};
const NOMBRE_CAMPO = {
  revTec: 'Venc. revisión técnica', permiso: 'Venc. permiso circulación',
  soap: 'Venc. seguro obligatorio', proxMant: 'Próxima mantención'
};

const MESES = ['01 Enero','02 Febrero','03 Marzo','04 Abril','05 Mayo','06 Junio',
               '07 Julio','08 Agosto','09 Septiembre','10 Octubre','11 Noviembre','12 Diciembre'];

const FUNCIONES = { login: login, cambiarPin: cambiarPin, getEquipos: getEquipos, guardar: guardar, actualizarEquipo: actualizarEquipo, agregarEquipo: agregarEquipo,
  verParaFirmar: verParaFirmar, firmar: firmar, lecturasEquipo: lecturasEquipo, corregirLectura: corregirLectura,
  supervisores: supervisores, enviado: enviado };

/* ================= entrada HTTP ================= */

function doGet() {
  return json_({ ok: true, app: 'checklist-equipos', version: 2 });
}

function doPost(e) {
  try {
    const req = JSON.parse(e.postData.contents);
    if (req.fn === 'registrar') return json_({ ok: true, data: registrar.apply(null, req.args || []) });
    if (req.fn === 'informeHtml') return json_({ ok: true, data: informeHtml_(req.token) });
    if (req.fn === 'informeGuardar') return json_({ ok: true, data: informeGuardar_(req.token, req.clave, req.pdf, !!req.prueba) });
    const fn = FUNCIONES[req.fn];
    if (!fn) return json_({ ok: false, error: 'funcion' });
    const usuario = autenticar_(req.rut, req.pin);
    if (!usuario) return json_({ ok: false, error: 'codigo' });
    if (usuario.cambiarPin && req.fn !== 'login' && req.fn !== 'cambiarPin') return json_({ ok: false, error: 'cambiarPin' });
    return json_({ ok: true, data: fn.apply(null, [usuario].concat(req.args || [])) });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/* ================= autenticación ================= */

function normRut_(r) { return String(r || '').toUpperCase().replace(/[^0-9K]/g, ''); }

function hashPin_(rut, pin) {
  const props = PropertiesService.getScriptProperties();
  let sal = props.getProperty('SAL');
  if (!sal) { sal = Utilities.getUuid(); props.setProperty('SAL', sal); }
  const b = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, sal + '|' + rut + '|' + pin, Utilities.Charset.UTF_8);
  return 'h:' + b.map(x => ('0' + (x & 255).toString(16)).slice(-2)).join('');
}

function autenticar_(rut, pin) {
  const r = normRut_(rut), p = String(pin || '').trim();
  if (r.length < 7 || !/^\d{4}$/.test(p)) return null;
  const cache = CacheService.getScriptCache(), key = 'f_' + r;
  const fallos = parseInt(cache.get(key) || '0', 10);
  if (fallos >= 5) throw new Error('RUT bloqueado por 15 minutos por intentos fallidos.');
  const filas = hoja_('Usuarios').getDataRange().getValues();
  for (let i = 1; i < filas.length; i++) {
    const f = filas[i];
    if (normRut_(f[1]) !== r || !esSi_(f[3])) continue;
    const guardado = String(f[2]).trim();
    const inicial = guardado === '' || guardado === PIN_INICIAL;
    const ok = inicial ? p === PIN_INICIAL : guardado === hashPin_(r, p);
    if (ok) {
      cache.remove(key);
      return { nombre: String(f[0]).trim(), rut: String(f[1]).trim(), rutNorm: r, fila: i + 1, cambiarPin: inicial,
               supervisor: /supervisor/i.test(String(f[5] || '')) };
    }
    break;
  }
  cache.put(key, String(fallos + 1), 900);
  return null;
}

function esSi_(v) { return /^(si|sí|s|true|1|x)$/i.test(String(v).trim()); }

/* ================= funciones de la app ================= */

function login(usuario) {
  return { nombre: usuario.nombre, rut: usuario.rut, cambiarPin: usuario.cambiarPin, supervisor: usuario.supervisor };
}

/**
 * Auto-registro desde la app: crea el usuario activo (SI) y avisa por correo para revisarlo.
 * Si el RUT ya existe (activo o dado de baja) no se crea de nuevo: una baja (Activo = NO) se respeta.
 */
function registrar(nombre, rut, pin) {
  const n = String(nombre || '').trim().replace(/\s+/g, ' ');
  const r = normRut_(rut), p = String(pin || '').trim();
  if (n.length < 5 || n.split(' ').length < 2) throw new Error('Escribe tu nombre y apellido.');
  if (!rutValido_(r)) throw new Error('El RUT no es válido.');
  if (!/^\d{4}$/.test(p)) throw new Error('El PIN debe tener 4 dígitos');
  if (p === PIN_INICIAL || /^(\d)\1{3}$/.test(p)) throw new Error('Elige un PIN distinto de 1234 y sin repetir el mismo número');
  const cache = CacheService.getScriptCache();
  const cuenta = parseInt(cache.get('registros_hora') || '0', 10);
  if (cuenta >= 20) throw new Error('Demasiados registros en la última hora. Intenta más tarde.');

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const h = hoja_('Usuarios');
    const filas = h.getDataRange().getValues();
    for (let i = 1; i < filas.length; i++) {
      if (normRut_(filas[i][1]) !== r) continue;
      if (esSi_(filas[i][3])) throw new Error('Ese RUT ya está registrado. Ingresa con tu PIN; si lo olvidaste, pide a tu supervisor que lo reinicie.');
      throw new Error('Ese RUT no está habilitado. Habla con tu supervisor.');
    }
    const rutFmt = r.slice(0, -1).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + '-' + r.slice(-1);
    const ahora = new Date();
    if (h.getRange(1, 5).getValue() === '') h.getRange(1, 5).setValue('Alta');
    if (h.getRange(1, 6).getValue() === '') h.getRange(1, 6).setValue('Rol');
    h.appendRow([n, rutFmt, hashPin_(r, p), 'SI', 'Auto-registro ' + Utilities.formatDate(ahora, 'America/Santiago', 'dd-MM-yyyy HH:mm'), 'Operador']);
    cache.put('registros_hora', String(cuenta + 1), 3600);
    avisarRegistro_(n, rutFmt, ahora);
    return { nombre: n, rut: rutFmt };
  } finally {
    lock.releaseLock();
  }
}

function rutValido_(r) {
  if (r.length < 8) return false;
  const c = r.slice(0, -1), dv = r.slice(-1);
  if (!/^\d+$/.test(c)) return false;
  let s = 0, m = 2;
  for (let i = c.length - 1; i >= 0; i--) { s += +c[i] * m; m = m === 7 ? 2 : m + 1; }
  const k = 11 - s % 11;
  return (k === 11 ? '0' : k === 10 ? 'K' : String(k)) === dv;
}

function avisarRegistro_(nombre, rut, fecha) {
  try {
    const para = correoAviso_();
    if (!para) return;
    MailApp.sendEmail({
      to: para,
      subject: 'Check list MITT: nuevo usuario registrado — ' + nombre,
      htmlBody: 'Se registró un usuario nuevo en la app de check list:<br><br>' +
        '<b>Nombre:</b> ' + nombre + '<br><b>RUT:</b> ' + rut + '<br><b>Fecha:</b> ' +
        Utilities.formatDate(fecha, 'America/Santiago', 'dd-MM-yyyy HH:mm') + '<br><br>' +
        'Quedó activo. Si no corresponde, en la pestaña <b>Usuarios</b> cambia Activo a <b>NO</b>.<br>' +
        '<a href="' + ss_().getUrl() + '">Abrir el Sheet</a>'
    });
  } catch (e) { /* el registro vale aunque falle el aviso */ }
}

/** El usuario reemplaza el PIN inicial (o el suyo) por uno propio de 4 dígitos. */
function cambiarPin(usuario, nuevo) {
  const p = String(nuevo || '').trim();
  if (!/^\d{4}$/.test(p)) throw new Error('El PIN debe tener 4 dígitos');
  if (p === PIN_INICIAL || /^(\d)\1{3}$/.test(p)) throw new Error('Elige un PIN distinto de 1234 y sin repetir el mismo número');
  hoja_('Usuarios').getRange(usuario.fila, 3).setValue(hashPin_(usuario.rutNorm, p));
  return true;
}

/** Lista de equipos activos con su última lectura registrada. */
function getEquipos(usuario) {
  const filas = hoja_('Equipos').getDataRange().getValues().slice(1);
  const ultimas = ultimasLecturas_();
  return filas.filter(f => f[0] !== '' && esSi_(f[12])).map(f => {
    const id = String(f[0]).trim();
    return {
      id: id,
      tipo: claveTipo_(f[1]),
      patente: String(f[2]).trim().toUpperCase(),
      marca: String(f[3]).trim(),
      modelo: String(f[4]).trim(),
      anio: String(f[5]).trim(),
      faena: String(f[6]).trim(),
      medidor: /h/i.test(String(f[7])) ? 'h' : 'km',
      revTec: isoFecha_(f[8]),
      permiso: isoFecha_(f[9]),
      soap: isoFecha_(f[10]),
      proxMant: numero_(f[11]),
      ultimo: ultimas[id] || null
    };
  }).filter(e => e.tipo);
}

/**
 * Guarda un check list.
 * p = { tipo, equipoId, fecha:'YYYY-MM-DD', hora, turno, lectura, alertaLectura, fatiga:'APTO'|'NO APTO',
 *       resultado, itemsM, observaciones, respFatiga, respChecklist, pdfBase64, nombreBase,
 *       datos (todo lo necesario para volver a generar el PDF con la firma del supervisor),
 *       autofirma (true si el mismo supervisor hace el check list y firma en ambos lados) }
 */
function guardar(usuario, p) {
  const tipo = TIPOS[p.tipo];
  if (!tipo) throw new Error('Tipo de equipo desconocido');
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const eq = getEquipos(usuario).filter(e => e.id === p.equipoId)[0];
    if (!eq) throw new Error('Equipo no encontrado o inactivo');

    // Validación de lectura en el servidor (segunda barrera)
    let alerta = String(p.alertaLectura || '');
    if (p.lectura != null && eq.ultimo && p.lectura < eq.ultimo.valor && !alerta) {
      alerta = 'Lectura menor a la anterior (' + eq.ultimo.valor + ')';
    }

    const [anio, mes] = p.fecha.split('-');
    const carpetaMes = obtenerCarpeta_(obtenerCarpeta_(obtenerCarpeta_(raiz_(), tipo.carpeta), anio),
                                      MESES[parseInt(mes, 10) - 1]);
    const nombre = nombreUnico_(carpetaMes, p.nombreBase);
    const pdf = carpetaMes.createFile(
      Utilities.newBlob(Utilities.base64Decode(p.pdfBase64), 'application/pdf', nombre + '.pdf'));

    const fechaCL = p.fecha.split('-').reverse().join('-');
    const hoja = hoja_(tipo.hoja);
    encabezadosFirma_(hoja);
    if (p.autofirma && !usuario.supervisor) throw new Error('Solo un usuario con Rol Supervisor puede firmar como supervisor');
    // Código secreto del link de firma + datos para volver a generar el PDF
    const codigo = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
    if (p.datos) {
      obtenerCarpeta_(raiz_(), '_datos firma').createFile(
        Utilities.newBlob(JSON.stringify(p.datos), 'application/json', codigo + '.json'));
    }
    const ahora = new Date();
    const estado = p.autofirma ? 'Firmado (mismo supervisor)' : (p.datos ? 'Pendiente' : '');
    hoja.appendRow([fechaCL, p.hora, p.turno, eq.id, eq.patente, usuario.nombre, usuario.rut,
      p.lectura, eq.medidor === 'h' ? 'horas' : 'km', p.fatiga, p.resultado, p.itemsM || '',
      p.observaciones || '', alerta, pdf.getUrl(), ahora, p.respFatiga || '', p.respChecklist || '',
      estado, p.autofirma ? usuario.nombre : '', p.autofirma ? ahora : '', p.datos ? codigo : '']);
    const fila = hoja.getLastRow();
    if (/no apto/i.test(p.resultado)) hoja.getRange(fila, 11).setFontColor('#B3261E').setFontWeight('bold');
    if (alerta) hoja.getRange(fila, 14).setBackground('#FFF2D4');

    if (estado === 'Pendiente') hoja.getRange(fila, C_ESTADO).setBackground('#FFF2D4');
    return { carpeta: tipo.carpeta + ' / ' + anio + ' / ' + MESES[parseInt(mes, 10) - 1], pdfUrl: pdf.getUrl(),
             codigo: p.datos && !p.autofirma ? codigo : '', estado: estado };
  } finally {
    lock.releaseLock();
  }
}

/* ================= firma del supervisor ================= */

function encabezadosFirma_(hoja) {
  if (hoja.getRange(1, C_ESTADO).getValue() === '')
    hoja.getRange(1, C_ESTADO, 1, 4).setValues([['Estado firma', 'Supervisor', 'Firmado el', 'Código firma']])
      .setFontWeight('bold').setBackground('#3B3D41').setFontColor('#FFFFFF');
  if (hoja.getRange(1, C_ENVIADO).getValue() === '')
    hoja.getRange(1, C_ENVIADO).setValue('Enviado a').setFontWeight('bold').setBackground('#3B3D41').setFontColor('#FFFFFF');
}

/** Busca el registro por su código de firma en todas las hojas de registro. */
function buscarPorCodigo_(codigo) {
  const c = String(codigo || '').replace(/[^0-9a-f]/gi, '');
  if (c.length < 32) throw new Error('Link de firma no válido');
  const ss = ss_();
  for (const k of Object.keys(TIPOS)) {
    const h = ss.getSheetByName(TIPOS[k].hoja);
    if (!h || h.getLastRow() < 2 || h.getLastColumn() < C_CODIGO) continue;
    const v = h.getRange(2, C_CODIGO, h.getLastRow() - 1, 1).getValues();
    for (let i = v.length - 1; i >= 0; i--) {
      if (String(v[i][0]) === c) return { hoja: h, fila: i + 2, codigo: c };
    }
  }
  throw new Error('No se encontró el check list de este link');
}

function datosFirma_(codigo) {
  const it = obtenerCarpeta_(raiz_(), '_datos firma').getFilesByName(codigo + '.json');
  if (!it.hasNext()) throw new Error('Faltan los datos de este check list');
  return JSON.parse(it.next().getBlob().getDataAsString());
}

/** El supervisor abre el link: devuelve los datos para mostrar el check list y su estado. */
function verParaFirmar(usuario, codigo) {
  const reg = buscarPorCodigo_(codigo);
  const fila = reg.hoja.getRange(reg.fila, 1, 1, C_CODIGO).getValues()[0];
  const firmado = /firmado/i.test(String(fila[C_ESTADO - 1]));
  return {
    estado: String(fila[C_ESTADO - 1]),
    supervisor: String(fila[C_SUP - 1]),
    firmadoEl: fila[C_FIRMADO - 1] instanceof Date
      ? Utilities.formatDate(fila[C_FIRMADO - 1], 'America/Santiago', 'dd-MM-yyyy HH:mm') : '',
    puedeFirmar: usuario.supervisor && !firmado,
    esSupervisor: usuario.supervisor,
    datos: firmado ? null : datosFirma_(reg.codigo)
  };
}

/** El supervisor firma: reemplaza el PDF en Drive por el que trae ambas firmas. */
function firmar(usuario, codigo, pdfBase64) {
  if (!usuario.supervisor) throw new Error('Solo un usuario con Rol Supervisor puede firmar');
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const reg = buscarPorCodigo_(codigo);
    const h = reg.hoja, fila = reg.fila;
    const estado = String(h.getRange(fila, C_ESTADO).getValue());
    if (/firmado/i.test(estado)) {
      throw new Error('Este check list ya fue firmado por ' + h.getRange(fila, C_SUP).getValue());
    }
    const url = String(h.getRange(fila, C_PDF).getValue());
    const id = (url.match(/[-\w]{25,}/) || [])[0];
    const viejo = DriveApp.getFileById(id);
    const carpeta = viejo.getParents().next();
    const nuevo = carpeta.createFile(
      Utilities.newBlob(Utilities.base64Decode(pdfBase64), 'application/pdf', viejo.getName()));
    viejo.setTrashed(true);
    const ahora = new Date();
    h.getRange(fila, C_PDF).setValue(nuevo.getUrl());
    h.getRange(fila, C_ESTADO, 1, 3).setValues([['Firmado', usuario.nombre, ahora]]);
    h.getRange(fila, C_ESTADO).setBackground(null);
    // Los datos ya no se necesitan
    const it = obtenerCarpeta_(raiz_(), '_datos firma').getFilesByName(reg.codigo + '.json');
    while (it.hasNext()) it.next().setTrashed(true);
    return { pdfUrl: nuevo.getUrl() };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Actualiza una fecha o la próxima mantención de un equipo.
 * p = { equipoId, campo:'revTec'|'permiso'|'soap'|'proxMant', valor, fotoBase64? }
 */
function actualizarEquipo(usuario, p) {
  const col = CAMPOS_EDITABLES[p.campo];
  if (!col) throw new Error('Campo no editable');
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const hoja = hoja_('Equipos');
    const datos = hoja.getDataRange().getValues();
    let fila = -1;
    for (let i = 1; i < datos.length; i++) if (String(datos[i][0]).trim() === p.equipoId) { fila = i; break; }
    if (fila < 0) throw new Error('Equipo no encontrado');

    const anterior = datos[fila][col - 1];
    let nuevo;
    if (p.campo === 'proxMant') {
      nuevo = numero_(p.valor);
      if (nuevo == null) throw new Error('Valor inválido');
      if (numero_(anterior) != null && nuevo <= numero_(anterior)) throw new Error('La nueva mantención debe ser mayor a la actual');
    } else {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(p.valor)) throw new Error('Fecha inválida');
      nuevo = new Date(p.valor + 'T12:00:00');
      const ant = isoFecha_(anterior);
      if (ant && p.valor <= ant) throw new Error('La nueva fecha debe ser posterior a la actual');
    }

    let respaldo = '';
    if (p.fotoBase64) {
      const carpeta = obtenerCarpeta_(raiz_(), 'Certificados');
      const nombre = p.equipoId + '_' + p.campo + '_' + Utilities.formatDate(new Date(), 'America/Santiago', 'yyyy-MM-dd_HHmm');
      respaldo = carpeta.createFile(Utilities.newBlob(Utilities.base64Decode(p.fotoBase64), 'image/jpeg', nombre + '.jpg')).getUrl();
    }

    hoja.getRange(fila + 1, col).setValue(nuevo);
    hoja_('Historial equipos').appendRow([new Date(), usuario.nombre, p.equipoId, NOMBRE_CAMPO[p.campo],
      p.campo === 'proxMant' ? anterior : isoFecha_(anterior), p.campo === 'proxMant' ? nuevo : p.valor, respaldo]);
    return true;
  } finally {
    lock.releaseLock();
  }
}

/**
 * Agrega un equipo nuevo desde la app (queda activo para todos y registrado en el historial).
 * p = { tipo, id, patente, marca, modelo, anio, faena, medidor:'km'|'horas', proxMant, revTec, permiso, soap }
 */
function agregarEquipo(usuario, p) {
  const nombresTipo = { camioneta: 'Camioneta', grua_horquilla: 'Grúa horquilla', retroexcavadora: 'Retroexcavadora', camion_pluma: 'Camión pluma', camion_transporte: 'Camión de Transporte' };
  if (!nombresTipo[p.tipo]) throw new Error('Tipo de equipo desconocido');
  const id = String(p.id || p.patente || '').trim().toUpperCase();
  const pat = String(p.patente || '').trim().toUpperCase();
  if (!id) throw new Error('Falta la patente o el N° interno');
  if (!String(p.marca || '').trim()) throw new Error('Falta la marca');
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const hoja = hoja_('Equipos');
    const filas = hoja.getDataRange().getValues().slice(1);
    for (const f of filas) {
      if (String(f[0]).trim().toUpperCase() === id) throw new Error('Ya existe un equipo con el ID ' + id);
      if (pat && String(f[2]).trim().toUpperCase() === pat) throw new Error('Ya existe un equipo con la patente ' + pat);
    }
    const fecha = v => /^\d{4}-\d{2}-\d{2}$/.test(v || '') ? new Date(v + 'T12:00:00') : '';
    hoja.appendRow([id, nombresTipo[p.tipo], pat, String(p.marca).trim(), String(p.modelo || '').trim(), String(p.anio || '').trim(),
      String(p.faena || '').trim(), p.medidor === 'horas' ? 'horas' : 'km', fecha(p.revTec), fecha(p.permiso), fecha(p.soap),
      p.proxMant == null ? '' : p.proxMant, 'SI']);
    hoja_('Historial equipos').appendRow([new Date(), usuario.nombre, id, 'Alta de equipo', '', nombresTipo[p.tipo] + ' ' + (pat || id), '']);
    return true;
  } finally {
    lock.releaseLock();
  }
}

/* ================= corregir una lectura mal anotada ================= */

const DIAS_CORREGIR_PROPIA = 1;   // el operador corrige lo suyo de hoy o ayer; un Supervisor, cualquiera de la lista

/** Lecturas de un equipo, de la más antigua a la más nueva. Un check list guardado dos veces cuenta como una. */
function registrosLectura_(equipoId) {
  const res = [];
  Object.keys(TIPOS).forEach(k => {
    const h = ss_().getSheetByName(TIPOS[k].hoja);
    if (!h || h.getLastRow() < 2) return;
    const rango = h.getRange(2, 1, h.getLastRow() - 1, C_CODIGO), v = rango.getValues(), txt = rango.getDisplayValues();
    v.forEach((f, i) => {
      const valor = numero_(f[7]);
      if (String(f[3]).trim() !== equipoId || valor == null) return;
      const hm = String(txt[i][1]).match(/(\d{1,2}):(\d{2})/), hora = hm ? ('0' + hm[1]).slice(-2) + ':' + hm[2] : '', fecha = isoFecha_(f[0]);
      const clave = [fecha, hora, normRut_(f[6]), valor].join('|');
      const igual = res.filter(r => r.clave === clave)[0];
      const fila = { hoja: h, fila: i + 2, estado: String(f[C_ESTADO - 1]), codigo: String(f[C_CODIGO - 1]) };
      if (igual) { igual.filas.push(fila); return; }
      res.push({ clave: clave, fecha: fecha, hora: hora, operador: String(f[5]).trim(), rutNorm: normRut_(f[6]), valor: valor,
                 km: !/h/i.test(String(f[8])), alerta: String(f[13] || '').trim(), filas: [fila] });
    });
  });
  return res.sort((a, b) => (a.fecha + a.hora).localeCompare(b.fecha + b.hora));
}

function diasEntre_(a, b) { return Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 86400000); }

function puedeCorregir_(usuario, r) {
  const hoy = Utilities.formatDate(new Date(), 'America/Santiago', 'yyyy-MM-dd');
  return usuario.supervisor || (r.rutNorm === usuario.rutNorm && diasEntre_(r.fecha, hoy) <= DIAS_CORREGIR_PROPIA);
}

function fmtLectura_(n, km) {
  const p = (km ? String(Math.round(n)) : n.toFixed(1)).split('.');
  return p[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (p[1] ? ',' + p[1] : '');
}

/** Últimas 15 lecturas del equipo, la más nueva primero. */
function lecturasEquipo(usuario, equipoId) {
  return registrosLectura_(String(equipoId || '').trim()).slice(-15).reverse().map(r => ({
    clave: r.clave, fecha: r.fecha, hora: r.hora, operador: r.operador, valor: r.valor, puede: puedeCorregir_(usuario, r),
    firmado: r.filas.some(f => /firmado/i.test(f.estado)) }));
}

/** Mismo criterio de la app: más de 800 km o 24 horas por día es un salto. */
function alertaSalto_(previa, fecha, valor, km) {
  if (!previa) return '';
  const lim = (km ? 800 : 24) * Math.max(1, diasEntre_(previa.fecha, fecha)), dif = valor - previa.valor;
  return dif > lim ? 'Aumento de ' + fmtLectura_(dif, km) + ' desde el último registro' : '';
}

/**
 * Corrige una lectura mal anotada. Queda en "Historial equipos" y como nota en la celda.
 * p = { equipoId, clave (la que entrega lecturasEquipo), valor, motivo }
 */
function corregirLectura(usuario, p) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const equipoId = String(p.equipoId || '').trim(), motivo = String(p.motivo || '').trim();
    const regs = registrosLectura_(equipoId), i = regs.findIndex(r => r.clave === p.clave);
    if (i < 0) throw new Error('Esa lectura cambió. Cierra y vuelve a abrir la lista.');
    const r = regs[i], previa = regs[i - 1], sig = regs[i + 1];
    if (!puedeCorregir_(usuario, r)) throw new Error('Solo un supervisor puede corregir esta lectura.');
    if (motivo.length < 3) throw new Error('Indica el motivo de la corrección.');
    if (typeof p.valor !== 'number' || !isFinite(p.valor) || p.valor <= 0) throw new Error('La lectura no es válida.');
    const valor = r.km ? Math.round(p.valor) : Math.round(p.valor * 10) / 10;
    if (valor === r.valor) throw new Error('La lectura nueva es igual a la actual.');
    const dato = x => fmtLectura_(x.valor, r.km) + ' del ' + x.fecha.split('-').reverse().join('-');
    if (previa && valor < previa.valor) throw new Error('Es menor a la lectura anterior (' + dato(previa) + ').');
    if (sig && valor > sig.valor) throw new Error('Es mayor a la lectura siguiente (' + dato(sig) + ').');

    const alerta = alertaSalto_(previa, r.fecha, valor, r.km);
    const nota = 'Corregida: ' + fmtLectura_(r.valor, r.km) + ' → ' + fmtLectura_(valor, r.km) + ' por ' + usuario.nombre + ' el ' +
      Utilities.formatDate(new Date(), 'America/Santiago', 'dd-MM-yyyy HH:mm') + '. Motivo: ' + motivo;
    r.filas.forEach(f => {
      const celda = f.hoja.getRange(f.fila, 8), antes = celda.getNote();
      celda.setValue(valor).setNote(antes ? antes + '\n' + nota : nota);
      f.hoja.getRange(f.fila, 14).setValue(alerta).setBackground(alerta ? '#FFF2D4' : null);
      if (/pendiente/i.test(f.estado) && f.codigo) corregirDatosFirma_(f.codigo, fmtLectura_(valor, r.km));
    });
    // La lectura siguiente pudo quedar con alerta solo por culpa del error que se acaba de corregir.
    if (sig && /^(Lectura menor|Aumento de)/.test(sig.alerta) && !alertaSalto_({ fecha: r.fecha, valor: valor }, sig.fecha, sig.valor, r.km)) {
      sig.filas.forEach(f => f.hoja.getRange(f.fila, 14).setValue('').setBackground(null));
    }
    hoja_('Historial equipos').appendRow([new Date(), usuario.nombre, equipoId,
      'Lectura del ' + r.fecha.split('-').reverse().join('-') + ' ' + r.hora + ' (' + r.operador + ')', r.valor, valor, 'Motivo: ' + motivo]);
    return { valor: valor, alerta: alerta, firmado: r.filas.some(f => /firmado/i.test(f.estado)) };
  } finally {
    lock.releaseLock();
  }
}

/** Check list aún sin firmar: el PDF que se genera al firmar sale con la lectura corregida. */
function corregirDatosFirma_(codigo, texto) {
  const it = obtenerCarpeta_(raiz_(), '_datos firma').getFilesByName(codigo + '.json');
  if (!it.hasNext()) return;
  const archivo = it.next(), d = JSON.parse(archivo.getBlob().getDataAsString());
  d.D.lec = texto; d.D.motLec = '';
  archivo.setContent(JSON.stringify(d));
}

/* ================= utilidades ================= */

function ss_() {
  const id = PropertiesService.getScriptProperties().getProperty('HOJA_ID');
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActive();
}

function hoja_(nombre) {
  let h = ss_().getSheetByName(nombre);
  if (!h && Object.keys(TIPOS).some(k => TIPOS[k].hoja === nombre)) {
    h = ss_().insertSheet(nombre);   // pestaña de registro de un tipo nuevo: se crea sola
    h.getRange(1, 1, 1, H_REGISTRO.length).setValues([H_REGISTRO]).setFontWeight('bold')
      .setBackground('#3B3D41').setFontColor('#FFFFFF');
    h.setFrozenRows(1);
  }
  if (!h) throw new Error('Falta la pestaña "' + nombre + '". Ejecuta configurar().');
  return h;
}

function raiz_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('CARPETA_ID');
  if (id) {
    try { const f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) {}
  }
  const f = obtenerCarpeta_(DriveApp.getRootFolder(), 'Check list equipos');
  props.setProperty('CARPETA_ID', f.getId());
  return f;
}

function obtenerCarpeta_(padre, nombre) {
  const it = padre.getFoldersByName(nombre);
  return it.hasNext() ? it.next() : padre.createFolder(nombre);
}

function nombreUnico_(carpeta, base) {
  let nombre = base, i = 2;
  while (carpeta.getFilesByName(nombre + '.pdf').hasNext()) nombre = base + '_' + (i++);
  return nombre;
}

function claveTipo_(v) {
  const t = String(v).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (/camioneta/.test(t)) return 'camioneta';
  if (/horquilla/.test(t)) return 'grua_horquilla';
  if (/retro/.test(t)) return 'retroexcavadora';
  if (/pluma/.test(t)) return 'camion_pluma';
  if (/transporte/.test(t)) return 'camion_transporte';
  return null;
}

function isoFecha_(v) {
  if (v instanceof Date && !isNaN(v)) return Utilities.formatDate(v, 'America/Santiago', 'yyyy-MM-dd');
  const s = String(v || '').trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return m[0];
  m = s.match(/^(\d{1,2})[-\/](\d{1,2})[-\/](\d{4})$/);
  if (m) return m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
  return '';
}

function numero_(v) {
  if (typeof v === 'number') return v;
  const s = String(v || '').trim();
  if (!s) return null;
  const n = parseFloat(s.replace(/\./g, '').replace(',', '.'));
  return isNaN(n) ? null : n;
}

/** Última lectura por ID de equipo, revisando todas las pestañas de registro. */
function ultimasLecturas_() {
  const res = {};
  Object.keys(TIPOS).forEach(k => {
    const h = ss_().getSheetByName(TIPOS[k].hoja);
    if (!h || h.getLastRow() < 2) return;
    const v = h.getRange(2, 1, h.getLastRow() - 1, 8).getValues();
    for (let i = v.length - 1; i >= 0; i--) {
      const id = String(v[i][3]).trim(), lec = numero_(v[i][7]);
      if (!id || lec == null || res[id]) continue;
      res[id] = { valor: lec, fecha: isoFecha_(v[i][0]), usuario: String(v[i][5]) };
    }
  });
  return res;
}

/* ================= configuración (ejecutar desde el editor) ================= */

/**
 * Ejecutar UNA vez: crea las pestañas que falten, con encabezados y listas desplegables,
 * y deja la camioneta DMH-CAMI-D18 y a Diego como primer usuario (su código sale en el registro).
 */
function configurar() {
  const ss = ss_();
  config_();
  const crear = (nombre, enc, color) => {
    let h = ss.getSheetByName(nombre);
    if (!h) h = ss.insertSheet(nombre);
    if (h.getLastRow() === 0) {
      h.getRange(1, 1, 1, enc.length).setValues([enc]).setFontWeight('bold')
        .setBackground(color || '#3B3D41').setFontColor('#FFFFFF');
      h.setFrozenRows(1);
    }
    return h;
  };

  const us = crear('Usuarios', H_USUARIOS, '#F2A900');
  const eq = crear('Equipos', H_EQUIPOS, '#F2A900');
  Object.keys(TIPOS).forEach(k => crear(TIPOS[k].hoja, H_REGISTRO));
  crear('Historial equipos', H_HISTORIAL);

  const lista = vals => SpreadsheetApp.newDataValidation().requireValueInList(vals, true).setAllowInvalid(false).build();
  us.getRange('D2:D500').setDataValidation(lista(['SI', 'NO']));
  if (String(us.getRange('F1').getValue()) === '') us.getRange('E1:F1').setValues([['Alta', 'Rol']]);
  us.getRange('F2:F500').setDataValidation(lista(['Operador', 'Supervisor']));
  eq.getRange('B2:B500').setDataValidation(lista(['Camioneta', 'Grúa horquilla', 'Retroexcavadora', 'Camión pluma', 'Camión de Transporte']));
  eq.getRange('H2:H500').setDataValidation(lista(['km', 'horas']));
  eq.getRange('M2:M500').setDataValidation(lista(['SI', 'NO']));
  eq.getRange('I2:K500').setNumberFormat('dd-mm-yyyy');
  us.getRange('C2:C500').setNumberFormat('@');
  if (String(us.getRange('C1').getValue()) !== 'PIN') us.getRange('C1').setValue('PIN');

  if (eq.getLastRow() < 2) {
    eq.appendRow(['DMH-CAMI-D18', 'Camioneta', 'TVSD-18', 'MAXUS', 'T-60', '', 'DMH', 'km',
      new Date('2027-03-31T12:00:00'), '', '', 48392, 'SI']);
  }
  if (us.getLastRow() < 2) {
    us.appendRow(['Diego Galleguillos', '', PIN_INICIAL, 'SI']);
    Logger.log('Completa tu RUT en la pestaña Usuarios. Tu PIN inicial es 1234.');
  }
  raiz_();
  Logger.log('Listo. Revisa las pestañas Usuarios y Equipos del Sheet.');
}

/* Supervisor: en Usuarios, columna Rol = Supervisor. Puede firmar check lists desde el link "Enviar a supervisor"
   y marcar "Soy el supervisor" para firmar en ambos lados su propio check list.
   Usuario nuevo: se registra solo desde la app (queda Activo SI y llega un correo de aviso),
   o agrega a mano una fila en Usuarios con Nombre, RUT, PIN 1234 y Activo SI.
   PIN olvidado: escribe 1234 en su celda PIN; en su próximo ingreso crea uno nuevo. */


/* ================= Enviar a supervisor: queda registrado a quién ================= */

/** Supervisores activos (para elegir a quién se envía el link de firma). */
function supervisores(usuario) {
  return hoja_('Usuarios').getDataRange().getValues().slice(1)
    .filter(f => esSi_(f[3]) && /supervisor/i.test(String(f[5] || '')) && normRut_(f[1]) !== usuario.rutNorm)
    .map(f => String(f[0]).trim()).filter(String).sort();
}

/** El operador eligió al supervisor y compartió el link: se anota en la columna "Enviado a". */
function enviado(usuario, codigo, nombre) {
  const n = String(nombre || '').trim();
  if (supervisores(usuario).indexOf(n) < 0) throw new Error('Supervisor no válido');
  const reg = buscarPorCodigo_(codigo);
  encabezadosFirma_(reg.hoja);
  reg.hoja.getRange(reg.fila, C_ENVIADO).setValue(n);
  return true;
}

/* ================= Informe semanal para jefatura =================
   Semana martes a lunes. Lunes 18:00: GitHub Actions (.github/workflows/informe.yml) pide el HTML (informeHtml),
   lo imprime con Chrome y lo devuelve (informeGuardar): se guarda en Drive "Informes/" y se envía a los destinatarios
   (o los de la pestaña Config del Sheet). Clave compartida: propiedad INFORME_TOKEN = secret de GitHub.
   Respaldo: lunes 20:00 (activarInformeSemanal) si GitHub no lo envió, sale con el conversor de Google (más simple).
   informeAhora(): envía en el momento la versión Google de la última semana, para probar. */

const CORREOS_INFORME = 'denny.torrelio@mitt.cl,Javiera.torrelio@mitt.cl,administrador.dmh@mitt.cl';

/* ================= Pestaña Config (editable en el Sheet) =================
   Clave | Valor | Descripción. Si la pestaña no existe se crea sola con los valores por defecto.
   Correos: separados por coma o punto y coma. Un valor vacío usa el de por defecto. */
const CONFIG_DEF = [
  ['Destinatarios informe', CORREOS_INFORME, 'Reciben el informe semanal de mantención (lunes 18:00). Separar con coma.'],
  ['Correo avisos', '', 'Avisos de usuarios nuevos e informes de prueba. Vacío = cuenta del script (apps@).'],
  ['Umbral mantención km', 1500, 'Km que faltan para marcar MANTENCIÓN PRÓXIMA.'],
  ['Umbral mantención horas', 100, 'Horas que faltan para marcar MANTENCIÓN PRÓXIMA.'],
  ['Días aviso documentos', 30, 'Avisar documentos que vencen dentro de estos días.']
];

function config_() {
  const ss = ss_();
  let h = ss.getSheetByName('Config');
  if (!h) {
    h = ss.insertSheet('Config');
    h.getRange(1, 1, 1, 3).setValues([['Clave', 'Valor', 'Descripción']]).setFontWeight('bold').setBackground('#F2A900').setFontColor('#FFFFFF');
    h.getRange(2, 1, CONFIG_DEF.length, 3).setValues(CONFIG_DEF);
    h.setFrozenRows(1); h.setColumnWidth(1, 190); h.setColumnWidth(2, 420); h.setColumnWidth(3, 420);
  }
  const c = {};
  CONFIG_DEF.forEach(x => c[x[0]] = x[1]);
  h.getDataRange().getValues().slice(1).forEach(f => { const k = String(f[0]).trim(); if (k && String(f[1]).trim() !== '') c[k] = f[1]; });
  return c;
}

const correos_ = v => String(v || '').split(/[,;\s]+/).map(x => x.trim()).filter(x => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)).join(',');
function correoAviso_() { return correos_(config_()['Correo avisos']) || PropertiesService.getScriptProperties().getProperty('CORREO_AVISO') || Session.getEffectiveUser().getEmail(); }
function correosInforme_() { return correos_(config_()['Destinatarios informe']) || CORREOS_INFORME; }

function activarInformeSemanal() {
  ScriptApp.getProjectTriggers().filter(t => /^informe/.test(t.getHandlerFunction())).forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('informeRespaldo').timeBased().onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(20).nearMinute(0).create();
  if (!PropertiesService.getScriptProperties().getProperty('INFORME_TOKEN')) Logger.log('Falta la propiedad INFORME_TOKEN.');
  Logger.log('Listo: respaldo los lunes 20:00 (solo si GitHub no envió el informe de las 18:00).');
}

/** Semana martes a lunes que termina el último lunes (hoy, si es lunes). */
function periodoInforme_(hoy) {
  const tz = Session.getScriptTimeZone();
  const hasta = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() - ((hoy.getDay() + 6) % 7));
  const desde = new Date(hasta.getFullYear(), hasta.getMonth(), hasta.getDate() - 6);
  const f = x => Utilities.formatDate(x, tz, 'yyyy-MM-dd');
  return { desde: desde, hasta: hasta, clave: f(desde), nombre: 'Mantencion y horometros ' + f(desde) + ' al ' + f(hasta) + '.pdf' };
}

function tokenInforme_(t) {
  const ok = PropertiesService.getScriptProperties().getProperty('INFORME_TOKEN') || '';
  if (ok.length < 20 || String(t || '') !== ok) throw new Error('token');
}

/** GitHub pide el informe: HTML listo para imprimir. */
function informeHtml_(token) {
  tokenInforme_(token);
  const hoy = new Date(), p = periodoInforme_(hoy);
  const inf = calcInforme_(datosInforme_(), p.desde, p.hasta, hoy);
  const enviado = PropertiesService.getScriptProperties().getProperty('INFORME_ENVIADO') === p.clave;
  return { html: htmlInforme_(inf), nombre: p.nombre, clave: p.clave, enviado: enviado,
           hora: +Utilities.formatDate(hoy, Session.getScriptTimeZone(), 'H'), dia: hoy.getDay() };
}

/** GitHub devuelve el PDF impreso: se guarda y se envía (una vez por semana). */
function informeGuardar_(token, clave, pdfBase64, prueba) {
  tokenInforme_(token);
  const p = periodoInforme_(new Date());
  if (clave !== p.clave) throw new Error('Período distinto');
  const pdf = Utilities.newBlob(Utilities.base64Decode(pdfBase64), 'application/pdf', p.nombre);
  return enviarInforme_(p, pdf, prueba);
}

/** prueba: solo a CORREO_AVISO (o la cuenta del script), en Informes/Pruebas, y no cuenta como enviado. */
function enviarInforme_(p, pdf, prueba) {
  const props = PropertiesService.getScriptProperties();
  const lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    if (!prueba && props.getProperty('INFORME_ENVIADO') === p.clave) return 'ya enviado';
    const inf = calcInforme_(datosInforme_(), p.desde, p.hasta, new Date());
    const carpeta = obtenerCarpeta_(raiz_(), 'Informes');
    const archivo = (prueba ? obtenerCarpeta_(carpeta, 'Pruebas') : carpeta).createFile(pdf);
    MailApp.sendEmail({ to: prueba ? correoAviso_() : correosInforme_(),
      subject: (prueba ? '[PRUEBA] ' : '') + 'Mantención y horómetros de equipos · semana ' + inf.periodo,
      body: inf.resumen.join('\n') + '\n\nPDF adjunto. Copia en Drive: ' + archivo.getUrl(), attachments: [pdf] });
    if (!prueba) props.setProperty('INFORME_ENVIADO', p.clave);
    return archivo.getUrl();
  } finally { lock.releaseLock(); }
}

/** Respaldo con el conversor de Google, si GitHub no envió el informe. */
function informeRespaldo() {
  const p = periodoInforme_(new Date());
  if (PropertiesService.getScriptProperties().getProperty('INFORME_ENVIADO') === p.clave) return 'ya enviado';
  const inf = calcInforme_(datosInforme_(), p.desde, p.hasta, new Date());
  return enviarInforme_(p, Utilities.newBlob(htmlInforme_(inf), 'text/html', 'informe.html').getAs('application/pdf').setName(p.nombre));
}

function informeAhora() {
  const p = periodoInforme_(new Date());
  const inf = calcInforme_(datosInforme_(), p.desde, p.hasta, new Date());
  const pdf = Utilities.newBlob(htmlInforme_(inf), 'text/html', 'informe.html').getAs('application/pdf').setName(p.nombre);
  const archivo = obtenerCarpeta_(raiz_(), 'Informes').createFile(pdf);
  Logger.log('PDF (versión Google, sin enviar correo): ' + archivo.getUrl());
}

/** Lee Equipos y las pestañas de registro (solo las columnas que usa el informe). */
function datosInforme_() {
  const ss = ss_(), tz = Session.getScriptTimeZone();
  const txt = v => v instanceof Date ? Utilities.formatDate(v, tz, 'dd-MM-yyyy') : String(v == null ? '' : v).trim();
  const equipos = hoja_('Equipos').getDataRange().getValues().slice(1).filter(f => String(f[0]).trim())
    .map(f => ({ id: String(f[0]).trim(), tipo: String(f[1]).trim(), patente: String(f[2]).trim(),
                 medidor: /h/i.test(String(f[7])) ? 'h' : 'km', revTec: txt(f[8]), permiso: txt(f[9]), soap: txt(f[10]),
                 proxMant: numero_(f[11]), activo: f[12] === '' || esSi_(f[12]) }));
  const registros = [];
  Object.keys(TIPOS).forEach(k => {
    const h = ss.getSheetByName(TIPOS[k].hoja);
    if (!h || h.getLastRow() < 2) return;
    h.getRange(2, 1, h.getLastRow() - 1, 14).getValues().forEach(f => {
      if (!f[0]) return;
      registros.push({ fecha: txt(f[0]), hora: txt(f[1]).replace(/^(\d{1,2}:\d{2}).*/, '$1'), equipo: txt(f[3]),
        operador: txt(f[5]), lectura: numero_(f[7]), resultado: txt(f[10]), itemsM: txt(f[11]), obs: txt(f[12]), alerta: txt(f[13]) });
    });
  });
  const c = config_();
  return { equipos: equipos, registros: registros,
    umbral: { km: numero_(c['Umbral mantención km']) || 1500, h: numero_(c['Umbral mantención horas']) || 100 }, diasDocs: numero_(c['Días aviso documentos']) || 30 };
}

/** Cálculos del informe de mantención (sin acceso al Sheet: se puede probar fuera de Apps Script). */
function calcInforme_(d, desde, hasta, hoy) {
  const dia = s => { const m = String(s).match(/(\d{1,2})[-\/](\d{1,2})[-\/](\d{4})/); return m ? new Date(+m[3], m[2] - 1, +m[1]) : null; };
  const clave = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const dd = x => ('0' + x.getDate()).slice(-2) + '-' + ('0' + (x.getMonth() + 1)).slice(-2) + '-' + x.getFullYear();
  const enSem = r => clave(r.d) >= clave(desde) && clave(r.d) <= clave(hasta);
  const regs = d.registros.map(r => Object.assign({}, r, { d: dia(r.fecha) })).filter(r => r.d && clave(r.d) <= clave(hasta))
    .sort((a, b) => a.d - b.d || String(a.hora).localeCompare(String(b.hora), undefined, { numeric: true }));
  const UMBRAL = d.umbral || { km: 1500, h: 100 }, DOCS = d.diasDocs || 30;
  const trivial = /^(sin observaci[oó]n(es)?|todo bien|ok|bien|n\/?a|-|ninguna?)\.?$/i;

  const equipos = d.equipos.filter(e => e.activo).map(e => {
    const mis = regs.filter(r => r.equipo === e.id && r.lectura != null), sem = mis.filter(enSem), antes = mis.filter(r => clave(r.d) < clave(desde));
    const ult = mis[mis.length - 1];
    const base = antes.length ? antes[antes.length - 1].lectura : (sem.length > 1 ? sem[0].lectura : null);
    const uso = sem.length && base != null ? Math.max(0, sem[sem.length - 1].lectura - base) : null;
    const falta = e.proxMant != null && ult ? e.proxMant - ult.lectura : null;
    const diasCL = Object.keys(regs.filter(r => r.equipo === e.id && enSem(r)).reduce((o, r) => (o[r.fecha] = 1, o), {})).length;
    const noApto = regs.some(r => r.equipo === e.id && enSem(r) && /NO APTO/i.test(r.resultado));
    let estado = 'OK', nivel = 0;
    if (falta != null && falta <= 0) { estado = 'MANTENCIÓN VENCIDA'; nivel = 3; }
    else if (noApto) { estado = 'NO APTO'; nivel = 3; }
    else if (falta != null && falta <= UMBRAL[e.medidor]) { estado = 'MANTENCIÓN PRÓXIMA'; nivel = 2; }
    else if (!diasCL) { estado = 'SIN CHECK LIST'; nivel = 1; }
    else if (e.proxMant == null) { estado = 'SIN PLAN MANT.'; nivel = 1; }
    return { id: e.id, tipo: e.tipo, patente: e.patente, u: e.medidor, ult: ult ? ult.lectura : null, ultF: ult ? ult.fecha : '—',
             uso: uso, prox: e.proxMant, falta: falta, semanas: falta > 0 && uso > 0 ? Math.round(falta / uso) : null,
             diasCL: diasCL, estado: estado, nivel: nivel,
             alertas: sem.filter(r => r.alerta).length };
  }).sort((a, b) => b.nivel - a.nivel || a.id.localeCompare(b.id));

  // fallas reportadas en la semana: ítems en M y observaciones, agrupadas por equipo y texto
  const fallas = {};
  regs.filter(enSem).forEach(r => {
    const partes = String(r.obs || '').split(/\s*\|\s*|\n+/).map(x => x.replace(/^Ítem\s*\d+\s*\(([^)]+)\):\s*/i, '$1: ').trim()).filter(x => x && !trivial.test(x));
    if (!partes.length && r.itemsM) partes.push(r.itemsM.replace(/^\d+\.\s*/, ''));
    const vistas = {};
    partes.forEach(t => { // un ítem en M se agrupa por su nombre (aunque cambie la descripción); el texto libre, por su contenido
      const item = (t.match(/^([^:]{2,40}):\s/) || [])[1];
      const k = r.equipo + '|' + (item || t).toLowerCase().replace(/[^a-záéíóúñ0-9]+/g, ' ').trim();
      if (vistas[k]) return; vistas[k] = 1;
      const f = fallas[k] || (fallas[k] = { equipo: r.equipo, texto: t, veces: 0, dias: {}, primera: r.fecha, ultima: r.fecha, noApto: false });
      if (!f.dias[r.fecha]) { f.dias[r.fecha] = 1; f.veces++; } // veces = días distintos (un check list guardado dos veces no cuenta doble)
      f.ultima = r.fecha; f.texto = t; if (/NO APTO/i.test(r.resultado)) f.noApto = true; });
  });

  // documentos vencidos o por vencer (30 días)
  const docs = [];
  d.equipos.filter(e => e.activo).forEach(e => [['Revisión técnica', e.revTec], ['Permiso de circulación', e.permiso], ['Seguro obligatorio', e.soap]]
    .forEach(x => { const f = dia(x[1]); if (!f) return; const n = Math.round((clave(f) - clave(hoy)) / 864e5);
      if (n <= DOCS) docs.push({ equipo: e.id, doc: x[0], vence: dd(f), dias: n }); }));
  docs.sort((a, b) => a.dias - b.dias);

  const n = k => equipos.filter(e => e.estado === k).length;
  const fl = Object.keys(fallas).map(k => fallas[k]).sort((a, b) => b.veces - a.veces || a.equipo.localeCompare(b.equipo));
  const fmt = (v, u) => v == null ? '—' : (u === 'h' ? v.toLocaleString('es-CL', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : Math.round(v).toLocaleString('es-CL')) + ' ' + u;
  const inf = { periodo: dd(desde) + ' al ' + dd(hasta), generado: dd(hoy), equipos: equipos, fallas: fl, docs: docs, umbral: UMBRAL, diasDocs: DOCS,
    kpi: { controlados: equipos.filter(e => e.diasCL).length, total: equipos.length, vencidas: n('MANTENCIÓN VENCIDA'),
           proximas: n('MANTENCIÓN PRÓXIMA'), noApto: n('NO APTO'), fallas: Object.keys(fl.reduce((o, f) => (o[f.equipo] = 1, o), {})).length, docs: docs.length } };
  const lista = (arr, f) => arr.map(f).join('; ');
  inf.resumen = [
    'Semana ' + inf.periodo + ': ' + inf.kpi.controlados + ' de ' + inf.kpi.total + ' equipos con check list y lectura registrada.',
    equipos.filter(e => e.nivel >= 2).length ? 'Atención: ' + lista(equipos.filter(e => e.nivel >= 2), e => e.id + ' ' + e.estado.toLowerCase() + (e.falta != null ? ' (faltan ' + fmt(e.falta, e.u) + ')' : '')) + '.' : 'Sin mantenciones vencidas ni próximas.',
    fl.length ? 'Fallas reportadas: ' + lista(fl.slice(0, 4), f => f.equipo + ': ' + f.texto + (f.veces > 1 ? ' (' + f.veces + ' veces)' : '')) + (fl.length > 4 ? ' y ' + (fl.length - 4) + ' más' : '') + '.' : 'Sin fallas reportadas.',
    equipos.filter(e => !e.diasCL).length ? 'Sin lectura en la semana: ' + equipos.filter(e => !e.diasCL).map(e => e.id).join(', ') + '.' : '',
    docs.length ? 'Documentos: ' + lista(docs, x => x.equipo + ' ' + x.doc.toLowerCase() + (x.dias < 0 ? ' VENCIDO' : ' vence en ' + x.dias + ' días')) + '.' : ''
  ].filter(String);
  return inf;
}

/** HTML del informe (una página, tablas simples). */
function htmlInforme_(inf) {
  const e = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const G = '#54565A', O = '#FA8600', T = '#1C0F01', R = '#B3261E', V = '#2E7D32', A = '#FCAF00';
  const fmt = (v, u) => v == null ? '—' : (u === 'h' ? v.toLocaleString('es-CL', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : Math.round(v).toLocaleString('es-CL')) + ' ' + u;
  const th = l => '<tr>' + l.map((x, i) => '<th style="background:' + T + ';color:#fff;font-size:8px;text-transform:uppercase;letter-spacing:.3px;padding:5px 6px;text-align:' + (x.charAt(0) === '>' ? 'right' : 'left') + '">' + e(x.replace(/^>/, '')) + '</th>').join('') + '</tr>';
  const td = (x, st) => '<td style="padding:4px 6px;border-bottom:1px solid #E0E0E0;font-size:9.5px;' + (st || '') + '">' + x + '</td>';
  const tabla = (cab, filas, vacio) => filas.length
    ? '<table style="width:100%;border-collapse:collapse;margin-top:5px">' + th(cab) + filas.map((f, i) => '<tr style="background:' + (i % 2 ? '#F5F5F5' : '#fff') + '">' + f + '</tr>').join('') + '</table>'
    : '<p style="font-size:9.5px;color:#666;margin:5px 0">' + vacio + '</p>';
  const h2 = (n, t) => '<h2 style="page-break-after:avoid;font-size:12px;color:' + G + ';margin:14px 0 2px;border-left:4px solid ' + O + ';padding-left:7px">' + n + '. ' + e(t) + '.</h2>';
  const badge = (t, c, tx) => '<span style="background:' + c + ';color:' + (tx || '#fff') + ';font-size:8px;font-weight:bold;padding:1px 5px;white-space:nowrap">' + e(t) + '</span>';
  const colEstado = { 'MANTENCIÓN VENCIDA': R, 'NO APTO': R, 'MANTENCIÓN PRÓXIMA': A, 'SIN CHECK LIST': '#666666', 'SIN PLAN MANT.': '#666666', 'OK': V };
  const k = inf.kpi;
  const kpis = [[k.controlados + ' / ' + k.total, 'Equipos con lectura'], [k.vencidas, 'Mantenciones vencidas'], [k.proximas, 'Mantenciones próximas'],
    [k.noApto, 'Equipos NO APTO'], [k.fallas, 'Equipos con fallas'], [k.docs, 'Documentos por vencer']];

  let h = '<html><head><meta charset="utf-8"><link href="https://fonts.googleapis.com/css2?family=Montserrat:ital,wght@0,400;0,700;1,300;1,900&display=swap" rel="stylesheet"><style>body{font-family:Montserrat,Arial,sans-serif;color:' + G + '}</style></head><body>';
  h += '<table style="width:100%;border-collapse:collapse"><tr><td style="width:150px"><img src="' + LOGO_INFORME + '" style="width:130px"></td>'
     + '<td style="text-align:right"><div style="font-size:18px;font-weight:900;font-style:italic;color:' + G + '">MANTENCIÓN Y HORÓMETROS DE EQUIPOS</div>'
     + '<div style="font-size:9.5px;color:#666;margin-top:3px">Informe semanal · Faena DMH · Semana ' + e(inf.periodo) + ' · Generado el ' + e(inf.generado) + '</div></td></tr></table>';
  h += '<div style="height:4px;background:' + O + ';margin:8px 0 8px"></div>';
  h += '<table style="width:100%;border-collapse:separate;border-spacing:5px 0;margin:0 -5px"><tr>' + kpis.map(x =>
       '<td style="border:1px solid #E0E0E0;border-top:3px solid ' + O + ';padding:6px;vertical-align:top"><div style="font-size:16px;font-weight:bold;color:' + G + '">' + e(x[0]) + '</div><div style="font-size:7px;color:#666;text-transform:uppercase">' + e(x[1]) + '</div></td>').join('') + '</tr></table>';
  h += h2(1, 'Resumen') + '<ul style="margin:3px 0 0 16px;padding:0;font-size:10px;line-height:1.45">' + inf.resumen.map(x => '<li>' + e(x) + '</li>').join('') + '</ul>';

  h += h2(2, 'Horómetros, kilometraje y mantención') + '<div style="font-size:8.5px;color:#666">Uso = avance del medidor en la semana. Próxima = faltante para la mantención programada (umbral: ' + inf.umbral.km.toLocaleString('es-CL') + ' km o ' + inf.umbral.h.toLocaleString('es-CL') + ' h). Semanas = al ritmo de esta semana.</div>';
  h += tabla(['Equipo', '>Última lectura', '>Uso semana', '>Próx. mant.', '>Faltan', '>Semanas', '>Días c/ check', 'Estado'], inf.equipos.map(q =>
       td('<b>' + e(q.id) + '</b><br><span style="color:#666;font-size:8px">' + e(q.tipo) + (q.patente ? ' · ' + e(q.patente) : '') + '</span>', 'white-space:nowrap')
       + td(fmt(q.ult, q.u) + '<br><span style="color:#666;font-size:8px">' + e(q.ultF) + '</span>', 'text-align:right;white-space:nowrap')
       + td(fmt(q.uso, q.u) + (q.alertas ? '<br>' + badge('alerta lectura', A, T) : ''), 'text-align:right;white-space:nowrap')
       + td(fmt(q.prox, q.u), 'text-align:right;white-space:nowrap')
       + td(q.falta == null ? '—' : (q.falta <= 0 ? '<b style="color:' + R + '">' + fmt(q.falta, q.u) + '</b>' : fmt(q.falta, q.u)), 'text-align:right;white-space:nowrap')
       + td(q.semanas == null ? '—' : q.semanas, 'text-align:right') + td(q.diasCL + ' / 7', 'text-align:right')
       + td(badge(q.estado, colEstado[q.estado] || G, q.estado === 'MANTENCIÓN PRÓXIMA' ? T : '#fff'))), 'No hay equipos activos.');

  h += h2(3, 'Fallas reportadas en los check list') + '<div style="font-size:8.5px;color:#666">Ítems en M y observaciones del operador. Veces = días en que se informó; repetida = sigue sin reparar.</div>';
  h += tabla(['Equipo', 'Falla informada', '>Veces', 'Desde', 'Último reporte', 'Resultado'], inf.fallas.map(f => td('<b>' + e(f.equipo) + '</b>', 'white-space:nowrap') + td(e(f.texto))
       + td(f.veces > 1 ? badge(f.veces, R) : f.veces, 'text-align:right') + td(e(f.primera), 'white-space:nowrap') + td(e(f.ultima), 'white-space:nowrap')
       + td(f.noApto ? badge('NO APTO', R) : badge('APTO', V))), 'Sin fallas reportadas en la semana.');

  h += h2(4, 'Documentos vencidos o por vencer (' + inf.diasDocs + ' días)');
  h += tabla(['Equipo', 'Documento', 'Vence', '>Días'], inf.docs.map(x => td('<b>' + e(x.equipo) + '</b>') + td(e(x.doc)) + td(e(x.vence))
       + td(x.dias < 0 ? badge('VENCIDO', R) : x.dias <= 7 ? badge(x.dias, A, T) : x.dias, 'text-align:right')), 'Sin documentos por vencer. Equipos sin fecha cargada en Equipos no se controlan.');

  h += '<div style="margin-top:14px;background:#F5F5F5;padding:6px 8px;font-size:8px;color:#666">MITT SpA · Porras 589, Of. 31, Antofagasta · mitt.cl · Informe automático de la app Check list equipos · Datos: pestañas Equipos y registros de check list</div>';
  return h + '</body></html>';
}

const LOGO_INFORME = 'data:image/png;base64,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';
