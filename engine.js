/*!
 * LoodaWithholdingEngine — 원천세 · 지급명세서 · 급여대장 3자 대조 엔진 (100% 로컬, 무서버)
 * 기준: 2026-12-19 시행 소득세법(법률 제21221호) · 시행령 · 시행규칙 별지 제21호서식(원천징수이행상황신고서)
 *       · 국세기본법 §5(기한 연장) · §47의2(납부지연가산세) · 소득세법 §81의11(지급명세서 등 제출 불성실 가산세)
 *       · 소득세법 §12 ③ 러/자목 · 시행령 §12 ③ (식대·자가운전보조금 월 20만 원)
 * 모든 금액은 원(정수) 단위. 외부 전송·저장 없음.
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.LoodaWhtEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  var ENGINE_VERSION = '1.0.0';

  /* ────────────────────────── 기준값 (2026~2027) ────────────────────────── */
  var RULES = {
    basisDate: '2026-12-19',
    mealCap: 200000,          // 식대 비과세 월 20만 원 (소득세법 §12 ③ 러목)
    carCap: 200000,           // 자가운전보조금 비과세 월 20만 원 (시행령 §12 ③)
    nonTaxCapIfLump: 400000,  // 항목 미분리 시 합계 기준(식대 20만 + 자가운전 20만)
    localRate: 0.10,          // 지방소득세 = 소득세의 10% (지방세법 §103의13)
    localFloor: 10,           // 지방소득세 10원 미만 절사
    businessRate: 0.03,       // 원천징수대상 사업소득 소득세 3% (+지방 0.3%)
    dailyDeduction: 150000,   // 일용근로소득 일일 근로소득공제 15만 원 (§47 ②)
    dailyRate: 0.06,          // 일용 원천징수세율 6% (§129 ① 4호)
    dailyCredit: 0.55,        // 근로소득세액공제 55% (§59 ③) → 실효 2.7%
    dailySmallAmount: 1000,   // 소액부징수 1천 원 미만 (§86 1호)
    otherCostRate: 0.60,      // 인적용역 기타소득 필요경비 60% (시행령 §87)
    otherTaxRate: 0.20,       // 기타소득 원천징수세율 20% (§129 ① 6호) → 실효 8%
    otherThreshold: 50000,    // 기타소득 과세최저한: 기타소득금액 건별 5만 원 이하 (§84 3호)
    // 소득세법 §81의11 제출 불실실 가산세율
    penStatement: 0.01,       // 지급명세서 미제출·불분명 1%
    penStatementLate: 0.005,  // 기한 후 3개월 내 0.5%
    penDaily: 0.0025,         // 일용근로소득 지급명세서 0.25%
    penDailyLate: 0.00125,    // 기한 후 1개월 내 0.125%
    penSimple: 0.0025,        // 간이지급명세서 0.25%
    penSimpleLate: 0.00125,   // 기한 후 1개월 내(근로 간이 2026 지급분은 3개월 내) 0.125%
    unclearExemptRatio: 0.05, // 불분명·사실과 다른 금액이 총지급액의 5% 이하 → 면제
    // 국세기본법 §47의5 원천징수 등 납부지연가산세 (2026.7.1. 시행 개정)
    latePaymentBase: 0.03,    // ① 1호: 미납세액의 3%
    latePaymentDaily: 0.00022, // ① 2호·시행령 §27조의4 ①: 1일 10만분의 22
    latePaymentCap: 0.10,     // ① 괄호: 1호+2호 합계 = 미납세액의 10% 한도
    // d-day 경계
    soonDays: 14
  };

  /* 관공서의 공휴일에 관한 규정 · 한국천문연구원 월력요항 (2026-05-01 개정: 노동절·제헌절 공휴일) */
  var HOLIDAYS = {
    '2026-01-01': '신정', '2026-02-16': '설 연휴', '2026-02-17': '설날', '2026-02-18': '설 연휴',
    '2026-03-01': '삼일절', '2026-03-02': '삼일절 대체공휴일',
    '2026-05-01': '노동절', '2026-05-05': '어린이날', '2026-05-24': '부처님오신날', '2026-05-25': '부처님오신날 대체공휴일',
    '2026-06-03': '지방선거일', '2026-06-06': '현충일', '2026-07-17': '제헌절',
    '2026-08-15': '광복절', '2026-08-17': '광복절 대체공휴일',
    '2026-09-24': '추석 연휴', '2026-09-25': '추석', '2026-09-26': '추석 연휴',
    '2026-10-03': '개천절', '2026-10-05': '개천절 대체공휴일', '2026-10-09': '한글날', '2026-12-25': '성탄절',
    '2027-01-01': '신정', '2027-02-06': '설 연휴', '2027-02-07': '설날', '2027-02-08': '설 연휴', '2027-02-09': '설날 대체공휴일',
    '2027-03-01': '삼일절', '2027-05-01': '노동절', '2027-05-03': '노동절 대체공휴일', '2027-05-05': '어린이날', '2027-05-13': '부처님오신날',
    '2027-06-06': '현충일', '2027-07-17': '제헌절', '2027-07-19': '제헌절 대체공휴일',
    '2027-08-15': '광복절', '2027-08-16': '광복절 대체공휴일',
    '2027-09-14': '추석 연휴', '2027-09-15': '추석', '2027-09-16': '추석 연휴',
    '2027-10-03': '개천절', '2027-10-04': '개천절 대체공휴일', '2027-10-09': '한글날', '2027-10-11': '한글날 대체공휴일',
    '2027-12-25': '성탄절', '2027-12-27': '성탄절 대체공휴일',
    // 2028 상반기는 고정 공휴일만 반영(음력 연휴는 이 기간의 기한에 닿지 않음)
    '2028-01-01': '신정', '2028-03-01': '삼일절', '2028-05-01': '노동절', '2028-05-05': '어린이날'
  };

  var KIND_LABEL = {
    regular: '근로소득(상용)',
    daily: '일용근로소득',
    business: '사업소득(3.3%)',
    other: '기타소득(인적용역)'
  };
  var KIND_SHORT = { regular: '근로', daily: '일용', business: '사업', other: '기타' };
  var KINDS = ['regular', 'daily', 'business', 'other'];

  var CODE_LABEL = {
    A01: '근로소득 간이세액', A02: '근로소득 중도퇴사', A03: '일용근로소득', A04: '근로소득 연말정산 합계',
    A05: '근로소득 연말정산 분납신청', A06: '근로소득 연말정산 납부금액', A10: '근로소득 가감계',
    A20: '퇴직소득 가감계', A21: '퇴직소득 연금계좌', A22: '퇴직소득 그 외',
    A25: '사업소득 매월징수', A26: '사업소득 연말정산 합계', A27: '사업소득 연말정산 분납신청', A28: '사업소득 연말정산 납부금액', A30: '사업소득 가감계',
    A40: '기타소득 가감계', A41: '기타소득 연금계좌', A42: '기타소득 그 외', A43: '기타소득 매월징수(종교인)',
    A44: '기타소득 연말정산(가상자산)', A49: '기타소득 가상자산', A59: '기타소득 인적용역',
    A45: '연금소득 공적연금(매월)', A46: '연금소득 연말정산', A47: '연금소득 가감계', A48: '연금소득 연금계좌',
    A50: '이자소득', A60: '배당소득', A69: '저축 등 해지 추징세액', A70: '비거주자 양도소득', A80: '내·외국법인원천',
    A90: '수정신고(세액)', A99: '총합계'
  };

  function codeKind(code) {
    if (!code) return '';
    if (/^A(01|02|04|05|06|10)$/.test(code)) return 'regular';
    if (code === 'A03') return 'daily';
    if (/^A(25|26|27|28|30)$/.test(code)) return 'business';
    if (/^A(40|41|42|43|44|49|59)$/.test(code)) return 'other';
    if (/^A(20|21|22)$/.test(code)) return 'retirement';
    if (/^A(45|46|47|48)$/.test(code)) return 'pension';
    if (code === 'A50') return 'interest';
    if (code === 'A60') return 'dividend';
    if (code === 'A80') return 'corp';
    if (code === 'A99') return 'total';
    return 'etc';
  }

  /* ────────────────────────── 날짜·월 유틸 ────────────────────────── */
  function pad2(n) { n = String(n); return n.length < 2 ? '0' + n : n; }
  function isoOf(y, m, d) { return y + '-' + pad2(m) + '-' + pad2(d); }
  function isoToUTC(iso) { var p = String(iso).split('-'); return Date.UTC(+p[0], +p[1] - 1, +p[2]); }
  function utcToISO(ms) { var d = new Date(ms); return isoOf(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()); }
  function addDaysISO(iso, n) { return utcToISO(isoToUTC(iso) + n * 86400000); }
  function dayOfWeek(iso) { return new Date(isoToUTC(iso)).getUTCDay(); }
  function daysBetween(a, b) { return Math.round((isoToUTC(a) - isoToUTC(b)) / 86400000); }
  function lastDayOfMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
  function addMonthPeriod(period, n) {
    var p = String(period).split('-'), y = +p[0], m = +p[1] + n;
    while (m > 12) { m -= 12; y++; }
    while (m < 1) { m += 12; y--; }
    return y + '-' + pad2(m);
  }
  function validPeriod(period) { return /^(19|20)\d{2}-(0[1-9]|1[0-2])$/.test(String(period || '')); }
  /** 토·일요일·공휴일·대체공휴일이면 다음 영업일로 (국세기본법 §5 ①) */
  function rollForward(iso) {
    var guard = 0;
    while (guard++ < 40) {
      var dow = dayOfWeek(iso);
      if (dow === 0 || dow === 6 || HOLIDAYS[iso]) { iso = addDaysISO(iso, 1); continue; }
      break;
    }
    return iso;
  }

  /** 원천세 신고·납부 기한 (소득세법 §128) */
  function getReturnDue(period, cycle) {
    var p = period.split('-'), y = +p[0], m = +p[1];
    if (cycle === 'semiannual') {
      if (m <= 6) return rollForward(isoOf(y, 7, 10));
      return rollForward(isoOf(y + 1, 1, 10));
    }
    var n = addMonthPeriod(period, 1).split('-');
    return rollForward(isoOf(+n[0], +n[1], 10));
  }
  /** 간이지급명세서·일용근로소득 지급명세서 기한 (소득세법 §164, §164의3) */
  function getSimpleStatementDue(kind, period) {
    var p = period.split('-'), y = +p[0], m = +p[1];
    if (kind === 'regular' && y <= 2026) {
      // 2027-01-01 전 지급분(근로 간이): 반기의 마지막 달의 다음 달 말일 (부칙 제19196호 §6 ⑤)
      if (m <= 6) return rollForward(isoOf(y, 7, 31));
      return rollForward(isoOf(y + 1, 1, 31));
    }
    var n = addMonthPeriod(period, 1).split('-');
    return rollForward(isoOf(+n[0], +n[1], lastDayOfMonth(+n[0], +n[1])));
  }
  /** 연간 지급명세서 기한 (소득세법 §164 ①) */
  function getAnnualDue(kind, year) {
    if (kind === 'other' || kind === 'interest' || kind === 'dividend' || kind === 'pension') {
      return rollForward(isoOf(year + 1, 2, lastDayOfMonth(year + 1, 2)));
    }
    return rollForward(isoOf(year + 1, 3, 10));
  }

  /* ────────────────────────── 파싱 유틸 ────────────────────────── */
  function parseNumber(v) {
    if (v == null) return null;
    if (typeof v === 'number') return isFinite(v) ? v : null;
    var s = String(v).trim();
    if (!s) return null;
    if (/^(n\/?a|na|none|nil|-|—|–|\.)$/i.test(s)) return null;
    var neg = false;
    if (/^[△▲▼]/.test(s)) { neg = true; s = s.slice(1).trim(); }
    if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
    s = s.replace(/원|₩|KRW/gi, '').replace(/[,\s]/g, '');
    if (/^[+-]/.test(s)) { if (s.charAt(0) === '-') neg = !neg; s = s.slice(1); }
    if (s === '') return neg ? 0 : null;
    if (!/^\d*\.?\d+$/.test(s)) return null;
    var n = parseFloat(s);
    if (!isFinite(n)) return null;
    return neg ? -n : n;
  }
  function won(v) { var n = parseNumber(v); return n == null ? 0 : Math.round(n); }
  function floor10(v) { var s = v < 0 ? -1 : 1; return s * Math.floor(Math.abs(v) / 10) * 10; }
  function toInt(v, dflt) { var n = parseNumber(v); return n == null ? dflt : Math.round(n); }

  function parsePeriod(v, defaultYear) {
    if (v == null || v === '') return null;
    if (v instanceof Date && !isNaN(v)) return v.getFullYear() + '-' + pad2(v.getMonth() + 1);
    if (typeof v === 'number' && isFinite(v)) {
      if (v > 20000 && v < 80000) { // Excel serial date
        var d = new Date(Math.round((v - 25569) * 86400 * 1000));
        return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1);
      }
      var s0 = String(Math.round(v));
      if (/^(19|20)\d{2}(0[1-9]|1[0-2])$/.test(s0)) return s0.slice(0, 4) + '-' + s0.slice(4);
      if (/^(0?[1-9]|1[0-2])$/.test(s0) && defaultYear) return defaultYear + '-' + pad2(s0);
      return null;
    }
    var t = String(v).trim();
    var m = /^(\d{4})\s*[-.\/년]\s*(\d{1,2})/.exec(t);
    if (m) return m[1] + '-' + pad2(m[2]);
    m = /^(\d{4})(\d{2})(\d{2})?$/.exec(t);
    if (m) return m[1] + '-' + m[2];
    m = /^(\d{1,2})\s*월분?$/.exec(t);
    if (m && defaultYear) return defaultYear + '-' + pad2(m[1]);
    m = /^(\d{1,2})[\/.-](\d{1,2})(?:[\/.-]\d{2,4})?$/.exec(t);
    if (m && +m[1] <= 12 && defaultYear) return defaultYear + '-' + pad2(m[1]);
    if (defaultYear) {
      var pd = parseDateLike(t);
      if (pd) return pd.slice(0, 7);
    }
    return null;
  }
  function parseDateLike(v) {
    if (v == null || v === '') return '';
    if (v instanceof Date && !isNaN(v)) return isoOf(v.getFullYear(), v.getMonth() + 1, v.getDate());
    if (typeof v === 'number' && v > 20000 && v < 80000) {
      var d = new Date(Math.round((v - 25569) * 86400 * 1000));
      return isoOf(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
    }
    var s = String(v).trim();
    var m = /^(\d{4})[-.\/](\d{1,2})[-.\/](\d{1,2})/.exec(s);
    if (m) return isoOf(m[1], m[2], m[3]);
    m = /^(\d{4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일?/.exec(s);
    if (m) return isoOf(m[1], m[2], m[3]);
    if (/^(19|20)\d{2}(0[1-9]|1[0-2])([0-2]\d|3[01])$/.test(s)) return isoOf(s.slice(0, 4), s.slice(4, 6), s.slice(6, 8));
    return '';
  }

  function normalizeKind(v, fallback) {
    if (v == null) return fallback || '';
    var s = String(v).trim().toLowerCase();
    if (!s) return fallback || '';
    if (/일용|daily|daywork|아르바이트|알바|단기/.test(s)) return 'daily';
    if (/기타|other|강연|인적용역\(기타\)|원고료|자문료/.test(s)) return 'other';
    if (/사업|business|freelanc|프리랜서|3\.3|용역/.test(s)) return 'business';
    if (/근로|상용|regular|salary|월급|정규|임원|직원|wage/.test(s)) return 'regular';
    return fallback || '';
  }
  function normKeyText(s) {
    var t = String(s == null ? '' : s);
    if (t.normalize) t = t.normalize('NFKC');
    return t.toLowerCase().replace(/[\s_\-·.,\/\\()[\]{}'"`~!@#$%^&*+=:;<>?|₩]/g, '');
  }
  function normName(s) {
    var t = String(s == null ? '' : s);
    if (t.normalize) t = t.normalize('NFKC');
    return t.replace(/\s+/g, '').trim();
  }
  function normId(s) {
    var t = String(s == null ? '' : s);
    if (t.normalize) t = t.normalize('NFKC');
    return t.replace(/\s+/g, '').trim().toUpperCase();
  }

  /* ────────────────────────── 헤더 자동 매핑 ────────────────────────── */
  var PAYROLL_FIELDS = [
    { key: 'period', label: '지급월', aliases: ['지급월', '지급연월', '귀속월', '귀속연월', '급여월', '기준월', '지급연도월', '월', '연월', '귀속', '지급', 'payperiod', 'paymonth', 'period', 'month'] },
    { key: 'empId', label: '사번', aliases: ['사번', '사원번호', '직원번호', '종업원번호', '사원코드', '사번코드', '고유번호', 'employeeid', 'empid', 'empno', 'id', 'no', '번호'] },
    { key: 'name', label: '성명', aliases: ['성명', '이름', '근로자명', '소득자명', '소득자', 'name'] },
    { key: 'kind', label: '소득구분', aliases: ['소득구분', '급여구분', '소득종류', '소득의종류', '구분', '유형', '고용형태', 'kind', 'type'] },
    { key: 'gross', label: '지급총액', aliases: ['지급총액', '총지급액', '총지급금액', '급여총액', '총급여', '세전급여', '급여액', '지급액', '급여', 'grosspay', 'gross', 'totalpay'] },
    { key: 'meal', label: '식대(비과세)', aliases: ['식대', '식사대', '비과세식대', '식비', 'meal'] },
    { key: 'car', label: '자가운전보조금', aliases: ['자가운전보조금', '자가운전', '차량보조금', '차량유지비', '운전보조금', 'car'] },
    { key: 'otherNonTax', label: '기타 비과세', aliases: ['기타비과세', '기타비과세소득', '비과세기타', 'othernontax'] },
    { key: 'nonTaxable', label: '비과세 합계', aliases: ['비과세합계', '비과세총액', '비과세소득', '총비과세', '비과세', 'nontaxable'] },
    { key: 'taxable', label: '과세표준', aliases: ['과세표준', '과세대상급여액', '과세대상급여', '과세급여', '과세금액', '과세소득', '과세대상', 'taxable'] },
    { key: 'incomeTax', label: '소득세', aliases: ['소득세등', '소득세', '원천세', '근로소득세', '징수세액', 'incometax', 'withholding'] },
    { key: 'localTax', label: '지방소득세', aliases: ['지방소득세등', '지방소득세', '지방세', '특별징수세액', '특별징수', 'localtax'] },
    { key: 'hireDate', label: '입사일', aliases: ['입사일자', '입사일', '입사', 'hiredate'] },
    { key: 'leaveDate', label: '퇴사일', aliases: ['퇴사일자', '퇴사일', '퇴직일', '퇴사', '퇴직', 'leavedate', 'termdate'] },
    { key: 'workDays', label: '근무일수', aliases: ['근무일수', '일용일수', '일수', 'workdays'] },
    { key: 'note', label: '비고', aliases: ['비고', '메모', 'note', 'remark'] }
  ];
  var RETURN_FIELDS = [
    { key: 'period', label: '지급월(귀속월)', aliases: ['지급월', '지급연월', '귀속월', '귀속연월', '월', '연월', '기간', 'period', 'month'] },
    { key: 'code', label: '코드', aliases: ['코드', '코드번호', '구분코드', '소득구분코드', '항목코드', 'code'] },
    { key: 'label', label: '소득구분', aliases: ['소득구분', '소득의종류', '소득종류', '구분명', '구분', '항목', 'label', 'item'] },
    { key: 'persons', label: '인원', aliases: ['인원', '인원수', '총인원', 'persons', 'count'] },
    { key: 'gross', label: '총지급액', aliases: ['총지급액', '지급총액', '총지급금액', '지급액', 'gross'] },
    { key: 'incomeTax', label: '소득세 등', aliases: ['소득세등', '소득세', '징수세액', '납부세액', 'incometax'] },
    { key: 'localTax', label: '지방소득세', aliases: ['지방소득세', '지방세', 'localtax'] },
    { key: 'agTax', label: '가산세', aliases: ['가산세', 'agtax'] }
  ];
  var STATEMENT_FIELDS = [
    { key: 'period', label: '지급월', aliases: ['지급월', '지급연월', '귀속월', '귀속연월', '근무월', '월', '연월', 'period', 'month'] },
    { key: 'empId', label: '사번', aliases: ['사번', '사원번호', '직원번호', '종업원번호', '사원코드', '고유번호', 'employeeid', 'empid', 'empno', 'id', 'no', '번호'] },
    { key: 'name', label: '성명', aliases: ['성명', '이름', '근로자명', '소득자명', '소득자', 'name'] },
    { key: 'kind', label: '소득구분', aliases: ['소득구분', '급여구분', '소득종류', '소득의종류', '소득의구분', '구분', '유형', 'kind', 'type'] },
    { key: 'gross', label: '지급액', aliases: ['지급총액', '총지급액', '총지급금액', '지급액', '급여총액', '총급여', '수입금액', '총수입금액', '급여액', '급여', '과세소득', 'gross', 'grosspay'] },
    { key: 'meal', label: '식대(비과세)', aliases: ['식대', '식사대', '비과세식대', '식비', 'meal'] },
    { key: 'car', label: '자가운전보조금', aliases: ['자가운전보조금', '자가운전', '차량보조금', '차량유지비', '운전보조금', 'car'] },
    { key: 'otherNonTax', label: '기타 비과세', aliases: ['기타비과세', '기타비과세소득', '비과세기타', 'othernontax'] },
    { key: 'nonTaxable', label: '비과세', aliases: ['비과세합계', '비과세총액', '비과세소득', '비과세금액', '비과세', 'nontaxable'] },
    { key: 'taxable', label: '과세표준', aliases: ['과세표준', '과세대상급여액', '과세대상급여', '과세급여', '과세금액', '과세대상', 'taxable'] },
    { key: 'incomeTax', label: '소득세', aliases: ['소득세등', '소득세', '원천세', '징수세액', 'incometax', 'tax'] },
    { key: 'localTax', label: '지방소득세', aliases: ['지방소득세등', '지방소득세', '지방세', '특별징수세액', '특별징수', 'localtax'] },
    { key: 'workDays', label: '근무일수', aliases: ['근무일수', '일용일수', '일수', 'workdays'] },
    { key: 'leaveDate', label: '퇴사일', aliases: ['퇴사일자', '퇴사일', '퇴직일', '퇴사', '퇴직', 'leavedate', 'termdate'] },
    { key: 'note', label: '비고', aliases: ['비고', '메모', 'note', 'remark'] }
  ];

  var SENSITIVE_RE = /주민|주민등록|주민번호|외국인등록|resident|rrn|socialsecurity|ssn/i;
  function isSensitiveHeader(h) { return SENSITIVE_RE.test(String(h || '')); }

  function autoMapFields(headers, fieldDefs) {
    var norm = headers.map(function (h) { return normKeyText(h); });
    var mapping = {}, used = {}, sensitive = [];
    for (var s = 0; s < headers.length; s++) {
      if (isSensitiveHeader(headers[s])) sensitive.push({ index: s, header: String(headers[s]).trim() });
    }
    function isSensitive(c) { for (var i = 0; i < sensitive.length; i++) if (sensitive[i].index === c) return true; return false; }
    var pairs = [];
    fieldDefs.forEach(function (f, fi) {
      f.aliases.forEach(function (a, ai) {
        pairs.push({ field: f.key, alias: normKeyText(a), len: normKeyText(a).length, order: fi * 100 + ai });
      });
    });
    // 1) exact (긴 별칭 우선, 같은 길이면 정의 순서)
    pairs.slice().sort(function (a, b) { return b.len - a.len || a.order - b.order; }).forEach(function (p) {
      if (!p.alias) return;
      for (var c = 0; c < norm.length; c++) {
        if (used[c] || isSensitive(c)) continue;
        if (mapping[p.field] !== undefined) continue;
        if (norm[c] === p.alias) { mapping[p.field] = c; used[c] = true; }
      }
    });
    // 2) 부분 일치 (한글 2자 이상·영문 3자 이상)
    pairs.slice().sort(function (a, b) { return b.len - a.len || a.order - b.order; }).forEach(function (p) {
      if (!p.alias || p.len < 2) return;
      if (/^[a-z0-9]+$/.test(p.alias) && p.len < 3) return;
      for (var c = 0; c < norm.length; c++) {
        if (used[c] || isSensitive(c)) continue;
        if (mapping[p.field] !== undefined) continue;
        if (norm[c].indexOf(p.alias) >= 0) { mapping[p.field] = c; used[c] = true; }
      }
    });
    return { mapping: mapping, sensitive: sensitive };
  }

  /* ────────────────────────── 행 정리(헤더 탐색·합계행 제거) ────────────────────────── */
  var TOTAL_RE = /^(합\s*계|총\s*계|소\s*계|계|누\s*계|total|grand\s*total|grandtotal|sub\s*total|subtotal)$/i;
  function isTotalLikeRow(row) {
    for (var i = 0; i < Math.min(row.length, 3); i++) {
      var s = String(row[i] == null ? '' : row[i]).replace(/\s+/g, ' ').trim();
      if (!s) continue;
      if (TOTAL_RE.test(s)) return true;
      if (/^(합\s*계|총\s*계|소\s*계)\s*[:：]/.test(s)) return true;
    }
    return false;
  }
  function nonEmptyCount(row) {
    var n = 0;
    for (var i = 0; i < row.length; i++) if (String(row[i] == null ? '' : row[i]).trim() !== '') n++;
    return n;
  }
  /** 원시 행렬 → { headers, rows, headerRowIndex, notes } */
  function prepareRawRows(rawRows) {
    rawRows = (rawRows || []).filter(function (r) { return r && r.length; });
    var notes = [];
    var hIdx = 0;
    for (var i = 0; i < Math.min(rawRows.length, 15); i++) {
      if (nonEmptyCount(rawRows[i]) >= 2) { hIdx = i; break; }
    }
    var headers = (rawRows[hIdx] || []).map(function (h) { return String(h == null ? '' : h).replace(/\s+/g, ' ').trim(); });
    var hNorm = headers.map(normKeyText);
    var rows = [], skippedTotal = 0, skippedBlank = 0, skippedRepeat = 0, ragged = 0;
    for (var r = hIdx + 1; r < rawRows.length; r++) {
      var row = rawRows[r] || [];
      if (nonEmptyCount(row) === 0) { skippedBlank++; continue; }
      if (isTotalLikeRow(row)) { skippedTotal++; continue; }
      var same = 0, cmp = Math.min(hNorm.length, row.length);
      for (var k = 0; k < cmp; k++) {
        var nk = normKeyText(row[k]);
        if (nk && nk === hNorm[k]) same++;
      }
      if (same >= Math.max(3, Math.floor(hNorm.length * 0.6))) { skippedRepeat++; continue; }
      if (row.length !== headers.length) ragged++;
      var out = [];
      for (var c = 0; c < headers.length; c++) out.push(c < row.length ? row[c] : '');
      rows.push(out);
    }
    if (skippedTotal) notes.push('합계·소계 행 ' + skippedTotal + '개 제외');
    if (skippedRepeat) notes.push('반복 헤더 행 ' + skippedRepeat + '개 제외');
    if (skippedBlank) notes.push('빈 행 ' + skippedBlank + '개 제외');
    if (ragged) notes.push('열 개수가 다른 행 ' + ragged + '개 보정');
    return { headers: headers, rows: rows, headerRowIndex: hIdx, notes: notes };
  }

  function cell(row, idx) { return (idx != null && idx >= 0 && idx < row.length) ? row[idx] : ''; }
  function headerOf(headers, idx) { return (idx != null && idx >= 0 && idx < headers.length) ? headers[idx] : ''; }

  /* ────────────────────────── 급여대장 정규화 ────────────────────────── */
  function parsePayroll(rawRowsOrTable, opts) {
    opts = opts || {};
    var defaultYear = opts.defaultYear || 2026;
    var tbl = rawRowsOrTable && rawRowsOrTable.headers ? rawRowsOrTable : prepareRawRows(rawRowsOrTable);
    var auto = autoMapFields(tbl.headers, PAYROLL_FIELDS);
    var mapping = opts.mapping ? assignMapping(auto.mapping, opts.mapping, tbl.headers.length) : auto.mapping;
    var warnings = [];
    var rows = [];
    var m = mapping;
    var hasMeal = m.meal !== undefined, hasCar = m.car !== undefined, hasBreakdown = hasMeal || hasCar;
    var defaultKind = opts.defaultKind || 'regular';
    if (m.gross === undefined) warnings.push('지급총액(총지급액) 열을 찾지 못했습니다. 열 매핑에서 지정하세요.');
    if (m.period === undefined && !opts.defaultPeriod) warnings.push('지급월 열이 없어 기간을 지정할 수 없습니다.');
    if (auto.sensitive.length) { /* 주민번호 열은 읽지 않음 */ }
    var kindsSeen = {}, periodsSeen = {}, dup = {};
    for (var i = 0; i < tbl.rows.length; i++) {
      var raw = tbl.rows[i];
      var name = String(cell(raw, m.name) == null ? '' : cell(raw, m.name)).trim();
      var empId = String(cell(raw, m.empId) == null ? '' : cell(raw, m.empId)).trim();
      var gross = won(cell(raw, m.gross));
      if (!name && !empId && !gross) continue; // 잔여 빈 줄
      var period = parsePeriod(cell(raw, m.period), defaultYear) || opts.defaultPeriod || '';
      if (!validPeriod(period)) {
        warnings.push((i + 2) + '행: 지급월을 읽지 못했습니다(' + JSON.stringify(cell(raw, m.period)) + ') — 기간 미지정');
        period = '';
      }
      var kind = normalizeKind(cell(raw, m.kind), m.kind !== undefined ? '' : defaultKind) || defaultKind;
      var meal = m.meal !== undefined ? won(cell(raw, m.meal)) : 0;
      var car = m.car !== undefined ? won(cell(raw, m.car)) : 0;
      var otherNonTax = m.otherNonTax !== undefined ? won(cell(raw, m.otherNonTax)) : 0;
      var nonTaxable, taxable;
      var declaredNonTaxCell = m.nonTaxable !== undefined ? parseNumber(cell(raw, m.nonTaxable)) : null;
      if (declaredNonTaxCell != null) nonTaxable = Math.round(declaredNonTaxCell);
      else if (hasBreakdown) nonTaxable = meal + car + otherNonTax;
      else if (m.taxable !== undefined && parseNumber(cell(raw, m.taxable)) != null) nonTaxable = gross - Math.round(parseNumber(cell(raw, m.taxable)));
      else nonTaxable = 0;
      var declaredTaxableCell = m.taxable !== undefined ? parseNumber(cell(raw, m.taxable)) : null;
      taxable = declaredTaxableCell != null ? Math.round(declaredTaxableCell) : gross - nonTaxable;
      var leaveRaw = cell(raw, m.leaveDate);
      var leaveDate = parseDateLike(leaveRaw);
      var leaveFlag = false;
      if (!leaveDate && leaveRaw != null && String(leaveRaw).trim() !== '') {
        var lt = String(leaveRaw).trim().toLowerCase();
        if (/^(y|yes|true|1|o|x|퇴사|퇴직)$/.test(lt)) leaveFlag = true;
      }
      var rec = {
        rowNo: i + 2, period: period, empId: empId, name: name, kind: kind,
        gross: gross, meal: meal, car: car, otherNonTax: otherNonTax,
        nonTaxable: nonTaxable, taxable: taxable,
        incomeTax: won(cell(raw, m.incomeTax)), localTax: won(cell(raw, m.localTax)),
        hireDate: parseDateLike(cell(raw, m.hireDate)), leaveDate: leaveDate, leaveFlag: leaveFlag,
        workDays: m.workDays !== undefined && parseNumber(cell(raw, m.workDays)) != null ? Math.round(parseNumber(cell(raw, m.workDays))) : null,
        note: String(cell(raw, m.note) == null ? '' : cell(raw, m.note)).trim(),
        hasBreakdown: hasBreakdown
      };
      if (rec.gross === 0 && rec.incomeTax === 0 && rec.nonTaxable === 0) {
        warnings.push((i + 2) + '행(' + (name || empId || '무명') + '): 지급총액이 0원입니다 — 금액 열을 확인하세요.');
      }
      if (rec.incomeTax !== 0 && rec.incomeTax < 0 && !/^[△▲▼(]/.test(String(cell(raw, m.incomeTax)).trim())) {
        warnings.push((i + 2) + '행: 소득세가 음수입니다 — 확인이 필요합니다.');
      }
      var dk = period + '|' + kind + '|' + (rec.empId ? 'id:' + normId(rec.empId) : 'nm:' + normName(rec.name));
      if (!rec.empId && !rec.name) warnings.push((i + 2) + '행: 성명·사번이 모두 없어 대조에서 제외됩니다.');
      if (dup[dk]) warnings.push('중복 행 의심: ' + maskName(rec.name || rec.empId || '') + ' ' + period + ' (' + dup[dk] + '행·' + rec.rowNo + '행)');
      dup[dk] = (dup[dk] || 0) + 1;
      rows.push(rec);
      kindsSeen[kind] = (kindsSeen[kind] || 0) + 1;
      if (period) periodsSeen[period] = (periodsSeen[period] || 0) + 1;
    }
    return {
      ok: rows.length > 0, rows: rows, headers: tbl.headers, headerRowIndex: tbl.headerRowIndex,
      mapping: mapping, autoMapping: auto.mapping, sensitive: auto.sensitive, notes: tbl.notes,
      warnings: warnings, kindsSeen: kindsSeen, periodsSeen: Object.keys(periodsSeen).sort(),
      sheetName: tbl.sheetName || ''
    };
  }

  function assignMapping(base, override, headerLen) {
    var out = {};
    Object.keys(base || {}).forEach(function (k) { out[k] = base[k]; });
    Object.keys(override || {}).forEach(function (k) {
      var v = override[k];
      if (v === '' || v === null || v === undefined || v < 0 || v >= headerLen) delete out[k];
      else out[k] = v;
    });
    return out;
  }

  /* ────────────────────────── 원천세 신고서 정규화 ────────────────────────── */
  function codeFromText(s) {
    var t = String(s == null ? '' : s).toUpperCase().replace(/\s+/g, '');
    var m = /A0?(\d{1,2})/.exec(t);
    if (m && /^A/.test(t.replace(/[^A-Z0-9]/g, '').slice(0, 1))) {
      var num = +m[1];
      if (num >= 1 && num <= 99) return 'A' + (num < 10 ? '0' + num : String(num));
    }
    return '';
  }
  function codeFromLabel(label) {
    var s = String(label == null ? '' : label).replace(/\s+/g, '');
    if (!s) return '';
    if (/총합계|총계|합계$/.test(s) && /A99|총합/.test(s)) return 'A99';
    if (/수정/.test(s)) return 'A90';
    if (/간이세액/.test(s)) return 'A01';
    if (/중도퇴사|중도퇴직/.test(s)) return 'A02';
    if (/일용/.test(s)) return 'A03';
    if (/근로/.test(s)) {
      if (/분납/.test(s)) return 'A05';
      if (/납부금액/.test(s)) return 'A06';
      if (/연말정산/.test(s)) return 'A04';
      if (/가감계/.test(s)) return 'A10';
      return 'A01';
    }
    if (/퇴직/.test(s)) {
      if (/가감계/.test(s)) return 'A20';
      if (/연금계좌/.test(s)) return 'A21';
      return 'A22';
    }
    if (/사업/.test(s)) {
      if (/분납/.test(s)) return 'A27';
      if (/납부금액/.test(s)) return 'A28';
      if (/연말정산/.test(s)) return 'A26';
      if (/가감계/.test(s)) return 'A30';
      return 'A25';
    }
    if (/기타/.test(s)) {
      if (/인적용역/.test(s)) return 'A59';
      if (/연금계좌/.test(s)) return 'A41';
      if (/종교인/.test(s)) return 'A43';
      if (/가상자산/.test(s) && /연말정산/.test(s)) return 'A44';
      if (/가상자산/.test(s)) return 'A49';
      if (/가감계/.test(s)) return 'A40';
      return 'A42';
    }
    if (/연금/.test(s)) { if (/가감계/.test(s)) return 'A47'; if (/연금계좌/.test(s)) return 'A48'; if (/연말정산/.test(s)) return 'A46'; return 'A45'; }
    if (/이자/.test(s)) return 'A50';
    if (/배당/.test(s)) return 'A60';
    if (/법인/.test(s)) return 'A80';
    if (/총합계|총계|합\s*계/.test(s)) return 'A99';
    return '';
  }

  function parseReturn(rawRowsOrTable, opts) {
    opts = opts || {};
    var defaultYear = opts.defaultYear || 2026;
    var tbl = rawRowsOrTable && rawRowsOrTable.headers ? rawRowsOrTable : prepareRawRows(rawRowsOrTable);
    var auto = autoMapFields(tbl.headers, RETURN_FIELDS);
    var mapping = opts.mapping ? assignMapping(auto.mapping, opts.mapping, tbl.headers.length) : auto.mapping;
    var warnings = [], rows = [];
    var m = mapping;
    if (m.code === undefined && m.label === undefined) warnings.push('코드(A01 등) 또는 소득구분 열을 찾지 못했습니다. 열 매핑에서 지정하세요.');
    for (var i = 0; i < tbl.rows.length; i++) {
      var raw = tbl.rows[i];
      var codeRaw = String(cell(raw, m.code) == null ? '' : cell(raw, m.code)).trim();
      var labelRaw = String(cell(raw, m.label) == null ? '' : cell(raw, m.label)).trim();
      var code = codeFromText(codeRaw) || codeFromText(labelRaw) || codeFromLabel(labelRaw);
      var persons = parseNumber(cell(raw, m.persons));
      var gross = parseNumber(cell(raw, m.gross));
      var incomeTax = parseNumber(cell(raw, m.incomeTax));
      if (!code && persons == null && gross == null && incomeTax == null) continue; // 안내문·빈 줄
      if (!code) { warnings.push((i + 2) + '행: 코드·소득구분을 해석하지 못해 제외(' + (codeRaw || labelRaw) + ')'); continue; }
      var period = parsePeriod(cell(raw, m.period), defaultYear) || opts.defaultPeriod || '';
      var rec = {
        rowNo: i + 2, period: period, code: code, label: labelRaw || CODE_LABEL[code] || code,
        kind: codeKind(code),
        persons: persons == null ? 0 : Math.round(persons),
        gross: gross == null ? 0 : Math.round(gross),
        incomeTax: incomeTax == null ? 0 : Math.round(incomeTax),
        localTax: m.localTax !== undefined && parseNumber(cell(raw, m.localTax)) != null ? Math.round(parseNumber(cell(raw, m.localTax))) : null,
        agTax: m.agTax !== undefined ? won(cell(raw, m.agTax)) : 0
      };
      rows.push(rec);
    }
    return {
      ok: rows.length > 0, rows: rows, headers: tbl.headers, headerRowIndex: tbl.headerRowIndex,
      mapping: mapping, autoMapping: auto.mapping, sensitive: auto.sensitive, notes: tbl.notes,
      warnings: warnings, sheetName: tbl.sheetName || ''
    };
  }

  /* ────────────────────────── 지급명세서 정규화 ────────────────────────── */
  function parseStatement(rawRowsOrTable, opts) {
    opts = opts || {};
    var defaultYear = opts.defaultYear || 2026;
    var defaultKind = opts.defaultKind || ''; // '' → 종류 열이 없으면 'regular'
    var tbl = rawRowsOrTable && rawRowsOrTable.headers ? rawRowsOrTable : prepareRawRows(rawRowsOrTable);
    var auto = autoMapFields(tbl.headers, STATEMENT_FIELDS);
    var mapping = opts.mapping ? assignMapping(auto.mapping, opts.mapping, tbl.headers.length) : auto.mapping;
    var warnings = [], rows = [];
    var m = mapping;
    var hasMeal = m.meal !== undefined, hasCar = m.car !== undefined, hasBreakdown = hasMeal || hasCar;
    if (m.gross === undefined) warnings.push('지급액(총지급액·수입금액) 열을 찾지 못했습니다. 열 매핑에서 지정하세요.');
    for (var i = 0; i < tbl.rows.length; i++) {
      var raw = tbl.rows[i];
      var name = String(cell(raw, m.name) == null ? '' : cell(raw, m.name)).trim();
      var empId = String(cell(raw, m.empId) == null ? '' : cell(raw, m.empId)).trim();
      var gross = won(cell(raw, m.gross));
      if (!name && !empId && !gross) continue;
      if (!name && !empId) { warnings.push((i + 2) + '행: 성명·사번이 없어 제외'); continue; }
      var period = parsePeriod(cell(raw, m.period), defaultYear) || opts.defaultPeriod || '';
      if (!validPeriod(period)) warnings.push((i + 2) + '행: 지급월을 읽지 못했습니다 — 기간 미지정');
      var kindCell = cell(raw, m.kind);
      var kind = normalizeKind(kindCell, '');
      if (!kind) kind = defaultKind || 'regular';
      var meal = m.meal !== undefined ? won(cell(raw, m.meal)) : 0;
      var car = m.car !== undefined ? won(cell(raw, m.car)) : 0;
      var otherNonTax = m.otherNonTax !== undefined ? won(cell(raw, m.otherNonTax)) : 0;
      var nonTaxCell = m.nonTaxable !== undefined ? parseNumber(cell(raw, m.nonTaxable)) : null;
      var nonTaxable;
      if (nonTaxCell != null) nonTaxable = Math.round(nonTaxCell);
      else if (hasBreakdown) nonTaxable = meal + car + otherNonTax;
      else nonTaxable = 0;
      var taxableCell = m.taxable !== undefined ? parseNumber(cell(raw, m.taxable)) : null;
      var taxable = taxableCell != null ? Math.round(taxableCell) : gross - nonTaxable;
      var leaveDate = parseDateLike(cell(raw, m.leaveDate));
      rows.push({
        rowNo: i + 2, period: period, empId: empId, name: name, kind: kind,
        gross: gross, meal: meal, car: car, otherNonTax: otherNonTax,
        nonTaxable: nonTaxable, taxable: taxable,
        incomeTax: won(cell(raw, m.incomeTax)), localTax: won(cell(raw, m.localTax)),
        workDays: m.workDays !== undefined && parseNumber(cell(raw, m.workDays)) != null ? Math.round(parseNumber(cell(raw, m.workDays))) : null,
        leaveDate: leaveDate, leaveFlag: false,
        note: String(cell(raw, m.note) == null ? '' : cell(raw, m.note)).trim(),
        hasBreakdown: hasBreakdown
      });
    }
    return {
      ok: rows.length > 0, rows: rows, headers: tbl.headers, headerRowIndex: tbl.headerRowIndex,
      mapping: mapping, autoMapping: auto.mapping, sensitive: auto.sensitive, notes: tbl.notes,
      warnings: warnings, sheetName: tbl.sheetName || ''
    };
  }

  /* ────────────────────────── 집계 도우미 ────────────────────────── */
  function personKey(r) { return r.empId ? 'id:' + normId(r.empId) : 'nm:' + normName(r.name); }
  function nameKeyOf(r) { return normName(r.name); }
  function zeroAgg(present) { return { present: !!present, persons: 0, gross: 0, nonTaxable: 0, taxable: 0, incomeTax: 0, localTax: 0 }; }
  function uniqueCount(list) {
    var seen = {}, n = 0;
    for (var i = 0; i < list.length; i++) { var k = list[i]; if (!seen[k]) { seen[k] = 1; n++; } }
    return n;
  }
  function allowedNonTax(row) {
    if (row.hasBreakdown) {
      var meal = Math.min(Math.max(0, row.meal || 0), RULES.mealCap);
      var car = Math.min(Math.max(0, row.car || 0), RULES.carCap);
      return meal + car + Math.max(0, row.otherNonTax || 0);
    }
    return Math.max(0, row.nonTaxable || 0);
  }
  function aggLedger(rows, present) {
    var a = zeroAgg(present);
    if (!rows.length) { a.present = !!present; return a; }
    var keys = [];
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      keys.push(personKey(r));
      a.gross += r.gross; a.nonTaxable += r.nonTaxable; a.taxable += r.taxable;
      a.incomeTax += r.incomeTax; a.localTax += r.localTax;
    }
    a.persons = uniqueCount(keys);
    a.present = true;
    return a;
  }
  function aggStmt(rows, present) {
    var a = zeroAgg(present);
    if (!rows.length) { a.present = !!present; return a; }
    var keys = [];
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      keys.push(personKey(r));
      a.gross += r.gross; a.nonTaxable += r.nonTaxable; a.taxable += r.taxable;
      a.incomeTax += r.incomeTax; a.localTax += r.localTax;
    }
    a.persons = uniqueCount(keys);
    a.present = true;
    return a;
  }

  /* ────────────────────────── 신고서 집계·내부 검증 ────────────────────────── */
  function sumCodes(codeMap, codes) {
    var out = { persons: 0, gross: 0, incomeTax: 0 };
    codes.forEach(function (c) { var r = codeMap[c]; if (r) { out.persons += r.persons; out.gross += r.gross; out.incomeTax += r.incomeTax; } });
    return out;
  }
  function aggregateReturn(retRows) {
    var codeMap = {};
    retRows.forEach(function (r) {
      if (!codeMap[r.code]) codeMap[r.code] = { persons: 0, gross: 0, incomeTax: 0, localTax: null, agTax: 0, count: 0 };
      var c = codeMap[r.code];
      c.persons += r.persons; c.gross += r.gross; c.incomeTax += r.incomeTax; c.agTax += r.agTax || 0; c.count++;
      if (r.localTax != null) c.localTax = (c.localTax == null ? 0 : c.localTax) + r.localTax;
    });
    var present = retRows.length > 0;
    var kindAgg = {};
    KINDS.forEach(function (k) { var a = zeroAgg(present); a.taxable = null; kindAgg[k] = a; });
    if (!present) return { present: false, codeMap: codeMap, kindAgg: kindAgg };
    // 근로: A01 + A02 (A04 연말정산은 월 대조에서 분리)
    var reg = sumCodes(codeMap, ['A01', 'A02']);
    kindAgg.regular.persons = reg.persons; kindAgg.regular.gross = reg.gross; kindAgg.regular.incomeTax = reg.incomeTax;
    // 일용: A03
    var day = sumCodes(codeMap, ['A03']);
    kindAgg.daily.persons = day.persons; kindAgg.daily.gross = day.gross; kindAgg.daily.incomeTax = day.incomeTax;
    // 사업: A25 + A26 (+ A28 연말정산 납부금액 세액)
    var bus = sumCodes(codeMap, ['A25', 'A26']);
    var busTax = (codeMap.A25 ? codeMap.A25.incomeTax : 0) + (codeMap.A28 ? codeMap.A28.incomeTax : 0);
    if (!codeMap.A28 && codeMap.A26) busTax += codeMap.A26.incomeTax;
    kindAgg.business.persons = bus.persons; kindAgg.business.gross = bus.gross; kindAgg.business.incomeTax = busTax;
    // 기타: A59 + A42 + A41 + A43 + A44 + A49
    var oth = sumCodes(codeMap, ['A59', 'A42', 'A41', 'A43', 'A44', 'A49']);
    kindAgg.other.persons = oth.persons; kindAgg.other.gross = oth.gross; kindAgg.other.incomeTax = oth.incomeTax;
    // 지방소득세(파일에 있을 때만)
    KINDS.forEach(function (k) {
      var codes = k === 'regular' ? ['A01', 'A02'] : k === 'daily' ? ['A03'] : k === 'business' ? ['A25', 'A26', 'A28'] : ['A59', 'A42', 'A41', 'A43', 'A44', 'A49'];
      var tot = null;
      codes.forEach(function (c) { if (codeMap[c] && codeMap[c].localTax != null) tot = (tot == null ? 0 : tot) + codeMap[c].localTax; });
      kindAgg[k].localTax = tot; // null = 신고서에 지방소득세 없음(일반적)
    });
    return { present: true, codeMap: codeMap, kindAgg: kindAgg };
  }

  function checkReturnInternal(retRows) {
    var codeMap = {};
    retRows.forEach(function (r) {
      if (!codeMap[r.code]) codeMap[r.code] = { persons: 0, gross: 0, incomeTax: 0 };
      codeMap[r.code].persons += r.persons; codeMap[r.code].gross += r.gross; codeMap[r.code].incomeTax += r.incomeTax;
    });
    var issues = [];
    function chk(sub, parts, field, formula) {
      if (!codeMap[sub]) return;
      var sum = 0;
      parts.forEach(function (c) { if (codeMap[c]) sum += codeMap[c][field]; });
      if (codeMap[sub][field] !== sum) {
        issues.push({ subCode: sub, field: field, expected: sum, actual: codeMap[sub][field], diff: codeMap[sub][field] - sum, formula: formula });
      }
    }
    ['persons', 'gross'].forEach(function (f) { chk('A10', ['A01', 'A02', 'A03', 'A04'], f, 'A10 = A01+A02+A03+A04'); });
    chk('A10', ['A01', 'A02', 'A03', 'A06'], 'incomeTax', 'A10 세액 = A01+A02+A03+A06');
    ['persons', 'gross'].forEach(function (f) { chk('A30', ['A25', 'A26'], f, 'A30 = A25+A26'); });
    chk('A30', ['A25', 'A28'], 'incomeTax', 'A30 세액 = A25+A28');
    ['persons', 'gross', 'incomeTax'].forEach(function (f) { chk('A40', ['A41', 'A42', 'A43', 'A44', 'A49', 'A59'], f, 'A40 = 기타소득 세부 코드 합계'); });
    ['persons', 'gross', 'incomeTax'].forEach(function (f) { chk('A20', ['A21', 'A22'], f, 'A20 = A21+A22'); });
    if (codeMap.A04) {
      var a05 = codeMap.A05 ? codeMap.A05.incomeTax : 0, a06 = codeMap.A06 ? codeMap.A06.incomeTax : 0;
      if (codeMap.A04.incomeTax !== a05 + a06) issues.push({ subCode: 'A04', field: 'incomeTax', expected: a05 + a06, actual: codeMap.A04.incomeTax, diff: codeMap.A04.incomeTax - (a05 + a06), formula: 'A04 세액 = A05 + A06' });
    }
    if (codeMap.A99) {
      var subtotals = ['A10', 'A20', 'A30', 'A40', 'A47', 'A50', 'A60', 'A69', 'A70', 'A80'];
      var sumTax = 0, any = false;
      subtotals.forEach(function (c) { if (codeMap[c]) { sumTax += codeMap[c].incomeTax; any = true; } });
      if (!any) {
        // 가감계가 없으면 세부 코드 합계와 비교
        Object.keys(codeMap).forEach(function (c) {
          if (c !== 'A99' && c !== 'A90' && !/^A(05|06|27|28|21|22|41|42|43|44|49|59|01|02|03|04|25|26|45|46|48)$/.test(c)) { sumTax += codeMap[c].incomeTax; any = true; }
        });
      }
      if (any && codeMap.A99.incomeTax !== sumTax) {
        issues.push({ subCode: 'A99', field: 'incomeTax', expected: sumTax, actual: codeMap.A99.incomeTax, diff: codeMap.A99.incomeTax - sumTax, formula: 'A99 총합계 = 소득별 가감계 합계' });
      }
    }
    return issues;
  }

  /* ────────────────────────── 세율·한도 점검 ────────────────────────── */
  function dailyTaxExpected(gross, days) {
    if (!(days > 0)) return null;
    var perDay = gross / days;
    var base = Math.max(0, perDay - RULES.dailyDeduction);
    var perDayTax = Math.round(base * RULES.dailyRate * (1 - RULES.dailyCredit));
    var total = perDayTax * days;
    if (total < RULES.dailySmallAmount) total = 0;
    return total;
  }
  function expectedBusinessTax(gross) { return Math.floor(gross * RULES.businessRate); }
  function expectedOtherTax(gross) {
    var taxable = gross * (1 - RULES.otherCostRate);
    if (taxable <= RULES.otherThreshold) return 0;
    return Math.floor(taxable * RULES.otherTaxRate);
  }
  function expectedLocal(incomeTax) { return floor10(incomeTax * RULES.localRate); }

  /* ────────────────────────── 메인: 3자 대조 ────────────────────────── */
  function analyze(input, options) {
    input = input || {}; options = options || {};
    var asOf = options.asOf && /^\d{4}-\d{2}-\d{2}$/.test(options.asOf) ? options.asOf : RULES.basisDate;
    var cycle = options.cycle === 'semiannual' ? 'semiannual' : 'monthly';
    var payroll = (input.payroll || []).slice();
    var ret = (input.ret || []).slice();
    var stmt = (input.stmt || []).slice();
    var warnings = [];
    var findings = [];
    var seq = 0;
    function addFinding(f) {
      f.id = 'F' + pad2(++seq);
      findings.push(f);
      return f;
    }

    var ledgerPeriods = sortedUnique(payroll.map(function (r) { return r.period; }).filter(validPeriod));
    var stmtPeriodsAll = sortedUnique(stmt.map(function (r) { return r.period; }).filter(validPeriod));
    var scope = [];
    if (options.period && options.period !== 'all' && validPeriod(options.period)) scope = [options.period];
    else if (ledgerPeriods.length) scope = ledgerPeriods.slice();
    else if (stmtPeriodsAll.length) scope = stmtPeriodsAll.slice();
    scope.sort();

    if (!scope.length) {
      return {
        meta: { asOf: asOf, cycle: cycle, scope: [], ledgerPeriods: ledgerPeriods, stmtPeriods: stmtPeriodsAll, hasLedger: payroll.length > 0, hasReturn: ret.length > 0, hasStatement: stmt.length > 0, stmtBasis: stmtTaxableMode ? 'taxable' : 'gross', engineVersion: ENGINE_VERSION },
        summary: [], totals: { perKind: [], all: null }, findings: [], returnInternal: [], deadlines: [],
        penalties: { items: [], confirmedTotal: 0, potentialTotal: 0, overdueCount: 0, upcomingCount: 0 },
        tiles: null, warnings: ['대조할 자료가 없습니다. 급여대장(또는 지급명세서)을 불러오세요.'],
        unmappedStatement: []
      };
    }

    var retHasPeriod = ret.some(function (r) { return validPeriod(r.period); });
    // 기간 없는 신고서 행: 단일 기간이면 귀속, 복수 기간이면 미배정(합산 대조)
    var retUnscoped = false;
    if (!retHasPeriod && ret.length) {
      if (scope.length === 1) ret = ret.map(function (r) { var c = assign({}, r); c.period = scope[0]; return c; });
      else retUnscoped = true;
    }
    // 기간 없는 지급명세서 행 정리
    stmt = stmt.map(function (r) {
      if (validPeriod(r.period)) return r;
      if (scope.length === 1) { var c = assign({}, r); c.period = scope[0]; return c; }
      return assign({}, r);
    });

    var hasLedger = payroll.length > 0;
    var stmtTaxableMode = options.stmtBasis === 'taxable'; // 간이지급명세서(근로소득) '급여 등'처럼 비과세 제외 과세 급여 기준
    var hasReturn = ret.length > 0;
    var hasStatement = stmt.length > 0;
    function retRowsFor(period) {
      if (!hasReturn) return [];
      if (retUnscoped) return null;
      return ret.filter(function (r) { return r.period === period; });
    }
    function retRowsForScope() {
      if (!hasReturn) return [];
      if (retUnscoped) return ret;
      return ret.filter(function (r) { return scope.indexOf(r.period) >= 0; });
    }

    var summary = [];
    var returnInternal = [];
    var deadlines = [];
    var penaltyItems = [];
    var scopeStmtRows = stmt.filter(function (r) { return scope.indexOf(r.period) >= 0; });
    var scopeLedgerRows = payroll.filter(function (r) { return scope.indexOf(r.period) >= 0; });

    // 신고서 내부 정합성 (기간별, 미배정 신고서면 1회)
    if (hasReturn) {
      if (retUnscoped) {
        checkReturnInternal(ret).forEach(function (is) { returnInternal.push(assign({ period: scope.length === 1 ? scope[0] : '전체' }, is)); });
      } else {
        scope.forEach(function (P) {
          checkReturnInternal(ret.filter(function (r) { return r.period === P; })).forEach(function (is) { returnInternal.push(assign({ period: P }, is)); });
        });
      }
    }

    // 기간별·소득구분별 대조
    scope.forEach(function (P) {
      var lRowsP = payroll.filter(function (r) { return r.period === P; });
      var sRowsP = stmt.filter(function (r) { return r.period === P; });
      var rRowsP = retRowsFor(P);
      var retAgg = rRowsP ? aggregateReturn(rRowsP) : { present: false, codeMap: {}, kindAgg: null };
      var hasStmtP = sRowsP.length > 0;

      KINDS.forEach(function (K) {
        var Lrows = lRowsP.filter(function (r) { return r.kind === K; });
        var Srows = sRowsP.filter(function (r) { return r.kind === K; });
        var L = aggLedger(Lrows, hasLedger);
        var S = aggStmt(Srows, hasStmtP);
        var R = retAgg.present ? retAgg.kindAgg[K] : zeroAgg(false);
        if (!Lrows.length && !Srows.length && !(retAgg.present && (R.persons || R.gross || R.incomeTax))) {
          // 이 구분은 자료 없음 → 행 생략
          return;
        }
        // 과세표준 검증값(대장)
        var validatedTaxable = 0, mealExcess = 0, carExcess = 0, nonTaxOver = 0, carInGross = 0;
        Lrows.forEach(function (r) {
          validatedTaxable += r.gross - allowedNonTax(r);
          if (r.hasBreakdown) {
            mealExcess += Math.max(0, (r.meal || 0) - RULES.mealCap);
            carExcess += Math.max(0, (r.car || 0) - RULES.carCap);
            // 지급명세서 제출 면제 비과세(자가운전보조금 등)는 지급총액에 포함돼 기록된 경우에만 신고서 총지급액에서 뺀다
            if ((r.gross - r.taxable) >= r.nonTaxable - 1) carInGross += Math.max(0, r.car || 0);
          } else if (r.nonTaxable > RULES.nonTaxCapIfLump) {
            nonTaxOver += r.nonTaxable - RULES.nonTaxCapIfLump;
          }
        });
        // 원천징수이행상황신고서 ⑤ 총지급액 기준 = 급여대장 지급총액 − 자가운전보조금
        // (소득세법 시행령 §214① 2호의3 → §12 2~4호·8호: 지급명세서 제출이 면제되는 비과세는 총지급액에서 제외)
        var retGrossBase = L.gross - carInGross;
        var retGrossOk = R.present && (R.gross === retGrossBase || (carInGross > 0 && R.gross === L.gross));
        var stmtGrossBase = stmtTaxableMode ? validatedTaxable : L.gross;
        var deltas = {
          lr: R.present ? { persons: L.persons - R.persons, gross: retGrossOk ? 0 : (retGrossBase - R.gross), incomeTax: L.incomeTax - R.incomeTax, localTax: (R.localTax != null) ? (L.localTax - R.localTax) : null } : null,
          ls: S.present ? { persons: L.persons - S.persons, gross: stmtGrossBase - S.gross, taxable: (Lrows.length && !stmtTaxableMode ? validatedTaxable - S.taxable : null), incomeTax: L.incomeTax - S.incomeTax, localTax: L.localTax - S.localTax } : null,
          rs: (R.present && S.present) ? { persons: R.persons - S.persons, gross: R.gross - S.gross, incomeTax: R.incomeTax - S.incomeTax } : null
        };
        // 정보: 신고서 연말정산(A04/A06) 존재
        if (retAgg.present && K === 'regular' && (retAgg.codeMap.A04 || retAgg.codeMap.A06)) {
          addFinding({
            code: 'RETURN_ANNUAL_ADJ', severity: 'info', group: 'return', period: P, kind: K,
            title: '연말정산(A04/A06) 별도 반영 — 월 대조에서 제외',
            message: '신고서에 연말정산 합계(A04 ' + fmt(R.persons) + ')·납부금액(A06) 행이 있습니다. 월 급여대장과의 대조는 A01+A02 기준으로 했습니다.',
            action: '연말정산 정산분은 연간 지급명세서(3/10)와 함께 별도 확인하세요.'
          });
        }
        // 종합 불일치 판정
        var diffs = [];
        function pushDiff(label, lv, rv, sv) {
          var hasR = rv != null, hasS = sv != null;
          if ((hasR && rv !== lv) || (hasS && sv !== lv)) {
            diffs.push({ metric: label, ledger: lv, ret: hasR ? rv : null, stmt: hasS ? sv : null, dLR: hasR ? lv - rv : null, dLS: hasS ? lv - sv : null });
          }
        }
        // 지방소득세는 신고서에 없을 수 있음(일반적) → 대장↔명세서만, 10원 절사 허용
        var localTol = 10;
        if (!hasLedger) {
          // 급여대장 없이 신고서 ↔ 지급명세서만 대조
          if (R.present && S.present) {
            if (R.persons !== S.persons) diffs.push({ metric: '인원', ledger: null, ret: R.persons, stmt: S.persons, dLR: null, dLS: null, dRS: R.persons - S.persons });
            if (R.gross !== S.gross) diffs.push({ metric: '총지급액', ledger: null, ret: R.gross, stmt: S.gross, dLR: null, dLS: null, dRS: R.gross - S.gross });
            if (R.incomeTax !== S.incomeTax) diffs.push({ metric: '소득세', ledger: null, ret: R.incomeTax, stmt: S.incomeTax, dLR: null, dLS: null, dRS: R.incomeTax - S.incomeTax });
          }
        } else {
          if (R.present) pushDiff('인원', L.persons, R.persons, S.present ? S.persons : null);
          if (!R.present && S.present) pushDiff('인원', L.persons, null, S.persons);
          var stmtGrossBad = S.present && stmtGrossBase !== S.gross;
          if (R.present) {
            if (!retGrossOk) diffs.push({ metric: '총지급액', ledger: retGrossBase, ret: R.gross, stmt: null, dLR: retGrossBase - R.gross, dLS: null });
            if (stmtGrossBad) diffs.push({ metric: stmtTaxableMode ? '과세 급여' : '총지급액', ledger: stmtGrossBase, ret: null, stmt: S.gross, dLR: null, dLS: stmtGrossBase - S.gross });
            if (carInGross > 0 && R.gross === L.gross) {
              addFinding({
                code: 'CAR_IN_RET_GROSS', severity: 'info', group: 'return', period: P, kind: K,
                title: '원천세 신고서 총지급액에 자가운전보조금 포함 의심',
                message: KIND_LABEL[K] + ' ' + P + ': 신고서 총지급액 ' + fmt(R.gross) + '원이 급여대장 지급총액과 같습니다. 지급명세서 제출이 면제되는 비과세(자가운전보조금 ' + fmt(carInGross) + '원 등, 시행령 §214① 2호의2·2호의3)는 서식 작성방법 ⑤에 따라 총지급액에서 뺍니다.',
                action: '자가운전보조금을 뺀 금액(' + fmt(retGrossBase) + '원)으로 신고했는지 확인하세요. 세무서·홈택스의 서식 작성방법을 확인하세요.',
                amounts: { car: carInGross, gross: R.gross, expected: retGrossBase }
              });
            }
          } else if (stmtGrossBad) {
            diffs.push({ metric: stmtTaxableMode ? '과세 급여' : '총지급액', ledger: stmtGrossBase, ret: null, stmt: S.gross, dLR: null, dLS: stmtGrossBase - S.gross });
          }
          if (R.present && L.incomeTax !== R.incomeTax) diffs.push({ metric: '소득세', ledger: L.incomeTax, ret: R.incomeTax, stmt: S.present ? S.incomeTax : null, dLR: L.incomeTax - R.incomeTax, dLS: S.present ? L.incomeTax - S.incomeTax : null });
          else if (S.present && Math.abs(L.incomeTax - S.incomeTax) > 10) diffs.push({ metric: '소득세', ledger: L.incomeTax, ret: R.present ? R.incomeTax : null, stmt: S.incomeTax, dLR: R.present ? L.incomeTax - R.incomeTax : null, dLS: L.incomeTax - S.incomeTax });
          if (S.present && Math.abs(L.localTax - S.localTax) > localTol) diffs.push({ metric: '지방소득세', ledger: L.localTax, ret: (R.present && R.localTax != null) ? R.localTax : null, stmt: S.localTax, dLR: (R.present && R.localTax != null) ? L.localTax - R.localTax : null, dLS: L.localTax - S.localTax });
          if (R.present && R.localTax != null && Math.abs(L.localTax - R.localTax) > localTol && !diffs.some(function (d) { return d.metric === '지방소득세'; })) diffs.push({ metric: '지방소득세', ledger: L.localTax, ret: R.localTax, stmt: S.present ? S.localTax : null, dLR: L.localTax - R.localTax, dLS: S.present ? L.localTax - S.localTax : null });
          if (!stmtTaxableMode && S.present && Lrows.length && Math.abs(validatedTaxable - S.taxable) > 0) diffs.push({ metric: '과세표준(검증)', ledger: validatedTaxable, ret: null, stmt: S.taxable, dLR: null, dLS: validatedTaxable - S.taxable });
        }
        var aggSeverity = 'high';
        if (diffs.length) {
          addFinding({
            code: 'SUMMARY_MISMATCH', severity: aggSeverity, group: 'summary', period: P, kind: K,
            title: KIND_LABEL[K] + ' 3자 합계 불일치',
            message: summaryMessage(KIND_LABEL[K], P, diffs, L, R, S, validatedTaxable, hasLedger),
            action: '아래 개별 불일치 항목의 원인을 확인하고 해당 신고서·지급명세서를 수정하세요.',
            diffs: diffs
          });
        }
        var status = diffs.length ? 'mismatch' : 'match';
        summary.push({
          period: P, kind: K, kindLabel: KIND_LABEL[K],
          ledger: { present: L.present, persons: L.persons, gross: L.gross, nonTaxable: L.nonTaxable, taxable: L.taxable, validatedTaxable: validatedTaxable, incomeTax: L.incomeTax, localTax: L.localTax, mealExcess: mealExcess, carExcess: carExcess, nonTaxOver: nonTaxOver },
          ret: { present: R.present, persons: R.persons, gross: R.gross, incomeTax: R.incomeTax, localTax: R.localTax },
          retGrossBase: retGrossBase, carInGross: carInGross,
          stmt: { present: S.present, persons: S.persons, gross: S.gross, nonTaxable: S.nonTaxable, taxable: S.taxable, incomeTax: S.incomeTax, localTax: S.localTax },
          deltas: deltas, diffs: diffs, status: status
        });

        /* ── 개인별 급여대장 ↔ 지급명세서 대조 ── */
        if (hasLedger && (Lrows.length || Srows.length)) {
          matchPersons(Lrows, Srows).forEach(function (mres) {
            if (mres.type === 'ledgerOnly') {
              var lr = mres.ledger;
              var other = findInStatement(stmt, lr, P);
              if (other) {
                addFinding({
                  code: 'STATEMENT_OTHER_PERIOD', severity: 'mid', group: 'ledger-statement', period: P, kind: K,
                  name: lr.name, empId: lr.empId, title: '지급월 어긋남 — 다른 달 지급명세서에 기록',
                  message: maskName(lr.name || lr.empId || '') + ': ' + P + ' 급여대장·신고서에는 ' + fmt(lr.gross) + '원(소득세 ' + fmt(lr.incomeTax) + '원)이 있으나 ' + P + ' 지급명세서에 없고 ' + other.period + ' 지급명세서에 ' + fmt(other.gross) + '원이 있습니다.',
                  action: '지급월(귀속월)을 확인해 ' + P + ' 지급명세서로 정정 제출하세요(이미 제출한 반대 월분도 함께 정정).',
                  amounts: { gross: lr.gross, incomeTax: lr.incomeTax, otherPeriod: other.period, otherGross: other.gross }
                });
              } else {
                var stmtBasisAmt = stmtTaxableMode ? (lr.gross - allowedNonTax(lr)) : lr.gross;
                var pen = statementPenalty(K, P, stmtBasisAmt, asOf);
                pen.kind = K; pen.period = P; pen.label = statementLabel(K) + ' 미제출'; pen.basis = stmtBasisAmt;
                penaltyItems.push(pen);
                addFinding({
                  code: 'STATEMENT_MISSING', severity: 'high', group: 'ledger-statement', period: P, kind: K,
                  name: lr.name, empId: lr.empId, title: statementLabel(K) + ' 누락',
                  message: maskName(lr.name || lr.empId || '') + ': ' + P + ' 급여대장·원천세 신고서에는 ' + fmt(lr.gross) + '원(소득세 ' + fmt(lr.incomeTax) + '원)이 있으나 ' + P + ' ' + statementLabel(K) + '에 없습니다.',
                  action: pen.status === 'overdue' ? '기한이 지났습니다 — 즉시 추가 제출하세요(' + (pen.daysLate <= (K === 'regular' && +P.slice(0, 4) <= 2026 ? 90 : 30) ? '기한 후 1' + (K === 'regular' && +P.slice(0, 4) <= 2026 ? '/3' : '') + '개월 내 0.125%' : '0.25%') + ' 적용).' : '제출기한 ' + pen.dueDate + ' 전에 포함하세요.',
                  amounts: { gross: lr.gross, incomeTax: lr.incomeTax }, penalty: pen
                });
              }
            } else if (mres.type === 'stmtOnly') {
              var sr = mres.stmt;
              var otherL = findInLedger(payroll, sr, P);
              if (otherL) {
                addFinding({
                  code: 'LEDGER_OTHER_PERIOD', severity: 'mid', group: 'ledger-statement', period: P, kind: K,
                  name: sr.name, empId: sr.empId, title: '다른 달 급여대장에 있는 지급명세서 인원',
                  message: maskName(sr.name || sr.empId || '') + ': ' + P + ' 지급명세서에 ' + fmt(sr.gross) + '원이 있으나 ' + P + ' 급여대장에는 없고 ' + otherL.period + ' 급여대장에 ' + fmt(otherL.gross) + '원이 있습니다.',
                  action: '지급월·귀속월을 확인하세요.',
                  amounts: { gross: sr.gross, otherPeriod: otherL.period }
                });
              } else {
                addFinding({
                  code: 'LEDGER_MISSING', severity: 'mid', group: 'ledger-statement', period: P, kind: K,
                  name: sr.name, empId: sr.empId, title: '급여대장·원천세 신고서에 없는 지급명세서 행',
                  message: maskName(sr.name || sr.empId || '') + ': ' + P + ' ' + statementLabel(K) + '에 ' + fmt(sr.gross) + '원(소득세 ' + fmt(sr.incomeTax) + '원)이 있으나 급여대장에 없습니다. 대장 누락, 이전 기간 이월, 또는 과다 신고 여부를 확인하세요.',
                  action: '급여대장 누락이면 대장·원천세 신고서(A25 등)에 반영하고, 아니면 명세서를 정정하세요.',
                  amounts: { gross: sr.gross, incomeTax: sr.incomeTax }
                });
              }
            } else {
              var a = mres.ledger, b = mres.stmt;
              var aGrossCmp = stmtTaxableMode ? (a.gross - allowedNonTax(a)) : a.gross;
              if (aGrossCmp !== b.gross) {
                addFinding({
                  code: 'PAY_GROSS_DIFF', severity: 'high', group: 'ledger-statement', period: P, kind: K, name: a.name || b.name, empId: a.empId || b.empId,
                  title: stmtTaxableMode ? '과세 급여 불일치 (급여대장 ↔ 지급명세서)' : '지급액 불일치 (급여대장 ↔ 지급명세서)',
                  message: maskName(a.name || a.empId || '') + ': ' + (stmtTaxableMode ? '급여대장 기준 과세 급여 ' : '급여대장 ') + fmt(aGrossCmp) + '원 ↔ 지급명세서 ' + fmt(b.gross) + '원 (차이 ' + fmt(aGrossCmp - b.gross) + '원).',
                  action: stmtTaxableMode ? '비과세 한도 적용(급여대장 과세 급여)과 지급명세서의 급여 등(과세 급여)을 맞추세요.' : '지급 사실·비과세 항목을 확인해 명세서를 정정하세요.',
                  amounts: { ledgerGross: aGrossCmp, stmtGross: b.gross, diff: aGrossCmp - b.gross }
                });
              }
              if (!stmtTaxableMode && a.nonTaxable !== b.nonTaxable) {
                addFinding({
                  code: 'NONTAX_MISMATCH', severity: 'mid', group: 'ledger-statement', period: P, kind: K, name: a.name || b.name, empId: a.empId || b.empId,
                  title: '비과세 처리 불일치 (식대·자가운전 등)',
                  message: maskName(a.name || a.empId || '') + ': 급여대장 비과세 ' + fmt(a.nonTaxable) + '원 ↔ 지급명세서 비과세 ' + fmt(b.nonTaxable) + '원 (차이 ' + fmt(a.nonTaxable - b.nonTaxable) + '원).',
                  action: '비과세 열(식대·자가운전보조금 등)을 같은 기준으로 맞추세요.',
                  amounts: { ledgerNonTaxable: a.nonTaxable, stmtNonTaxable: b.nonTaxable, diff: a.nonTaxable - b.nonTaxable }
                });
              }
              var lTaxableValid = a.gross - allowedNonTax(a);
              if (!stmtTaxableMode && Math.abs(lTaxableValid - b.taxable) > 0) {
                addFinding({
                  code: 'TAXABLE_DIFF', severity: 'mid', group: 'ledger-statement', period: P, kind: K, name: a.name || b.name, empId: a.empId || b.empId,
                  title: '과세표준 불일치 (한도 적용 후)',
                  message: maskName(a.name || a.empId || '') + ': 급여대장 기준 과세표준 ' + fmt(lTaxableValid) + '원 ↔ 지급명세서 과세표준 ' + fmt(b.taxable) + '원 (차이 ' + fmt(lTaxableValid - b.taxable) + '원).',
                  action: '비과세 한도 적용과 과세표준을 다시 계산하세요.',
                  amounts: { ledgerTaxable: lTaxableValid, stmtTaxable: b.taxable, diff: lTaxableValid - b.taxable }
                });
              }
              if (a.incomeTax !== b.incomeTax) {
                var taxDiff = a.incomeTax - b.incomeTax;
                if (Math.abs(taxDiff) <= 10) {
                  addFinding({
                    code: 'ROUNDING_DIFF', severity: 'info', group: 'rounding', period: P, kind: K, name: a.name || b.name, empId: a.empId || b.empId,
                    title: '소득세 원단위 절사·반올림 차이 (' + fmt(Math.abs(taxDiff)) + '원)',
                    message: maskName(a.name || a.empId || '') + ': 급여대장 소득세 ' + fmt(a.incomeTax) + '원 ↔ 지급명세서 ' + fmt(b.incomeTax) + '원 — 10원 이내 차이는 절사·반올림에서 생길 수 있습니다.',
                    action: '합계에 영향이 없으면 그대로 두어도 됩니다.', amounts: { ledger: a.incomeTax, stmt: b.incomeTax, diff: taxDiff }
                  });
                } else {
                  addFinding({
                    code: 'PAY_TAX_DIFF', severity: 'high', group: 'ledger-statement', period: P, kind: K, name: a.name || b.name, empId: a.empId || b.empId,
                    title: '소득세 불일치 (급여대장 ↔ 지급명세서)',
                    message: maskName(a.name || a.empId || '') + ': 급여대장 소득세 ' + fmt(a.incomeTax) + '원 ↔ 지급명세서 ' + fmt(b.incomeTax) + '원 (차이 ' + fmt(taxDiff) + '원).',
                    action: '원천징수 세액을 확인하고 명세서를 정정하세요.',
                    amounts: { ledger: a.incomeTax, stmt: b.incomeTax, diff: taxDiff }
                  });
                }
              }
              var locDiff = a.localTax - b.localTax;
              if (Math.abs(locDiff) > 0) {
                if (Math.abs(locDiff) <= 10) {
                  addFinding({
                    code: 'ROUNDING_DIFF', severity: 'info', group: 'rounding', period: P, kind: K, name: a.name || b.name, empId: a.empId || b.empId,
                    title: '지방소득세 원단위 절사 차이 (' + fmt(Math.abs(locDiff)) + '원)',
                    message: maskName(a.name || a.empId || '') + ': 급여대장 지방소득세 ' + fmt(a.localTax) + '원 ↔ 지급명세서 ' + fmt(b.localTax) + '원 — 10원 미만 절사 차이입니다.',
                    action: '허용 범위(±10원)입니다.', amounts: { ledger: a.localTax, stmt: b.localTax, diff: locDiff }
                  });
                } else {
                  addFinding({
                    code: 'PAY_LOCAL_DIFF', severity: 'mid', group: 'ledger-statement', period: P, kind: K, name: a.name || b.name, empId: a.empId || b.empId,
                    title: '지방소득세 불일치 (급여대장 ↔ 지급명세서)',
                    message: maskName(a.name || a.empId || '') + ': 급여대장 지방소득세 ' + fmt(a.localTax) + '원 ↔ 지급명세서 ' + fmt(b.localTax) + '원 (차이 ' + fmt(locDiff) + '원, 기대 ' + fmt(expectedLocal(a.incomeTax)) + '원).',
                    action: '지방소득세는 소득세의 10%(10원 미만 절사)입니다.',
                    amounts: { ledger: a.localTax, stmt: b.localTax, diff: locDiff }
                  });
                }
              }
            }
          });
          // 신고서 인원·금액 < 대장 → 원천세 누락(과소) 가산세 위험
          if (R.present) {
            var retTaxShort = L.incomeTax - R.incomeTax;
            var retGrossShort = retGrossOk ? 0 : (retGrossBase - R.gross);
            var retPersonsShort = L.persons - R.persons;
            if (retGrossShort !== 0 || retPersonsShort !== 0) {
              var suspects = findSuspects(Lrows, Srows, R, K, retGrossShort, retTaxShort, retPersonsShort);
              addFinding({
                code: 'RETURN_MISSING', severity: 'high', group: 'ledger-return', period: P, kind: K,
                title: '원천세 신고서(' + returnCodeLabel(K) + ') 누락·과소 의심',
                message: KIND_LABEL[K] + ' ' + P + ': 급여대장 ' + L.persons + '명·' + fmt(L.gross) + '원·소득세 ' + fmt(L.incomeTax) + '원 ↔ 원천세 신고서 ' + R.persons + '명·' + fmt(R.gross) + '원·소득세 ' + fmt(R.incomeTax) + '원' +
                  (retGrossShort !== 0 ? ' (차이 지급액 ' + fmt(retGrossShort) + '원' + (retTaxShort !== 0 ? '·소득세 ' + fmt(retTaxShort) + '원' : '') + ')' : '') + '.' +
                  (carInGross > 0 && retGrossShort !== 0 ? ' (신고서 총지급액 기준 = 급여대장 ' + fmt(L.gross) + '원 − 자가운전보조금 ' + fmt(carInGross) + '원 = ' + fmt(retGrossBase) + '원)' : '') +
                  (suspects.length ? ' 해당 금액과 일치하는 인원: ' + suspects.map(maskName).join(', ') + '.' : ''),
                action: '누락 인원·금액을 확인해 원천세를 수정신고·납부하세요' + (retTaxShort > 0 ? ' — 원천징수 등 납부지연가산세(미납세액의 3% + 1일 0.022% × 지연일수, 합계 10% 한도 — 국세기본법 §47의5) 위험.' : '.'),
                amounts: { persons: retPersonsShort, gross: retGrossShort, incomeTax: retTaxShort }, suspects: suspects,
                penalty: (retTaxShort > 0 ? (function () { var rp = returnPenalty(retTaxShort, P, cycle, asOf); if (rp) { rp.kind = K; rp.period = P; rp.label = '원천세 신고·납부 누락(' + KIND_LABEL[K] + ')'; rp.basis = retTaxShort; penaltyItems.push(rp); } return rp; })() : undefined)
              });
            } else if (retTaxShort !== 0) {
              addFinding({
                code: 'RETURN_MISSING', severity: 'high', group: 'ledger-return', period: P, kind: K,
                title: '원천세 신고서(' + returnCodeLabel(K) + ') 세액 불일치',
                message: KIND_LABEL[K] + ' ' + P + ': 급여대장 소득세 ' + fmt(L.incomeTax) + '원 ↔ 원천세 신고서 ' + fmt(R.incomeTax) + '원 (차이 ' + fmt(retTaxShort) + '원).',
                action: '세액을 확인해 수정신고·납부하세요.',
                amounts: { incomeTax: retTaxShort },
                penalty: (retTaxShort > 0 ? (function () { var rp2 = returnPenalty(retTaxShort, P, cycle, asOf); if (rp2) { rp2.kind = K; rp2.period = P; rp2.label = '원천세 신고·납부 누락(' + KIND_LABEL[K] + ')'; rp2.basis = retTaxShort; penaltyItems.push(rp2); } return rp2; })() : undefined)
              });
            }
          }
          // 신고서 > 대장 (과다 신고)도 별도 표기
          if (R.present && !retGrossOk && (retGrossBase - R.gross) < 0) {
            addFinding({
              code: 'RETURN_EXCESS', severity: 'mid', group: 'ledger-return', period: P, kind: K,
              title: '원천세 신고서가 급여대장보다 큰 금액 신고',
              message: KIND_LABEL[K] + ' ' + P + ': 신고서 ' + fmt(R.gross) + '원 ↔ 급여대장 ' + fmt(L.gross) + '원 (신고서가 ' + fmt(R.gross - L.gross) + '원 많음).',
              action: '다른 기간 지급분 포함 여부·과다 신고 여부를 확인하세요.'
            });
          }
        }

        /* ── 비과세 한도·과세표준 과소 점검 (대장 기준) ── */
        Lrows.forEach(function (r) {
          var nm = maskName(r.name || r.empId || '무명');
          if (r.hasBreakdown) {
            if ((r.meal || 0) > RULES.mealCap) {
              var mealEx = r.meal - RULES.mealCap;
              addFinding({
                code: 'MEAL_CAP', severity: 'mid', group: 'nontax', period: P, kind: K, name: r.name, empId: r.empId,
                title: '식대 비과세 한도(월 20만 원) 초과',
                message: nm + ': 식대 ' + fmt(r.meal) + '원 제시 — 비과세 한도 ' + fmt(RULES.mealCap) + '원, 초과 ' + fmt(mealEx) + '원은 과세 대상입니다.',
                action: '초과분을 과세 급여·과세표준에 반영하고 소득세를 다시 계산하세요.',
                amounts: { meal: r.meal, cap: RULES.mealCap, excess: mealEx }
              });
            }
            if ((r.car || 0) > RULES.carCap) {
              var carEx = r.car - RULES.carCap;
              addFinding({
                code: 'CAR_CAP', severity: 'mid', group: 'nontax', period: P, kind: K, name: r.name, empId: r.empId,
                title: '자가운전보조금 비과세 한도(월 20만 원) 초과',
                message: nm + ': 자가운전보조금 ' + fmt(r.car) + '원 제시 — 비과세 한도 ' + fmt(RULES.carCap) + '원, 초과 ' + fmt(carEx) + '원은 과세 대상입니다.',
                action: '초과분을 과세 급여로 전환하세요(법정 요건: 본인 소유·임차 차량, 직접 운전, 업무 사용, 시내출장 실비 대신).',
                amounts: { car: r.car, cap: RULES.carCap, excess: carEx }
              });
            }
          } else if (r.nonTaxable > RULES.nonTaxCapIfLump) {
            addFinding({
              code: 'NONTAX_OVERALL', severity: 'mid', group: 'nontax', period: P, kind: K, name: r.name, empId: r.empId,
              title: '비과세 합계가 월 40만 원(식대+자가운전)을 초과',
              message: nm + ': 비과세 합계 ' + fmt(r.nonTaxable) + '원 — 식대 20만·자가운전 20만 기준을 넘습니다. 항목별(식대·자가운전보조금) 열을 추가하면 정확히 검증합니다.',
              action: '비과세 항목별 금액과 한도를 확인하세요.',
              amounts: { nonTaxable: r.nonTaxable }
            });
          }
          var shortfall = (r.gross - allowedNonTax(r)) - r.taxable;
          if (shortfall > 0) {
            addFinding({
              code: 'TAXABLE_SHORTFALL', severity: 'mid', group: 'nontax', period: P, kind: K, name: r.name, empId: r.empId,
              title: '과세표준 과소 계상 (비과세 한도 미반영)',
              message: nm + ': 급여대장 과세표준 ' + fmt(r.taxable) + '원 ↔ 한도 적용 후 ' + fmt(r.gross - allowedNonTax(r)) + '원 (과소 ' + fmt(shortfall) + '원).',
              action: '과세표준을 ' + fmt(shortfall) + '원 늘리고 소득세·지방소득세를 재계산하세요.',
              amounts: { declared: r.taxable, validated: r.gross - allowedNonTax(r), shortfall: shortfall }
            });
          }
        });

        /* ── 세율·계산식 점검 (대장 행 기준; 명세서만 있는 인원은 명세서 기준) ── */
        var checkedKeys = {};
        Lrows.forEach(function (r) { checkedKeys[personKey(r)] = true; rateCheck(r, 'ledger'); });
        Srows.forEach(function (r) { if (!checkedKeys[personKey(r)]) rateCheck(r, 'statement'); });

        function rateCheck(r, src) {
          if (!r || !(r.gross > 0)) return;
          var nm = maskName(r.name || r.empId || '무명');
          var localExp = expectedLocal(r.incomeTax);
          if (K === 'business') {
            var exp = expectedBusinessTax(r.gross);
            if (Math.abs(r.incomeTax - exp) > 1) {
              var dailyLike = Math.abs(r.incomeTax - Math.round(r.gross * RULES.dailyRate * (1 - RULES.dailyCredit))) <= 1;
              addFinding({
                code: dailyLike ? 'RATE_DAILY_ON_BUSINESS' : 'RATE_BUSINESS_MISMATCH', severity: 'mid', group: 'rate', period: P, kind: K, name: r.name, empId: r.empId,
                title: dailyLike ? '사업소득(3.3%)에 일용(2.7%) 세율 혼용 의심' : '사업소득 원천징수세율(3%)과 차이',
                message: nm + ': 사업소득 ' + fmt(r.gross) + '원 — 기대 소득세 3% = ' + fmt(exp) + '원, 기록 ' + fmt(r.incomeTax) + '원 (차이 ' + fmt(r.incomeTax - exp) + '원)' + (dailyLike ? '. 일용근로(2.7%) 계산을 사업소득 줄에 넣은 것으로 보입니다.' : '.'),
                action: '사업소득(3.3%) 코드(A25)와 세액으로 정정하세요. 일용이면 A03으로 옮기세요.',
                amounts: { gross: r.gross, expected: exp, actual: r.incomeTax, diff: r.incomeTax - exp }, src: src
              });
            }
          } else if (K === 'daily') {
            var expD = dailyTaxExpected(r.gross, r.workDays);
            if (expD != null) {
              if (Math.abs(r.incomeTax - expD) > 10) {
                var busLike = Math.abs(r.incomeTax - expectBusinessApprox(r.gross)) <= 1;
                addFinding({
                  code: busLike ? 'RATE_BUSINESS_ON_DAILY' : 'DAILY_TAX_FORMULA', severity: 'mid', group: 'rate', period: P, kind: K, name: r.name, empId: r.empId,
                  title: busLike ? '일용근로에 사업소득(3%) 세율 혼용 의심' : '일용근로소득세 계산식과 차이',
                  message: nm + ': 일용 ' + fmt(r.gross) + '원(' + r.workDays + '일) — 계산식 기대 소득세 ' + fmt(expD) + '원, 기록 ' + fmt(r.incomeTax) + '원 (차이 ' + fmt(r.incomeTax - expD) + '원).',
                  action: '일용근로소득세 = (일급−15만 원)×6%×45%, 1천 원 미만은 소액부징수입니다.',
                  amounts: { gross: r.gross, days: r.workDays, expected: expD, actual: r.incomeTax, diff: r.incomeTax - expD }, src: src
                });
              }
            } else if (r.incomeTax > 0 && Math.abs(r.incomeTax - Math.floor(r.gross * RULES.businessRate)) <= 1) {
              addFinding({
                code: 'RATE_BUSINESS_ON_DAILY', severity: 'mid', group: 'rate', period: P, kind: K, name: r.name, empId: r.empId,
                title: '일용근로에 사업소득(3%) 세율 혼용 의심',
                message: nm + ': 일용 ' + fmt(r.gross) + '원 — 기록 소득세 ' + fmt(r.incomeTax) + '원은 지급액의 3%로 사업소득 세율과 같습니다(근무일수를 넣으면 정확히 검증).',
                action: '일용근로소득세 계산식으로 다시 계산하세요.', amounts: { gross: r.gross, actual: r.incomeTax }, src: src
              });
            }
          } else if (K === 'other') {
            var expO = expectedOtherTax(r.gross);
            if (Math.abs(r.incomeTax - expO) > 1) {
              var busO = Math.abs(r.incomeTax - expectBusinessApprox(r.gross)) <= 1;
              addFinding({
                code: busO ? 'RATE_BUSINESS_ON_OTHER' : 'RATE_OTHER_MISMATCH', severity: 'mid', group: 'rate', period: P, kind: K, name: r.name, empId: r.empId,
                title: busO ? '기타소득(인적용역)에 사업소득(3%) 세율 혼용 의심' : '기타소득(인적용역) 8% 세율과 차이',
                message: nm + ': 기타소득 ' + fmt(r.gross) + '원 — 기대 소득세 8%(필요경비 60% 공제 후 20%) = ' + fmt(expO) + '원, 기록 ' + fmt(r.incomeTax) + '원 (차이 ' + fmt(r.incomeTax - expO) + '원).',
                action: '기타소득(인적용역, A59) 8.8%(소득세 8%+지방 0.8%)로 정정하세요. 12.5만 원 이하면 과세최저한으로 0원입니다.',
                amounts: { gross: r.gross, expected: expO, actual: r.incomeTax, diff: r.incomeTax - expO }, src: src
              });
            }
          }
          if (r.localTax != null && r.localTax !== 0 && r.incomeTax !== 0 && Math.abs(r.localTax - localExp) > 10) {
            addFinding({
              code: 'LOCAL_RATE_DIFF', severity: 'mid', group: 'rate', period: P, kind: K, name: r.name, empId: r.empId,
              title: '지방소득세가 소득세의 10%(10원 절사)와 다름',
              message: nm + ': 소득세 ' + fmt(r.incomeTax) + '원 → 기대 지방소득세 ' + fmt(localExp) + '원, 기록 ' + fmt(r.localTax) + '원 (차이 ' + fmt(r.localTax - localExp) + '원).',
              action: '지방소득세 = 소득세 × 10%, 10원 미만 절사입니다.', amounts: { incomeTax: r.incomeTax, expected: localExp, actual: r.localTax }, src: src
            });
          }
        }

        /* ── 중도퇴사 정산(A02) ── */
        if (K === 'regular' && Lrows.length) {
          var termList = {}, termCount = 0;
          Lrows.forEach(function (r) {
            var termInPeriod = (r.leaveDate && r.leaveDate.slice(0, 7) === P) || r.leaveFlag;
            if (termInPeriod) { var k = personKey(r); if (!termList[k]) { termList[k] = r; termCount++; } }
          });
          var a02 = retAgg.present ? (retAgg.codeMap.A02 || null) : null;
          if (termCount > 0 && retAgg.present) {
            var names = Object.keys(termList).map(function (k) { return maskName(termList[k].name || termList[k].empId || ''); });
            if (!a02 || a02.persons === 0) {
              addFinding({
                code: 'TERMINATION_OMITTED', severity: 'mid', group: 'termination', period: P, kind: K,
                title: '중도퇴사 정산(A02) 누락 의심',
                message: '급여대장에 ' + P + ' 중도퇴사자 ' + termCount + '명(' + names.join(', ') + ')이 있으나 원천세 신고서에 중도퇴사(A02) 행이 없습니다.',
                action: '퇴사 시점 연말정산(차감징수·환급) 결과를 A02에 반영하세요. 정산 세액이 0이어도 인원은 적습니다.',
                amounts: { termCount: termCount }
              });
            } else if (a02.persons < termCount) {
              addFinding({
                code: 'TERMINATION_PARTIAL', severity: 'mid', group: 'termination', period: P, kind: K,
                title: '중도퇴사(A02) 인원이 급여대장 퇴사자보다 적음',
                message: '급여대장 중도퇴사자 ' + termCount + '명(' + names.join(', ') + ') ↔ 신고서 A02 인원 ' + a02.persons + '명.',
                action: '누락된 퇴사자 정산분이 있는지 확인하세요.', amounts: { termCount: termCount, a02Persons: a02.persons }
              });
            }
          } else if (termCount === 0 && a02 && a02.persons > 0) {
            addFinding({
              code: 'TERMINATION_UNEXPECTED', severity: 'info', group: 'termination', period: P, kind: K,
              title: '신고서 A02 중도퇴사 인원이 있으나 급여대장 퇴사일 열에 없음',
              message: '신고서 A02 인원 ' + a02.persons + '명 — 급여대장에 퇴사일(또는 퇴사 표시)이 없습니다.',
              action: '급여대장에 퇴사일 열을 추가하면 정확히 대조합니다.'
            });
          }
        }
      });

      /* ── 신고서 내부 정합성 → findings ── */
      if (rRowsP) {
        checkReturnInternal(rRowsP).forEach(function (is) {
          addFinding({
            code: 'RETURN_INTERNAL', severity: 'mid', group: 'return-internal', period: P,
            title: '원천징수이행상황신고서 내부 합계 불일치 (' + is.subCode + ')',
            message: P + ' 신고서 ' + is.formula + ' — 기재값 ' + fmt(is.actual) + ', 코드 합계 ' + fmt(is.expected) + ' (차이 ' + fmt(is.diff) + ').',
            action: '신고서 해당 행의 인원·총지급액·세액을 다시 합산해 수정하세요.',
            amounts: { actual: is.actual, expected: is.expected, diff: is.diff }
          });
        });
      }
    });

    /* ── 기간 밖 지급명세서 행 (대조 범위 밖) ── */
    var unmappedStatement = stmt.filter(function (r) { return scope.indexOf(r.period) < 0; }).map(function (r) {
      return { period: r.period, kind: r.kind, name: r.name, empId: r.empId, gross: r.gross, incomeTax: r.incomeTax, rowNo: r.rowNo };
    });
    if (unmappedStatement.length) {
      warnings.push('대조 기간(' + scope.join(', ') + ') 밖의 지급명세서 행 ' + unmappedStatement.length + '개는 합계에서 제외했습니다(누락 인원의 다른 달 조회에만 사용).');
    }
    if (!hasReturn) warnings.push('원천징수이행상황신고서를 불러오지 않아 신고서 대조는 건너뛰었습니다.');
    if (retUnscoped && scope.length > 1) warnings.push('신고서에 기간(지급월·귀속월) 열이 없어 월별 대조는 생략하고 합계(전체 기간)로만 비교했습니다. 한 달씩 보려면 대조 기간을 선택하세요.');
    if (!scopeStmtRows.length && hasStatement) warnings.push('선택한 기간의 지급명세서 행이 없습니다.');

    /* ── 합계(전체 기간) ── */
    var totalsPerKind = [];
    KINDS.forEach(function (K) {
      var Lrows = scopeLedgerRows.filter(function (r) { return r.kind === K; });
      var Srows = scopeStmtRows.filter(function (r) { return r.kind === K; });
      var allRet = retRowsForScope();
      var retAggAll = (allRet && allRet.length) ? aggregateReturn(allRet) : { present: false, kindAgg: null, codeMap: {} };
      var L = aggLedger(Lrows, hasLedger), S = aggStmt(Srows, hasStatement), R = retAggAll.present ? retAggAll.kindAgg[K] : zeroAgg(false);
      if (!Lrows.length && !Srows.length && !(retAggAll.present && (R.persons || R.gross || R.incomeTax))) return;
      var validated = 0; Lrows.forEach(function (r) { validated += r.gross - allowedNonTax(r); });
      totalsPerKind.push({
        kind: K, kindLabel: KIND_LABEL[K],
        ledger: { present: L.present, persons: L.persons, gross: L.gross, nonTaxable: L.nonTaxable, taxable: L.taxable, validatedTaxable: validated, incomeTax: L.incomeTax, localTax: L.localTax },
        ret: { present: R.present, persons: R.persons, gross: R.gross, incomeTax: R.incomeTax },
        stmt: { present: S.present, persons: S.persons, gross: S.gross, taxable: S.taxable, incomeTax: S.incomeTax, localTax: S.localTax }
      });
    });
    var allSum = { ledger: zeroAgg(false), ret: zeroAgg(false), stmt: zeroAgg(false) };
    totalsPerKind.forEach(function (t) {
      ['ledger', 'ret', 'stmt'].forEach(function (src) {
        var a = allSum[src], b = t[src];
        a.present = a.present || b.present;
        a.persons += b.persons; a.gross += b.gross; a.incomeTax += b.incomeTax; a.localTax += (b.localTax || 0);
        a.nonTaxable += (b.nonTaxable || 0); a.taxable += (b.taxable || 0);
      });
    });
    Object.keys(allSum).forEach(function (k) { if (!totalsPerKind.some(function (t) { return t[k].present; })) allSum[k].present = false; });

    /* ── 제출기한 캘린더 ── */
    var deadlines = buildDeadlines(scope, cycle, asOf, ledgerPeriods, scopeLedgerRows, scopeStmtRows, retRowsForScope() || []);

    /* ── 가산세 집계 ── */
    penaltyItems.forEach(function (p) { p.amount = Math.round(p.amount || 0); p.potential = Math.round(p.potential || 0); });
    var confirmedTotal = 0, potentialTotal = 0, overdueCount = 0, upcomingCount = 0;
    penaltyItems.forEach(function (p) {
      if (p.status === 'overdue') { confirmedTotal += p.amount; overdueCount++; }
      else if (p.status === 'upcoming') { potentialTotal += (p.potential || 0); upcomingCount++; }
    });

    /* ── 정렬·요약 타일 ── */
    var sevOrder = { high: 0, mid: 1, info: 2 };
    findings.sort(function (a, b) { return (sevOrder[a.severity] - sevOrder[b.severity]) || (a.period < b.period ? -1 : a.period > b.period ? 1 : 0) || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0); });
    findings.forEach(function (f, i) { f.id = 'F' + pad2(i + 1); });
    var counts = { high: 0, mid: 0, info: 0 };
    findings.forEach(function (f) { counts[f.severity]++; });
    return {
      meta: {
        asOf: asOf, cycle: cycle, scope: scope, ledgerPeriods: ledgerPeriods, stmtPeriods: stmtPeriodsAll,
        hasLedger: hasLedger, hasReturn: hasReturn, hasStatement: hasStatement, retUnscoped: retUnscoped,
        stmtBasis: stmtTaxableMode ? 'taxable' : 'gross', engineVersion: ENGINE_VERSION, unmappedStatement: unmappedStatement
      },
      summary: summary,
      totals: { perKind: totalsPerKind, all: allSum },
      findings: findings,
      counts: counts,
      returnInternal: returnInternal,
      deadlines: deadlines,
      penalties: { items: penaltyItems, confirmedTotal: confirmedTotal, potentialTotal: potentialTotal, overdueCount: overdueCount, upcomingCount: upcomingCount },
      tiles: {
        ledgerPersons: allSum.ledger.persons, ledgerGross: allSum.ledger.gross, ledgerIncomeTax: allSum.ledger.incomeTax,
        retGross: allSum.ret.gross, retIncomeTax: allSum.ret.incomeTax,
        stmtGross: allSum.stmt.gross, stmtIncomeTax: allSum.stmt.incomeTax,
        findings: findings.length, high: counts.high, mid: counts.mid, info: counts.info,
        confirmedPenalty: confirmedTotal, potentialPenalty: potentialTotal,
        mismatchKinds: summary.filter(function (s) { return s.status === 'mismatch'; }).length
      },
      warnings: warnings
    };
  }

  function sortedUnique(arr) {
    var seen = {}, out = [];
    arr.forEach(function (x) { if (x && !seen[x]) { seen[x] = 1; out.push(x); } });
    return out.sort();
  }
  function assign(target, src) { Object.keys(src || {}).forEach(function (k) { target[k] = src[k]; }); return target; }
  function fmt(n) { return (Math.round(Number(n) || 0)).toLocaleString('en-US'); }
  function expectBusinessApprox(gross) { return Math.floor(gross * RULES.businessRate); }

  function statementLabel(K) {
    return K === 'regular' ? '간이지급명세서(근로소득)' : K === 'daily' ? '일용근로소득 지급명세서' : K === 'business' ? '간이지급명세서(사업소득)' : '간이지급명세서(기타소득)';
  }
  function returnCodeLabel(K) {
    return K === 'regular' ? 'A01·A02' : K === 'daily' ? 'A03' : K === 'business' ? 'A25' : 'A59·A42';
  }

  function summaryMessage(kindLabel, P, diffs, L, R, S, validatedTaxable, hasLedger) {
    var parts = [];
    if (hasLedger !== false) parts.push(kindLabel + ' ' + P + ' — 급여대장 ' + L.persons + '명/' + fmt(L.gross) + '원/소득세 ' + fmt(L.incomeTax) + '원');
    else parts.push(kindLabel + ' ' + P);
    if (R.present) parts.push('원천세 신고서 ' + R.persons + '명/' + fmt(R.gross) + '원/소득세 ' + fmt(R.incomeTax) + '원');
    if (S.present) parts.push('지급명세서 ' + S.persons + '명/' + fmt(S.gross) + '원/소득세 ' + fmt(S.incomeTax) + '원');
    var ds = [];
    diffs.forEach(function (d) {
      var seg = d.metric + ' ';
      var pp = [];
      if (d.dLR != null) pp.push('대장−신고 ' + fmt(d.dLR));
      if (d.dLS != null) pp.push('대장−명세 ' + fmt(d.dLS));
      if (d.dRS != null) pp.push('신고−명세 ' + fmt(d.dRS));
      ds.push(seg + pp.join(', '));
    });
    return parts.join(' / ') + '. 차이: ' + ds.join(' · ') + '.';
  }

  /* ────────────────────────── 개인 매칭 ────────────────────────── */
  function matchPersons(ledgerRows, stmtRows) {
    var lMap = {}, sMap = {}, out = [];
    ledgerRows.forEach(function (r) { var k = personKey(r); if (!lMap[k]) lMap[k] = []; lMap[k].push(r); });
    stmtRows.forEach(function (r) { var k = personKey(r); if (!sMap[k]) sMap[k] = []; sMap[k].push(r); });
    var usedS = {};
    Object.keys(lMap).forEach(function (k) {
      if (sMap[k]) {
        var a = lMap[k][0], b = sMap[k][0];
        out.push({ type: 'pair', ledger: a, stmt: b, by: 'id' });
        usedS[k] = true;
      }
    });
    var lRest = [], sRest = [];
    Object.keys(lMap).forEach(function (k) { if (!usedS[k]) lRest.push(lMap[k][0]); });
    Object.keys(sMap).forEach(function (k) { if (!usedS[k]) sRest.push(sMap[k][0]); });
    // 사번이 한쪽에만 있는 경우 이름으로 보조 매칭 (유일할 때만)
    var sByName = {};
    sRest.forEach(function (r) { var n = nameKeyOf(r); if (n) { if (!sByName[n]) sByName[n] = []; sByName[n].push(r); } });
    var lByName = {};
    lRest.forEach(function (r) { var n = nameKeyOf(r); if (n) { if (!lByName[n]) lByName[n] = []; lByName[n].push(r); } });
    var lMatched = {};
    lRest.forEach(function (a) {
      var n = nameKeyOf(a);
      if (n && lByName[n].length === 1 && sByName[n] && sByName[n].length === 1) {
        var b = sByName[n][0];
        if (!b.__used) { b.__used = true; lMatched[personKey(a)] = true; out.push({ type: 'pair', ledger: a, stmt: b, by: 'name' }); }
      }
    });
    lRest.forEach(function (a) { if (!lMatched[personKey(a)]) out.push({ type: 'ledgerOnly', ledger: a }); });
    sRest.forEach(function (b) { if (!b.__used) out.push({ type: 'stmtOnly', stmt: b }); });
    return out;
  }
  function findInStatement(stmtAll, lr, excludePeriod) {
    var id = lr.empId ? normId(lr.empId) : '';
    var nm = normName(lr.name);
    for (var i = 0; i < stmtAll.length; i++) {
      var s = stmtAll[i];
      if (s.period === excludePeriod) continue;
      if (id && normId(s.empId) === id) return s;
    }
    if (nm) {
      for (var j = 0; j < stmtAll.length; j++) {
        var s2 = stmtAll[j];
        if (s2.period === excludePeriod) continue;
        if (normName(s2.name) === nm) return s2;
      }
    }
    return null;
  }
  function findInLedger(payrollAll, sr, excludePeriod) {
    var id = sr.empId ? normId(sr.empId) : '';
    var nm = normName(sr.name);
    for (var i = 0; i < payrollAll.length; i++) {
      var p = payrollAll[i];
      if (p.period === excludePeriod) continue;
      if (id && normId(p.empId) === id) return p;
    }
    if (nm) {
      for (var j = 0; j < payrollAll.length; j++) {
        var p2 = payrollAll[j];
        if (p2.period === excludePeriod) continue;
        if (normName(p2.name) === nm) return p2;
      }
    }
    return null;
  }
  /** 신고서 누락 금액과 일치하는 급여대장 인원 추정 (지급액·소득세·인원이 맞을 때) */
  function findSuspects(Lrows, Srows, R, K, grossShort, taxShort, personsShort) {
    if (!(personsShort > 0) || !(grossShort > 0)) return [];
    if (personsShort > 20) return [];
    // 명세서에도 있는 인원 우선
    var sSet = {};
    Srows.forEach(function (r) { sSet[personKey(r)] = true; });
    var cands = Lrows.slice().sort(function (a, b) { return (sSet[personKey(b)] ? 1 : 0) - (sSet[personKey(a)] ? 1 : 0) || b.gross - a.gross; });
    var chosen = [], g = 0, t = 0;
    for (var i = 0; i < cands.length && chosen.length < personsShort; i++) {
      var r = cands[i];
      var key = personKey(r);
      if (chosen.some(function (c) { return personKey(c) === key; })) continue;
      if (r.gross <= grossShort - g && (taxShort === 0 || Math.abs(r.incomeTax) <= Math.abs(taxShort) + 10)) {
        chosen.push(r); g += r.gross; t += r.incomeTax;
      }
    }
    if (chosen.length === personsShort && g === grossShort) {
      return chosen.map(function (r) { return r.name || r.empId; });
    }
    // 단일 인원 완전 일치(세액 포함) 우선
    for (var j = 0; j < Lrows.length; j++) {
      if (Lrows[j].gross === grossShort && Lrows[j].incomeTax === taxShort) return [Lrows[j].name || Lrows[j].empId];
    }
    return [];
  }

  /* ────────────────────────── 가산세·기한 계산 ────────────────────────── */
  function statementPenalty(kind, period, amount, asOf) {
    var due = getSimpleStatementDue(kind, period);
    var late = daysBetween(asOf, due); // >0 이면 기한 지남
    var year = +String(period).slice(0, 4);
    var window = (kind === 'regular' && year <= 2026) ? 90 : 30;
    if (late <= 0) {
      return { type: statementLabel(kind), status: late === 0 ? 'due' : 'upcoming', dueDate: due, daysLate: 0, rate: 0, amount: 0, potential: Math.round(amount * RULES.penSimple), windowDays: window };
    }
    var rate = late <= window ? RULES.penSimpleLate : RULES.penSimple;
    var amt = Math.round(amount * rate);
    return { type: statementLabel(kind), status: 'overdue', dueDate: due, daysLate: late, rate: rate, amount: amt, potential: amt, windowDays: window };
  }
  function returnPenalty(taxShort, period, cycle, asOf) {
    var due = getReturnDue(period, cycle);
    var late = daysBetween(asOf, due);
    if (late <= 0) return { type: '원천세 지연납부', status: 'upcoming', dueDate: due, daysLate: 0, rate: 0, amount: 0, potential: 0 };
    // 국세기본법 §47의5 ①(원천징수 등 납부지연가산세): 미납세액의 3%(1호) + 미납세액 × 지연일수 × 1일 0.022%(2호, 시행령 §27조의4 ①).
    // 1호와 2호의 합계는 미납세액의 10% 한도(같은 조 ① 괄호). 납부고지 후 지정납부기한까지 미납 시 매 1개월 0.67%(3호, 총 50% 한도)가 더해진다.
    var rate = RULES.latePaymentBase + RULES.latePaymentDaily * late;
    var amt = Math.min(taxShort * rate, taxShort * RULES.latePaymentCap);
    return { type: '원천세 지연납부', status: 'overdue', dueDate: due, daysLate: late, rate: rate, amount: Math.round(amt), potential: Math.round(amt) };
  }

  function buildDeadlines(scope, cycle, asOf, ledgerPeriods, ledgerRows, stmtRows, retRows) {
    var out = [];
    var hasReturnData = retRows && retRows.length > 0;
    function push(item) {
      var diff = daysBetween(asOf, item.dueDate); // >0 늦음
      item.daysLate = diff > 0 ? diff : 0;
      item.dday = -diff; // 양수: 남음
      item.status = diff > 0 ? 'overdue' : diff === 0 ? 'today' : (diff >= -RULES.soonDays ? 'soon' : 'upcoming');
      out.push(item);
    }
    scope.forEach(function (P) {
      var y = +P.slice(0, 4);
      var lP = ledgerRows.filter(function (r) { return r.period === P; });
      var sP = stmtRows.filter(function (r) { return r.period === P; });
      var kindsPresent = {};
      lP.concat(sP).forEach(function (r) { kindsPresent[r.kind] = true; });
      if (hasReturnData) retRows.forEach(function (r) { if (r.period === P) kindsPresent[r.kind] = true; });
      // 원천세 신고·납부 (항상 표시)
      var dueRet = getReturnDue(P, cycle);
      push({
        key: 'withholding', period: P, label: '원천세 신고·납부 (원천징수이행상황신고서 · 지방소득세 포함)',
        dueDate: dueRet, basis: P + ' 지급분', source: '소득세법 §128 · 지방세법 §103의13',
        note: cycle === 'semiannual' ? '반기납부 승인 사업장 기준(1~6월 → 7/10, 7~12월 → 다음 해 1/10)' : '매월 지급분 → 다음 달 10일 (공휴일·주말이면 다음 날)'
      });
      if (kindsPresent.regular) {
        var dueReg = getSimpleStatementDue('regular', P);
        var noteReg = y <= 2026 ? '2026년 지급분은 반기 제출(1~6월 → 7/31, 7~12월 → 다음 해 1/31). 2027-01-01 지급분부터 매월 다음 달 말일.' : '2027년 지급분부터 매월 다음 달 말일. 2027년 한시 특례: 반기 기한(종전 기한)까지 내면 미제출 가산세 면제(반기납부 소규모 사업장은 2028년까지).';
        push({ key: 'simple-regular', period: P, label: '간이지급명세서(근로소득)', dueDate: dueReg, basis: y <= 2026 ? (y + '년 ' + ((+P.slice(5) <= 6) ? '상반기' : '하반기') + ' 지급분') : P + ' 지급분', source: '소득세법 §164의3 ① 1호', note: noteReg });
        push({ key: 'annual-regular', period: P, label: '근로소득 지급명세서 (연간)', dueDate: getAnnualDue('regular', y), basis: y + '년 귀속', source: '소득세법 §164 ①', note: '간이지급명세서를 내도 근로소득은 연간 지급명세서를 따로 제출합니다. 가산세 1%(기한 후 3개월 내 0.5%).' });
      }
      if (kindsPresent.daily) {
        push({ key: 'daily', period: P, label: '일용근로소득 지급명세서', dueDate: getSimpleStatementDue('daily', P), basis: P + ' 지급분', source: '소득세법 §164 ① 단서', note: '지급한 달의 다음 달 말일. 세금이 0원인 일용근로자도 제출 대상입니다.' });
      }
      if (kindsPresent.business) {
        push({ key: 'simple-business', period: P, label: '간이지급명세서(사업소득)', dueDate: getSimpleStatementDue('business', P), basis: P + ' 지급분', source: '소득세법 §164의3 ① 2호', note: '매월 제출 시 연간 사업소득 지급명세서 제출 면제(연말정산 사업소득 제외).' });
        push({ key: 'annual-business', period: P, label: '사업소득 지급명세서 (연간)', dueDate: getAnnualDue('business', y), basis: y + '년 귀속', source: '소득세법 §164 ①', note: '간이지급명세서를 매월 제출한 부분은 제출한 것으로 봅니다(§164 ⑦).' });
      }
      if (kindsPresent.other) {
        push({ key: 'simple-other', period: P, label: '간이지급명세서(기타소득 · 인적용역)', dueDate: getSimpleStatementDue('other', P), basis: P + ' 지급분', source: '소득세법 §164의3 ① 3호', note: '강연료·자문료 등 인적용역 기타소득(§21 ① 19호). 매월 제출 시 연간 지급명세서 면제.' });
        push({ key: 'annual-other', period: P, label: '기타소득 지급명세서 (연간)', dueDate: getAnnualDue('other', y), basis: y + '년 귀속', source: '소득세법 §164 ①', note: '이자·배당·연금·기타소득은 다음 연도 2월 말일(2026년 귀속은 2/28 일요일·3/1 공휴일 → 3/2).' });
      }
    });
    out.sort(function (a, b) { return a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0; });
    return out;
  }

  /* ────────────────────────── 내보내기용 CSV 문자열 ────────────────────────── */
  function csvEscape(v) {
    var s = String(v == null ? '' : v);
    if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }
  function toCSV(headers, rows) {
    var lines = [headers.map(csvEscape).join(',')];
    rows.forEach(function (r) { lines.push(r.map(csvEscape).join(',')); });
    return '\uFEFF' + lines.join('\r\n') + '\r\n';
  }
  function summaryCSV(res) {
    var head = ['지급월', '소득구분', '대장_인원', '대장_총지급액', '대장_과세표준', '대장_소득세', '대장_지방소득세', '신고서_인원', '신고서_총지급액', '신고서_소득세', '명세서_인원', '명세서_총지급액', '명세서_과세표준', '명세서_소득세', '명세서_지방소득세', '차이_인원(대장-신고)', '차이_지급액(대장-신고)', '차이_소득세(대장-신고)', '차이_인원(대장-명세)', '차이_지급액(대장-명세)', '차이_소득세(대장-명세)', '판정'];
    var rows = res.summary.map(function (s) {
      return [s.period, s.kindLabel, s.ledger.persons, s.ledger.gross, s.ledger.validatedTaxable, s.ledger.incomeTax, s.ledger.localTax,
        s.ret.present ? s.ret.persons : '', s.ret.present ? s.ret.gross : '', s.ret.present ? s.ret.incomeTax : '',
        s.stmt.present ? s.stmt.persons : '', s.stmt.present ? s.stmt.gross : '', s.stmt.present ? s.stmt.taxable : '', s.stmt.present ? s.stmt.incomeTax : '', s.stmt.present ? s.stmt.localTax : '',
        s.ret.present ? s.ledger.persons - s.ret.persons : '', s.ret.present ? s.ledger.gross - s.ret.gross : '', s.ret.present ? s.ledger.incomeTax - s.ret.incomeTax : '',
        s.stmt.present ? s.ledger.persons - s.stmt.persons : '', s.stmt.present ? s.ledger.gross - s.stmt.gross : '', s.stmt.present ? s.ledger.incomeTax - s.stmt.incomeTax : '',
        s.status === 'match' ? '일치' : '불일치'];
    });
    return toCSV(head, rows);
  }
  function findingsCSV(res) {
    var head = ['번호', '심각도', '원인코드', '원인', '지급월', '소득구분', '성명', '사번', '차액_지급액', '차액_소득세', '내용', '조치', '가산세_상태', '가산세_금액', '가산세_기한'];
    var rows = res.findings.map(function (f) {
      var p = f.penalty || {};
      return [f.id, f.severity === 'high' ? '높음' : f.severity === 'mid' ? '보통' : '참고', f.code, f.title, f.period || '', f.kind ? KIND_LABEL[f.kind] : '', f.name || '', f.empId || '',
        f.amounts && f.amounts.diff != null ? f.amounts.diff : (f.amounts && f.amounts.gross != null ? f.amounts.gross : ''),
        f.amounts && f.amounts.incomeTax != null ? f.amounts.incomeTax : '', f.message || '', f.action || '',
        p.status === 'overdue' ? '기한 지남' : p.status === 'upcoming' ? '기한 전' : '', p.amount != null && p.amount ? p.amount : (p.potential != null && p.potential ? p.potential : ''), p.dueDate || ''];
    });
    return toCSV(head, rows);
  }
  function penaltiesCSV(res) {
    var head = ['유형', '대상', '지급월', '소득구분', '기준금액', '기한', '상태', '지연일수', '가산세율', '예상가산세'];
    var rows = res.penalties.items.map(function (p) {
      return [p.type || '', p.label || '', p.period || '', p.kind ? KIND_LABEL[p.kind] : '', p.basis != null ? p.basis : '', p.dueDate || '', p.status === 'overdue' ? '기한 지남' : '기한 전', p.daysLate || 0, p.rate ? (p.rate * 100).toFixed(4).replace(/0+$/, '').replace(/\.$/, '') + '%' : '', p.status === 'overdue' ? p.amount : (p.potential || 0)];
    });
    return toCSV(head, rows);
  }
  function maskName(name) {
    var s = String(name || '').trim();
    if (s.length <= 1) return s;
    if (s.length === 2) return s.charAt(0) + '*';
    return s.charAt(0) + '*'.repeat(Math.min(3, s.length - 2)) + s.charAt(s.length - 1);
  }

  /* ────────────────────────── 내보내기 ────────────────────────── */
  return {
    VERSION: ENGINE_VERSION,
    RULES: RULES,
    HOLIDAYS: HOLIDAYS,
    KIND_LABEL: KIND_LABEL,
    KIND_SHORT: KIND_SHORT,
    CODE_LABEL: CODE_LABEL,
    PAYROLL_FIELDS: PAYROLL_FIELDS,
    RETURN_FIELDS: RETURN_FIELDS,
    STATEMENT_FIELDS: STATEMENT_FIELDS,
    parseNumber: parseNumber,
    parsePeriod: parsePeriod,
    parseDateLike: parseDateLike,
    normalizeKind: normalizeKind,
    normName: normName,
    normId: normId,
    autoMapFields: autoMapFields,
    prepareRawRows: prepareRawRows,
    parsePayroll: parsePayroll,
    parseReturn: parseReturn,
    parseStatement: parseStatement,
    analyze: analyze,
    codeFromText: codeFromText,
    codeFromLabel: codeFromLabel,
    codeKind: codeKind,
    dailyTaxExpected: dailyTaxExpected,
    expectedBusinessTax: expectedBusinessTax,
    expectedOtherTax: expectedOtherTax,
    expectedLocal: expectedLocal,
    floor10: floor10,
    rollForward: rollForward,
    getReturnDue: getReturnDue,
    getSimpleStatementDue: getSimpleStatementDue,
    getAnnualDue: getAnnualDue,
    addDaysISO: addDaysISO,
    daysBetween: daysBetween,
    dayOfWeek: dayOfWeek,
    isHoliday: function (iso) { return !!HOLIDAYS[iso]; },
    statementPenalty: statementPenalty,
    returnPenalty: returnPenalty,
    maskName: maskName,
    toCSV: toCSV,
    summaryCSV: summaryCSV,
    findingsCSV: findingsCSV,
    penaltiesCSV: penaltiesCSV
  };
});
