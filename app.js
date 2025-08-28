// ===== Config =====
const BUILD_VERSION = "v1"; // bump when you replace data.csv

// ===== Helpers =====
const $ = id => document.getElementById(id);
const clean = s => (s||"").toString().toUpperCase().replace(/[^A-Z0-9]/g, "");
let IDX = new Map(); // last8 -> [{vin, unit}]
let COUNT = 0;

// ===== CSV parser (handles quotes) =====
function parseCSV(text){
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const rows = [];
  for(const line of lines){
    if(line.trim()==="") continue;
    const out = []; let cur = ""; let q=false;
    for(let i=0;i<line.length;i++){
      const ch = line[i];
      if(q){
        if(ch === '"'){ if(line[i+1] === '"'){ cur += '"'; i++; } else { q = false; } }
        else cur += ch;
      } else {
        if(ch === ','){ out.push(cur); cur = ""; }
        else if(ch === '"'){ q = true; }
        else cur += ch;
      }
    }
    out.push(cur);
    rows.push(out);
  }
  const headers = rows.shift() || [];
  return { headers, rows };
}

function detectCols(headers){
  const low = headers.map(h => h.toLowerCase());
  let vin  = headers[ low.findIndex(h => /(^|\b)vin(\b|$)/.test(h)) ];
  let unit = headers[ low.findIndex(h => /(unit|asset|vehicle[_\s-]?number)/.test(h)) ];
  if(!vin)  vin  = headers[0];
  if(!unit) unit = headers[1] || headers[0];
  return { vin, unit };
}

function buildIndex(objs, vinKey, unitKey){
  IDX = new Map(); COUNT = 0;
  for(const o of objs){
    const vinRaw = (o[vinKey]||"").toString();
    const unit   = (o[unitKey]||"").toString().trim();
    const v = clean(vinRaw);
    if(v.length < 8) continue;
    const k = v.slice(-8);
    const rec = { vin: v, unit };
    if(!IDX.has(k)) IDX.set(k, []);
    IDX.get(k).push(rec);
    COUNT++;
  }
}

// ===== Load bundled dataset =====
async function loadBundledCSV(){
  try{
    const res = await fetch('data.csv?v=' + encodeURIComponent(BUILD_VERSION), { cache: 'no-cache' });
    if(!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();

    localStorage.setItem('vin_unit_csv', text);
    localStorage.setItem('vin_unit_version', `${BUILD_VERSION} • ${new Date().toISOString()}`);

    const { headers, rows } = parseCSV(text);
    const cols = detectCols(headers);
    const objs = rows.map(r => Object.fromEntries(headers.map((h,i)=>[h, r[i]||""])));
    buildIndex(objs, cols.vin, cols.unit);

    $('#ver').textContent = localStorage.getItem('vin_unit_version');
    $('#loadStatus').textContent = `Loaded ${COUNT.toLocaleString()} rows · ${IDX.size.toLocaleString()} keys`;
  }catch(e){
    const cached = localStorage.getItem('vin_unit_csv');
    if(cached){
      const { headers, rows } = parseCSV(cached);
      const cols = detectCols(headers);
      const objs = rows.map(r => Object.fromEntries(headers.map((h,i)=>[h, r[i]||""])));
      buildIndex(objs, cols.vin, cols.unit);
      $('#ver').textContent = localStorage.getItem('vin_unit_version') || BUILD_VERSION;
      $('#loadStatus').textContent = `Loaded ${COUNT.toLocaleString()} rows from device storage`;
    }else{
      $('#ver').textContent = 'No dataset';
      $('#loadStatus').textContent = 'Could not load data.csv (check it exists at site root).';
    }
  }
}

// ===== Type Mode =====
function showResults(k){
  const box = $('#results'); box.innerHTML = '';
  if(!k) return;
  const list = IDX.get(k) || [];
  if(list.length === 0){
    const div = document.createElement('div');
    div.className='result';
    div.innerHTML = `<div><div class="sub">Results for <b>${k}</b></div><div>No match. Check digits. If still no match, follow SOP card C-2.</div></div>`;
    box.appendChild(div); return;
  }
  const head = document.createElement('div'); head.className='sub';
  head.textContent = `${list.length} match${list.length>1?'es':''} for ${k}`; box.appendChild(head);
  list.forEach(r=>{
    const row = document.createElement('div'); row.className='result';
    row.innerHTML = `<div><div class="sub" style="margin:0 0 2px 0">VIN: <span style="font-family:ui-monospace">${r.vin}</span></div>
                     <div class="big">Unit: ${r.unit||'(blank)'} </div></div>`;
    const btn = document.createElement('button'); btn.textContent='Copy Unit';
    btn.onclick=()=>navigator.clipboard.writeText(r.unit||'');
    row.appendChild(btn); box.appendChild(row);
  });
}
function buildPad(){
  const kbd = $('#kbd'); kbd.innerHTML='';
  '1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').forEach(ch=>{
    const b=document.createElement('button'); b.textContent=ch;
    b.onclick=()=>{ const q=$('#q'); if(q.value.length<8){ q.value=(q.value+ch).toUpperCase(); inputChanged(); } };
    kbd.appendChild(b);
  });
  const back=document.createElement('button'); back.textContent='⌫';
  back.onclick=()=>{ const q=$('#q'); q.value=q.value.slice(0,-1); inputChanged(); }; kbd.appendChild(back);
  const clr=document.createElement('button'); clr.textContent='CLR';
  clr.onclick=()=>{ $('#q').value=''; inputChanged(); }; kbd.appendChild(clr);
}
function inputChanged(){ const v = clean($('#q').value).slice(0,8); $('#q').value=v; showResults(v); }

