/* Comparación de campañas locales sobre las filas del maestro de la planta. */
const VuelosObra = (() => {
  const fases = ['Sin iniciar', 'Preperforación iniciada', 'Preperforación terminada',
    'Hincado terminado', 'Seguidor instalado', 'Módulos instalados'];
  const incidencias = ['Sin cobertura', 'ID dudoso', 'Sin observación'];
  const colores = ['#6b7280','#946646','#22c6cc','#d248ab','#fa982c','#32b772'];
  const cabecera = 'planta;pv;sub;seguidor;fila;fase;x_pct;y_pct';
  const tiposCambio = ['Avanza', 'Sin cambio', 'Retroceso a revisar', 'Sin comparación'];
  const esc = valor => PlantasObra.html(valor);

  function filasBloque(planta, maestro, bloque) {
    const filas = new Map();
    for (const [codigo, seguidor] of Object.entries(maestro).sort(([a],[b]) => a.localeCompare(b))) {
      if (bloque !== seguidor.pv + '/' + (seguidor.sub || 0)) continue;
      const config = planta.soportesPorTipo[seguidor.type];
      if (!config) throw new Error('Falta el perfil de soportes de ' + codigo);
      for (const lado of config.conducida ? ['motor','conducida'] : ['motor']) {
        filas.set(codigo + '/' + lado, {codigo, lado, soportes:config[lado], pv:seguidor.pv, sub:seguidor.sub || 0, confianza:seguidor.conf});
      }
    }
    return filas;
  }

  function plantilla(planta, filas) {
    return [cabecera, ...Array.from(filas.values(), f =>
      [planta, f.pv, f.sub, f.codigo, f.lado, 'Sin observación', '', ''].join(';'))].join('\r\n');
  }

  function leerCSV(texto, planta, bloque, filas) {
    const lineas = texto.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
    if (lineas.shift().trim() !== cabecera) throw new Error('Utiliza la cabecera de la plantilla del bloque.');
    const observaciones = new Map();
    lineas.forEach((linea, indice) => {
      if (!linea.trim()) return;
      const campos = linea.split(';').map(c => c.trim());
      const [obra,pv,sub,codigo,lado,fase,x,y] = campos;
      const clave = codigo + '/' + lado;
      function fallo(motivo) { throw new Error('Línea ' + (indice + 2) + ' · ' + motivo); }
      if (campos.length !== 8) fallo('Se esperan ocho columnas separadas por punto y coma.');
      if (obra !== planta || pv + '/' + sub !== bloque) fallo('La planta o el bloque difieren de la selección.');
      if (!filas.has(clave)) fallo('Fila desconocida: ' + clave);
      if (observaciones.has(clave)) fallo('Fila repetida: ' + clave);
      if (![...fases,...incidencias].includes(fase)) fallo('Fase desconocida: ' + fase);
      let punto = null;
      if (x || y) {
        const porcentajes = [x,y].map(v => /^\d+(?:[.,]\d+)?$/.test(v) ? Number(v.replace(',','.')) : NaN);
        if (!porcentajes.every(v => Number.isFinite(v) && v >= 0 && v <= 100)) fallo('x_pct e y_pct deben estar entre 0 y 100.');
        punto = porcentajes;
      }
      observaciones.set(clave, {fase, punto});
    });
    if (!observaciones.size) throw new Error('El CSV no contiene filas.');
    return observaciones;
  }

  function comparar(filas, vuelos) {
    const comunes = fases.map(() => [0,0]);
    const totales = fases.map(() => [0,0]);
    const resultados = Array.from(filas, ([clave,fila]) => {
      const datos = vuelos.map(v => v.get(clave) || {fase:'Sin observación', punto:null});
      const indices = datos.map(d => fases.indexOf(d.fase));
      const [a,b] = indices;
      indices.forEach((fase,i) => { if (fase >= 0) totales[fase][i]++; });
      let cambio = 'Sin comparación';
      if (a >= 0 && b >= 0) {
        comunes[a][0]++;
        comunes[b][1]++;
        cambio = a === b ? 'Sin cambio' : b > a ? 'Avanza' : 'Retroceso a revisar';
      }
      return {clave, fila, datos, cambio};
    });
    return {resultados, totales, comunes};
  }

  function ultimoRegistro(registros, codigo, instante, campo = 'tracker') {
    return registros.reduce((ultimo, r) => {
      if (r[campo] !== codigo || !Number.isFinite(r.ts) || r.ts > instante) return ultimo;
      return !ultimo || r.ts > ultimo.ts ? r : ultimo;
    }, null);
  }

  function historialFila(registros, fila, instante) {
    const estados = fila.soportes.map(() => null);
    const prefijo = fila.lado === 'motor' ? 'fm' : 'fc';
    let ultimo = null, general = null;
    for (const r of registros) {
      if (r.tracker !== fila.codigo || !Number.isFinite(r.ts) || r.ts > instante || typeof r.field !== 'string' || !r.field) continue;
      if (!/^(fm|fc)_/.test(r.field)) {
        if (!general || r.ts > general.ts) general = r;
        continue;
      }
      const campo = /^(fm|fc)_(\d+)_(.+)$/.exec(r.field);
      if (!campo || campo[1] !== prefijo) continue;
      const indice = Number(campo[2]);
      if (indice >= estados.length) continue;
      if (!ultimo || r.ts > ultimo.ts) ultimo = {...r, soporte:fila.soportes[indice], campo:campo[3]};
      if (campo[3] !== 'estado' && campo[3] !== 'con_estado') continue;
      const anterior = estados[indice];
      if (!anterior || r.ts > anterior.ts) estados[indice] = {ts:r.ts, valor:r.value};
      else if (r.ts === anterior.ts && r.value !== anterior.valor) anterior.conflicto = true;
    }
    return {ultimo, general, estados};
  }

  function detalleHincado(fila, estados) {
    const etiquetas = {hincada:'Hincada', rechazo:'Rechazo', intentada:'Intentada', no_intentada:'No intentada'};
    const detalle = document.createElement('details');
    const resumen = document.createElement('summary');
    const lista = document.createElement('ul');
    let hincados = 0, sinDato = 0, revisar = 0;
    estados.forEach((estado,i) => {
      let texto;
      if (estado?.conflicto) {
        texto = 'Revisar · estados distintos a la misma hora';
        revisar++;
      } else if (!estado || estado.valor == null || ['', 'null'].includes(estado.valor)) {
        texto = 'Sin dato';
        sinDato++;
      } else if (!Object.hasOwn(etiquetas, estado.valor)) {
        texto = 'Revisar · '+estado.valor;
        revisar++;
      } else {
        texto = etiquetas[estado.valor];
        if (estado.valor === 'hincada') hincados++;
      }
      const li = document.createElement('li');
      li.textContent = fila.soportes[i]+' · '+texto;
      lista.append(li);
    });
    resumen.textContent = sinDato === estados.length ? 'Hincado de la fila · sin datos' :
      'Hincado registrado · '+hincados+' de '+estados.length+' soportes hincados';
    if (sinDato && sinDato < estados.length) resumen.append(' · '+sinDato+' sin dato');
    if (revisar) resumen.append(' · '+revisar+' por revisar');
    detalle.append(resumen, lista);
    return detalle;
  }

  function abrir(root, {planta, maestro, pv, sub, historial, volver, fasesObra, etiquetas, estados}) {
    const bloques = Array.from(new Set(Object.values(maestro).map(d => d.pv + '/' + (d.sub || 0))))
      .sort((a,b) => a.localeCompare(b, 'es', {numeric:true}));
    const tarjeta = (i, titulo) => `<fieldset><legend>${titulo}</legend>
      <label>Fecha y hora de captura (UTC)<input type="datetime-local" id="hora${i}" required></label>
      <label>Ortofoto del bloque (JPG o PNG)<input type="file" id="foto${i}" accept="image/jpeg,image/png" required></label>
      <label>Observaciones por fila (CSV)<input type="file" id="csv${i}" accept=".csv,text/csv" required></label></fieldset>`;
    root.innerHTML = `<div class="hdr"><button class="btn-icon" aria-label="Volver al mapa" id="v-volver">←</button><div><h1>Comparar vuelos de obra</h1><div class="sub">${esc(planta.nombre)}</div></div></div>
      <main class="vuelos"><form id="v-form"><div class="v-bloque"><label>Bloque<select id="v-bloque"></select></label>
      <button type="button" class="btn btn-ghost" id="v-plantilla">Descargar plantilla CSV</button></div>
      <details><summary>Cómo preparar las observaciones</summary><p>Descarga la plantilla del bloque y guarda una copia por vuelo en CSV UTF-8. Conserva los identificadores de fila. Rellena «fase» según la imagen: ${[...fases,...incidencias].join(' · ')}.</p>
      <p>Para situar una fila, indica su centro como porcentaje del ancho y el alto desde la esquina superior izquierda en x_pct e y_pct. Ambas columnas son opcionales. Una fila omitida queda sin observación.</p></details>
      <div class="v-par">${tarjeta(0,'Vuelo anterior')}${tarjeta(1,'Vuelo posterior')}</div>
      <label class="v-check"><input id="v-alineado" type="checkbox" required>He comprobado que las ortofotos cubren el mismo recorte y orientación.</label>
      <button class="btn btn-ghost" type="submit">Comparar</button> <span id="v-aviso" role="status"></span></form>
      <section id="v-resultado"></section></main>`;
    const el = id => root.querySelector('#' + id);
    const panel = el('v-resultado'), aviso = el('v-aviso'), selector = el('v-bloque');
    for (const b of bloques) selector.add(new Option('PV ' + b.split('/')[0] + ' · Sub ' + b.split('/')[1], b));
    if (bloques.includes(pv + '/' + (sub || 0))) selector.value = pv + '/' + (sub || 0);
    let version = 0;
    let urls = [];
    function limpiar() {
      version++;
      panel.replaceChildren();
      aviso.textContent = '';
      for (const url of urls) URL.revokeObjectURL(url);
      urls = [];
    }
    const salida = new MutationObserver(() => {
      if (!panel.isConnected) { limpiar(); salida.disconnect(); }
    });
    salida.observe(root,{childList:true});
    el('v-volver').onclick = () => { limpiar(); volver(); };
    el('v-form').oninput = e => {
      if (e.target === el('foto0') || e.target === el('foto1')) el('v-alineado').checked = false;
      limpiar();
    };
    selector.onchange = () => {
      for (const control of root.querySelectorAll('input')) {
        if (control.type === 'checkbox') control.checked = false;
        else control.value = '';
      }
      limpiar();
    };
    el('v-plantilla').onclick = () => {
      const csv = plantilla(planta.id, filasBloque(planta, maestro, selector.value));
      const url = URL.createObjectURL(new Blob(['\uFEFF',csv], {type:'text/csv;charset=utf-8'}));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'filas-' + planta.id + '-PV' + selector.value.replace('/','-Sub') + '.csv';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    async function leerVuelo(i, filas) {
      const foto = el('foto'+i).files[0], csv = el('csv'+i).files[0];
      if (!['image/png','image/jpeg'].includes(foto.type)) throw new Error('Selecciona una ortofoto JPG o PNG.');
      const img = new Image();
      const url = URL.createObjectURL(foto);
      urls.push(url);
      img.src = url;
      await img.decode();
      return {url, ancho:img.naturalWidth, alto:img.naturalHeight,
        datos:leerCSV(await csv.text(), planta.id, selector.value, filas)};
    }
    el('v-form').onsubmit = async evento => {
      evento.preventDefault();
      limpiar();
      const turno = version;
      try {
        const fechas = [0,1].map(i => Date.parse(el('hora'+i).value+'Z'));
        if (!(fechas[0] < fechas[1])) throw new Error('El vuelo posterior debe ser más reciente que el anterior.');
        const filas = filasBloque(planta, maestro, selector.value);
        aviso.textContent = 'Leyendo los dos vuelos…';
        const vuelos = await Promise.all([0,1].map(i => leerVuelo(i, filas)));
        if (version !== turno || !panel.isConnected) return;
        if (vuelos[0].ancho * vuelos[1].alto !== vuelos[1].ancho * vuelos[0].alto)
          throw new Error('Las imágenes tienen distinta proporción. Exporta el mismo recorte de ambos vuelos.');
        aviso.textContent = '';
        pintar(panel, comparar(filas, vuelos.map(v => v.datos)), vuelos, fechas, historial, fasesObra, etiquetas, estados);
      } catch (e) {
        if (version === turno && panel.isConnected) {
          limpiar();
          aviso.textContent = e.name === 'EncodingError' ? 'No se pudo leer una de las imágenes.' : e.message;
        }
      }
    };
  }

  function pintar(panel, informe, vuelos, fechas, historial, fasesObra, etiquetas, estados) {
    const {resultados, comunes, totales} = informe;
    const comparables = comunes.reduce((n, par) => n + par[0], 0);
    const fecha = t => new Date(t).toISOString().slice(0,16).replace('T',' ') + ' UTC';
    const tabla = fases.map((f,i) => `<tr><th><span class="v-color" style="background:${colores[i]}"></span>${f}</th><td>${totales[i][0]}</td><td>${totales[i][1]}</td><td>${comunes[i][1]-comunes[i][0]}</td></tr>`).join('');
    panel.innerHTML = `<h2>Avance por fila</h2><p>Filas comparables: ${comparables} de ${resultados.length} en el bloque. El cambio neto cuenta sólo filas clasificadas en ambos vuelos.</p>
      <table><thead><tr><th>Fase observada</th><th>Anterior</th><th>Posterior</th><th>Cambio neto comparable</th></tr></thead><tbody>${tabla}</tbody></table>
      <div class="v-fechas"><span>Anterior · ${fecha(fechas[0])}</span><span>Posterior · ${fecha(fechas[1])}</span></div>
      <div class="v-visor"><div class="v-capa"><img alt="Ortofoto posterior"></div><div class="v-capa v-anterior"><img alt="Ortofoto anterior"></div><div class="v-linea"></div></div>
      <label>Separador entre vuelos<input class="v-desliza" type="range" min="0" max="100" value="50"></label>
      <label class="v-check"><input type="checkbox" id="v-puntos" checked>Mostrar filas con posición</label>
      <div class="v-bloque"><label>Cambio<select id="v-filtro"></select></label><label>Fila<select id="v-fila"></select></label></div>
      <div id="v-detalle" aria-live="polite"></div>`;
    const visor = panel.querySelector('.v-visor'), capas = Array.from(visor.querySelectorAll('.v-capa')).reverse();
    visor.style.aspectRatio = vuelos[0].ancho + '/' + vuelos[0].alto;
    const filaSel = panel.querySelector('#v-fila'), filtro = panel.querySelector('#v-filtro');
    const detalle = panel.querySelector('#v-detalle');
    capas.forEach((c,i) => { c.querySelector('img').src = vuelos[i].url; });
    panel.querySelector('.v-desliza').oninput = e => visor.style.setProperty('--corte', e.target.value+'%');
    panel.querySelector('#v-puntos').onchange = e => visor.classList.toggle('sin-puntos',!e.target.checked);
    const porClave = new Map(resultados.map(r => [r.clave,r]));
    const lecturas = new Map();
    function leer(rama, clave) {
      const id = rama+'/'+clave;
      if (!lecturas.has(id)) lecturas.set(id, historial(rama,clave).catch(error => {
        lecturas.delete(id);
        throw error;
      }));
      return lecturas.get(id);
    }
    async function mostrar() {
      const r = porClave.get(filaSel.value);
      detalle.replaceChildren();
      for (const p of visor.querySelectorAll('.elegido')) p.classList.remove('elegido');
      if (!r) { detalle.textContent = 'Ninguna fila con este cambio.'; return; }
      for (const p of visor.querySelectorAll('.v-punto')) if (p.dataset.fila === r.clave) p.classList.add('elegido');
      const h = document.createElement('h3');
      h.textContent = r.clave + ' · ' + r.cambio;
      detalle.append(h);
      const identidad = document.createElement('p');
      identidad.textContent = 'Número de seguidor en el maestro: '+VistaAerea.etiquetaNumero(r.fila.confianza)+'.';
      if (r.fila.confianza !== 'confirmado') identidad.append(' Comprueba el emplazamiento con el plano numerado de obra.');
      detalle.append(identidad);
      const cards = document.createElement('div');
      cards.className = 'v-par';
      detalle.append(cards);
      const listados = r.datos.map((d,i) => {
        const caja = document.createElement('article');
        caja.innerHTML = `<b>${fecha(fechas[i])}</b><p>Fase observada · ${esc(d.fase)}${d.punto?'':' · Sin posición en la imagen'}</p><div>Consultando el historial del seguidor…</div>`;
        cards.append(caja);
        return caja.lastElementChild;
      });
      const codigo = r.fila.codigo;
      const clavesFase = fasesObra.map(f => [r.fila.pv,r.fila.sub,f].join('_'));
      const datos = await Promise.allSettled([leer('con_log',codigo), leer('quality_log',codigo),
        ...clavesFase.map(clave => leer('workflow_log',clave))]);
      listados.forEach((lista,i) => {
        lista.replaceChildren();
        function linea(origen, valor) {
          const p = document.createElement('p');
          p.textContent = origen+' · '+valor;
          lista.append(p);
        }
        function anotacion(reg) {
          if (!reg) return 'Sin registro hasta esa hora';
          const campo = reg.soporte ? reg.soporte+' · '+reg.campo : reg.field;
          return [campo.replaceAll('_',' ')+' = '+reg.value, reg.by, fecha(reg.ts)].filter(Boolean).join(' · ');
        }
        datos.forEach((d,j) => {
          const origen = ['Construcción de la fila','Calidad de la fila'][j] || 'Estado del bloque · '+etiquetas[fasesObra[j-2]];
          if (d.status === 'rejected') { linea(origen,'No se pudo consultar'); return; }
          if (j >= 2) {
            const reg = ultimoRegistro(d.value,clavesFase[j-2],fechas[i],'key');
            linea(origen,reg ? [estados[reg.state]?.l || reg.state,reg.by,fecha(reg.ts)].filter(Boolean).join(' · ') : 'Sin registro hasta esa hora');
            return;
          }
          const h = historialFila(d.value,r.fila,fechas[i]);
          if (j === 0) lista.append(detalleHincado(r.fila,h.estados));
          linea(origen,anotacion(h.ultimo));
          if (h.general) linea((j === 0 ? 'Construcción' : 'Calidad')+' del seguidor · sin fila indicada',anotacion(h.general));
        });
      });
    }
    function aplicarFiltro() {
      filaSel.replaceChildren();
      resultados.forEach(r => {
        if (!filtro.value || r.cambio === filtro.value) filaSel.add(new Option(r.clave+' · '+r.cambio,r.clave));
      });
      mostrar();
    }
    filtro.add(new Option('Todas ('+resultados.length+')',''));
    tiposCambio.forEach(t => filtro.add(new Option(t+' ('+resultados.filter(r => r.cambio === t).length+')',t)));
    for (const r of resultados) r.datos.forEach((d,i) => {
      if (!d.punto) return;
      const p = document.createElement('button');
      p.type = 'button'; p.className = 'v-punto'; p.dataset.fila = r.clave;
      p.style.left = d.punto[0]+'%'; p.style.top = d.punto[1]+'%';
      p.style.backgroundColor = colores[fases.indexOf(d.fase)] || '#444';
      p.title = r.clave+' · '+d.fase; p.setAttribute('aria-label', p.title);
      p.onclick = () => {
        if (filtro.value && filtro.value !== r.cambio) { filtro.value = ''; aplicarFiltro(); }
        filaSel.value = r.clave; mostrar();
      };
      capas[i].append(p);
    });
    filtro.onchange = aplicarFiltro;
    filaSel.onchange = mostrar;
    aplicarFiltro();
  }

  return {abrir, filasBloque, plantilla, leerCSV, comparar, ultimoRegistro, historialFila};
})();
if (typeof module !== 'undefined') module.exports = VuelosObra;
