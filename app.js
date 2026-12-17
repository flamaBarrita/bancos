/* Interfaz de la app. Toda la información vive en IndexedDB (ver nucleo.js). */
'use strict';

const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio',
  'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const COLORES = ['#0f766e', '#4f46e5', '#b45309', '#be123c', '#0369a1', '#7c3aed', '#15803d', '#475569'];

const estado = { tarjetas: [], pagos: new Map(), anio: 0, mes: 0 };
let eventoInstalar = null;

const $ = (s) => document.querySelector(s);

function el(tag, props = {}, ...hijos) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const h of hijos.flat()) {
    if (h == null || h === false || h === '') continue;
    e.append(h instanceof Node ? h : document.createTextNode(String(h)));
  }
  return e;
}

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('visible');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('visible'), 2800);
}

const mayuscula = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const subtitulo = (t) => [t.banco, t.ultimos4 && `•••• ${t.ultimos4}`].filter(Boolean).join(' · ');

/* ---------- Datos ---------- */

async function cargar() {
  const [tarjetas, pagos] = await Promise.all([BD.todos('tarjetas'), BD.todos('pagos')]);
  estado.tarjetas = tarjetas.sort((a, b) => a.diaPago - b.diaPago || a.nombre.localeCompare(b.nombre));
  estado.pagos = new Map(pagos.map((p) => [p.id, p]));
}

function render() {
  renderMes();
  renderTarjetas();
}

/* ---------- Vista: checklist del mes ---------- */

function estadoDePago(t, anio, mes, hoy) {
  const clave = claveMes(anio, mes);
  const venc = fechaVencimiento(t, anio, mes);
  const pago = estado.pagos.get(idPago(t.id, clave));
  const pagado = Boolean(pago && pago.pagado);
  const dias = diferenciaDias(venc, hoy);
  const tipo = pagado ? 'pagada' : dias < 0 ? 'vencida' : dias <= anticipacion(t) ? 'proxima' : 'pendiente';
  return { t, clave, venc, pago, pagado, dias, tipo };
}

function renderMes() {
  const hoy = hoyLocal();
  const { anio, mes } = estado;
  $('#titulo-mes').textContent = `${MESES[mes]} ${anio}`;
  $('#ir-hoy').hidden = anio === hoy.getFullYear() && mes === hoy.getMonth();

  const lista = $('#lista-pagos');
  const resumen = $('#resumen');
  lista.replaceChildren();
  resumen.replaceChildren();

  const activas = estado.tarjetas.filter((t) => t.activa !== false);
  if (!activas.length) {
    resumen.append(el('div', { class: 'vacio' },
      el('p', {}, 'Aún no tienes tarjetas registradas.'),
      el('button', { class: 'primario', onclick: () => abrirFormulario() }, 'Agregar mi primera tarjeta')));
    return;
  }

  const items = activas.map((t) => estadoDePago(t, anio, mes, hoy))
    .sort((a, b) => a.venc - b.venc || a.t.nombre.localeCompare(b.t.nombre));
  const pagadas = items.filter((i) => i.pagado).length;
  const pendiente = items.filter((i) => !i.pagado && i.t.montoEstimado > 0)
    .reduce((s, i) => s + i.t.montoEstimado, 0);
  const siguiente = items.find((i) => !i.pagado);
  const pct = Math.round((pagadas / items.length) * 100);

  const relleno = el('span');
  relleno.style.width = `${pct}%`;
  resumen.append(el('div', { class: 'resumen' },
    el('div', { class: 'resumen-fila' },
      el('span', { class: 'resumen-num' }, `${pagadas}/${items.length}`),
      el('span', { class: 'resumen-txt' }, pagadas === items.length ? 'Todo pagado este mes 🎉' : 'tarjetas pagadas')),
    el('div', { class: 'barra-progreso', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct), 'aria-label': 'Progreso de pagos' }, relleno),
    pendiente > 0 && el('p', { class: 'resumen-sub' }, `Pendiente estimado: ${formatoMonto(pendiente)}`),
    siguiente && el('p', { class: 'resumen-sub' }, `Siguiente: ${siguiente.t.nombre}, ${textoDias(siguiente.dias)}`)));

  for (const i of items) {
    const cb = el('input', { type: 'checkbox', class: 'check', 'aria-label': `${i.t.nombre} pagada` });
    cb.checked = i.pagado;
    cb.addEventListener('change', () => alternarPago(i.t, i.clave, cb.checked));

    const detalle = i.pagado
      ? `Pagada${i.pago.fechaPago ? ` el ${formatoFecha(parseISO(i.pago.fechaPago))}` : ''}`
      : mayuscula(textoDias(i.dias));

    const li = el('li', { class: `item ${i.tipo}` },
      el('label', { class: 'item-fila' },
        cb,
        el('span', { class: 'item-info' },
          el('span', { class: 'item-nombre' }, i.t.nombre),
          subtitulo(i.t) && el('span', { class: 'item-sub' }, subtitulo(i.t)),
          el('span', { class: 'item-estado' }, detalle)),
        el('span', { class: 'item-meta' },
          el('span', { class: 'item-fecha' }, formatoFecha(i.venc)),
          i.t.montoEstimado > 0 && el('span', { class: 'item-monto' }, formatoMonto(i.t.montoEstimado)))));
    li.style.setProperty('--color', i.t.color);
    lista.append(li);
  }
}

