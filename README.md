# Mis pagos

PWA para recordar las fechas de pago de tus tarjetas, con una checklist mensual.
No usa servidor ni base de datos remota. Los datos se guardan en IndexedDB, dentro de tu navegador.

## Archivos
- `index.html`, `estilos.css`, `app.js`: la interfaz
- `nucleo.js`: base de datos local, fechas y lógica de avisos (la comparten la página y el service worker)
- `sw.js`: modo sin conexión y revisión de pagos en segundo plano
- `manifest.json`, `icons/`: instalación como app
- `serve.sh`: servidor opcional, escucha solo en 127.0.0.1

## Cómo abrirla
- **Doble clic en `index.html`** (`file://`): la checklist y los datos funcionan, pero el navegador
  no permite service worker, instalación ni notificaciones desde `file://`.
- **Con notificaciones e instalación**: hace falta servirla desde `http://localhost` o desde HTTPS.
  `./serve.sh` lo hace solo en tu equipo. También puedes subir estos archivos estáticos a un hosting
  HTTPS (para el teléfono). El hosting solo entrega el código; tus datos siguen solo en tu dispositivo.

## Notificaciones
1. Al abrir la app y cada 30 min mientras está abierta.
2. En segundo plano (Periodic Background Sync): solo en Chrome/Edge con la app instalada. El navegador decide la frecuencia.
3. Lo más confiable: en Ajustes, "Descargar recordatorios (.ics)", e importarlo en tu calendario (eventos mensuales con alarma).

## Actualizar
Si cambias el código, sube el número de `CACHE` en `sw.js` (`mis-pagos-v2`, …).
