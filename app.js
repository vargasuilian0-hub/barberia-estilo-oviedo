'use strict';
/* =========================================================
   Reservas para barberías · Paraguay (Gs)
   Todo se configura en config_cliente.json
   ========================================================= */

/* ---------- utilidades ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const miles = n => String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const gs = n => miles(n) + ' Gs';
const pad = n => String(n).padStart(2, '0');
const toMin = h => { const [a, b] = h.split(':').map(Number); return a * 60 + b; };
const toHora = m => pad(Math.floor(m / 60)) + ':' + pad(m % 60);
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseIso = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const fechaLarga = f => cap(parseIso(f).toLocaleDateString('es-PY', { weekday: 'long', day: 'numeric', month: 'long' }));
const fechaCorta = f => cap(parseIso(f).toLocaleDateString('es-PY', { weekday: 'short', day: 'numeric', month: 'short' })).replace(/\./g, '');
const DIAS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const sumarDias = (f, n) => { const d = parseIso(f); d.setDate(d.getDate() + n); return iso(d); };

/* Teléfono paraguayo: devuelve "09xxxxxxxx" o null */
function normTel(v) {
  let d = String(v || '').replace(/\D/g, '');
  if (d.startsWith('595')) d = '0' + d.slice(3);
  if (/^9\d{8}$/.test(d)) d = '0' + d;
  return /^09\d{8}$/.test(d) ? d : null;
}
const fmtTel = t => `${t.slice(0, 4)} ${t.slice(4, 7)} ${t.slice(7)}`;
const waNum = t => '595' + t.slice(1);

const b64e = s => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64d = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)));

let toastT;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 3200);
}

/* ---------- estado y almacenamiento ---------- */
let CFG, NS;
const store = {
  get(k, def) { try { const v = JSON.parse(localStorage.getItem(NS + k)); return v ?? def; } catch { return def; } },
  set(k, v) { localStorage.setItem(NS + k, JSON.stringify(v)); },
  del(k) { localStorage.removeItem(NS + k); }
};
const S = { paso: 1, servicio: null, barbero: 'any', fecha: null, hora: null, ultimo: null };

const servicios = () => { const ov = store.get('precios', {}); return CFG.servicios.map(s => ({ ...s, ...(ov[s.id] || {}) })); };
const servicioActual = () => servicios().find(s => s.id === S.servicio);
const turnos = () => store.get('turnos', []);
// Si el dueño editó bloqueos en este dispositivo, mandan los suyos; si no, los publicados en el config.
const bloqueos = () => store.get('bloqueos', null) ?? (CFG.bloqueos || []);
const nombreBarbero = id => (CFG.barberos.find(b => b.id === id) || {}).nombre || '—';

function ctxOcupacion() {
  const T = turnos().filter(t => t.estado !== 'cancelado');
  const ids = new Set(T.map(t => t.id));
  (CFG.ocupados || []).forEach(o => { if (!ids.has(o.id)) T.push(o); });
  return { T, B: bloqueos() };
}

function horarioDe(f) {
  const h = CFG.horarios, d = parseIso(f).getDay();
  if ((h.dias_cerrados || []).includes(f) || !h.dias_laborales.includes(d)) return null;
  const e = (h.horarios_especiales || {})[String(d)] || h;
  return { ap: toMin(e.apertura), ci: toMin(e.cierre) };
}

function ocupado(ctx, barbero, f, m) {
  if (ctx.T.some(t => t.barbero === barbero && t.fecha === f && m >= toMin(t.hora) && m < toMin(t.hora) + t.duracion)) return true;
  return ctx.B.some(b => b.fecha === f && (b.barbero === 'todos' || b.barbero === barbero) && (b.hora === '*' || toMin(b.hora) === m));
}

function libre(ctx, barbero, f, inicio, dur) {
  const h = horarioDe(f);
  if (!h || inicio < h.ap || inicio + dur > h.ci) return false;
  for (let m = inicio; m < inicio + dur; m += CFG.horarios.intervalo_min) if (ocupado(ctx, barbero, f, m)) return false;
  return true;
}

const barberosDe = sel => sel === 'any' ? CFG.barberos.map(b => b.id) : [sel];

