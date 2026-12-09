const assert = require('node:assert/strict');
const { abrirApp } = require('./arnes_navegador.cjs');
const Vuelos = require('../vuelos.js');

const codigo = 'TR01.001';
const planta = {id:'prueba', soportesPorTipo:{bi:{motor:['MP','1S-MP'],conducida:['MP-FC']}, mono:{motor:['MP'],conducida:null}}};
const maestro = {
  [codigo]:{pv:1, sub:0, type:'bi'},
  'TR01.002':{pv:1, sub:0, type:'mono'},
  'TR02.001':{pv:2, sub:0, type:'mono'}
};
const filas = Vuelos.filasBloque(planta,maestro,'1/0');
const plantilla = Vuelos.plantilla('prueba',filas);
assert.deepEqual([...filas.keys()], [codigo+'/motor',codigo+'/conducida','TR01.002/motor']);
const cabecera = plantilla.split('\r\n')[0];
const csvA = cabecera+'\nprueba;1;0;TR01.001;motor;Hincado terminado;25;50\nprueba;1;0;TR01.001;conducida;Sin iniciar;;';
const csvB = cabecera+'\nprueba;1;0;TR01.001;motor;Seguidor instalado;25;50\nprueba;1;0;TR01.001;conducida;ID dudoso;;\nprueba;1;0;TR01.002;motor;Módulos instalados;;';
const leer = s => Vuelos.leerCSV(s,'prueba','1/0',filas);
const {resultados,totales,comunes} = Vuelos.comparar(filas,[leer(csvA),leer(csvB)]);
assert.deepEqual(resultados.map(r => r.cambio),['Avanza','Sin comparación','Sin comparación']);
assert.deepEqual(totales[5],[0,1]);
assert.deepEqual(comunes[5],[0,0]);
assert.equal(comunes.reduce((s,[a,b]) => s+b-a,0),0);
assert.deepEqual(Vuelos.comparar(filas,[leer(csvB),leer(csvA)]).resultados[0].cambio,'Retroceso a revisar');
assert.equal(Vuelos.comparar(filas,[leer(csvB),leer(csvB)]).resultados[0].cambio,'Sin cambio');
for (const [s,motivo] of [
  [csvB.replace('prueba','otra'),'planta'],[csvB.replace(';1;0;',';2;0;'),'bloque'],
  [csvA+'\n'+csvA.split('\n')[1],'repetida'],[csvB.replace('25;50','101;50'),'0 y 100'],
  [csvA.replace('25;50',';50'),'0 y 100'],[csvB.replace('ID dudoso','Aceptado'),'desconocida'],
  [csvB.replace('TR01.002;motor','TR01.002;conducida'),'desconocida']
]) assert.throws(() => leer(s), new RegExp(motivo));

// Los dos nombres de estado aparecen en los históricos de obra. Un atributo de equipo
// puede ser la última anotación de la fila sin cambiar el hincado de ningún soporte.
const filaMotor = filas.get(codigo+'/motor');
const eventos = [
  {tracker:codigo,field:'fm_0_con_estado',ts:20,value:'rechazo'},
  {tracker:codigo,field:'fm_0_estado',ts:10,value:'hincada'},
  {tracker:codigo,field:'fm_1_estado',ts:20,value:'hincada'},
  {tracker:codigo,field:'fm_1_estado',ts:20,value:'rechazo'},
  {tracker:codigo,field:'fm_0_equipo',ts:21,value:'Turno B'},
  {tracker:codigo,field:'mont_revision',ts:22,value:'Pendiente'},
  {tracker:codigo,field:'fc_0_estado',ts:23,value:'hincada'},
  {tracker:codigo,field:'fm_99_estado',ts:24,value:'hincada'},
  {tracker:'OTRO',field:'fm_0_estado',ts:25,value:'hincada'},
  {tracker:codigo,field:'fm_1_estado',ts:30,value:'null'}
];
const corte = t => Vuelos.historialFila(eventos,filaMotor,t);
assert.deepEqual(corte(9).estados,[null,null]);
assert.equal(corte(10).estados[0].valor,'hincada');
assert.equal(corte(25).estados[0].valor,'rechazo');
assert.equal(corte(25).estados[1].conflicto,true);
assert.equal(corte(25).ultimo.soporte,'MP');
assert.equal(corte(25).ultimo.campo,'equipo');
assert.equal(corte(25).general.field,'mont_revision');
assert.deepEqual(corte(30).estados[1],{ts:30,valor:'null'});
assert.equal(Vuelos.historialFila(eventos,filas.get(codigo+'/conducida'),25).ultimo.soporte,'MP-FC');

