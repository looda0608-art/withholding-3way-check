/* Looda Tools — 원천세·지급명세서·급여대장 3자 대조 검증기 UI (100% 로컬, 서버 전송 0건) */
(function () {
  'use strict';
  var D = document, W = window;
  var E = W.LoodaWhtEngine, C = W.LoodaCensus, S = W.LOODA_WHT_SAMPLE;
  var SRC = ['payroll', 'ret', 'stmt'];
  var SRC_NAME = { payroll: '급여대장', ret: '원천징수이행상황신고서', stmt: '간이지급명세서·지급명세서' };
  var FIELDS = { payroll: E.PAYROLL_FIELDS, ret: E.RETURN_FIELDS, stmt: E.STATEMENT_FIELDS };

  function $(id) { return D.getElementById(id); }
  function el(tag, cls, text) {
    var n = D.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function clear(node) { while (node && node.firstChild) node.removeChild(node.firstChild); }
  function fmt(n) { var v = Math.round(Number(n) || 0); return v.toLocaleString('ko-KR'); }
  function won(n) { return fmt(n) + '원'; }
  function pct(r) { return (r * 100).toFixed(r * 1000 % 1 === 0 ? 0 : r * 10000 % 1 === 0 ? 1 : 3).replace(/\.?0+$/, '') + '%'; }
  function todayISO() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function maskName(n) { return E.maskName(n || ''); }

  var state = {
    sources: { payroll: [], ret: [], stmt: [] },
    opts: { period: '', cycle: 'monthly', asOf: todayISO(), stmtKind: 'regular', stmtBasis: 'taxable' },
    result: null,
    filter: 'all'
  };

  /* ────────────────── 파일 읽기 ────────────────── */
  function decodeText(buf) {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
    catch (e1) {
      try { return new TextDecoder('euc-kr').decode(buf); }
      catch (e2) { return new TextDecoder('utf-8').decode(buf); }
    }
  }
  function scoreRows(src, rawRows) {
    var prep = E.prepareRawRows(rawRows);
    var auto = E.autoMapFields(prep.headers, FIELDS[src]);
    return Object.keys(auto.mapping).length * 1000 + Math.min(prep.rows.length, 900);
  }
  function fileToRows(file, src) {
    return new Promise(function (resolve, reject) {
      var name = file.name || '';
      var isX = /\.(xlsx|xlsm|xlsb|xls)$/i.test(name);
      var fr = new FileReader();
      fr.onerror = function () { reject(new Error('파일을 읽지 못했습니다: ' + name)); };
      fr.onload = function () {
        try {
          if (isX) {
            var sheets = C.workbookToSheets(fr.result);
            if (!sheets || !sheets.length) return reject(new Error('시트가 비어 있습니다: ' + name));
            var best = null, bestScore = -1;
            sheets.forEach(function (sh) {
              var sc = scoreRows(src, sh.rows);
              if (sc > bestScore) { bestScore = sc; best = sh; }
            });
            resolve({ rows: best.rows, sheetName: best.name || '' });
          } else {
            var text = decodeText(fr.result);
            var parsed = C.parseDelimited(text);
            resolve({ rows: parsed.rows, sheetName: '' });
          }
        } catch (err) { reject(err); }
      };
      if (isX) fr.readAsArrayBuffer(file); else fr.readAsArrayBuffer(file);
    });
  }

  function defaultYear() {
    var y = parseInt(String(state.opts.asOf || '').slice(0, 4), 10);
    if (state.opts.period && state.opts.period !== 'all') { var py = parseInt(state.opts.period.slice(0, 4), 10); if (py) return py; }
    return y || 2026;
  }
  function parseBlock(src, rawRows, override) {
    var prep = E.prepareRawRows(rawRows);
    var opts = { defaultYear: defaultYear(), mapping: override || undefined };
    if (state.opts.period && state.opts.period !== 'all') opts.defaultPeriod = state.opts.period;
    if (src === 'payroll') return E.parsePayroll(prep, opts);
    if (src === 'ret') return E.parseReturn(prep, opts);
    opts.defaultKind = state.opts.stmtKind;
    return E.parseStatement(prep, opts);
  }
  function combined(src) {
    var out = [];
    state.sources[src].forEach(function (b) { out = out.concat(b.parsed.rows); });
    return out;
  }
  function addBlock(src, rawRows, name, append, sheetName) {
    if (src === 'payroll') state.userPickedPeriod = false;
    var block = { name: name || '붙여넣은 표', sheetName: sheetName || '', rawRows: rawRows, override: {}, parsed: parseBlock(src, rawRows, {}) };
    if (src === 'stmt' && append) state.sources[src].push(block);
    else state.sources[src] = [block];
  }
  function reparseAll() {
    SRC.forEach(function (src) {
      state.sources[src].forEach(function (b) { b.parsed = parseBlock(src, b.rawRows, b.override); });
    });
  }

  /* ────────────────── 기간 옵션 ────────────────── */
  function allPeriods() {
    var set = {};
    SRC.forEach(function (src) {
      combined(src).forEach(function (r) { if (r.period && /^\d{4}-\d{2}$/.test(r.period)) set[r.period] = 1; });
    });
    return Object.keys(set).sort();
  }
  function ledgerPeriods() {
    var set = {};
    combined('payroll').forEach(function (r) { if (r.period && /^\d{4}-\d{2}$/.test(r.period)) set[r.period] = 1; });
    return Object.keys(set).sort();
  }
  function defaultPeriod() {
    var lp = ledgerPeriods();
    if (lp.length === 1) return lp[0];
    var all = allPeriods();
    if (!lp.length && all.length === 1) return all[0];
    return 'all';
  }
  function refreshPeriodOptions() {
    var sel = $('optPeriod');
    var periods = allPeriods();
    clear(sel);
    var optAll = el('option'); optAll.value = 'all'; optAll.textContent = '전체 월 합산'; sel.appendChild(optAll);
    periods.forEach(function (p) { var o = el('option'); o.value = p; o.textContent = p; sel.appendChild(o); });
    var cur = state.opts.period;
    if (!cur || (cur !== 'all' && periods.indexOf(cur) < 0) || (cur === 'all' && !state.userPickedPeriod)) {
      cur = defaultPeriod();
    }
    sel.value = cur;
    state.opts.period = cur;
  }

  /* ────────────────── 소스 렌더링 ────────────────── */
  function renderSource(src) {
    var blocks = state.sources[src];
    var stateEl = $('state-' + src);
    var statusEl = $('status-' + src);
    var warnEl = $('warn-' + src);
    var mapEl = $('map-' + src);
    var prevEl = $('preview-' + src);
    clear(warnEl); clear(mapEl); clear(prevEl);
    var card = $('src-' + src);
    card.classList.remove('on', 'err');
    if (!blocks.length) {
      stateEl.textContent = '없음'; stateEl.className = 'srcstate no';
      statusEl.textContent = '아직 불러오지 않았습니다.';
      return;
    }
    var rows = combined(src);
    var periods = {};
    rows.forEach(function (r) { if (r.period) periods[r.period] = 1; });
    var ps = Object.keys(periods).sort();
    var hasErr = blocks.some(function (b) { return !b.parsed.ok || b.parsed.warnings.some(function (w) { return w.indexOf('찾지 못') >= 0 || w.indexOf('읽지 못') >= 0 || w.indexOf('없') >= 0 && w.indexOf('열') >= 0; }); });
    stateEl.textContent = rows.length + '행' + (ps.length ? ' · ' + ps.join(', ') : '');
    stateEl.className = 'srcstate ' + (rows.length ? (hasErr ? 'warnlvl' : 'ok') : 'warnlvl');
    card.classList.add(rows.length ? 'on' : 'err');
    var names = blocks.map(function (b) { return b.name + (b.sheetName ? ' [' + b.sheetName + ']' : ''); }).join(' + ');
    statusEl.textContent = names + ' — ' + blocks.length + '개 파일, ' + rows.length + '행' + (blockNotes(blocks) ? ' (' + blockNotes(blocks) + ')' : '');
    // 경고·메모
    var anyWarn = false;
    blocks.forEach(function (b) {
      var p = b.parsed;
      if (p.sensitive && p.sensitive.length) {
        var w = el('div', 'warn qual', '주민등록번호 등 민감 열 ' + p.sensitive.length + '개(' + p.sensitive.map(function (s) { return s.header; }).join(', ') + ')는 읽는 즉시 버렸습니다.');
        warnEl.appendChild(w);
      }
      (p.warnings || []).forEach(function (msg) { warnEl.appendChild(el('div', 'warn warnlvl', msg)); anyWarn = true; });
      (p.notes || []).forEach(function (msg) { warnEl.appendChild(el('div', 'warn info', msg)); });
    });
    if (anyWarn) card.classList.add('err');
    // 열 매핑
    blocks.forEach(function (b, bi) {
      mapEl.appendChild(buildMapping(b, src, bi, blocks.length));
      var t = buildPreview(src, b);
      if (t) prevEl.appendChild(t);
    });
  }
  function blockNotes(blocks) {
    var notes = [];
    blocks.forEach(function (b) { (b.parsed.notes || []).forEach(function (n) { if (notes.indexOf(n) < 0) notes.push(n); }); });
    return notes.join(' · ');
  }
  function buildMapping(block, src, bi, total) {
    var det = el('details', 'mapblock');
    if (bi === 0) det.open = false;
    var mapped = Object.keys(block.parsed.mapping || {}).length;
    var sum = el('summary', null, '열 매핑 — ' + block.name + ' (' + (total > 1 ? (bi + 1) + '/' + total + ' · ' : '') + '자동 ' + mapped + '개 열)');
    det.appendChild(sum);
    var grid = el('div', 'mapgrid');
    var headers = block.parsed.headers || [];
    FIELDS[src].forEach(function (f) {
      var wrap = el('div', 'mf');
      var lab = el('label', null, f.label);
      wrap.appendChild(lab);
      var sel = D.createElement('select');
      sel.setAttribute('aria-label', SRC_NAME[src] + ' ' + f.label + ' 열');
      var o0 = D.createElement('option'); o0.value = ''; o0.textContent = '(없음)'; sel.appendChild(o0);
      headers.forEach(function (hd, hi) {
        var o = D.createElement('option'); o.value = String(hi); o.textContent = (hi + 1) + '. ' + (hd || ('열 ' + (hi + 1)));
        sel.appendChild(o);
      });
      var cur = block.parsed.mapping[f.key];
      sel.value = (cur === undefined || cur === null) ? '' : String(cur);
      sel.addEventListener('change', function () {
        block.override[f.key] = sel.value === '' ? -1 : parseInt(sel.value, 10);
        block.parsed = parseBlock(src, block.rawRows, block.override);
        renderSource(src);
        refreshPeriodOptions();
        run();
      });
      wrap.appendChild(sel);
      grid.appendChild(wrap);
    });
    det.appendChild(grid);
    return det;
  }
  function buildPreview(src, block) {
    var rows = block.parsed.rows;
    if (!rows.length) return null;
    var cols;
    if (src === 'payroll') cols = [['지급월', function (r) { return r.period; }], ['사번', function (r) { return r.empId; }], ['성명', function (r) { return maskName(r.name); }], ['구분', function (r) { return E.KIND_SHORT[r.kind] || r.kind; }], ['지급총액', function (r) { return fmt(r.gross); }], ['비과세', function (r) { return fmt(r.nonTaxable); }], ['소득세', function (r) { return fmt(r.incomeTax); }], ['지방소득세', function (r) { return fmt(r.localTax); }]];
    else if (src === 'ret') cols = [['코드', function (r) { return r.code; }], ['소득구분', function (r) { return r.label; }], ['인원', function (r) { return fmt(r.persons); }], ['총지급액', function (r) { return fmt(r.gross); }], ['소득세 등', function (r) { return fmt(r.incomeTax); }]];
    else cols = [['지급월', function (r) { return r.period; }], ['사번', function (r) { return r.empId; }], ['성명', function (r) { return maskName(r.name); }], ['구분', function (r) { return E.KIND_SHORT[r.kind] || r.kind; }], ['지급액', function (r) { return fmt(r.gross); }], ['비과세', function (r) { return fmt(r.nonTaxable); }], ['소득세', function (r) { return fmt(r.incomeTax); }], ['지방소득세', function (r) { return fmt(r.localTax); }]];
    var tbl = el('table', 'tbl minitbl');
    var thead = D.createElement('thead'), tr = D.createElement('tr');
    cols.forEach(function (c) { tr.appendChild(el('th', null, c[0])); });
    thead.appendChild(tr); tbl.appendChild(thead);
    var tb = D.createElement('tbody');
    var shown = rows.slice(0, 5);
    shown.forEach(function (r) {
      var row = D.createElement('tr');
      cols.forEach(function (c) { row.appendChild(el('td', null, String(c[1](r) == null ? '' : c[1](r)))); });
      tb.appendChild(row);
    });
    tbl.appendChild(tb);
    var wrap = el('div');
    wrap.appendChild(tbl);
    if (rows.length > 5) wrap.appendChild(el('div', 'legend', '미리보기 5행 / 전체 ' + rows.length + '행 — 성명은 화면에서 가림 표시'));
    return wrap;
  }

  /* ────────────────── 분석 실행 ────────────────── */
  function run() {
    var asOf = $('optAsOf').value || todayISO();
    state.opts.asOf = asOf;
    var body = { payroll: combined('payroll'), ret: combined('ret'), stmt: combined('stmt') };
    var gw = $('globalWarn'); clear(gw);
    try {
      state.result = E.analyze(body, { asOf: asOf, cycle: state.opts.cycle, period: state.opts.period || undefined, stmtBasis: state.opts.stmtBasis });
    } catch (err) {
      state.result = null;
      gw.appendChild(el('div', 'warn err', '대조 중 오류: ' + (err && err.message ? err.message : err)));
    }
    (state.result && state.result.warnings || []).forEach(function (w) { if (w.indexOf('자료가 없습니다') < 0) gw.appendChild(el('div', 'warn info', w)); });
    renderAll();
    renderDiag();
    var stat = $('runStatus');
    if (state.result && state.result.tiles) {
      stat.textContent = '대조 완료 — 불일치 ' + state.result.tiles.findings + '건(높음 ' + state.result.tiles.high + ') · ' + (state.result.meta.scope.join(', ') || '');
    } else {
      stat.textContent = '자료를 불러오면 자동으로 대조합니다.';
    }
  }

  /* ────────────────── 렌더: 결과 ────────────────── */
  function renderAll() {
    renderTiles(); renderSummary(); renderFindings(); renderDeadlines(); renderSticky();
  }
  function renderDiag() {
    var el0 = $('diagLine'); if (!el0) return;
    clear(el0);
    var res = state.result;
    if (!res || !res.tiles) return;
    var t = res.tiles;
    if (!res.findings.length) { el0.appendChild(el('span', null, '한 줄 진단: ' + '세 자료 합계가 모두 맞고 개별 불일치도 발견되지 않았습니다.')); return; }
    var order = { high: 0, mid: 1, info: 2 };
    var top = res.findings.slice().sort(function (x, y) { return order[x.severity] - order[y.severity]; })[0];
    el0.appendChild(el('b', null, '한 줄 진단: '));
    el0.appendChild(el('span', null, '불일치 ' + t.findings + '건(높음 ' + t.high + ' · 보통 ' + t.mid + ' · 참고 ' + t.info + ') — 먼저 볼 것: ' + top.title + (top.name ? ' (' + maskName(top.name) + (top.empId ? ' · ' + top.empId : '') + ')' : '') + '. ' + (t.confirmedPenalty ? '기한 지난 가산세 추정 ' + won(t.confirmedPenalty) + '.' : '') + (t.potentialPenalty ? ' 기한 전 최대 ' + won(t.potentialPenalty) + '.' : '')));
  }
  function tierPill(status) {
    if (status === 'match') return el('span', 'pill ok', '합계 일치');
    if (status === 'check') return el('span', 'pill warn', '확인 필요');
    return el('span', 'pill bad', '불일치');
  }
  function renderTiles() {
    var box = $('tiles'); clear(box);
    var res = state.result;
    if (!res || !res.tiles) { box.appendChild(el('div', 'empty', '자료를 불러오면 여기에 3자 대조 요약이 나옵니다. 상단 「샘플 3자 자료 1클릭 체험」을 눌러 보세요.')); return; }
    var t = res.tiles;
    function tile(cls, k, v, s) {
      var d = el('div', 'tile' + (cls ? ' ' + cls : ''));
      d.appendChild(el('div', 'tk', k));
      d.appendChild(el('div', 'tv', v));
      if (s) d.appendChild(el('div', 'ts', s));
      box.appendChild(d);
    }
    tile('', '급여대장 기준', fmt(t.ledgerPersons) + '명', '총지급 ' + won(t.ledgerGross) + ' · 소득세 ' + won(t.ledgerIncomeTax));
    var carSum = (res.summary || []).reduce(function (a, s) { return a + (s.carInGross || 0); }, 0);
    tile(t.retGross === t.ledgerGross && t.stmtGross === t.ledgerGross ? 'ok' : 'warn', '3자 총지급액', won(t.ledgerGross), '신고서 ' + won(t.retGross) + (carSum ? '(자가운전보조금 ' + fmt(carSum) + '원 제외 기준)' : '') + ' · 명세서 ' + won(t.stmtGross));
    tile(t.retIncomeTax === t.ledgerIncomeTax && t.stmtIncomeTax === t.ledgerIncomeTax ? 'ok' : 'warn', '3자 소득세', won(t.ledgerIncomeTax), '신고서 ' + won(t.retIncomeTax) + ' · 명세서 ' + won(t.stmtIncomeTax));
    tile(t.high ? 'bad' : (t.mid ? 'warn' : 'ok'), '불일치', t.findings + '건', '높음 ' + t.high + ' · 보통 ' + t.mid + ' · 참고 ' + t.info);
    tile(t.confirmedPenalty ? 'bad' : (t.potentialPenalty ? 'warn' : 'ok'), '가산세 위험(추정)', won(t.confirmedPenalty), '기한 지남 확정 추정' + (t.potentialPenalty ? ' · 기한 전 최대 ' + won(t.potentialPenalty) : ''));
  }
  function numCell(v, opts) {
    opts = opts || {};
    var td = el('td', 'num' + (opts.cls ? ' ' + opts.cls : ''), v == null ? '—' : v);
    return td;
  }
  function renderSummary() {
    var body = $('summaryBody'); clear(body);
    var totals = $('totalsBody'); clear(totals);
    var scopeLine = $('scopeLine'); var hint = $('summaryHint');
    var res = state.result;
    if (!res || !res.tiles) { scopeLine.textContent = ''; hint.textContent = ''; body.appendChild(el('div', 'empty', '아직 대조할 자료가 없습니다.')); return; }
    var counts = { payroll: combined('payroll').length, ret: combined('ret').length, stmt: combined('stmt').length };
    scopeLine.textContent = '대조 기간 ' + res.meta.scope.join(', ') + ' · 신고 주기 ' + (res.meta.cycle === 'semiannual' ? '반기납부' : '매월') + ' · 기준일 ' + res.meta.asOf + ' · 급여대장 ' + counts.payroll + '행 · 신고서 ' + counts.ret + '행 · 지급명세서 ' + counts.stmt + '행' + (res.meta.stmtBasis === 'taxable' ? ' · 명세서 지급액 기준: 과세 급여(비과세 제외)' : ' · 명세서 지급액 기준: 비과세 포함');
    if (!res.summary.length) { body.appendChild(el('div', 'empty', '이 기간에 대조할 행이 없습니다. 대조 기간을 바꿔 보세요.')); }
    res.summary.forEach(function (s) {
      var card = el('div', 'rescard');
      var h3 = D.createElement('h3');
      h3.appendChild(el('span', null, s.kindLabel + ' · ' + s.period));
      h3.appendChild(tierPill(s.status));
      if (s.diffs && s.diffs.length) h3.appendChild(el('span', 'fmeta', '차이 ' + s.diffs.map(function (d) { return d.metric; }).join(', ')));
      card.appendChild(h3);
      var wrap = el('div', 'tablewrap');
      var tbl = el('table', 'tbl');
      var thead = D.createElement('thead'), tr = D.createElement('tr');
      ['구분', '인원', '총지급액', '과세표준', '소득세', '지방소득세'].forEach(function (x) { tr.appendChild(el('th', null, x)); });
      thead.appendChild(tr); tbl.appendChild(thead);
      var tb = D.createElement('tbody');
      function row(label, cls, persons, gross, taxable, tax, local) {
        var r = D.createElement('tr'); if (cls) r.className = cls;
        r.appendChild(el('td', null, label));
        r.appendChild(numCell(persons));
        r.appendChild(numCell(gross));
        r.appendChild(numCell(taxable));
        r.appendChild(numCell(tax));
        r.appendChild(numCell(local));
        tb.appendChild(r);
      }
      row('① 급여대장', null, fmt(s.ledger.persons) + '명', fmt(s.ledger.gross), fmt(s.ledger.validatedTaxable), fmt(s.ledger.incomeTax), fmt(s.ledger.localTax));
      row('② 원천세 신고서', 'zhint', s.ret.present ? fmt(s.ret.persons) + '명' : '—', s.ret.present ? fmt(s.ret.gross) : '—', '—', s.ret.present ? fmt(s.ret.incomeTax) : '—', s.ret.present ? (s.ret.localTax != null ? fmt(s.ret.localTax) : '—') : '—');
      row('③ 지급명세서', 'zhint', s.stmt.present ? fmt(s.stmt.persons) + '명' : '—', s.stmt.present ? fmt(s.stmt.gross) : '—', s.stmt.present ? fmt(s.stmt.taxable) : '—', s.stmt.present ? fmt(s.stmt.incomeTax) : '—', s.stmt.present ? fmt(s.stmt.localTax) : '—');
      function dcell(v) { return v == null ? '—' : (v === 0 ? '0' : (v > 0 ? '+' : '') + fmt(v)); }
      var lr = s.deltas.lr, ls = s.deltas.ls;
      function drow(label, d) {
        var r = D.createElement('tr');
        r.appendChild(el('td', null, label));
        if (!d) { for (var i = 0; i < 5; i++) r.appendChild(numCell('—')); tb.appendChild(r); return; }
        r.appendChild(numCell(dcell(d.persons), { cls: d.persons ? 'neg' : '' }));
        r.appendChild(numCell(dcell(d.gross), { cls: d.gross ? 'neg' : '' }));
        r.appendChild(numCell(d.taxable === undefined ? '—' : dcell(d.taxable), { cls: d.taxable ? 'neg' : '' }));
        r.appendChild(numCell(dcell(d.incomeTax), { cls: d.incomeTax ? 'neg' : '' }));
        r.appendChild(numCell(d.localTax == null ? '—' : dcell(d.localTax), { cls: d.localTax ? 'neg' : '' }));
        tb.appendChild(r);
      }
      drow('차이 ①−②', lr);
      drow('차이 ①−③', ls);
      tbl.appendChild(tb); wrap.appendChild(tbl); card.appendChild(wrap);
      if (s.ledger.taxable !== s.ledger.validatedTaxable) card.appendChild(el('p', 'diffline', '급여대장 기재 과세표준 ' + won(s.ledger.taxable) + ' → 비과세 한도 적용 후 ' + won(s.ledger.validatedTaxable) + ' (차이 ' + won(s.ledger.validatedTaxable - s.ledger.taxable) + ')'));
      if (s.carInGross > 0) card.appendChild(el('p', 'diffline', '신고서 ⑤ 총지급액 기준 = 급여대장 지급총액 ' + won(s.ledger.gross) + ' − 자가운전보조금 ' + won(s.carInGross) + ' = ' + won(s.retGrossBase) + ' (지급명세서 제출 면제 비과세는 신고서 총지급액에서 제외)'));
      if (s.diffs.length) {
        card.appendChild(el('p', 'diffline', '차이 항목: ' + s.diffs.map(function (d) { return d.metric + '(대장−신고 ' + (d.dLR == null ? '—' : fmt(d.dLR)) + (d.dLS != null ? ', 대장−명세 ' + fmt(d.dLS) : '') + ')'; }).join(' · ')));
      } else if (s.ledger.present && s.ret.present && s.stmt.present) {
        card.appendChild(el('p', 'diffline', '인원·총지급액·과세표준·소득세·지방소득세 합계가 세 자료에서 일치합니다.'));
      }
      body.appendChild(card);
    });
    // 전체 합계
    var a = res.totals.all;
    var wrap = el('div', 'tablewrap');
    var tbl = el('table', 'tbl');
    var thead = D.createElement('thead'), tr = D.createElement('tr');
    ['구분', '인원', '총지급액', '과세표준', '소득세', '지방소득세'].forEach(function (x) { tr.appendChild(el('th', null, x)); });
    thead.appendChild(tr); tbl.appendChild(thead);
    var tb = D.createElement('tbody');
    function trow(label, cls, o, hasTaxable) {
      var r = D.createElement('tr'); if (cls) r.className = cls;
      r.appendChild(el('td', null, label));
      r.appendChild(numCell(o.present ? fmt(o.persons) + '명' : '—'));
      r.appendChild(numCell(o.present ? fmt(o.gross) : '—'));
      r.appendChild(numCell(o.present && hasTaxable ? fmt(o.taxable) : '—'));
      r.appendChild(numCell(o.present ? fmt(o.incomeTax) : '—'));
      r.appendChild(numCell(o.present ? (o.localTax ? fmt(o.localTax) : (o.localTax === 0 ? '0' : '—')) : '—'));
      tb.appendChild(r);
    }
    trow('① 급여대장', null, a.ledger, true);
    trow('② 원천세 신고서', 'zhint', a.ret, false);
    trow('③ 지급명세서', 'zhint', a.stmt, true);
    tbl.appendChild(tb); wrap.appendChild(tbl); totals.appendChild(wrap);
    hint.textContent = '과세표준(급여대장)은 비과세 한도(식대 월 20만·자가운전 월 20만 원)를 적용해 다시 계산한 검증값입니다. 원천세 신고서는 과세표준을 적지 않고 비과세를 포함한 총지급액을 적으므로 과세표준 칸이 「—」입니다. 단, 지급명세서 제출이 면제되는 비과세(자가운전보조금 등, 시행령 §214① 2호의2·2호의3)는 신고서 총지급액에서 빼므로, 신고서 총지급액은 「급여대장 지급총액 − 자가운전보조금」 기준으로 대조합니다. 지급명세서 쪽은 설정의 지급액 기준을 따릅니다: 「과세 급여(비과세 제외)」면 간이지급명세서(근로소득)의 급여 등처럼 급여대장 과세 급여(한도 적용 후)와 비교하고 비과세·과세표준 차이는 따지지 않습니다. 「비과세 포함」이면 급여대장 지급총액·비과세·과세표준을 모두 비교합니다. 차이는 급여대장 − 상대 자료 기준입니다.';
  }

  function sevLabel(s) { return s === 'high' ? '높음' : s === 'mid' ? '보통' : '참고'; }
  function renderFindings() {
    var res = state.result;
    var box = $('findingsBody'); clear(box);
    var line = $('findingsLine');
    var cAll = 0, cH = 0, cM = 0, cI = 0;
    if (res && res.tiles) { cAll = res.findings.length; cH = res.counts.high; cM = res.counts.mid; cI = res.counts.info; }
    $('cnt-all').textContent = cAll; $('cnt-high').textContent = cH; $('cnt-mid').textContent = cM; $('cnt-info').textContent = cI;
    line.textContent = res && res.tiles ? ('높음 ' + cH + ' · 보통 ' + cM + ' · 참고 ' + cI + ' — 차액은 급여대장 기준(대장 − 상대 자료)') : '';
    if (!res || !res.tiles) { box.appendChild(el('div', 'empty', '아직 대조 결과가 없습니다.')); return; }
    var list = res.findings.filter(function (f) { return state.filter === 'all' || f.severity === state.filter; });
    if (!list.length) { box.appendChild(el('div', 'empty', cAll ? '이 심각도에 해당하는 항목이 없습니다.' : '모든 항목이 일치합니다 — 불일치가 발견되지 않았습니다.')); return; }
    list.forEach(function (f) {
      var card = el('div', 'fcard sev-' + f.severity);
      var top = el('div', 'ftop');
      top.appendChild(el('span', 'sev-badge ' + f.severity, sevLabel(f.severity)));
      top.appendChild(el('span', 'ftitle', f.title));
      top.appendChild(el('span', 'fmeta', [f.period, f.kind ? E.KIND_LABEL[f.kind] : '', f.name ? maskName(f.name) : '', f.empId || ''].filter(Boolean).join(' · ')));
      top.appendChild(el('span', 'fcode', f.code));
      card.appendChild(top);
      if (f.message) card.appendChild(el('p', 'fmsg', f.message));
      if (f.action) card.appendChild(el('p', 'fact', '조치: ' + f.action));
      if (f.penalty) {
        var p = f.penalty;
        var txt;
        if (p.status === 'overdue') txt = '가산세 추정: 기한 ' + p.dueDate + ' · ' + p.daysLate + '일 지남 · ' + pct(p.rate) + ' → ' + won(p.amount);
        else if (p.status === 'upcoming') txt = '기한 전: ' + p.dueDate + '까지 · 기한 내 제출 시 0원, 미제출 시 최대 ' + won(p.potential) + ' (0.25%)';
        else txt = '기한일 ' + p.dueDate;
        card.appendChild(el('p', 'fpen', txt));
      }
      box.appendChild(card);
    });
  }

  function dealStatus(d) {
    if (d.status === 'overdue') return el('span', 'dl-overdue', d.daysLate + '일 지남');
    if (d.status === 'today') return el('span', 'dl-today', '오늘 마감');
    if (d.status === 'soon') return el('span', 'dl-soon', 'D-' + d.dday);
    return el('span', 'dl-upcoming', 'D-' + d.dday);
  }
  function renderDeadlines() {
    var res = state.result;
    var box = $('deadlineBody'); clear(box);
    var pbox = $('penaltyBody'); clear(pbox);
    var line = $('deadlineLine');
    if (!res || !res.tiles) { line.textContent = ''; box.appendChild(el('div', 'empty', '자료를 불러오면 제출기한과 가산세 리스크가 나옵니다.')); return; }
    line.textContent = '기준일 ' + res.meta.asOf + ' · 대조 기간 ' + res.meta.scope.join(', ') + ' · 신고 주기 ' + (res.meta.cycle === 'semiannual' ? '반기납부' : '매월') + ' — 기한이 주말·공휴일이면 다음 날로 이월';
    if (!res.deadlines.length) { box.appendChild(el('div', 'empty', '해당 기간의 제출기한이 없습니다.')); }
    else {
      var tbl = el('table', 'tbl limtbl dltbl');
      var thead = D.createElement('thead'), tr = D.createElement('tr');
      ['지급월', '제출서류', '기한', '상태', '근거', '비고'].forEach(function (x) { tr.appendChild(el('th', null, x)); });
      thead.appendChild(tr); tbl.appendChild(thead);
      var tb = D.createElement('tbody');
      res.deadlines.forEach(function (d) {
        var r = D.createElement('tr');
        r.appendChild(el('td', null, d.period));
        r.appendChild(el('td', null, d.label));
        r.appendChild(el('td', null, d.dueDate));
        var td = D.createElement('td'); td.appendChild(dealStatus(d)); r.appendChild(td);
        r.appendChild(el('td', 'small dim', d.source || ''));
        r.appendChild(el('td', 'small dim', d.note || ''));
        tb.appendChild(r);
      });
      tbl.appendChild(tb); box.appendChild(tbl);
    }
    // 가산세
    var pen = res.penalties;
    var sum = el('div', 'tiles');
    function tile(cls, k, v, s) { var d = el('div', 'tile' + (cls ? ' ' + cls : '')); d.appendChild(el('div', 'tk', k)); d.appendChild(el('div', 'tv', v)); if (s) d.appendChild(el('div', 'ts', s)); sum.appendChild(d); }
    tile(pen.confirmedTotal ? 'bad' : 'ok', '기한 지남 — 확정 추정', won(pen.confirmedTotal), pen.overdueCount + '건');
    tile(pen.potentialTotal ? 'warn' : 'ok', '기한 전 — 미제출 시 최대', won(pen.potentialTotal), pen.upcomingCount + '건');
    pbox.appendChild(sum);
    if (!pen.items.length) {
      pbox.appendChild(el('div', 'empty', '추정되는 가산세가 없습니다. 위 제출기한 캘린더를 확인하세요.'));
    } else {
      var t2 = el('table', 'tbl limtbl dltbl');
      var th = D.createElement('thead'), hr = D.createElement('tr');
      ['구분', '지급월', '소득구분', '기준금액', '기한', '상태', '지연일수', '가산세율', '예상 가산세'].forEach(function (x) { hr.appendChild(el('th', null, x)); });
      th.appendChild(hr); t2.appendChild(th);
      var tb2 = D.createElement('tbody');
      pen.items.forEach(function (p) {
        var r = D.createElement('tr');
        r.appendChild(el('td', null, p.label || p.type));
        r.appendChild(el('td', null, p.period || ''));
        r.appendChild(el('td', null, p.kind ? E.KIND_LABEL[p.kind] : ''));
        r.appendChild(el('td', null, p.basis != null ? won(p.basis) : '—'));
        r.appendChild(el('td', null, p.dueDate || ''));
        r.appendChild(el('td', null, p.status === 'overdue' ? ('기한 지남') : (p.status === 'due' ? '오늘 마감' : '기한 전')));
        r.appendChild(el('td', null, p.status === 'overdue' ? String(p.daysLate) : '—'));
        r.appendChild(el('td', null, p.rate ? pct(p.rate) : '—'));
        r.appendChild(el('td', null, p.status === 'overdue' ? won(p.amount) : ('최대 ' + won(p.potential || 0))));
        tb2.appendChild(r);
      });
      t2.appendChild(tb2); pbox.appendChild(t2);
    }
  }
  function renderSticky() {
    var bar = $('stickyBar'), k = $('stickyK'), v = $('stickyV'), s = $('stickyS');
    var res = state.result;
    bar.classList.remove('bad', 'ok');
    if (!res || !res.tiles) { k.textContent = '3자 대조'; v.textContent = '자료를 불러오세요'; s.textContent = '샘플 버튼으로 바로 체험할 수 있습니다'; return; }
    var t = res.tiles;
    k.textContent = '3자 대조 결과';
    v.textContent = '불일치 ' + t.findings + '건 · 확정 가산세 ' + won(t.confirmedPenalty);
    s.textContent = '높음 ' + t.high + ' · 보통 ' + t.mid + ' · 참고 ' + t.info + (t.potentialPenalty ? ' · 기한 전 최대 ' + won(t.potentialPenalty) : '');
    bar.classList.add(t.high ? 'bad' : 'ok');
  }

  /* ────────────────── 탭 ────────────────── */
  function setTab(name, focus) {
    D.querySelectorAll('.tabbtn').forEach(function (b) {
      var on = b.getAttribute('data-tab') === name;
      b.setAttribute('aria-selected', on ? 'true' : 'false');
      b.tabIndex = on ? 0 : -1;
      if (on && focus) b.focus();
    });
    ['input', 'summary', 'findings', 'deadlines'].forEach(function (t) {
      var p = $('panel-' + t);
      if (p) { if (t === name) p.removeAttribute('hidden'); else p.setAttribute('hidden', ''); }
    });
  }
  function wireTabs() {
    var btns = Array.prototype.slice.call(D.querySelectorAll('.tabbtn'));
    btns.forEach(function (b, i) {
      b.addEventListener('click', function () { setTab(b.getAttribute('data-tab')); });
      b.addEventListener('keydown', function (e) {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        e.preventDefault();
        var n = (i + (e.key === 'ArrowRight' ? 1 : btns.length - 1)) % btns.length;
        setTab(btns[n].getAttribute('data-tab'), true);
      });
    });
  }

  /* ────────────────── 내보내기 ────────────────── */
  function download(name, text, type) {
    var blob = new Blob([text], { type: type || 'text/csv;charset=utf-8' });
    var a = D.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    D.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); if (a.parentNode) a.parentNode.removeChild(a); }, 800);
  }
  function exportCsv(kind) {
    var res = state.result;
    if (!res || !res.tiles) { return; }
    var scope = res.meta.scope.join('_') || 'all';
    if (kind === 'summary') download('원천세-3자-대조-요약-' + scope + '.csv', E.summaryCSV(res));
    if (kind === 'findings') download('원천세-3자-대조-불일치-' + scope + '.csv', E.findingsCSV(res));
    if (kind === 'penalties') download('원천세-3자-대조-가산세-' + scope + '.csv', E.penaltiesCSV(res));
  }

  /* ────────────────── 샘플 ────────────────── */
  function loadSample() {
    state.userPickedPeriod = false; state.opts.period = '';
    addBlock('payroll', S.asArrays(S.payroll), '샘플_급여대장_2026-10.csv', false);
    addBlock('ret', S.asArrays(S.ret), '샘플_원천징수이행상황신고서_2026-10.csv', false);
    addBlock('stmt', S.asArrays(S.stmt), '샘플_지급명세서_2026-10.csv', false);
    refreshPeriodOptions();
    SRC.forEach(renderSource);
    run();
    setTab('summary');
    var wb = $('workbench');
    if (wb && wb.scrollIntoView) wb.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ────────────────── 이벤트 연결 ────────────────── */
  function handleFiles(src, fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    var append = src === 'stmt';
    var chain = Promise.resolve();
    files.forEach(function (f, idx) {
      chain = chain.then(function () {
        return fileToRows(f, src).then(function (res) {
          addBlock(src, res.rows, f.name, append || (src === 'stmt' && idx > 0), res.sheetName);
        }).catch(function (err) {
          var w = $('warn-' + src);
          w.appendChild(el('div', 'warn err', (err && err.message) || String(err)));
        });
      });
    });
    chain.then(function () {
      refreshPeriodOptions(); renderSource(src); run();
    });
  }
  function handlePaste(src) {
    var ta = $('paste-' + src);
    var text = ta.value || '';
    if (!text.trim()) { $('pastemsg-' + src).textContent = '붙여넣은 내용이 없습니다.'; return; }
    try {
      var parsed = C.parseDelimited(text);
      $('pastemsg-' + src).textContent = parsed.rows.length + '행 읽음';
      addBlock(src, parsed.rows, '붙여넣은 표', src === 'stmt');
      refreshPeriodOptions(); renderSource(src); run();
    } catch (err) {
      $('pastemsg-' + src).textContent = '읽지 못했습니다: ' + (err && err.message ? err.message : err);
    }
  }
  function wire() {
    wireTabs();
    $('btnSampleHero').addEventListener('click', loadSample);
    $('btnSample').addEventListener('click', loadSample);
    $('btnClearAll').addEventListener('click', function () {
      SRC.forEach(function (s) { state.sources[s] = []; renderSource(s); });
      refreshPeriodOptions(); run();
    });
    $('btnRun').addEventListener('click', function () { run(); setTab('summary'); });
    // 파일·붙여넣기·비우기 (소스별)
    SRC.forEach(function (src) {
      var fi = $('file-' + src);
      D.querySelectorAll('.src-choose[data-src="' + src + '"]').forEach(function (b) { b.addEventListener('click', function () { fi.click(); }); });
      fi.addEventListener('change', function (e) { handleFiles(src, e.target.files); e.target.value = ''; });
      var dz = D.querySelector('.dropzone[data-src="' + src + '"]');
      if (dz) {
        dz.tabIndex = 0; dz.setAttribute('role', 'button');
        dz.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fi.click(); } });
        dz.addEventListener('click', function () { fi.click(); });
        ['dragenter', 'dragover'].forEach(function (ev) { dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.add('over'); }); });
        ['dragleave', 'drop'].forEach(function (ev) { dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.remove('over'); }); });
        dz.addEventListener('drop', function (e) { if (e.dataTransfer && e.dataTransfer.files) handleFiles(src, e.dataTransfer.files); });
      }
      D.querySelectorAll('.src-paste-toggle[data-src="' + src + '"]').forEach(function (b) {
        b.addEventListener('click', function () {
          var w = $('pastewrap-' + src);
          var open = w.classList.toggle('hidden') === false;
          b.setAttribute('aria-expanded', open ? 'true' : 'false');
        });
      });
      D.querySelectorAll('.src-paste-go[data-src="' + src + '"]').forEach(function (b) { b.addEventListener('click', function () { handlePaste(src); }); });
      D.querySelectorAll('.src-clear[data-src="' + src + '"]').forEach(function (b) {
        b.addEventListener('click', function () { state.sources[src] = []; refreshPeriodOptions(); renderSource(src); run(); });
      });
    });
    // 옵션
    $('optPeriod').addEventListener('change', function () { state.userPickedPeriod = true; state.opts.period = $('optPeriod').value; run(); });
    $('optCycle').addEventListener('change', function () { state.opts.cycle = $('optCycle').value; run(); });
    $('optAsOf').addEventListener('change', function () { state.opts.asOf = $('optAsOf').value || todayISO(); run(); });
    $('optStmtKind').addEventListener('change', function () { state.opts.stmtKind = $('optStmtKind').value; reparseAll(); SRC.forEach(renderSource); run(); });
    $('optStmtBasis').addEventListener('change', function () { state.opts.stmtBasis = $('optStmtBasis').value; run(); });
    // 내보내기
    $('btnPrint').addEventListener('click', function () { W.print(); });
    $('btnCsvSummary').addEventListener('click', function () { exportCsv('summary'); });
    $('btnCsvFindings').addEventListener('click', function () { exportCsv('findings'); });
    $('btnCsvFindings2').addEventListener('click', function () { exportCsv('findings'); });
    $('btnCsvPenalties').addEventListener('click', function () { exportCsv('penalties'); });
    // 샘플 CSV 내려받기
    $('btnSampleCsvPayroll').addEventListener('click', function () { download('샘플_급여대장_2026-10.csv', S.payrollCSV); });
    $('btnSampleCsvRet').addEventListener('click', function () { download('샘플_원천징수이행상황신고서_2026-10.csv', S.retCSV); });
    $('btnSampleCsvStmt').addEventListener('click', function () { download('샘플_지급명세서_2026-10.csv', S.stmtCSV); });
    // 심각도 필터
    D.querySelectorAll('#sevChips .chipbtn').forEach(function (b) {
      b.addEventListener('click', function () {
        state.filter = b.getAttribute('data-sev');
        D.querySelectorAll('#sevChips .chipbtn').forEach(function (x) { x.classList.toggle('on', x === b); });
        renderFindings();
      });
    });
    // 모바일 하단 바
    $('stickyGo').addEventListener('click', function () { setTab(state.result && state.result.tiles ? 'summary' : 'input'); var w = $('workbench'); if (w && w.scrollIntoView) w.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
    W.addEventListener('beforeprint', function () {
      D.body.classList.add('printing');
      if (state.result && state.result.tiles) { /* 모든 결과 패널을 인쇄에 포함 */ }
    });
    W.addEventListener('afterprint', function () { D.body.classList.remove('printing'); });
  }

  function init() {
    W.__loodaWhtState = state;
    $('optAsOf').value = state.opts.asOf;
    $('optAsOf').max = '2099-12-31';
    wire();
    refreshPeriodOptions();
    SRC.forEach(renderSource);
    run();
  }
  if (D.readyState === 'loading') D.addEventListener('DOMContentLoaded', init); else init();
})();
