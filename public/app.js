// Landing-page demo: prove the database two ways on the visitor's own machine.
//   1. Client decode (the ideal): fetch the small capsule, rebuild it in the browser with the
//      zero-install decoder. The rules travel inside the package, so the server does no decode.
//   2. Server decode (the baseline): the server reconstructs the values and sends them whole.
// Both must be lossless and identical. The point is the bytes on the wire and where the work
// happens: client decode sends far less and spends no server CPU. This runs on your machine,
// so it is proof, not a claim.
import { decode } from '/client/decode.js';

const el = (id) => document.getElementById(id);

function drawPlot(values) {
  const c = el('plot');
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, c.width, c.height);
  let min = Infinity, max = -Infinity;
  for (const v of values) { if (v < min) min = v; if (v > max) max = v; }
  const span = max - min || 1;
  ctx.strokeStyle = '#c9a24b';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (let i = 0; i < values.length; i++) {
    const x = (i / (values.length - 1)) * (c.width - 8) + 4;
    const y = c.height - 8 - ((values[i] - min) / span) * (c.height - 16);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.stroke();
}

function cell(text, accent) {
  const td = document.createElement('td');
  td.textContent = text;
  if (accent) td.className = 'accent';
  return td;
}
function trow(cells) {
  const tr = document.createElement('tr');
  for (const c of cells) tr.appendChild(c);
  return tr;
}

async function runDemo() {
  el('err').hidden = true;
  el('out').hidden = true;
  try {
    // 1. client decode: fetch the capsule, rebuild it here
    let t = performance.now();
    const cResp = await fetch('/v1/dataset/demo/sine');
    if (!cResp.ok) throw new Error(`capsule fetch returned ${cResp.status}`);
    const cText = await cResp.text();
    const cJson = JSON.parse(cText);
    const capsule = Uint8Array.from(atob(cJson.capsule), (ch) => ch.charCodeAt(0));
    const clientValues = await decode(capsule);            // throws if the checksum fails
    const clientMs = performance.now() - t;

    // 2. server decode: the server reconstructs and sends the values
    t = performance.now();
    const sResp = await fetch('/v1/dataset/demo/sine/values');
    if (!sResp.ok) throw new Error(`server-decode returned ${sResp.status}`);
    const sText = await sResp.text();
    const sJson = JSON.parse(sText);
    const serverMs = performance.now() - t;

    const n = cJson.n;
    const raw = n * 4;                                     // Int32 values, 4 bytes each
    const identical = sJson.values.length === clientValues.length
      && sJson.values.every((v, i) => v === clientValues[i]);

    const tb = el('cmp-body');
    tb.replaceChildren(
      trow([cell('Client decode (in your browser)'), cell(`${capsule.length.toLocaleString()} B capsule`, true),
            cell(`${cText.length.toLocaleString()} B`), cell(`${clientMs.toFixed(1)} ms`), cell('lossless')]),
      trow([cell('Server decode (server rebuilds)'), cell('full data', false),
            cell(`${sText.length.toLocaleString()} B`), cell(`${serverMs.toFixed(1)} ms`), cell('lossless')]),
    );
    el('summary').textContent =
      `Original data: ${raw.toLocaleString()} bytes. The capsule is ${capsule.length.toLocaleString()} bytes `
      + `(${(raw / capsule.length).toFixed(2)}x smaller). Client decode put ${cText.length.toLocaleString()} bytes `
      + `on the wire vs ${sText.length.toLocaleString()} for server decode, and the server did no decode work. `
      + `Both reconstructions are identical: ${identical ? 'yes' : 'NO'}.`;
    drawPlot(clientValues);
    el('out').hidden = false;
  } catch (e) {
    const err = el('err');
    err.textContent = `Demo failed: ${e.message}`;
    err.hidden = false;
  }
}

el('run').addEventListener('click', runDemo);
