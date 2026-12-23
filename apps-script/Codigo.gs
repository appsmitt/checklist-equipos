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
const C_PDF = 15, C_ESTADO = 19, C_SUP = 20, C_FIRMADO = 21, C_CODIGO = 22;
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
  verParaFirmar: verParaFirmar, firmar: firmar, lecturasEquipo: lecturasEquipo, corregirLectura: corregirLectura };

/* ================= entrada HTTP ================= */

function doGet() {
  return json_({ ok: true, app: 'checklist-equipos', version: 2 });
}

function doPost(e) {
  try {
    const req = JSON.parse(e.postData.contents);
    if (req.fn === 'registrar') return json_({ ok: true, data: registrar.apply(null, req.args || []) });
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
    const para = PropertiesService.getScriptProperties().getProperty('CORREO_AVISO') || Session.getEffectiveUser().getEmail();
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
  if (hoja.getRange(1, C_ESTADO).getValue() !== '') return;
  hoja.getRange(1, C_ESTADO, 1, 4).setValues([['Estado firma', 'Supervisor', 'Firmado el', 'Código firma']])
    .setFontWeight('bold').setBackground('#3B3D41').setFontColor('#FFFFFF');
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