function slotsDia(ctx, f, sel, dur) {
  const h = horarioDe(f); if (!h) return [];
  const now = new Date(), esHoy = iso(now) === f;
  const minimo = now.getHours() * 60 + now.getMinutes() + (CFG.horarios.anticipacion_min || 0);
  const out = [];
  for (let m = h.ap; m + dur <= h.ci; m += CFG.horarios.intervalo_min) {
    if (esHoy && m < minimo) continue;
    out.push({ hora: toHora(m), libre: barberosDe(sel).some(b => libre(ctx, b, f, m, dur)) });
  }
  return out;
}

function diasDisponibles() {
  const out = [], d = new Date();
  for (let i = 0; out.length < (CFG.horarios.dias_a_mostrar || 12) && i < 90; i++) {
    const f = iso(d); if (horarioDe(f)) out.push(f);
    d.setDate(d.getDate() + 1);
  }
  return out;
}

/* ---------- arranque ---------- */
async function init() {
  try {
    const r = await fetch('config_cliente.json', { cache: 'no-store' });
    if (!r.ok) throw new Error(r.status);
    CFG = await r.json();
  } catch (e) { $('#appError').hidden = false; return; }

  NS = 'rsv:' + (CFG.negocio.id || 'local') + ':';
  aplicarMarca();
  enlazarEventos();
  const c = store.get('cliente', null);
  if (c) { $('#cNombre').value = c.nombre || ''; $('#cTel').value = c.tel || ''; }
  irA(1);
  revisarImport();
}

function aplicarMarca() {
  const n = CFG.negocio;
  document.title = `${n.nombre} · Reservá tu turno`;
  $('#nombre').textContent = n.nombre;
  $('#slogan').textContent = n.slogan || '';
  const dir = [n.direccion, n.ciudad].filter(Boolean).join(', ');
  const a = $('#direccion');
  a.textContent = '📍 ' + dir;
  a.href = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(dir + ', Paraguay');
  $('#horario').textContent = '🕐 ' + (CFG.horarios.texto || '');
  const stop = /^(barber[ií]a|peluquer[ií]a|sal[oó]n|de|del|la|el|los|las|y)$/i;
  const pal = n.nombre.split(/\s+/).filter(w => !stop.test(w));
  $('#logo').textContent = (pal.length ? pal : n.nombre.split(/\s+/)).slice(0, 2).map(w => w[0]).join('').toUpperCase();
  if (n.color_primario) document.documentElement.style.setProperty('--ac', n.color_primario);
}