(async () => {
  const antes = Date.parse('2026-03-01T10:00Z'), despues = antes + 86400000;
  const {page,errores,cerrar} = await abrirApp({semilla:{
    con_log:{
      primer:{tracker:codigo,field:'fm_0_estado',value:'hincada',by:'Campo',ts:antes},
      otraFila:{tracker:codigo,field:'fc_0_estado',value:'rechazo',by:'Turno conducida',ts:antes+1},
      corregido:{tracker:codigo,field:'fm_0_estado',value:'rechazo',by:'Turno motor',ts:despues},
      futuro:{tracker:codigo,field:'ejemplo',value:'POSTERIOR AL VUELO',by:'Campo',ts:despues+1}
    },
    quality_log:{
      motor:{tracker:codigo,field:'fm_0_altura',value:'1250',by:'Control de motora',ts:antes},
      general:{tracker:codigo,field:'mont_revision',value:'Pendiente',by:'Control general',ts:antes}
    },
    workflow_log:{aprobado:{key:'1_0_montaje',state:'OK',by:'Calidad',ts:despues}}
  }});
  try {
    // Leaflet se sirve vacío en este arnés. El comparador se abre desde el botón real del mapa.
    await page.evaluate(() => { initMap = () => {}; });
    await page.getByRole('button',{name:/Mapa.*Ver la planta/}).click();
    await page.getByRole('button',{name:'Comparar vuelos de obra'}).click();
    const foto = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==','base64');
    const zona = '#v-resultado';
    for (const [i,csv,fecha] of [[0,csvA,'2026-03-01T10:00'],[1,csvB,'2026-03-02T10:00']]) {
      await page.locator('#hora'+i).fill(fecha);
      await page.locator('#foto'+i).setInputFiles({name:'orto.png',mimeType:'image/png',buffer:foto});
      await page.locator('#csv'+i).setInputFiles({name:'filas.csv',mimeType:'text/csv',buffer:Buffer.from(csv.replaceAll('prueba','atalaya'))});
    }
    await page.locator('#v-form input[type=checkbox]').check();
    await page.getByRole('button',{name:'Comparar',exact:true}).click();
    await page.locator('#v-detalle').getByText(/hincada/).first().waitFor();
    assert.match(await page.locator('#v-detalle').innerText(),/Número de seguidor en el maestro: ✓ confirmado/);
    const etiquetas = await page.evaluate(() => ['pista','deducido',undefined].map(VistaAerea.etiquetaNumero));
    assert.deepEqual(etiquetas,['número deducido','⚠️ número sin confirmar','sin verificar']);
    assert.match(await page.locator(zona).innerText(),/Filas comparables: 1 de/);
    await page.selectOption('#v-filtro','Avanza');
    assert.equal(await page.locator('#v-fila option').count(),1);
    const tarjetas = page.locator('#v-detalle article');
    assert.match(await tarjetas.nth(0).innerText(),/1 de 5 soportes hincados · 4 sin dato/);
    assert.match(await tarjetas.nth(1).innerText(),/0 de 5 soportes hincados · 4 sin dato/);
    assert.match(await tarjetas.nth(1).innerText(),/2N-MP · estado = rechazo · Turno motor/);
    assert.doesNotMatch(await tarjetas.nth(1).innerText(),/Turno conducida/);
    assert.doesNotMatch(await tarjetas.nth(0).innerText(),/Completado/);
    assert.match(await tarjetas.nth(1).innerText(),/Estado del bloque · Montaje Estructura · Completado/);
    assert.doesNotMatch(await page.locator(zona).innerText(),/POSTERIOR AL VUELO/);
    await page.locator('.v-desliza').fill('73');
    assert.equal(await page.locator('.v-visor').evaluate(n => n.style.getPropertyValue('--corte')),'73%');
    await page.locator('.v-anterior .v-punto').click();
    assert.equal(await page.locator('#v-fila').inputValue(),codigo+'/motor');
    await page.selectOption('#v-filtro','Sin comparación');
    await page.selectOption('#v-fila',codigo+'/conducida');
    await tarjetas.nth(1).getByText(/Turno conducida/).waitFor();
    assert.match(await page.locator('#v-detalle').innerText(),/ID dudoso/);
    assert.match(await tarjetas.nth(0).innerText(),/Hincado de la fila · sin datos/);
    assert.match(await tarjetas.nth(1).innerText(),/Calidad del seguidor · sin fila indicada.*Control general/);
    assert.doesNotMatch(await page.locator('#v-detalle').innerText(),/Turno motor|Control de motora/);
    await tarjetas.nth(1).locator('summary').click();
    assert.match(await tarjetas.nth(1).locator('details').innerText(),/2N · Rechazo/);
    await page.locator('#v-puntos').uncheck();
    assert.equal(await page.locator('.v-punto:visible').count(),0);
    assert.deepEqual(await page.evaluate(() => __FB_LOG.filter(e => ['set','push','update','remove'].includes(e.op))),[]);
    await page.locator('#hora1').fill('2026-02-01T10:00');
    await page.getByRole('button',{name:'Comparar',exact:true}).click();
    assert.match(await page.locator('#v-aviso').innerText(),/más reciente/);
    assert.equal(await page.locator('#v-detalle').count(),0);
    await page.locator('#foto1').setInputFiles({name:'otro-recorte.png',mimeType:'image/png',buffer:foto});
    assert.equal(await page.locator('#v-alineado').isChecked(),false);
    assert.deepEqual(errores,[]);
    console.log('Comparador de vuelos OK · validación CSV, filas y cobertura, navegación, deslizador e historial a fecha de captura');
  } finally { await cerrar(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