async function alternarPago(t, clave, marcado) {
  const registro = {
    id: idPago(t.id, clave),
    tarjetaId: t.id,
    periodo: clave,
    pagado: marcado,
    fechaPago: marcado ? fechaISO(hoyLocal()) : null,
  };
  await BD.guardar('pagos', registro);
  estado.pagos.set(registro.id, registro);
  renderMes();
  if (marcado) {
    toast(`${t.nombre}: marcada como pagada`);
    // Quita la notificación pendiente de ese pago, si sigue visible.
    const reg = 'serviceWorker' in navigator && await navigator.serviceWorker.getRegistration();
    if (reg && reg.getNotifications) {
      for (const n of await reg.getNotifications({ tag: `pago-${t.id}-${clave}` })) n.close();
    }
  }
}

function cambiarMes(delta) {
  const d = new Date(estado.anio, estado.mes + delta, 1);
  estado.anio = d.getFullYear();
  estado.mes = d.getMonth();
  renderMes();
}

/* ---------- Vista: tarjetas ---------- */

function renderTarjetas() {
  const lista = $('#lista-tarjetas');
  lista.replaceChildren();
  if (!estado.tarjetas.length) {
    lista.append(el('li', { class: 'vacio' }, 'Agrega tus tarjetas para empezar.'));
    return;
  }
  for (const t of estado.tarjetas) {
    const fechas = `Pago: día ${t.diaPago}${t.diaCorte ? ` · Corte: día ${t.diaCorte}` : ''}`;
    const aviso = anticipacion(t) === 0 ? 'Aviso el mismo día' : `Aviso ${anticipacion(t)} día${anticipacion(t) === 1 ? '' : 's'} antes`;
    const li = el('li', { class: 'item tarjeta-fila' },
      el('span', { class: 'item-info' },
        el('span', { class: 'item-nombre' }, t.nombre),
        subtitulo(t) && el('span', { class: 'item-sub' }, subtitulo(t)),
        el('span', { class: 'item-sub' }, `${fechas} · ${aviso}`),
        t.montoEstimado > 0 && el('span', { class: 'item-sub' }, `Monto estimado: ${formatoMonto(t.montoEstimado)}`)),
      el('span', { class: 'acciones' },
        el('button', { class: 'secundario chico', onclick: () => abrirFormulario(t), 'aria-label': `Editar ${t.nombre}` }, 'Editar'),
        el('button', { class: 'peligro chico', onclick: () => eliminarTarjeta(t), 'aria-label': `Eliminar ${t.nombre}` }, 'Eliminar')));
    li.style.setProperty('--color', t.color);
    lista.append(li);
  }
}

function abrirFormulario(t = null) {
  const f = $('#form-tarjeta');
  const c = f.elements;
  f.reset();
  $('#form-error').textContent = '';
  $('#dlg-titulo').textContent = t ? 'Editar tarjeta' : 'Nueva tarjeta';
  c.tarjetaId.value = t ? t.id : '';
  c.nombre.value = t ? t.nombre : '';
  c.banco.value = t ? t.banco : '';
  c.ultimos4.value = t ? t.ultimos4 : '';
  c.diaPago.value = t ? t.diaPago : '';
  c.diaCorte.value = t && t.diaCorte ? t.diaCorte : '';
  c.monto.value = t && t.montoEstimado ? t.montoEstimado : '';
  c.diasAviso.value = t ? anticipacion(t) : 3;
  c.color.value = t ? t.color : COLORES[estado.tarjetas.length % COLORES.length];
  $('#dlg-tarjeta').showModal();
  c.nombre.focus();
}