/* ---------- flujo del cliente ---------- */
function irA(n) {
  S.paso = n;
  for (let i = 1; i <= 4; i++) $('#paso' + i).hidden = i !== n;
  $$('#stepper li').forEach(li => { const s = +li.dataset.s; li.className = s === n ? 'on' : s < n ? 'done' : ''; });
  if (n === 1) renderServicios();
  if (n === 2) renderPaso2();
  if (n === 3) renderPaso3();
  if (n === 4) renderPaso4();
  renderBarra();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function renderServicios() {
  $('#listaServicios').innerHTML = servicios().map(s => `
    <button type="button" class="card-serv ${S.servicio === s.id ? 'sel' : ''}" data-id="${esc(s.id)}">
      <span class="ic">${esc(s.icono || '✂️')}</span>
      <span class="txt"><strong>${esc(s.nombre)}</strong><small>${esc(s.descripcion || '')}</small></span>
      <span class="precio"><b>${gs(s.precio)}</b><small>${s.duracion} min</small></span>
    </button>`).join('');
}

function renderPaso2() {
  const sv = servicioActual(), ctx = ctxOcupacion();
  const opciones = [{ id: 'any', nombre: 'Sin preferencia', especialidad: 'El primero libre' }, ...CFG.barberos];
  $('#listaBarberos').innerHTML = opciones.map(b => `
    <button type="button" class="chip ${S.barbero === b.id ? 'sel' : ''}" data-id="${esc(b.id)}">
      <span class="av">${b.id === 'any' ? '★' : esc(b.nombre[0])}</span>
      <span>${esc(b.nombre)}${b.especialidad ? `<br><small>${esc(b.especialidad)}</small>` : ''}</span>
    </button>`).join('');

  const info = diasDisponibles().map(f => ({ f, n: slotsDia(ctx, f, S.barbero, sv.duracion).filter(s => s.libre).length }));
  if (!info.some(i => i.f === S.fecha && i.n > 0)) { const p = info.find(i => i.n > 0); S.fecha = p ? p.f : null; S.hora = null; }

  $('#listaDias').innerHTML = info.map(({ f, n }) => {
    const d = parseIso(f);
    return `<button type="button" class="dia ${S.fecha === f ? 'sel' : ''}" data-f="${f}" ${n ? '' : 'disabled'}>
      <small>${iso(new Date()) === f ? 'Hoy' : DIAS[d.getDay()]}</small><b>${d.getDate()}</b><small>${n ? MESES[d.getMonth()] : 'Lleno'}</small></button>`;
  }).join('');

  const slots = S.fecha ? slotsDia(ctx, S.fecha, S.barbero, sv.duracion) : [];
  if (S.hora && !slots.some(s => s.hora === S.hora && s.libre)) S.hora = null;
  $('#fechaTxt').textContent = S.fecha ? '· ' + fechaLarga(S.fecha) : '';
  $('#listaSlots').innerHTML = slots.some(s => s.libre)
    ? slots.map(s => `<button type="button" class="slot ${S.hora === s.hora ? 'sel' : ''}" data-h="${s.hora}" ${s.libre ? '' : 'disabled'}>${s.hora}</button>`).join('')
    : '<p class="vacio">No quedan horarios libres. Probá con otro barbero.</p>';
  const sel = $('#listaDias .sel'); if (sel) sel.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function filasResumen(o) {
  return `
    <div class="fila"><span>Servicio</span><b>${esc(o.servicioNombre)}</b></div>
    <div class="fila"><span>Barbero</span><b>${esc(o.barbero)}</b></div>
    <div class="fila"><span>Fecha</span><b>${esc(fechaLarga(o.fecha))}</b></div>
    <div class="fila"><span>Hora</span><b>${esc(o.hora)} hs · ${o.duracion} min</b></div>
    ${o.cliente ? `<div class="fila"><span>Cliente</span><b>${esc(o.cliente)}</b></div>` : ''}
    ${o.id ? `<div class="fila"><span>Código</span><b>#${esc(o.id)}</b></div>` : ''}
    <div class="fila total"><span>Total a pagar en el local</span><b>${gs(o.precio)}</b></div>`;
}

function renderPaso3() {
  const sv = servicioActual();
  $('#errDatos').textContent = '';
  $('#resumen3').innerHTML = filasResumen({
    servicioNombre: sv.nombre, precio: sv.precio, duracion: sv.duracion, fecha: S.fecha, hora: S.hora,
    barbero: S.barbero === 'any' ? 'Sin preferencia' : nombreBarbero(S.barbero)
  });
  setTimeout(() => { if (!$('#cNombre').value) $('#cNombre').focus(); }, 300);
}

function mensajeWA(t) {
  const link = location.origin + location.pathname + '#t=' + b64e(JSON.stringify(
    { i: t.id, f: t.fecha, h: t.hora, s: t.servicio, n: t.servicioNombre, p: t.precio, d: t.duracion, b: t.barbero, c: t.cliente, w: t.tel }));
  return [
    `✂️ *NUEVA RESERVA · ${CFG.negocio.nombre}*`,
    '',
    `👤 *Cliente:* ${t.cliente}`,
    `📱 *WhatsApp:* ${fmtTel(t.tel)}`,
    `💈 *Servicio:* ${t.servicioNombre}`,
    `💵 *Precio:* ${gs(t.precio)}`,
    `⏱️ *Duración:* ${t.duracion} min`,
    `🧔 *Barbero:* ${nombreBarbero(t.barbero)}`,
    `📅 *Fecha:* ${fechaLarga(t.fecha)}`,
    `🕐 *Hora:* ${t.hora} hs`,
    `🔖 *Código:* #${t.id}`,
    '',
    '📲 Agregar a la agenda del salón:',
    link
  ].join('\n');
}

function renderPaso4() {
  const t = S.ultimo; if (!t) return irA(1);
  $('#resumen4').innerHTML = filasResumen({ ...t, barbero: nombreBarbero(t.barbero) });
  $('#btnWA').href = `https://wa.me/${CFG.negocio.whatsapp_dueno}?text=${encodeURIComponent(mensajeWA(t))}`;
}

function renderBarra() {
  const sv = servicioActual(), btn = $('#btnSeguir');
  $('#barra').hidden = S.paso === 4;
  $('#btnAtras').style.visibility = S.paso > 1 ? 'visible' : 'hidden';
  let t, sub, ok, label = 'Continuar';
  if (S.paso === 1) { ok = !!sv; t = sv ? sv.nombre : 'Elegí un servicio'; sub = sv ? `${gs(sv.precio)} · ${sv.duracion} min` : 'Reservá en menos de 1 minuto'; }
  if (S.paso === 2) { ok = !!(S.fecha && S.hora); t = sv.nombre; sub = S.hora ? `${fechaCorta(S.fecha)} · ${S.hora} hs` : 'Elegí día y horario'; }
  if (S.paso === 3) { ok = true; label = 'Confirmar turno'; t = gs(sv.precio); sub = `${fechaCorta(S.fecha)} · ${S.hora} hs`; }
  $('#barraResu').innerHTML = `<b>${esc(t || '')}</b><span>${esc(sub || '')}</span>`;
  btn.textContent = label; btn.disabled = !ok;
}

function codigo() {
  const c = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let s = '';
  crypto.getRandomValues(new Uint8Array(5)).forEach(x => s += c[x % c.length]);
  return s;
}

function confirmar() {
  const nombre = $('#cNombre').value.trim().replace(/\s+/g, ' ');
  const tel = normTel($('#cTel').value);
  const err = m => { $('#errDatos').textContent = m; };
  if (nombre.length < 2) return err('Escribí tu nombre.');
  if (!tel) return err('Ingresá un WhatsApp válido de Paraguay. Ej: 0981 123 456');

  const sv = servicioActual(), ctx = ctxOcupacion();
  const libres = barberosDe(S.barbero).filter(b => libre(ctx, b, S.fecha, toMin(S.hora), sv.duracion));
  if (!libres.length) { toast('Ese horario se acaba de ocupar. Elegí otro.'); S.hora = null; return irA(2); }
  // Con "sin preferencia", se asigna al barbero con menos turnos ese día.
  const carga = b => ctx.T.filter(t => t.fecha === S.fecha && t.barbero === b).length;
  libres.sort((a, b) => carga(a) - carga(b));

  const t = {
    id: codigo(), fecha: S.fecha, hora: S.hora, servicio: sv.id, servicioNombre: sv.nombre,
    precio: sv.precio, duracion: sv.duracion, barbero: libres[0], cliente: nombre, tel,
    estado: 'pendiente', creado: Date.now()
  };
  store.set('turnos', [...turnos(), t]);
  store.set('cliente', { nombre, tel: fmtTel(tel) });
  S.ultimo = t;
  irA(4);
}

/* ---------- panel del dueño ---------- */
const autenticado = () => sessionStorage.getItem(NS + 'auth') === '1';

function abrirSalon() {
  $('#salon').hidden = false; document.body.classList.add('noscroll');
  if (autenticado()) mostrarPanel();
  else { $('#pinForm').hidden = false; $('#panel').hidden = true; $('#pinIn').value = ''; $('#pinErr').textContent = ''; setTimeout(() => $('#pinIn').focus(), 100); }
}
function cerrarSalon() {
  $('#salon').hidden = true; document.body.classList.remove('noscroll');
  irA(S.paso === 4 ? 4 : S.paso); // refresca horarios por si hubo bloqueos
}
function mostrarPanel() {
  $('#pinForm').hidden = true; $('#panel').hidden = false;
  const hoy = iso(new Date());
  if (!$('#admFecha').value) $('#admFecha').value = hoy;
  if (!$('#bqFecha').value) $('#bqFecha').value = hoy;
  $('#bqBarbero').innerHTML = '<option value="todos">Todos los barberos</option>' + CFG.barberos.map(b => `<option value="${esc(b.id)}">${esc(b.nombre)}</option>`).join('');
  procesarImport();
  tab($('.tabs .on').dataset.tab);
}
function tab(nombre) {
  $$('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === nombre));
  $$('[data-pane]').forEach(p => p.hidden = p.dataset.pane !== nombre);
  ({ turnos: renderAdmTurnos, bloqueos: renderAdmBloq, precios: renderAdmPrecios })[nombre]();
}

function renderAdmTurnos() {
  const f = $('#admFecha').value || iso(new Date());
  $('#admFechaTxt').textContent = (f === iso(new Date()) ? 'Hoy · ' : '') + fechaLarga(f);
  const act = turnos().filter(t => t.fecha === f && t.estado !== 'cancelado').sort((a, b) => a.hora.localeCompare(b.hora));
  const aten = act.filter(t => t.estado === 'atendido');
  const sum = l => l.reduce((a, t) => a + (+t.precio || 0), 0);
  const stat = (l, v) => `<div class="stat"><small>${l}</small><b>${v}</b></div>`;
  $('#admStats').innerHTML = stat('Turnos', act.length) + stat('Atendidos', `${aten.length}/${act.length}`) + stat('Cobrado', gs(sum(aten))) + stat('Previsto', gs(sum(act)));
  $('#admLista').innerHTML = act.length ? act.map(t => `
    <div class="turno ${t.estado}">
      <div class="t-hora">${esc(t.hora)}<small>${t.duracion} min</small></div>
      <div class="t-info">
        <strong>${esc(t.cliente)}</strong>
        <span>${esc(t.servicioNombre)} · ${esc(nombreBarbero(t.barbero))}</span>
        <span>${gs(t.precio)} · #${esc(t.id)} · ${esc(fmtTel(t.tel))}</span>
      </div>
      <div class="t-acc">
        <button type="button" class="b-at ${t.estado === 'atendido' ? 'on' : ''}" data-act="atender" data-id="${esc(t.id)}">${t.estado === 'atendido' ? '✓ Atendido' : 'Marcar atendido'}</button>
        <a class="b-wa" href="https://wa.me/${waNum(t.tel)}" target="_blank" rel="noopener">WhatsApp</a>
        <button type="button" class="b-x" data-act="cancelar" data-id="${esc(t.id)}">Cancelar</button>
      </div>
    </div>`).join('') : '<p class="vacio">No hay turnos agendados para este día.</p>';
}

function accionTurno(act, id) {
  const lista = turnos(), t = lista.find(x => x.id === id); if (!t) return;
  if (act === 'atender') t.estado = t.estado === 'atendido' ? 'pendiente' : 'atendido';
  if (act === 'cancelar') { if (!confirm(`¿Cancelar el turno de ${t.cliente} a las ${t.hora}? El horario queda libre.`)) return; t.estado = 'cancelado'; }
  store.set('turnos', lista); renderAdmTurnos();
}

function renderAdmBloq() {
  const f = $('#bqFecha').value, b = $('#bqBarbero').value, h = f && horarioDe(f);
  const btnDia = $('#bqDia');
  if (!h) { btnDia.hidden = true; $('#bqSlots').innerHTML = '<p class="vacio">El local está cerrado ese día.</p>'; return; }
  const B = bloqueos(), T = turnos().filter(t => t.estado !== 'cancelado');
  const diaEntero = B.some(x => x.fecha === f && x.barbero === b && x.hora === '*');
  const diaGeneral = b !== 'todos' && B.some(x => x.fecha === f && x.barbero === 'todos' && x.hora === '*');
  btnDia.hidden = diaGeneral;
  btnDia.textContent = diaEntero ? '✅ Desbloquear día completo' : '⛔ Bloquear día completo';
  let html = '';
  for (let m = h.ap; m < h.ci; m += CFG.horarios.intervalo_min) {
    const hora = toHora(m);
    const propio = B.some(x => x.fecha === f && x.barbero === b && x.hora === hora);
    const general = b !== 'todos' && B.some(x => x.fecha === f && x.barbero === 'todos' && x.hora === hora);
    const reservado = T.some(t => t.fecha === f && (b === 'todos' || t.barbero === b) && m >= toMin(t.hora) && m < toMin(t.hora) + t.duracion);
    let cls = '', lbl = 'Libre', dis = false;
    if (diaEntero || diaGeneral) { cls = 'bloq'; lbl = 'Día bloqueado'; dis = true; }
    else if (propio) { cls = 'bloq'; lbl = 'Bloqueado'; }
    else if (general) { cls = 'bloq'; lbl = 'Todos'; dis = true; }
    else if (reservado) { cls = 'res'; lbl = 'Reservado'; dis = b !== 'todos'; }
    html += `<button type="button" class="slot bq ${cls}" data-h="${hora}" ${dis ? 'disabled' : ''}>${hora}<small>${lbl}</small></button>`;
  }
  $('#bqSlots').innerHTML = html;
}

function toggleBloqueo(hora) {
  const f = $('#bqFecha').value, b = $('#bqBarbero').value;
  const B = bloqueos().slice();
  const i = B.findIndex(x => x.fecha === f && x.barbero === b && x.hora === hora);
  if (i >= 0) B.splice(i, 1); else B.push({ barbero: b, fecha: f, hora });
  // limpia bloqueos de días pasados
  const hoy = iso(new Date());
  store.set('bloqueos', B.filter(x => x.fecha >= hoy));
  renderAdmBloq();
}

function renderAdmPrecios() {
  $('#prErr').textContent = '';
  $('#prLista').innerHTML = servicios().map(s => {
    const base = CFG.servicios.find(x => x.id === s.id);
    return `<div class="pr-row" data-id="${esc(s.id)}">
      <div><strong>${esc(s.nombre)}</strong><small>Precio original: ${gs(base.precio)} · ${base.duracion} min</small></div>
      <label>Precio (Gs)<input data-k="precio" inputmode="numeric" value="${miles(s.precio)}"></label>
      <label>Minutos<input data-k="duracion" type="number" min="5" max="480" step="5" value="${s.duracion}"></label>
    </div>`;
  }).join('');
}

function guardarPrecios() {
  const ov = {};
  for (const row of $$('#prLista .pr-row')) {
    const id = row.dataset.id, base = CFG.servicios.find(x => x.id === id);
    const precio = parseInt($('[data-k=precio]', row).value.replace(/\D/g, ''), 10);
    const duracion = parseInt($('[data-k=duracion]', row).value, 10);
    if (!(precio >= 1000)) { $('#prErr').textContent = `Revisá el precio de "${base.nombre}" (mínimo 1.000 Gs).`; return; }
    if (!(duracion >= 5 && duracion <= 480)) { $('#prErr').textContent = `Revisá los minutos de "${base.nombre}".`; return; }
    if (precio !== base.precio || duracion !== base.duracion) ov[id] = { precio, duracion };
  }
  store.set('precios', ov); renderAdmPrecios(); renderServicios(); toast('💾 Precios guardados');
}

function exportarConfig() {
  const hoy = iso(new Date());
  const cfg = JSON.parse(JSON.stringify(CFG));
  cfg.servicios = servicios();
  cfg.bloqueos = bloqueos().filter(b => b.fecha >= hoy);
  // Solo horarios ocupados (sin nombres ni teléfonos) para que otros clientes no reserven encima.
  cfg.ocupados = ctxOcupacion().T.filter(t => t.fecha >= hoy)
    .map(t => ({ id: t.id, barbero: t.barbero, fecha: t.fecha, hora: t.hora, duracion: t.duracion }));
  const blob = new Blob([JSON.stringify(cfg, null, 2) + '\n'], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = 'config_cliente.json'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast('📤 Archivo exportado. Subilo a GitHub para publicarlo.');
}

/* ---------- importar turno desde el link del WhatsApp ---------- */
function revisarImport() {
  const m = location.hash.match(/^#t=([\w-]+)$/); if (!m) return;
  history.replaceState(null, '', location.pathname + location.search);
  try {
    const o = JSON.parse(b64d(m[1]));
    const tel = normTel(o.w);
    const ok = typeof o.i === 'string' && /^[A-Z0-9]{4,8}$/.test(o.i) && /^\d{4}-\d{2}-\d{2}$/.test(o.f) && /^\d{2}:\d{2}$/.test(o.h)
      && Number.isFinite(+o.p) && Number.isFinite(+o.d) && tel && typeof o.c === 'string';
    if (!ok) throw new Error('inválido');
    const t = {
      id: o.i, fecha: o.f, hora: o.h, servicio: String(o.s || ''), servicioNombre: String(o.n || '').slice(0, 80),
      precio: +o.p, duracion: Math.min(480, Math.max(5, +o.d)),
      barbero: CFG.barberos.some(b => b.id === o.b) ? o.b : CFG.barberos[0].id,
      cliente: o.c.slice(0, 60), tel, estado: 'pendiente', creado: Date.now()
    };
    sessionStorage.setItem(NS + 'import', JSON.stringify(t));
    abrirSalon();
  } catch { toast('El link del turno no es válido.'); }
}

function procesarImport() {
  const raw = sessionStorage.getItem(NS + 'import'); if (!raw) return;
  sessionStorage.removeItem(NS + 'import');
  const t = JSON.parse(raw), lista = turnos();
  if (lista.some(x => x.id === t.id)) toast('Ese turno ya estaba en tu agenda.');
  else {
    const choca = !libre(ctxOcupacion(), t.barbero, t.fecha, toMin(t.hora), t.duracion);
    store.set('turnos', [...lista, t]);
    toast(choca ? '⚠️ Turno agregado, pero se superpone con otro.' : '✅ Turno agregado a tu agenda');
  }
  $('#admFecha').value = t.fecha;
  $$('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === 'turnos'));
}

/* ---------- eventos ---------- */
function enlazarEventos() {
  $('#listaServicios').addEventListener('click', e => {
    const b = e.target.closest('.card-serv'); if (!b) return;
    S.servicio = b.dataset.id; S.hora = null; renderServicios(); renderBarra();
    setTimeout(() => irA(2), 180);
  });
  $('#listaBarberos').addEventListener('click', e => {
    const b = e.target.closest('.chip'); if (!b) return;
    S.barbero = b.dataset.id; renderPaso2(); renderBarra();
  });
  $('#listaDias').addEventListener('click', e => {
    const b = e.target.closest('.dia'); if (!b || b.disabled) return;
    S.fecha = b.dataset.f; S.hora = null; renderPaso2(); renderBarra();
  });
  $('#listaSlots').addEventListener('click', e => {
    const b = e.target.closest('.slot'); if (!b || b.disabled) return;
    S.hora = b.dataset.h; renderPaso2(); renderBarra();
  });
  $('#btnSeguir').addEventListener('click', () => { if (S.paso === 3) confirmar(); else irA(S.paso + 1); });
  $('#btnAtras').addEventListener('click', () => irA(Math.max(1, S.paso - 1)));
  $('#formDatos').addEventListener('submit', e => { e.preventDefault(); confirmar(); });
  $('#cTel').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); confirmar(); } });
  $('#btnOtra').addEventListener('click', () => { Object.assign(S, { servicio: null, barbero: 'any', fecha: null, hora: null, ultimo: null }); irA(1); });

  $('#btnSalon').addEventListener('click', abrirSalon);
  $('#salonCerrar').addEventListener('click', cerrarSalon);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#salon').hidden) cerrarSalon(); });
  $('#pinForm').addEventListener('submit', e => {
    e.preventDefault();
    if ($('#pinIn').value.trim() === String(CFG.admin.pin)) { sessionStorage.setItem(NS + 'auth', '1'); mostrarPanel(); }
    else {
      $('#pinErr').textContent = 'PIN incorrecto'; $('#pinIn').value = '';
      const f = $('#pinForm'); f.classList.remove('shake'); void f.offsetWidth; f.classList.add('shake');
    }
  });
  $('#salonSalir').addEventListener('click', () => { sessionStorage.removeItem(NS + 'auth'); cerrarSalon(); });
  $('.tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) tab(b.dataset.tab); });

  $('#admFecha').addEventListener('change', renderAdmTurnos);
  $('#admPrev').addEventListener('click', () => { $('#admFecha').value = sumarDias($('#admFecha').value, -1); renderAdmTurnos(); });
  $('#admNext').addEventListener('click', () => { $('#admFecha').value = sumarDias($('#admFecha').value, 1); renderAdmTurnos(); });
  $('#admHoy').addEventListener('click', () => { $('#admFecha').value = iso(new Date()); renderAdmTurnos(); });
  $('#admLista').addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (b) accionTurno(b.dataset.act, b.dataset.id); });

  $('#bqFecha').addEventListener('change', renderAdmBloq);
  $('#bqBarbero').addEventListener('change', renderAdmBloq);
  $('#bqSlots').addEventListener('click', e => { const b = e.target.closest('.slot'); if (b && !b.disabled) toggleBloqueo(b.dataset.h); });
  $('#bqDia').addEventListener('click', () => toggleBloqueo('*'));

  $('#prLista').addEventListener('input', e => {
    if (e.target.dataset.k !== 'precio') return;
    const d = e.target.value.replace(/\D/g, ''); e.target.value = d ? miles(d) : '';
  });
  $('#prGuardar').addEventListener('click', guardarPrecios);
  $('#prReset').addEventListener('click', () => { if (confirm('¿Volver a los precios originales?')) { store.del('precios'); renderAdmPrecios(); renderServicios(); toast('Precios restaurados'); } });
  $('#btnExportar').addEventListener('click', exportarConfig);
}

init();