// ===== Scan Mode =====
let stream;
async function initScan(){
  const status = $('#scanStatus');
  if(!('BarcodeDetector' in window)){
    status.textContent = 'Barcode scanning not supported on this device. Use Type mode.'; return;
  }
  const detector = new BarcodeDetector({
    formats: ['code_39','code_128','ean_13','ean_8','upc_a','upc_e','itf','pdf417','qr_code']
  });
  try{
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio:false });
  }catch{ status.textContent = 'Camera permission denied.'; return; }
  const video = $('#video'); video.srcObject = stream; await video.play();
  status.textContent = 'Point camera at VIN barcode…';
  const loop = async()=>{
    if(video.readyState >= 2){
      try{
        const codes = await detector.detect(video);
        if(codes.length){
          const txt = (codes[0].rawValue||codes[0].value||'').toString().toUpperCase();
          const vin17 = txt.match(/[A-HJ-NPR-Z0-9]{17}/);
          const key = vin17 ? vin17[0].slice(-8) : clean(txt).slice(-8);
          renderScanResults(key, vin17 ? vin17[0] : txt);
        }
      }catch{}
    }
    if(!video.paused) requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
function renderScanResults(k, scanned){
  $('#scanStatus').textContent = `Scanned: ${scanned}`;
  const box = $('#scanResults'); box.innerHTML='';
  const head = document.createElement('div'); head.className='sub'; head.textContent=`Results for ${k}`; box.appendChild(head);
  const list = IDX.get(k)||[];
  if(list.length===0){ const d=document.createElement('div'); d.className='result'; d.innerHTML='<div>No match. Check digits. If still no match, follow SOP card C-2.</div>'; box.appendChild(d); return; }
  list.forEach(r=>{
    const row = document.createElement('div'); row.className='result';
    row.innerHTML = `<div><div class="sub" style="margin:0 0 2px 0">VIN: <span style="font-family:ui-monospace">${r.vin}</span></div>
                     <div class="big">Unit: ${r.unit||'(blank)'} </div></div>`;
    const btn = document.createElement('button'); btn.textContent='Copy Unit'; btn.onclick=()=>navigator.clipboard.writeText(r.unit||'');
    row.appendChild(btn); box.appendChild(row);
  });
}
function stopScan(){ try{ const v=$('#video'); v.pause(); if(stream){ stream.getTracks().forEach(t=>t.stop()); } }catch{} $('#scanResults').innerHTML=''; $('#scanStatus').textContent=''; }

// ===== QR screen =====
function showQR(){
  const url = location.href.split('#')[0];
  $('#qrUrl').textContent = url;
  QRCode.toCanvas($('#qrCanvas'), url);
}

// ===== Nav & Boot =====
$('#goType').onclick = ()=>{ $('#home').classList.add('hide'); $('#typeMode').classList.remove('hide'); };
$('#backHome1').onclick = ()=>{ $('#typeMode').classList.add('hide'); $('#home').classList.remove('hide'); };
$('#goScan').onclick = ()=>{ $('#home').classList.add('hide'); $('#scanMode').classList.remove('hide'); initScan(); };
$('#backHome2').onclick = ()=>{ stopScan(); $('#scanMode').classList.add('hide'); $('#home').classList.remove('hide'); };
$('#goQR').onclick   = ()=>{ $('#home').classList.add('hide'); $('#qrMode').classList.remove('hide'); showQR(); };
$('#backHome3').onclick = ()=>{ $('#qrMode').classList.add('hide'); $('#home').classList.remove('hide'); };

buildPad();
loadBundledCSV();

// PWA SW
if ('serviceWorker' in navigator) { navigator.serviceWorker.register('sw.js'); }