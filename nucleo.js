/* Núcleo compartido entre la página (app.js) y el service worker (sw.js).
   Sin DOM: solo base de datos local (IndexedDB), fechas y lógica de avisos. */
'use strict';

const DB_NOMBRE = 'mis-pagos-tarjetas';
const DB_VERSION = 1;
const ALMACENES = ['tarjetas', 'pagos', 'avisos'];

/* ---------- Base de datos local ---------- */

let _dbPromesa = null;

function db() {
  if (!_dbPromesa) {
    _dbPromesa = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NOMBRE, DB_VERSION);
      req.onupgradeneeded = () => {
        const conexion = req.result;
        for (const n of ALMACENES) {
          if (!conexion.objectStoreNames.contains(n)) conexion.createObjectStore(n, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => {
        const conexion = req.result;
        conexion.onversionchange = () => { conexion.close(); _dbPromesa = null; };
        resolve(conexion);
      };
      req.onerror = () => { _dbPromesa = null; reject(req.error); };
    });
  }
  return _dbPromesa;
}

async function operar(almacen, modo, accion) {
  const conexion = await db();
  return new Promise((resolve, reject) => {
    const t = conexion.transaction(almacen, modo);
    const req = accion(t.objectStore(almacen));
    let resultado;
    if (req) req.onsuccess = () => { resultado = req.result; };
    t.oncomplete = () => resolve(resultado);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

const BD = {
  todos: (a) => operar(a, 'readonly', (s) => s.getAll()),
  obtener: (a, id) => operar(a, 'readonly', (s) => s.get(id)),
  guardar: (a, v) => operar(a, 'readwrite', (s) => s.put(v)),
  borrar: (a, id) => operar(a, 'readwrite', (s) => s.delete(id)),

  async reemplazarTodo({ tarjetas = [], pagos = [] }) {
    const conexion = await db();
    return new Promise((resolve, reject) => {
      const t = conexion.transaction(ALMACENES, 'readwrite');
      for (const n of ALMACENES) t.objectStore(n).clear();
      for (const x of tarjetas) t.objectStore('tarjetas').put(x);
      for (const x of pagos) t.objectStore('pagos').put(x);
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  },

  async borrarTarjeta(id) {
    const conexion = await db();
    const pagos = await BD.todos('pagos');
    return new Promise((resolve, reject) => {
      const t = conexion.transaction(['tarjetas', 'pagos'], 'readwrite');
      t.objectStore('tarjetas').delete(id);
      for (const p of pagos) if (p.tarjetaId === id) t.objectStore('pagos').delete(p.id);
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  },
};

/* ---------- Fechas ---------- */

const DIA_MS = 86400000;

function inicioDia(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
function hoyLocal() { return inicioDia(new Date()); }
function diasEnMes(anio, mes) { return new Date(anio, mes + 1, 0).getDate(); }
function claveMes(anio, mes) { return `${anio}-${String(mes + 1).padStart(2, '0')}`; }
function idPago(tarjetaId, clave) { return `${tarjetaId}|${clave}`; }
/** a - b en días (redondeado, tolera cambios de horario). */
function diferenciaDias(a, b) { return Math.round((a - b) / DIA_MS); }

/** Fecha de pago de la tarjeta en ese mes; si el día no existe (p. ej. 31 en febrero) usa el último día. */
function fechaVencimiento(tarjeta, anio, mes) {
  return new Date(anio, mes, Math.min(tarjeta.diaPago, diasEnMes(anio, mes)));
}

function fechaISO(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function parseISO(s) {
  const [a, m, d] = String(s).split('-').map(Number);
  return new Date(a, m - 1, d);
}

const _fmtFecha = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short' });
// Separadores de miles/decimales según la configuración regional del navegador.
const _fmtNumero = new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function formatoFecha(d) { return _fmtFecha.format(d).replace('.', ''); }
function formatoMonto(n) { return `$${_fmtNumero.format(n)}`; }

function textoDias(dias) {
  if (dias < -1) return `vencida hace ${-dias} días`;
  if (dias === -1) return 'vencida ayer';
  if (dias === 0) return 'vence hoy';
  if (dias === 1) return 'vence mañana';
  return `vence en ${dias} días`;
}

/* ---------- Validación (formulario e importación) ---------- */

function limitar(n, min, max) { return Math.min(max, Math.max(min, n)); }
function anticipacion(t) { return Number.isFinite(t.diasAviso) ? t.diasAviso : 3; }

function normalizarTarjeta(x) {
  if (!x || typeof x !== 'object') return null;
  const nombre = String(x.nombre ?? '').trim().slice(0, 40);
  const diaPago = Math.trunc(Number(x.diaPago));
  if (!nombre || !Number.isFinite(diaPago)) return null;
  const diaCorte = Math.trunc(Number(x.diaCorte));
  const monto = Number(x.montoEstimado);
  const aviso = Math.trunc(Number(x.diasAviso));
  const creada = new Date(x.creada);
  return {
    id: typeof x.id === 'string' && x.id ? x.id.slice(0, 64) : nuevoId(),
    nombre,
    banco: String(x.banco ?? '').trim().slice(0, 40),
    // Solo los últimos 4 dígitos, nunca el número completo.
    ultimos4: String(x.ultimos4 ?? '').replace(/\D/g, '').slice(-4),
    diaCorte: x.diaCorte != null && x.diaCorte !== '' && Number.isFinite(diaCorte) ? limitar(diaCorte, 1, 31) : null,
    diaPago: limitar(diaPago, 1, 31),
    montoEstimado: x.montoEstimado != null && x.montoEstimado !== '' && Number.isFinite(monto) && monto > 0 ? Math.round(monto * 100) / 100 : null,
    diasAviso: Number.isFinite(aviso) ? limitar(aviso, 0, 15) : 3,
    color: /^#[0-9a-f]{6}$/i.test(x.color) ? x.color : '#0f766e',
    activa: x.activa !== false,
    creada: Number.isNaN(creada.getTime()) ? new Date().toISOString() : creada.toISOString(),
  };
}

function normalizarPago(x) {
  if (!x || typeof x !== 'object' || typeof x.tarjetaId !== 'string') return null;
  if (!/^\d{4}-\d{2}$/.test(x.periodo)) return null;
  const fechaOk = typeof x.fechaPago === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x.fechaPago);
  return {
    id: idPago(x.tarjetaId, x.periodo),
    tarjetaId: x.tarjetaId,
    periodo: x.periodo,
    pagado: x.pagado === true,
    fechaPago: x.pagado === true && fechaOk ? x.fechaPago : null,
  };
}

function nuevoId() {
  if (self.crypto && crypto.randomUUID) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/* ---------- Avisos ---------- */

/** Pagos no marcados que ya vencieron o están dentro de la anticipación elegida (mes anterior, actual y siguiente). */
function calcularAvisos(tarjetas, pagosPorId, hoy = hoyLocal()) {
  const avisos = [];
  for (const t of tarjetas) {
    if (t.activa === false) continue;
    const creada = t.creada ? inicioDia(new Date(t.creada)) : null;
    for (const desplazamiento of [-1, 0, 1]) {
      const ref = new Date(hoy.getFullYear(), hoy.getMonth() + desplazamiento, 1);
      const venc = fechaVencimiento(t, ref.getFullYear(), ref.getMonth());
      if (creada && venc < creada) continue; // no avisar de meses previos a registrar la tarjeta
      const clave = claveMes(ref.getFullYear(), ref.getMonth());
      const pago = pagosPorId.get(idPago(t.id, clave));
      if (pago && pago.pagado) continue;
      const dias = diferenciaDias(venc, hoy);
      if (dias <= anticipacion(t)) avisos.push({ tarjeta: t, clave, venc, dias });
    }
  }
  return avisos.sort((a, b) => a.dias - b.dias);
}

/** Muestra una notificación por pago pendiente, como máximo una por pago al día. */
async function revisarYNotificar(registro, { forzar = false } = {}) {
  if (typeof Notification !== 'undefined' && Notification.permission !== 'granted') return 0;
  const [tarjetas, pagos, enviados] = await Promise.all([
    BD.todos('tarjetas'), BD.todos('pagos'), BD.todos('avisos'),
  ]);
  const hoy = hoyLocal();
  const claveHoy = fechaISO(hoy);
  const yaEnviados = new Set(enviados.map((a) => a.id));
  let n = 0;

  for (const a of calcularAvisos(tarjetas, new Map(pagos.map((p) => [p.id, p])), hoy)) {
    const idAviso = `${a.tarjeta.id}|${a.clave}|${claveHoy}`;
    if (!forzar && yaEnviados.has(idAviso)) continue;
    const monto = a.tarjeta.montoEstimado ? ` · ${formatoMonto(a.tarjeta.montoEstimado)}` : '';
    const titulo = a.dias < 0 ? `Pago atrasado: ${a.tarjeta.nombre}` : `Pagar ${a.tarjeta.nombre}`;
    await registro.showNotification(titulo, {
      body: `${textoDias(a.dias).replace(/^./, (c) => c.toUpperCase())} (${formatoFecha(a.venc)})${monto}`,
      tag: `pago-${a.tarjeta.id}-${a.clave}`,
      icon: 'icons/icon-192.png',
      badge: 'icons/icon-192.png',
      requireInteraction: a.dias <= 0,
      data: { url: './' },
    });
    await BD.guardar('avisos', { id: idAviso, fecha: claveHoy });
    n++;
  }

  // Limpieza del historial de avisos (más de 40 días)
  for (const a of enviados) {
    if (diferenciaDias(hoy, parseISO(a.fecha)) > 40) await BD.borrar('avisos', a.id);
  }
  return n;
}