async function guardarFormulario(e) {
  e.preventDefault();
  const c = e.target.elements;
  const error = $('#form-error');
  const diaPago = Number(c.diaPago.value);
  const diaCorte = c.diaCorte.value ? Number(c.diaCorte.value) : null;

  if (!c.nombre.value.trim()) return mostrarError(c.nombre, 'Escribe un nombre para la tarjeta.');
  if (!Number.isInteger(diaPago) || diaPago < 1 || diaPago > 31) return mostrarError(c.diaPago, 'El día de pago debe estar entre 1 y 31.');
  if (diaCorte !== null && (!Number.isInteger(diaCorte) || diaCorte < 1 || diaCorte > 31)) return mostrarError(c.diaCorte, 'El día de corte debe estar entre 1 y 31.');
  if (c.ultimos4.value && !/^\d{4}$/.test(c.ultimos4.value)) return mostrarError(c.ultimos4, 'Escribe solo los últimos 4 dígitos.');

  function mostrarError(campo, msg) { error.textContent = msg; campo.focus(); }

  const existente = estado.tarjetas.find((x) => x.id === c.tarjetaId.value);
  const tarjeta = normalizarTarjeta({
    ...existente,
    id: existente ? existente.id : nuevoId(),
    nombre: c.nombre.value,
    banco: c.banco.value,
    ultimos4: c.ultimos4.value,
    diaPago,
    diaCorte,
    montoEstimado: c.monto.value,
    diasAviso: c.diasAviso.value === '' ? 3 : c.diasAviso.value,
    color: c.color.value,
    creada: existente ? existente.creada : new Date().toISOString(),
  });

  await BD.guardar('tarjetas', tarjeta);
  $('#dlg-tarjeta').close();
  await cargar();
  render();
  toast(existente ? 'Tarjeta actualizada' : 'Tarjeta agregada');
  pedirAlmacenPersistente();
  revisar();
}

async function eliminarTarjeta(t) {
  if (!confirm(`¿Eliminar "${t.nombre}" y su historial de pagos?`)) return;
  await BD.borrarTarjeta(t.id);
  await cargar();
  render();
  toast('Tarjeta eliminada');
}

/* ---------- Navegación ---------- */

