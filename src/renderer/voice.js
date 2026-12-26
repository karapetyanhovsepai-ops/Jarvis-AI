// Голосовой ввод в агентах, расписании и диалогах: микрофон рядом с полем
(() => {
  const api = window.api; if (!api || !api.transcribe || !api.voiceInfo) return;
  const say = (m) => { const t = document.getElementById('toast'); if (!t) return; t.textContent = m; t.hidden = false; clearTimeout(say.t); say.t = setTimeout(() => { t.hidden = true; }, 3500); };
  const SVG = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
  let rec = null, activeBtn = null;
  async function toggle(el, btn) {
    if (rec && rec.state === 'recording') { rec.stop(); return; }
    if (btn.classList.contains('busy')) return;
    const info = await api.voiceInfo(); if (!info.ok) { say(info.reason); return; }
    let stream; try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch (e) { say('Нет доступа к микрофону: ' + (e.message || e.name)); return; }
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'].find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
    const chunks = [], base = el.value; activeBtn = btn;
    rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop()); const type = (rec && rec.mimeType) || mime || 'audio/webm'; rec = null; btn.classList.remove('rec');
      const blob = new Blob(chunks, { type }); if (blob.size < 1500) { say('Слишком короткая запись'); return; }
      btn.classList.add('busy');
      const r = await api.transcribe({ data: new Uint8Array(await blob.arrayBuffer()), mime: type }); btn.classList.remove('busy');
      if (!r.ok) { say('Не удалось распознать: ' + r.error); return; } if (!r.text) { say('Речь не распознана'); return; }
      el.value = (base ? base + (/\s$/.test(base) ? '' : ' ') : '') + r.text; el.dispatchEvent(new Event('input', { bubbles: true })); el.focus();
    };
    rec.start(1000); btn.classList.add('rec'); say('Идёт запись… нажмите микрофон ещё раз, чтобы закончить');
    setTimeout(() => { if (rec && rec.state === 'recording' && activeBtn === btn) rec.stop(); }, 120000);
  }
  function attach(el) {
    if (el.dataset.mic || el.closest('.mic-wrap')) return; el.dataset.mic = '1';
    const w = document.createElement('div'); w.className = 'mic-wrap' + (el.tagName === 'TEXTAREA' ? ' ta' : '');
    el.parentNode.insertBefore(w, el); w.append(el);
    const b = document.createElement('button'); b.type = 'button'; b.className = 'mic-mini'; b.title = 'Голосовой ввод'; b.innerHTML = SVG; b.onclick = () => toggle(el, b); w.append(b);
  }
  const SEL = '#agentsView textarea, #agentsView input.ctl:not(.ag-search):not([type]), #agentsView input.ctl[type="text"], #schedView textarea, .dlg textarea, .dlg input.ctl:not([type]), .dlg input.ctl[type="text"]';
  let raf = 0;
  const scan = () => { raf = 0; document.querySelectorAll(SEL).forEach(attach); };
  new MutationObserver(() => { if (!raf) raf = requestAnimationFrame(scan); }).observe(document.body, { childList: true, subtree: true });
  scan();
})();
