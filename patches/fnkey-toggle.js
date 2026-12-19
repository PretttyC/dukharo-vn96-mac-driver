'use strict';
(function () {
  const fs = require('fs');
  const LOG = '/tmp/dukharo-fnkey-ui.log';
  function log() {
    try {
      const parts = [];
      for (let i = 0; i < arguments.length; i++) {
        const a = arguments[i];
        parts.push(typeof a === 'string' ? a : (a && a.stack) ? a.stack : JSON.stringify(a));
      }
      fs.appendFileSync(LOG, new Date().toISOString() + ' ' + parts.join('\n') + '\n');
    } catch (e) {}
  }
  window.addEventListener('error', function (ev) { log('WINDOW_ERROR', ev.message || '', ev.filename || '', ev.lineno || 0); });
  log('--- fnkey-toggle script loaded ---');

  let grpc, pb;
  try {
    grpc = require('@grpc/grpc-js');
    pb = require('./dist/vn96_pb.js');
  } catch (e) {
    log('REQUIRE_ERROR', e);
    return;
  }

  const TARGET = '127.0.0.1:3814';
  const VID = 12625; // 0x3151 ROYUAN
  const PID = 16387; // 0x4003 Dukharo VN96 wired
  const SLOTS = [12, 18, 24, 30, 36, 42, 48, 54, 60, 66, 72, 78];
  const F_HID = [0x3a, 0x3b, 0x3c, 0x3d, 0x3e, 0x3f, 0x40, 0x41, 0x42, 0x43, 0x44, 0x45];
  const FKEY = F_HID.map(function (h) { return Buffer.from([0, 0, h, 0]); });
  // 原厂 Fn 层 F 区：亮度减/加、调度中心、Siri、F5、F6、上一曲、播放暂停、下一曲、静音、音量减/加
  const MEDIA = [
    [3, 0, 0x70, 0], [3, 0, 0x6f, 0], [0, 0xe0, 0x52, 0], [0x12, 0, 0xe3, 0x2c],
    [0, 0, 0x3e, 0], [0, 0, 0x3f, 0], [3, 0, 0xb6, 0], [3, 0, 0xcd, 0],
    [3, 0, 0xb5, 0], [3, 0, 0xe2, 0], [3, 0, 0xea, 0], [3, 0, 0xe9, 0]
  ].map(function (a) { return Buffer.from(a); });
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function makeClient() { return new grpc.Client(TARGET, grpc.credentials.createInsecure()); }
  function unary(client, path, reqBytes, deser) {
    return new Promise(function (resolve, reject) {
      const md = new grpc.Metadata();
      client.makeUnaryRequest(path, function (b) { return Buffer.from(b); }, function (b) { return deser(new Uint8Array(b)); }, reqBytes, md,
        { deadline: new Date(Date.now() + 6000) }, function (err, res) { if (err) reject(err); else resolve(res); });
    });
  }
  function getDevice(client, timeoutMs) {
    return new Promise(function (resolve, reject) {
      let settled = false;
      let call = null;
      const timer = setTimeout(function () {
        if (!settled) { settled = true; try { if (call) call.cancel(); } catch (e) {} reject(new Error('TIMEOUT_LIST')); }
      }, timeoutMs || 2500);
      try {
        call = client.makeServerStreamRequest('/driver.DriverGrpc/watchDevList',
          function (m) { return Buffer.from(m.serializeBinary()); },
          function (b) { return pb.DeviceList.deserializeBinary(new Uint8Array(b)); },
          new pb.DeviceList(), new grpc.Metadata(), {});
      } catch (e) { clearTimeout(timer); reject(e); return; }
      call.on('data', function (msg) {
        if (settled) return;
        const list = msg.getDevlistList().map(function (x) { const d = x.getDev(); return d && d.toObject(); }).filter(Boolean);
        const ds = list.filter(function (d) { return d.vid === VID && d.pid === PID; });
        if (ds.length) {
          settled = true; clearTimeout(timer);
          const d = ds.find(function (x) { return x.isonline; }) || ds[0];
          try { call.cancel(); } catch (e) {}
          resolve(d);
        }
      });
      call.on('error', function (e) { if (!settled) { settled = true; clearTimeout(timer); reject(e); } });
    });
  }
  async function tryDevice(client, timeoutMs) { try { return await getDevice(client, timeoutMs); } catch (e) { return null; } }
  async function sendRaw(client, devPath, buf) {
    const q = new pb.SendMsg();
    q.setDevicepath(devPath); q.setMsg(new Uint8Array(buf)); q.setChecksumtype(0); q.setDangledevtype(0);
    const res = await unary(client, '/driver.DriverGrpc/sendMsg', q.serializeBinary(), pb.ResSend.deserializeBinary);
    return res.getErr() || '';
  }
  async function readRaw(client, devPath) {
    const q = new pb.ReadMsg(); q.setDevicepath(devPath);
    const res = await unary(client, '/driver.DriverGrpc/readMsg', q.serializeBinary(), pb.ResRead.deserializeBinary);
    return { err: res.getErr() || '', msg: Buffer.from(res.getMsg_asU8()) };
  }
  async function readMatrix(client, dev, kind) {
    let all = Buffer.alloc(0);
    for (let pg = 0; pg < 8; pg++) {
      const q = Buffer.alloc(64); q[0] = kind === 'fn' ? 144 : 137; q[1] = 0; q[2] = pg;
      const err = await sendRaw(client, dev.path, q);
      if (err) throw new Error('READ_SEND:' + kind + ':' + pg + ':' + err);
      await sleep(110);
      const r = await readRaw(client, dev.path);
      if (r.err) throw new Error('READ_RECV:' + kind + ':' + pg + ':' + r.err);
      if (r.msg.length !== 64) throw new Error('READ_LEN:' + kind + ':' + pg + ':' + r.msg.length);
      all = Buffer.concat([all, r.msg]);
    }
    if (all.length !== 512) throw new Error('READ_TOTAL:' + all.length);
    return all;
  }
  async function readBoth(client, dev) {
    const base = await readMatrix(client, dev, 'base');
    await sleep(180);
    const fn = await readMatrix(client, dev, 'fn');
    return { base: base, fn: fn };
  }
  async function readBothRobust(client, attempts) {
    let lastErr = null;
    for (let i = 0; i < attempts; i++) {
      const dev = await tryDevice(client, 2200);
      if (!dev) { lastErr = new Error('NO_DEVICE'); await sleep(600); continue; }
      try { return { dev: dev, mats: await readBoth(client, dev) }; }
      catch (e) { lastErr = e; await sleep(700); }
    }
    throw lastErr || new Error('READ_FAILED');
  }
  function slotsOf(mat) { return SLOTS.map(function (s) { return mat.slice(s * 4, s * 4 + 4); }); }
  function sameSlots(a, preset) { return a.length === preset.length && a.every(function (v, i) { return v.equals(preset[i]); }); }
  function classify(base, fn) {
    const b = slotsOf(base), f = slotsOf(fn);
    if (sameSlots(b, MEDIA) && sameSlots(f, FKEY)) return 'standard';
    if (sameSlots(b, FKEY) && sameSlots(f, MEDIA)) return 'original';
    return 'custom';
  }
  async function writeMatrix(client, devPath, kind, matrix) {
    if (matrix.length !== 512) throw new Error('MATRIX_LEN_' + matrix.length);
    for (let i = 0; i < 9; i++) {
      const pkt = Buffer.alloc(64, 0);
      pkt[0] = kind === 'fn' ? 16 : 9;
      pkt[1] = 0; pkt[2] = 248; pkt[3] = 1; pkt[4] = i; pkt[5] = 0; pkt[6] = 0;
      let sum = 0; for (let j = 0; j < 7; j++) sum += pkt[j];
      pkt[7] = 255 - (sum & 255);
      matrix.copy(pkt, 8, i * 56, Math.min(512, i * 56 + 56));
      const err = await sendRaw(client, devPath, pkt);
      if (err) throw new Error('WRITE_' + kind + '_' + i + ':' + err);
      await sleep(130);
    }
  }
  function applySlots(base, fn, mode) {
    const basePreset = mode === 'standard' ? MEDIA : FKEY;
    const fnPreset = mode === 'standard' ? FKEY : MEDIA;
    SLOTS.forEach(function (s, i) { basePreset[i].copy(base, s * 4); fnPreset[i].copy(fn, s * 4); });
  }
  function classifyError(msg) {
    if (msg === 'NO_DEVICE' || msg.indexOf('NO_DEVICE') === 0) return 'NO_DEVICE';
    if (msg === 'VERIFY_MISMATCH') return 'VERIFY_MISMATCH';
    if (msg === 'TIMEOUT_LIST' || msg.indexOf('NO_DEVICE') >= 0) return 'NO_DEVICE';
    if (/UNAVAILABLE|ECONNREFUSED|connect|No connection/i.test(msg)) return 'NO_HELPER';
    return 'ERROR';
  }
  function errorObject(e) { const msg = (e && e.message) ? e.message : String(e); return { ok: false, code: classifyError(msg), error: msg }; }
  async function cmdStatus() {
    const client = makeClient();
    try {
      let got = await readBothRobust(client, 4);
      let mode = classify(got.mats.base, got.mats.fn);
      if (mode === 'custom') {
        await sleep(650);
        const again = await readBothRobust(client, 2);
        const mode2 = classify(again.mats.base, again.mats.fn);
        if (mode2 !== 'custom') mode = mode2;
      }
      return { ok: true, mode: mode };
    } catch (e) { return errorObject(e); } finally { try { client.close(); } catch (e) {} }
  }
  async function cmdApply(mode) {
    const client = makeClient();
    try {
      if (mode !== 'standard' && mode !== 'original') return { ok: false, code: 'ERROR', error: 'BAD_MODE' };
      const got = await readBothRobust(client, 6);
      const base = Buffer.from(got.mats.base); const fn = Buffer.from(got.mats.fn);
      const cur0 = classify(base, fn);
      if (cur0 === mode) return { ok: true, mode: mode, unchanged: true };
      applySlots(base, fn, mode);
      const needFn = !fn.equals(got.mats.fn);
      const needBase = !base.equals(got.mats.base);
      if (needFn) {
        await writeMatrix(client, got.dev.path, 'fn', fn);
        await sleep(3200);
      }
      if (needBase) {
        let dev2 = null;
        for (let t = 0; t < 14 && !dev2; t++) { dev2 = await tryDevice(client, 2200); if (!dev2) await sleep(650); }
        if (!dev2) throw new Error('NO_DEVICE_AFTER_FN_WRITE');
        await writeMatrix(client, dev2.path, 'base', base);
        await sleep(3200);
      }
      for (let a = 0; a < 14; a++) {
        try {
          const now = await readBothRobust(client, 2);
          if (now.mats.base.equals(base) && now.mats.fn.equals(fn)) return { ok: true, mode: mode, unchanged: false };
        } catch (e) { log('verify read retry', e); }
        await sleep(900);
      }
      return { ok: false, code: 'VERIFY_MISMATCH', error: '写入后回读校验不一致' };
    } catch (e) { return errorObject(e); } finally { try { client.close(); } catch (e) {} }
  }

  // ---------- 界面 ----------
  const css = [
    '#vn96-fk-card{position:fixed;left:252px;right:36px;bottom:66px;z-index:2147483000;display:none;align-items:center;gap:14px;padding:10px 14px 10px 16px;border-radius:12px;border:1px solid rgba(56,224,214,.30);background:linear-gradient(105deg,rgba(20,18,54,.90),rgba(22,23,66,.86) 55%,rgba(25,26,76,.86));box-shadow:0 6px 22px rgba(0,0,0,.32),inset 0 1px 0 rgba(255,255,255,.05);color:#e9f8fb;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;box-sizing:border-box;user-select:none;-webkit-app-region:no-drag;text-align:left;line-height:normal;}',
    '#vn96-fk-card.vn96-show{display:flex;}',
    '#vn96-fk-card *{box-sizing:border-box;}',
    '#vn96-fk-card .vn96-left{flex:0 0 194px;min-width:0;}',
    '#vn96-fk-card .vn96-title{font-size:14px;font-weight:600;letter-spacing:.2px;display:flex;align-items:center;white-space:nowrap;color:#eefcff;}',
    '#vn96-fk-card .vn96-badge{font-size:10px;font-weight:500;color:#23f9e2;border:1px solid rgba(35,249,226,.45);border-radius:999px;padding:1px 6px;line-height:15px;margin-left:7px;}',
    '#vn96-fk-card .vn96-state{position:relative;margin-top:6px;font-size:12px;color:#aeb9d6;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:block;padding-left:13px;padding-right:18px;line-height:17px;}',
    '#vn96-fk-card .vn96-detail{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
    '#vn96-fk-card .vn96-dot{position:absolute;left:0;top:50%;margin-top:-3.5px;width:7px;height:7px;border-radius:50%;background:#8a92ad;display:block;}',
    '#vn96-fk-card[data-state="standard"] .vn96-dot,#vn96-fk-card[data-state="original"] .vn96-dot{background:#23f9e2;box-shadow:0 0 7px rgba(35,249,226,.8);}',
    '#vn96-fk-card[data-state="custom"] .vn96-dot{background:#c7a6ff;}',
    '#vn96-fk-card[data-state="error"] .vn96-dot{background:#ff7b8a;}',
    '#vn96-fk-card[data-state="error"] .vn96-state{color:#ff9aa5;}',
    '#vn96-fk-card[data-state="loading"] .vn96-dot{background:#23f9e2;animation:vn96pulse 1s ease-in-out infinite;}',
    '@keyframes vn96pulse{0%,100%{opacity:1;}50%{opacity:.25;}}',
    '#vn96-fk-card .vn96-refresh{position:absolute;right:0;top:50%;transform:translateY(-50%);cursor:pointer;color:#7d8bb0;font-size:14px;padding:0 2px;transition:color .15s;line-height:1;}',
    '#vn96-fk-card .vn96-refresh:hover{color:#23f9e2;}',
    '#vn96-fk-card .vn96-seg{flex:1 1 auto;display:flex;min-width:0;margin-left:14px;}',
    '#vn96-fk-card .vn96-opt + .vn96-opt{margin-left:10px;}',
    '#vn96-fk-card .vn96-opt{flex:1 1 0;min-width:0;text-align:left;cursor:pointer;border-radius:9px;border:1px solid rgba(150,160,210,.20);background:rgba(255,255,255,.035);color:#c8d3ea;padding:7px 11px 7px 12px;font-family:inherit;transition:all .15s ease;outline:none;position:relative;}',
    '#vn96-fk-card .vn96-opt:hover:not(:disabled){border-color:rgba(35,249,226,.45);background:rgba(35,249,226,.06);}',
    '#vn96-fk-card .vn96-opt.vn96-active{border-color:rgba(35,249,226,.78);background:linear-gradient(180deg,rgba(35,249,226,.16),rgba(35,249,226,.06));box-shadow:0 0 0 1px rgba(35,249,226,.18),inset 0 0 14px rgba(35,249,226,.10);color:#f2ffff;}',
    '#vn96-fk-card .vn96-opt b{display:block;font-size:13px;font-weight:600;margin-bottom:2px;line-height:18px;color:inherit;}',
    '#vn96-fk-card .vn96-opt.vn96-active b{color:#23f9e2;}',
    '#vn96-fk-card .vn96-opt span{display:block;font-size:11px;color:#98a4c2;line-height:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',
    '#vn96-fk-card .vn96-opt.vn96-active span{color:#b9e9e4;}',
    '#vn96-fk-card .vn96-opt:disabled{cursor:default;opacity:.55;}',
    '#vn96-fk-card.vn96-busy .vn96-opt{cursor:default;opacity:.55;}',
    '#vn96-fk-card.vn96-busy .vn96-opt.vn96-active{opacity:.78;}'
  ].join('\n');
  const styleEl = document.createElement('style'); styleEl.id = 'vn96-fk-style'; styleEl.textContent = css; document.head.appendChild(styleEl);
  const card = document.createElement('div');
  card.id = 'vn96-fk-card';
  card.setAttribute('data-state', 'loading');
  card.innerHTML = [
    '<div class="vn96-left">',
    '  <div class="vn96-title">F1–F12 功能键布局 <span class="vn96-badge">Mac 模式</span></div>',
    '  <div class="vn96-state"><span class="vn96-dot"></span><span class="vn96-detail">检测中…</span><span class="vn96-refresh" title="重新检测键盘当前布局">↻</span></div>',
    '</div>',
    '<div class="vn96-seg">',
    '  <button type="button" class="vn96-opt" data-mode="standard"><b>标准功能键</b><span>直接按 F1–F12 · Fn+F 媒体/快捷</span></button>',
    '  <button type="button" class="vn96-opt" data-mode="original"><b>原厂布局</b><span>直接按媒体/快捷 · Fn+F 输出 F1–F12</span></button>',
    '</div>'
  ].join('');
  document.body.appendChild(card);
  const detailEl = card.querySelector('.vn96-detail');
  const refreshEl = card.querySelector('.vn96-refresh');
  const btnStandard = card.querySelector('.vn96-opt[data-mode="standard"]');
  const btnOriginal = card.querySelector('.vn96-opt[data-mode="original"]');
  const buttons = [btnStandard, btnOriginal];

  let busy = false, detecting = false, currentMode = null, autoFailCount = 0, nextAutoAt = 0, started = false;
  function setDetail(text, full) { detailEl.textContent = text; detailEl.title = full || text; }
  function setDisabled(d) { buttons.forEach(function (b) { b.disabled = !!d; }); card.classList.toggle('vn96-busy', !!d); }
  function setActive(mode) {
    btnStandard.classList.toggle('vn96-active', mode === 'standard');
    btnOriginal.classList.toggle('vn96-active', mode === 'original');
  }
  function renderMode(mode, suffix) {
    currentMode = mode;
    if (mode === 'standard') { card.setAttribute('data-state', 'standard'); setActive('standard'); setDetail('当前：标准功能键' + (suffix || '')); }
    else if (mode === 'original') { card.setAttribute('data-state', 'original'); setActive('original'); setDetail('当前：原厂布局' + (suffix || '')); }
    else { card.setAttribute('data-state', 'custom'); setActive(null); setDetail('当前：自定义布局' + (suffix || '')); }
  }
  function friendly(res) {
    if (!res) return '未知错误';
    if (res.code === 'NO_DEVICE') return '未检测到 VN96，请检查键盘连接后点 ↻';
    if (res.code === 'NO_HELPER') return '驱动服务未连接，请稍后点 ↻ 重试';
    if (res.code === 'VERIFY_MISMATCH') return '写入后校验不一致，请再点一次重试';
    return '切换失败：' + String(res.error || '未知错误').slice(0, 40);
  }
  async function detect(showLoading) {
    if (busy || detecting) return;
    detecting = true;
    if (showLoading) { card.setAttribute('data-state', 'loading'); setDetail('正在检测键盘当前布局…'); }
    log('detect start');
    let res;
    try { res = await cmdStatus(); } catch (e) { res = errorObject(e); }
    log('detect result', res);
    if (res && res.ok) { autoFailCount = 0; renderMode(res.mode); }
    else { currentMode = null; setActive(null); card.setAttribute('data-state', 'error'); setDetail(friendly(res), res ? (res.error || '') : ''); autoFailCount++; nextAutoAt = Date.now() + (autoFailCount <= 4 ? 6000 : 3600000); }
    detecting = false;
  }
  async function applyMode(mode) {
    if (busy || detecting) return;
    if (currentMode === mode) { log('apply skipped, already', mode); return; }
    busy = true; setDisabled(true); card.classList.remove('vn96-busy');
    card.setAttribute('data-state', 'loading'); setDetail('正在写入键盘，请稍候（约 10 秒）…');
    log('apply start', mode);
    let res;
    try { res = await cmdApply(mode); } catch (e) { res = errorObject(e); }
    log('apply result', res);
    busy = false; setDisabled(false);
    if (res && res.ok) { card.classList.remove('vn96-busy'); renderMode(res.mode); autoFailCount = 0; nextAutoAt = 0; }
    else { card.setAttribute('data-state', 'error'); setDetail(friendly(res), res ? (res.error || '') : ''); nextAutoAt = Date.now() + 6000; }
  }
  btnStandard.addEventListener('click', function () { applyMode('standard'); });
  btnOriginal.addEventListener('click', function () { applyMode('original'); });
  refreshEl.addEventListener('click', function () { if (!busy && !detecting) { autoFailCount = 0; detect(true); } });
  window.addEventListener('focus', function () {
    if (started && !busy && !detecting && document.body.innerText.indexOf('按键灵敏度') !== -1 && Date.now() > nextAutoAt) { detect(false); }
  });
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && started && !busy && !detecting && document.body.innerText.indexOf('按键灵敏度') !== -1 && Date.now() > nextAutoAt) detect(false);
  });

  setTimeout(function () {
    try {
      started = true;
      log('start initial detect');
      detect(true);
    } catch (e) { log('init error', e); }
    setInterval(function () {
      try {
        const txt = document.body ? (document.body.innerText || '') : '';
        const show = txt.indexOf('按键灵敏度') !== -1;
        card.classList.toggle('vn96-show', show);
        if (show && !busy && !detecting && Date.now() >= nextAutoAt) {
          if (currentMode === null) { autoFailCount = 0; detect(true); }
        }
      } catch (e) {}
    }, 500);
  }, 400);
})();