function mostrarVista(nombre) {
  for (const s of document.querySelectorAll('.vista')) s.hidden = s.id !== `vista-${nombre}`;
  for (const b of document.querySelectorAll('.pestanas button')) {
    if (b.dataset.vista === nombre) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
  if (nombre === 'ajustes') { actualizarEstadoNotif(); actualizarEstadoAlmacen(); }
  window.scrollTo(0, 0);
}

/* ---------- Notificaciones ---------- */

const soportaNotif = () => 'Notification' in window && 'serviceWorker' in navigator;

async function revisar() {
  if (!soportaNotif() || Notification.permission !== 'granted') return;
  try {
    await revisarYNotificar(await navigator.serviceWorker.ready);
  } catch (err) {
    console.warn('No se pudo revisar pagos', err);
  }
}

async function registrarSyncPeriodico() {
  const reg = await navigator.serviceWorker.ready;
  if (!('periodicSync' in reg)) return 'no-soportado';
  try {
    const permiso = await navigator.permissions.query({ name: 'periodic-background-sync' });
    if (permiso.state !== 'granted') return 'sin-permiso';
    await reg.periodicSync.register('revisar-pagos', { minInterval: 12 * 60 * 60 * 1000 });
    return 'activo';
  } catch {
    return 'sin-permiso';
  }
}

async function actualizarEstadoNotif() {
  const p = $('#estado-notif');
  const btn = $('#btn-notif');
  const probar = $('#btn-probar');
  if (!soportaNotif()) {
    p.textContent = 'Este navegador no permite notificaciones aquí. Usa el archivo .ics de abajo.';
    btn.hidden = true;
    probar.hidden = true;
    return;
  }
  const permiso = Notification.permission;
  btn.hidden = permiso !== 'default';
  probar.hidden = permiso !== 'granted';
  if (permiso === 'denied') {
    p.textContent = 'Bloqueadas. Puedes activarlas en la configuración del sitio de tu navegador.';
    return;
  }
  if (permiso === 'default') {
    p.textContent = 'Todavía no las has activado.';
    return;
  }
  const sync = await registrarSyncPeriodico();
  p.textContent = sync === 'activo'
    ? 'Activadas. La revisión en segundo plano también está activa.'
    : 'Activadas. La revisión en segundo plano no está disponible aquí (necesita la app instalada en Chrome o Edge); se revisa cada vez que abres la app.';
}

async function activarNotificaciones() {
  const permiso = await Notification.requestPermission();
  await actualizarEstadoNotif();
  if (permiso === 'granted') {
    toast('Notificaciones activadas');
    revisar();
  }
}

async function enviarPrueba() {
  const reg = await navigator.serviceWorker.ready;
  await reg.showNotification('Mis pagos', {
    body: 'Así se verán tus recordatorios de pago.',
    icon: 'icons/icon-192.png',
    tag: 'prueba',
  });
  await revisarYNotificar(reg, { forzar: true });
}

/* ---------- Calendario (.ics) ---------- */

function generarICS(tarjetas) {
  const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  const plegar = (linea) => {
    const partes = [];
    let resto = linea;
    while (resto.length > 60) { partes.push(resto.slice(0, 60)); resto = ` ${resto.slice(60)}`; }
    partes.push(resto);
    return partes.join('\r\n');
  };
  const ymd = (d) => fechaISO(d).replace(/-/g, '');
  const sello = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const hoy = hoyLocal();
  // Alarma a las 9:00, N días antes de un evento de día completo.
  const disparo = (n) => (n === 0 ? 'PT9H' : `-P${n - 1}DT15H`);

  const lineas = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Mis pagos//Recordatorios//ES', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  for (const t of tarjetas.filter((x) => x.activa !== false)) {
    const inicio = fechaVencimiento(t, hoy.getFullYear(), hoy.getMonth());
    const fin = new Date(inicio.getFullYear(), inicio.getMonth(), inicio.getDate() + 1);
    // Días 29–31: usa el último día disponible del mes.
    const regla = t.diaPago > 28
      ? `RRULE:FREQ=MONTHLY;BYMONTHDAY=${Array.from({ length: t.diaPago - 27 }, (_, i) => 28 + i).join(',')};BYSETPOS=-1`
      : `RRULE:FREQ=MONTHLY;BYMONTHDAY=${t.diaPago}`;
    const descripcion = [
      t.banco && `Banco: ${t.banco}`,
      t.ultimos4 && `Terminación: ${t.ultimos4}`,
      t.montoEstimado && `Monto estimado: ${formatoMonto(t.montoEstimado)}`,
      'Márcala como pagada en Mis pagos.',
    ].filter(Boolean).join('\n');
    const aviso = anticipacion(t);

    lineas.push(
      'BEGIN:VEVENT',
      `UID:${t.id}@mis-pagos.local`,
      `DTSTAMP:${sello}`,
      `DTSTART;VALUE=DATE:${ymd(inicio)}`,
      `DTEND;VALUE=DATE:${ymd(fin)}`,
      regla,
      `SUMMARY:${esc(`Pagar tarjeta ${t.nombre}`)}`,
      `DESCRIPTION:${esc(descripcion)}`,
      'TRANSP:TRANSPARENT',
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(`Pagar ${t.nombre}`)}`, `TRIGGER:${disparo(aviso)}`, 'END:VALARM',
    );
    if (aviso > 0) {
      lineas.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(`Hoy vence ${t.nombre}`)}`, `TRIGGER:${disparo(0)}`, 'END:VALARM');
    }
    lineas.push('END:VEVENT');
  }
  lineas.push('END:VCALENDAR');
  return `${lineas.map(plegar).join('\r\n')}\r\n`;
}

/* ---------- Respaldo ---------- */

