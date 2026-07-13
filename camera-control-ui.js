/* ============================================================================
 *  D-Link DCS-T8000  —  Injectable Control UI
 *
 *  USAGE (works on ANY of your cameras):
 *    1. Open  http://<camera-ip>/  in the browser (the "File not found" page is
 *       fine — still served by that camera). The panel targets THIS page.
 *    2. F12 -> Console. If the first paste is blocked, type  allow pasting
 *       + Enter, then paste again.
 *    3. Paste this whole file, Enter -> panel appears top-right.
 *
 *  Set the fields in a section, watch the live URL preview build, then hit that
 *  section's Send button. Sliders snap to the camera's known-valid steps; the
 *  status line shows the raw answer (OK 200 / REJECTED 400).
 * ==========================================================================*/
(function () {
  'use strict';
  const BASE = location.origin;               // e.g. http://192.168.1.67
  const AUTH = 'Basic ' + btoa('admin:');     // user admin, empty password
  const el = (t, p = {}, s = {}) => { const e = Object.assign(document.createElement(t), p); Object.assign(e.style, s); return e; };

  // ---------------------------------------------------------------- styles ----
  const CSS = `
  #camUI{position:fixed;top:20px;right:20px;width:376px;max-height:90vh;overflow-y:auto;
    background:#0e1420;color:#e6edf5;z-index:2147483647;border:1px solid #1e2a3d;border-radius:14px;
    box-shadow:0 20px 60px rgba(0,0,0,.6);font:13px/1.45 system-ui,Segoe UI,Roboto,sans-serif}
  #camUI,#camUI *{box-sizing:border-box}
  #camUI::-webkit-scrollbar{width:10px}#camUI::-webkit-scrollbar-thumb{background:#1e2a3d;border-radius:8px}
  .cam-head{display:flex;align-items:center;gap:9px;padding:13px 14px;cursor:move;user-select:none;
    border-bottom:1px solid #1e2a3d;background:linear-gradient(180deg,#141d2e,#0e1420);border-radius:14px 14px 0 0}
  .cam-dot{width:9px;height:9px;border-radius:50%;background:#22d3ee;box-shadow:0 0 10px #22d3ee;flex:0 0 auto}
  .cam-title{font-weight:700;flex:1;letter-spacing:.2px}
  .cam-ip{font-size:11px;color:#8ba0bd;font-family:ui-monospace,monospace;background:#0a1120;padding:3px 8px;border-radius:6px;border:1px solid #1e2a3d}
  .cam-x{background:transparent;border:0;color:#7c8aa0;cursor:pointer;font-size:16px;padding:2px 6px;border-radius:6px;transition:.15s}
  .cam-x:hover{background:#1e2a3d;color:#fff}
  .cam-body{padding:4px 14px 12px}
  .cam-sec{border-bottom:1px solid #161f2e;padding:2px 0}.cam-sec:last-child{border-bottom:0}
  .cam-sum{cursor:pointer;font-weight:650;color:#cdd8e6;padding:9px 2px;list-style:none;display:flex;align-items:center;gap:9px;outline:none}
  .cam-sum::-webkit-details-marker{display:none}
  .cam-sum::before{content:'\\25B8';color:#22d3ee;font-size:11px;transition:transform .15s}
  .cam-sec[open] .cam-sum::before{transform:rotate(90deg)}
  .cam-sum:hover{color:#fff}
  .cam-secbody{display:grid;gap:8px;padding:2px 2px 12px}
  .cam-row{display:flex;align-items:center;gap:10px}
  .cam-lab{flex:0 0 136px;color:#8b98a9;font-size:12px}
  .cam-field{flex:1;min-width:0;background:#0a1120;color:#e6edf5;border:1px solid #22304a;border-radius:8px;padding:7px 9px;font:inherit;transition:.15s}
  .cam-field:hover{border-color:#2c3d5c}
  .cam-field:focus{outline:none;border-color:#22d3ee;box-shadow:0 0 0 3px rgba(34,211,238,.15)}
  .cam-range{flex:1;accent-color:#22d3ee;height:4px}
  .cam-val{flex:0 0 40px;text-align:right;font-size:12px;color:#cdd8e6;font-family:ui-monospace,monospace}
  .cam-url{font-family:ui-monospace,monospace;font-size:10px;color:#7089aa;word-break:break-all;
    background:#0a1120;padding:7px 9px;border-radius:8px;border-left:2px solid #22d3ee;margin:5px 0 3px}
  .cam-primary{width:100%;background:linear-gradient(180deg,#22d3ee,#0ea5e9);color:#04121b;border:0;border-radius:8px;
    padding:9px;cursor:pointer;font-weight:700;font-size:12.5px;letter-spacing:.3px;transition:.15s}
  .cam-primary:hover{filter:brightness(1.1)}.cam-primary:active{transform:translateY(1px)}
  .cam-btn{background:#18233a;color:#cdd8e6;border:1px solid #22304a;border-radius:8px;padding:8px 12px;cursor:pointer;font-weight:600;font-size:12px;transition:.15s}
  .cam-btn:hover{background:#22304a}
  .cam-note{font-size:11px;color:#8095ad;line-height:1.45;background:#0c1526;border-radius:8px;padding:7px 9px;border-left:2px solid #33415e}
  .cam-bar{padding:10px 14px;font-size:11px;color:#8b98a9;background:#0a0f18;border-top:1px solid #1e2a3d;
    border-radius:0 0 14px 14px;word-break:break-all;min-height:16px;font-family:ui-monospace,monospace}`;

  // ---------------------------------------------------------------- shell -----
  document.getElementById('camUI')?.remove();
  document.getElementById('camUIcss')?.remove();
  document.head.appendChild(el('style', { id: 'camUIcss', textContent: CSS }));

  const wrap = el('div', { id: 'camUI' });
  const head = el('div', { className: 'cam-head' });
  head.append(el('span', { className: 'cam-dot' }),
              el('span', { className: 'cam-title', textContent: 'Camera Control' }),
              el('span', { className: 'cam-ip', textContent: location.hostname }),
              el('button', { className: 'cam-x', textContent: '✕', onclick: () => { wrap.remove(); document.getElementById('camUIcss')?.remove(); } }));
  const body = el('div', { className: 'cam-body' });
  const bar = el('div', { className: 'cam-bar' });
  wrap.append(head, body, bar);
  const status = (m, c) => { bar.textContent = m; bar.style.color = c || '#8b98a9'; };

  // ---------------------------------------------------------------- send ------
  async function send(qs) {
    status('→ ' + qs, '#38bdf8');
    const c = new AbortController(); const to = setTimeout(() => c.abort(), 3500);
    try {
      const r = await fetch(BASE + qs, { headers: { Authorization: AUTH }, cache: 'no-store', signal: c.signal });
      clearTimeout(to);
      if (r.ok) status('✔ OK ' + r.status + '   ' + qs, '#34d399');
      else status('✖ REJECTED ' + r.status + ' — value not allowed   ' + qs, '#f87171');
    } catch (e) {
      clearTimeout(to);
      status(e.name === 'AbortError' ? '… sent (no reply — encoder restarting?)   ' + qs
                                     : '✖ network error — on the camera page?   ' + qs, '#fbbf24');
    }
  }

  // ------------------------------------------------------------- builders -----
  function makeSection(title) {
    const d = el('details', { className: 'cam-sec', open: true });
    d.append(el('summary', { className: 'cam-sum', textContent: title }));
    const bd = el('div', { className: 'cam-secbody' });
    d.append(bd); body.append(d);
    const S = { bd, parts: [], preview: el('div', { className: 'cam-url' }) };
    S.query = () => S.parts.map((f) => f()).filter(Boolean).join('&');
    S.refresh = () => { if (S.build) S.preview.textContent = S.build(); };
    return S;
  }
  function addRow(S, label, ctrl, extra) {
    const r = el('div', { className: 'cam-row' });
    r.append(el('label', { className: 'cam-lab', textContent: label }), ctrl);
    if (extra) r.append(extra);
    S.bd.append(r);
  }
  function sel(S, label, param, opts, val, cond) {
    const s = el('select', { className: 'cam-field' });
    opts.forEach((o) => s.append(el('option', { value: '' + o, textContent: '' + o })));
    s.value = '' + val; s.onchange = S.refresh;
    addRow(S, label, s);
    S.parts.push(() => (cond && !cond()) ? '' : param + '=' + s.value);
    return s;
  }
  function slider(S, label, param, min, max, step, val) {
    const s = el('input', { type: 'range', min, max, step, value: val, className: 'cam-range' });
    const v = el('span', { className: 'cam-val', textContent: '' + val });
    s.oninput = () => { v.textContent = s.value; S.refresh(); };
    addRow(S, label, s, v);
    S.parts.push(() => param + '=' + s.value);
    return s;
  }
  function text(S, label, param, placeholder, val, encode) {
    const t = el('input', { type: 'text', placeholder, value: val || '', className: 'cam-field' });
    t.oninput = S.refresh;
    addRow(S, label, t);
    S.parts.push(() => param + '=' + (encode ? encodeURIComponent(t.value) : t.value));
    return t;
  }
  const note = (S, t) => S.bd.append(el('div', { className: 'cam-note', textContent: t }));
  function finalize(S, cgi, extra, btnLabel) {
    S.build = () => cgi + '?' + [extra, S.query()].filter(Boolean).join('&');
    const b = el('button', { className: 'cam-primary', textContent: btnLabel || 'Send ▸' });
    b.onclick = () => send(S.build());
    S.bd.append(S.preview, b);
    S.refresh();
  }

  // ============================================================= sections =====
  const V = makeSection('🎥  Video');
  note(V, 'Each Send RESTARTS the encoder — don’t spam it (rapid sends can hang it; recovery = power-cycle). Picking a bitrate uses CBR; picking a quality uses Fixquality.');
  const vmode = sel(V, 'Rate mode', 'qualitymode', ['CBR', 'Fixquality'], 'Fixquality');
  sel(V, 'CBR bitrate kbps', 'bitrate', [256, 512, 1024], 1024, () => vmode.value === 'CBR');
  sel(V, 'Fixquality quality', 'quality', [55, 65, 75, 85, 95], 95, () => vmode.value === 'Fixquality');
  sel(V, 'Framerate fps', 'framerate', [10, 15, 20, 30], 30);
  slider(V, 'GOP length (cap 60)', 'goplength', 1, 60, 1, 30);
  finalize(V, '/config/video.cgi', 'profileid=1');

  const IM = makeSection('🎨  Image  (no encoder restart)');
  slider(IM, 'Brightness', 'brightness', 0, 100, 5, 50);
  slider(IM, 'Contrast', 'contrast', 0, 100, 5, 50);
  slider(IM, 'Saturation', 'saturation', 0, 100, 10, 50);
  slider(IM, 'Sharpness', 'sharpness', 0, 100, 20, 40);
  sel(IM, 'Max exposure', 'maxexposuretime', [10, 15, 30], 30);
  sel(IM, 'Anti-banding Hz', 'flicker', [50, 60], 50);
  sel(IM, 'Mirror', 'mirror', ['off', 'on'], 'off');
  sel(IM, 'Flip', 'flip', ['off', 'on'], 'off');
  sel(IM, 'Color (no = B/W)', 'color', ['yes', 'no'], 'yes');
  finalize(IM, '/config/sensor.cgi');

  const IR = makeSection('🌗  Day / Night (IR)');
  sel(IR, 'Mode', 'mode', ['auto', 'day', 'night'], 'auto');
  sel(IR, 'IR LEDs at night', 'night_irled', ['on', 'off'], 'on');
  slider(IR, 'Night threshold', 'light_threshold', 0, 100, 5, 45);
  finalize(IR, '/config/icr.cgi');

  const LED = makeSection('💡  Status LED');
  sel(LED, 'Front LED', 'led', ['on', 'off'], 'on');
  finalize(LED, '/config/led.cgi');

  const TS = makeSection('🕰️  Timestamp overlay');
  sel(TS, 'Overlay', 'enable', ['off', 'on'], 'off');
  sel(TS, 'Show clock', 'showtime', ['off', 'on'], 'off');
  text(TS, 'Label (A–Z 0–9 - only)', 'label', 'no spaces _ . +', '', true);
  sel(TS, 'Position', 'position', ['top_left', 'top_right', 'bottom_left', 'bottom_right'], 'top_left');
  finalize(TS, '/config/timestamp.cgi');

  const MO = makeSection('🏃  Motion');
  note(MO, 'No PIR & no local action on this model — a trigger only feeds the Telekom hub. Standalone it does nothing observable.');
  sel(MO, 'Enabled', 'enable', ['yes', 'no'], 'yes');
  slider(MO, 'Sensitivity', 'sensitivity', 0, 100, 1, 90);
  finalize(MO, '/config/motion.cgi');

  const CK = makeSection('🕓  Clock');
  text(CK, 'NTP server', 'timeserver', 'router IP', '192.168.1.1', true);
  finalize(CK, '/config/datetime.cgi', 'method=1', '🔧 Sync clock ▸');

  const TL = makeSection('📸  Tools');
  const trow = el('div', {}, { display: 'flex', gap: '8px', flexWrap: 'wrap' });
  trow.append(el('button', { className: 'cam-btn', textContent: '📷 Snapshot', onclick: () => window.open(BASE + '/image/jpeg.cgi?ts=' + Date.now()) }),
              el('button', { className: 'cam-btn', textContent: '🌐 Web UI', onclick: () => window.open(BASE) }));
  TL.bd.append(trow);

  // ---------------------------------------------------------------- drag ------
  let ox, oy, sx, sy, on = false;
  head.addEventListener('mousedown', (e) => {
    if (e.target.tagName === 'BUTTON') return;
    on = true; const r = wrap.getBoundingClientRect(); ox = r.left; oy = r.top; sx = e.clientX; sy = e.clientY;
    wrap.style.right = 'auto'; wrap.style.left = ox + 'px'; wrap.style.top = oy + 'px'; e.preventDefault();
  });
  addEventListener('mousemove', (e) => { if (on) { wrap.style.left = ox + e.clientX - sx + 'px'; wrap.style.top = oy + e.clientY - sy + 'px'; } });
  addEventListener('mouseup', () => (on = false));

  (document.body || document.documentElement).appendChild(wrap);
  status('ready — controlling ' + BASE, '#38bdf8');
  console.log('%c[Camera UI] loaded for ' + BASE, 'color:#22d3ee;font-weight:bold');
})();
