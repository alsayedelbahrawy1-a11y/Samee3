/* tasmee3 strict pass: a second opinion on top of the engine's own mistake list.
   It compares the model's decoded phonemes against the reference phonemes of the declared
   passage and counts hard consonant edits per word. A word at or above the threshold is
   flagged as "مش متطابق". The engine's mistakes are left exactly as they are.
   Threshold: window.__tasmee3StrictThreshold (default 2). Raise it to 3 from the console
   (or before this script runs) if real recordings produce spurious edits. */
(function () {
  var CONS = new Set('ءبتثجحخدذرزسشصضطظعغفقكلمنهوي'.split(''));
  var REF_URL = 'https://tilawa.dev/v3/reference/ref-v3.json';
  var refPromise = null;
  var MAX_LEN = 500; // skip live recompute for very long passages; still runs at the end

  function threshold() {
    var t = window.__tasmee3StrictThreshold;
    return typeof t === 'number' && t >= 1 ? t : 2;
  }

  function loadRef() {
    if (!refPromise) {
      refPromise = fetch(REF_URL, { cache: 'force-cache' })
        .then(function (r) { if (!r.ok) throw new Error('ref ' + r.status); return r.json(); })
        .then(function (a) {
          var m = new Map();
          for (var i = 0; i < a.ayahs.length; i++) {
            var ay = a.ayahs[i];
            m.set(ay.s + ':' + ay.a, ay);
          }
          return m;
        });
    }
    return refPromise;
  }

  function expectedWords(map, passage) {
    var out = [];
    var s = passage.from.surah;
    for (var a = passage.from.ayah; a <= passage.to.ayah; a++) {
      var ay = map.get(s + ':' + a);
      if (!ay) continue;
      for (var i = 0; i < ay.w.length; i++) {
        var from = ay.o[i];
        var to = i + 1 < ay.w.length ? ay.o[i + 1] : ay.p.length;
        out.push({ s: ay.s, a: ay.a, w: i + 1, ph: ay.p.slice(from, to), text: ay.w[i] });
      }
    }
    // trim to the declared word range
    var startIdx = out.findIndex(function (x) {
      return x.a === passage.from.ayah && x.w === passage.from.word;
    });
    var endIdx = -1;
    for (var j = out.length - 1; j >= 0; j--) {
      if (out[j].a === passage.to.ayah && out[j].w === passage.to.word) { endIdx = j; break; }
    }
    if (startIdx >= 0 && endIdx >= startIdx) return out.slice(startIdx, endIdx + 1);
    return out;
  }

  function align(a, b) {
    var n = a.length, m = b.length;
    var D = [];
    for (var i = 0; i <= n; i++) { D.push(new Int32Array(m + 1)); D[i][0] = i; }
    for (var j = 0; j <= m; j++) D[0][j] = j;
    for (i = 1; i <= n; i++) {
      for (j = 1; j <= m; j++) {
        var s = a[i - 1] === b[j - 1] ? 0 : 1;
        var v = D[i - 1][j - 1] + s;
        var d = D[i - 1][j] + 1; if (d < v) v = d;
        var u = D[i][j - 1] + 1; if (u < v) v = u;
        D[i][j] = v;
      }
    }
    var ops = [];
    i = n; j = m;
    while (i > 0 && j > 0) {
      var sc = a[i - 1] === b[j - 1] ? 0 : 1;
      if (D[i][j] === D[i - 1][j - 1] + sc) { ops.push({ t: sc ? 'sub' : 'match', i: i - 1, a: a[i - 1], b: b[j - 1] }); i--; j--; }
      else if (D[i][j] === D[i - 1][j] + 1) { ops.push({ t: 'del', i: i - 1, a: a[i - 1] }); i--; }
      else { ops.push({ t: 'ins', j: j - 1, b: b[j - 1] }); j--; }
    }
    while (i > 0) { ops.push({ t: 'del', i: i - 1, a: a[i - 1] }); i--; }
    while (j > 0) { ops.push({ t: 'ins', j: j - 1, b: b[j - 1] }); j--; }
    return ops.reverse();
  }

  function score(words, ops, thr) {
    var counts = new Array(words.length).fill(0);
    var total = 0;
    for (var k = 0; k < ops.length; k++) {
      var o = ops[k];
      if (o.t === 'match') continue;
      var hard = o.t === 'sub' ? (CONS.has(o.a) && CONS.has(o.b))
        : o.t === 'del' ? CONS.has(o.a)
        : CONS.has(o.b);
      if (!hard) continue;
      total++;
      var idx = -1;
      if (o.t !== 'ins') {
        for (var w = 0; w < words.length; w++) { if (o.i < words[w].end) { idx = w; break; } }
      } else {
        for (var w2 = 0; w2 < words.length; w2++) { if (o.j - 1 < words[w2].end) { idx = w2; break; } }
      }
      if (idx >= 0) counts[idx]++;
    }
    var flagged = [];
    for (var i = 0; i < words.length; i++) if (counts[i] >= thr) flagged.push({ word: words[i], edits: counts[i] });
    return { total: total, flagged: flagged };
  }

  function withOffsets(words) {
    var off = 0;
    for (var i = 0; i < words.length; i++) {
      words[i].start = off;
      off += words[i].ph.length;
      words[i].end = off;
    }
    return words;
  }

  var card = null;
  function ensureCard() {
    if (card && document.body.contains(card)) return card;
    var anchor = document.getElementById('mistakes');
    card = document.createElement('div');
    card.className = 'card';
    card.id = 'strictcard';
    card.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center">' +
      '<b>فحص الحروف (مش متطابق)</b><span id="strictstate" style="opacity:.7;font-size:12px"></span></div>' +
      '<div id="strictbody" style="margin-top:8px;line-height:1.9"></div>';
    if (anchor && anchor.closest('.card')) anchor.closest('.card').after(card);
    else document.body.appendChild(card);
    return card;
  }

  function render(result, note) {
    ensureCard();
    var body = document.getElementById('strictbody');
    var state = document.getElementById('strictstate');
    if (state) state.textContent = 'الحد: ' + threshold() + ' حرف';
    if (note) { body.textContent = note; return; }
    if (!result) { body.textContent = 'مفيش بيانات كفاية لحد الآن.'; return; }
    if (result.flagged.length === 0) {
      body.innerHTML = '<span style="color:#5ad18a">مطابق: مفيش فرق في الحروف</span>';
      return;
    }
    var parts = result.flagged.map(function (f) {
      return '<span style="color:#ff8a80">«' + f.word.text + '» (الآية ' + f.word.a + '، كلمة ' + f.word.w + ')' +
        ' — ' + f.edits + ' حروف مختلفة</span>';
    });
    body.innerHTML = parts.join('<br>');
    result.flagged.forEach(function (f) {
      var el = document.querySelector('.w[data-k="' + f.word.s + ':' + f.word.a + ':' + f.word.w + '"]');
      if (el) { el.style.outline = '2px solid #ff8a80'; el.style.borderRadius = '6px'; }
    });
  }

  var busy = false;
  function compute(session, final) {
    if (busy) return;
    if (!session || !session.passage) { render(null, 'الفحص شغال في «مقطع محدد» بس.'); return; }
    var ev;
    try { ev = session.evidence ? session.evidence() : []; } catch (e) { ev = []; }
    if (!ev || !ev.length) { render(null, 'مفيش تسجيل لسه.'); return; }
    busy = true;
    loadRef().then(function (map) {
      var words = withOffsets(expectedWords(map, session.passage));
      if (!words.length) { render(null, 'مش لاقي نص المقطع.'); return; }
      if (!final && words[words.length - 1].end > MAX_LEN) { render(null, 'مقطع طويل: الفحص هيتعمل في الآخر.'); return; }
      var dec = [];
      for (var i = 0; i < ev.length; i++) {
        var ps = ev[i].phonemes || [];
        for (var j = 0; j < ps.length; j++) if (ps[j].p !== '|') dec.push(ps[j].p);
      }
      var exp = [];
      for (var w = 0; w < words.length; w++) for (var c = 0; c < words[w].ph.length; c++) exp.push(words[w].ph[c]);
      var ops = align(exp, dec);
      render(score(words, ops, threshold()));
    }).catch(function (e) {
      render(null, 'الفحص مش متاح: ' + (e && e.message ? e.message : 'خطأ'));
    }).then(function () { busy = false; });
  }

  window.__tasmee3Hook = function (session) {
    if (!session || session.__strictHooked) return;
    session.__strictHooked = true;
    var timer = null;
    session.subscribe(function (e) {
      if (e.type !== 'position') return;
      clearTimeout(timer);
      timer = setTimeout(function () { compute(session, false); }, 700);
    });
    var iv = setInterval(function () {
      if (session.state !== 'active') {
        clearInterval(iv);
        clearTimeout(timer);
        compute(session, true);
      }
    }, 500);
  };
})();