function descargar(nombre, contenido, tipo) {
  const url = URL.createObjectURL(new Blob([contenido], { type: tipo }));
  const a = el('a', { href: url, download: nombre });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

async function exportar() {
  const [tarjetas, pagos] = await Promise.all([BD.todos('tarjetas'), BD.todos('pagos')]);
  const datos = { app: 'mis-pagos', version: 1, exportado: new Date().toISOString(), tarjetas, pagos };
  descargar(`mis-pagos-respaldo-${fechaISO(hoyLocal())}.json`, JSON.stringify(datos, null, 2), 'application/json');
}

async function importar(archivo) {
  let datos;
  try {
    datos = JSON.parse(await archivo.text());
  } catch {
    toast('El archivo no es un respaldo válido');
    return;
  }
  if (!datos || !Array.isArray(datos.tarjetas) || !Array.isArray(datos.pagos)) {
    toast('El archivo no es un respaldo válido');
    return;
  }
  const tarjetas = datos.tarjetas.map(normalizarTarjeta).filter(Boolean);
  const ids = new Set(tarjetas.map((t) => t.id));
  const pagos = datos.pagos.map(normalizarPago).filter((p) => p && ids.has(p.tarjetaId));
  if (!confirm(`Se reemplazarán tus datos actuales por ${tarjetas.length} tarjeta(s) y ${pagos.length} registro(s) de pago del respaldo. ¿Continuar?`)) return;
  await BD.reemplazarTodo({ tarjetas, pagos });
  await cargar();
  render();
  toast('Respaldo importado');
}

async function borrarTodo() {
  if (!confirm('¿Borrar todas tus tarjetas y pagos de este dispositivo? No se puede deshacer.')) return;
  await BD.reemplazarTodo({});
  await cargar();
  render();
  toast('Datos borrados');
}

/* ---------- Almacenamiento persistente ---------- */

async function pedirAlmacenPersistente() {
  if (!navigator.storage || !navigator.storage.persist) return false;
  return (await navigator.storage.persisted()) || navigator.storage.persist();
}

async function actualizarEstadoAlmacen() {
  const p = $('#estado-almacen');
  if (!navigator.storage || !navigator.storage.persisted) { p.textContent = ''; return; }
  const persistente = await navigator.storage.persisted();
  p.textContent = persistente
    ? 'Almacenamiento persistente: el navegador no borrará estos datos por falta de espacio.'
    : 'El navegador podría borrar estos datos si se queda sin espacio. Instalar la app ayuda; exporta un respaldo de vez en cuando.';
}

/* ---------- Inicio ---------- */

function conectarEventos() {
  $('#mes-anterior').addEventListener('click', () => cambiarMes(-1));
  $('#mes-siguiente').addEventListener('click', () => cambiarMes(1));
  $('#ir-hoy').addEventListener('click', () => {
    const hoy = hoyLocal();
    estado.anio = hoy.getFullYear();
    estado.mes = hoy.getMonth();
    renderMes();
  });
  $('#btn-agregar').addEventListener('click', () => abrirFormulario());
  $('#form-tarjeta').addEventListener('submit', guardarFormulario);
  $('#btn-cancelar').addEventListener('click', () => $('#dlg-tarjeta').close());
  for (const b of document.querySelectorAll('.pestanas button')) {
    b.addEventListener('click', () => mostrarVista(b.dataset.vista));
  }

  $('#btn-notif').addEventListener('click', activarNotificaciones);
  $('#btn-probar').addEventListener('click', enviarPrueba);
  $('#btn-ics').addEventListener('click', () => {
    if (!estado.tarjetas.length) { toast('Primero agrega una tarjeta'); return; }
    descargar('recordatorios-pagos.ics', generarICS(estado.tarjetas), 'text/calendar');
  });
  $('#btn-exportar').addEventListener('click', exportar);
  $('#input-importar').addEventListener('change', (e) => {
    const archivo = e.target.files[0];
    e.target.value = '';
    if (archivo) importar(archivo);
  });
  $('#btn-borrar').addEventListener('click', borrarTodo);

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    eventoInstalar = e;
    $('#btn-instalar').hidden = false;
  });
  $('#btn-instalar').addEventListener('click', async () => {
    if (!eventoInstalar) return;
    eventoInstalar.prompt();
    await eventoInstalar.userChoice;
    eventoInstalar = null;
    $('#btn-instalar').hidden = true;
  });

  // Al volver a la app: recarga datos (pudo cambiar el día) y revisa avisos.
  document.addEventListener('visibilitychange', async () => {
    if (document.hidden) return;
    await cargar();
    render();
    revisar();
  });
}

async function iniciar() {
  const hoy = hoyLocal();
  estado.anio = hoy.getFullYear();
  estado.mes = hoy.getMonth();
  conectarEventos();

  if (location.protocol === 'file:') {
    toast('Abre la app con ./serve.sh (http://localhost) para activar modo offline y notificaciones');
  }

  try {
    await cargar();
  } catch (err) {
    console.error(err);
    toast('No se pudo abrir la base de datos local de este navegador');
  }
  render();

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    try {
      await navigator.serviceWorker.register('sw.js');
    } catch (err) {
      console.warn('No se pudo registrar el service worker', err);
    }
  }
  revisar();
  setInterval(() => { renderMes(); revisar(); }, 30 * 60 * 1000);
}

iniciar();
