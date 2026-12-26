// Informe semanal: pide el HTML al Apps Script, lo imprime con Chrome y devuelve el PDF para guardarlo y enviarlo.
// Uso: INFORME_TOKEN=... node informe/generar.mjs [--prueba] [--forzar]
import { chromium } from 'playwright';
const API = process.env.INFORME_API || 'https://script.google.com/macros/s/AKfycbx9kzYX2-oZAm2eOZ9CE0gjC-kL3wSdW_nbPmqohCmPcGbfKpsefNeB-9O3TFuvduKV/exec';
const token = process.env.INFORME_TOKEN, prueba = process.argv.includes('--prueba'), forzar = process.argv.includes('--forzar') || prueba;
if (!token) { console.error('Falta INFORME_TOKEN'); process.exit(1); }
async function api(body) {
  const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(body), redirect: 'follow' });
  const j = JSON.parse(await r.text());
  if (!j.ok) throw new Error(j.error);
  return j.data;
}
const d = await api({ fn: 'informeHtml', token });
console.log(d.nombre, '· enviado:', d.enviado, '· hora Santiago:', d.hora, '· día:', d.dia);
if (!forzar) {
  if (d.enviado) { console.log('Ya enviado esta semana.'); process.exit(0); }
  if (d.dia !== 1 || d.hora < 18) { console.log('Aún no son las 18:00 del lunes en Santiago.'); process.exit(0); }
}
const b = await chromium.launch();
const p = await b.newPage();
await p.setContent(d.html, { waitUntil: 'networkidle' });
const pdf = await p.pdf({ format: 'A4', printBackground: true, margin: { top: '14mm', bottom: '14mm', left: '12mm', right: '12mm' } });
await b.close();
console.log('PDF', Math.round(pdf.length / 1024), 'KB');
console.log('Resultado:', await api({ fn: 'informeGuardar', token, clave: d.clave, pdf: Buffer.from(pdf).toString('base64'), prueba }));
