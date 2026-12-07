import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Users, UserCheck, Camera, Mic, Square, Plus, Trash2, RotateCcw, Copy, Download, AlertTriangle, Pin, Lock, Unlock, Eye, EyeOff, ArrowUpDown, LayoutGrid, ClipboardList, Megaphone, GraduationCap, Search, X, Sparkles, Calendar, KeyRound, Upload, CheckCircle2, Info, BookOpen, UserPlus, Award, Volume2, ShieldCheck, SlidersHorizontal, FileSpreadsheet } from 'lucide-react';

/**
 * ============================================================================
 * 상수 및 스토리지 키 정의
 * ============================================================================
 */
const STORAGE_KEY = 'hs_credit_class_portal_v2';
const QUICK_TAGS = ['#발표우수', '#심화질문', '#실험주도', '#모둠협업', '#자료분석'];
const MAX_CLASSES = 10; // 교과 분반 + 창체 등

/**
 * ============================================================================
 * 유틸리티: 클라이언트 사이드 이미지 자동 압축 (최대 폭 1000px, JPEG 75%)
 * ============================================================================
 */
function compressImageSourceToJpeg(imgElement, maxWidth = 1000, quality = 0.75) {
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, maxWidth / (imgElement.width || maxWidth));
  canvas.width = Math.max(1, Math.round((imgElement.width || maxWidth) * scale));
  canvas.height = Math.max(1, Math.round((imgElement.height || 660) * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(imgElement, 0, 0, canvas.width, canvas.height);
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  const base64Length = dataUrl.split(',')[1]?.length || 0;
  const sizeKb = Math.max(1, Math.round(base64Length * 3 / 4 / 1024));
  return {
    dataUrl,
    sizeKb,
    width: canvas.width,
    height: canvas.height
  };
}

/**
 * ============================================================================
 * 날짜 헬퍼 (한국 시간 기준 고정 · UTC 변환으로 전날이 찍히던 문제 방지)
 * ============================================================================
 */
const pad2 = n => String(n).padStart(2, '0');

// 한국 시간 기준 'YYYY-MM-DD'
function formatKstDate(date = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Seoul',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(date);
  } catch {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  }
}

// 한국 시간 기준 오늘 'MM/DD' (차시 이름용)
function todayMonthDayKst() {
  const [, m, d] = formatKstDate().split('-');
  return `${m}/${d}`;
}

// 'YYYY-MM-DD' 문자열을 로컬 자정 Date로 해석
function parseLocalDate(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr || '');
  if (!m) return new Date(dateStr);
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

// 차시 이름 = 날짜만 'MM/DD' (하루 한 차시). 예전 'MM/DD (n교시)' 형식인지 판별
const isDateSession = label => /^\d{2}\/\d{2}$/.test(label || '');

// 예전 교시형 차시와 그 출결 기록을 지움 (바뀐 것이 없으면 cls 그대로)
function dropLegacySessions(cls) {
  const sessions = cls.sessions || [];
  const legacy = sessions.filter(s => !isDateSession(s));
  if (!legacy.length) return cls;
  const drop = new Set(legacy);
  const attendance = {};
  Object.entries(cls.attendance || {}).forEach(([stId, map]) => {
    const next = {};
    Object.entries(map || {}).forEach(([s, v]) => {
      if (!drop.has(s)) next[s] = v;
    });
    attendance[stId] = next;
  });
  const kept = sessions.filter(s => !drop.has(s));
  return {
    ...cls,
    sessions: kept,
    currentSession: kept.includes(cls.currentSession) ? cls.currentSession : kept[kept.length - 1] || '',
    attendance
  };
}

// 차시 이름 'MM/DD' 정렬 키 (학년도 기준: 1·2월은 12월 뒤로)
function sessionSortKey(label) {
  const m = /^(\d{1,2})\/(\d{1,2})(?:\s*\(\s*(\d+)?)?/.exec(label || '');
  if (!m) return null;
  let month = Number(m[1]);
  if (month < 3) month += 12;
  return month * 10000 + Number(m[2]) * 100 + Number(m[3] || 0);
}
function sortSessions(list) {
  return list.map((s, i) => ({
    s,
    i,
    k: sessionSortKey(s)
  })).sort((a, b) => (a.k ?? Infinity) - (b.k ?? Infinity) || a.i - b.i).map(x => x.s);
}

/**
 * ============================================================================
 * 보안 헬퍼: 비밀번호·PIN은 평문 대신 SHA-256 해시로만 저장
 * ============================================================================
 */
async function sha256Hex(text) {
  if (!globalThis.crypto || !globalThis.crypto.subtle) {
    throw new Error('이 브라우저에서는 암호화 기능을 쓸 수 없습니다. https 주소로 열어 주세요.');
  }
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}
function randomSalt() {
  const arr = new Uint8Array(16);
  crypto.getRandomValues(arr);
  return Array.from(arr).map(b => b.toString(16).padStart(2, '0')).join('');
}
const hashTeacherPassword = (password, salt) => sha256Hex(`teacher|${salt}|${password}`);
const hashStudentPin = (studentKey, pin) => sha256Hex(`pin|${studentKey}|${pin}`);
async function verifyTeacherPassword(data, password) {
  if (!data.teacherPasswordHash || !data.teacherSalt) return false;
  return (await hashTeacherPassword(password, data.teacherSalt)) === data.teacherPasswordHash;
}

/**
 * ============================================================================
 * 미디어 저장소: 사진·음성은 localStorage(5MB 한도) 대신 IndexedDB에 저장
 * ============================================================================
 */
const MEDIA_DB_NAME = 'hs_credit_media_v1';
const MEDIA_STORE = 'media';
const mediaUrlCache = new Map();
let mediaDbPromise = null;
function openMediaDb() {
  if (mediaDbPromise) return mediaDbPromise;
  mediaDbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB 미지원 환경'));
      return;
    }
    const req = indexedDB.open(MEDIA_DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(MEDIA_STORE)) {
        req.result.createObjectStore(MEDIA_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  mediaDbPromise.catch(() => {
    mediaDbPromise = null;
  });
  return mediaDbPromise;
}
async function mediaTx(mode, fn) {
  const db = await openMediaDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(MEDIA_STORE, mode);
    const store = tx.objectStore(MEDIA_STORE);
    const req = fn(store);
    tx.oncomplete = () => resolve(req ? req.result : undefined);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}
async function mediaPut(key, dataUrl) {
  await mediaTx('readwrite', store => store.put(dataUrl, key));
  mediaUrlCache.set(key, dataUrl);
}
async function mediaGet(key) {
  if (mediaUrlCache.has(key)) return mediaUrlCache.get(key);
  const value = await mediaTx('readonly', store => store.get(key));
  if (value) mediaUrlCache.set(key, value);
  return value || null;
}
async function mediaDelete(key) {
  mediaUrlCache.delete(key);
  await mediaTx('readwrite', store => store.delete(key));
}
async function mediaClearAll() {
  mediaUrlCache.clear();
  await mediaTx('readwrite', store => store.clear());
}

// 기록의 첨부 목록 (새 형식 media 배열 + 예전 형식 mediaUrl 단일 첨부 호환)
function getRecordMedia(rec) {
  if (Array.isArray(rec.media)) return rec.media;
  if (rec.mediaUrl) {
    return [{
      kind: rec.type === 'audio' ? 'audio' : 'photo',
      inlineUrl: rec.mediaUrl,
      title: rec.mediaTitle,
      sizeKb: rec.mediaSizeKb,
      durationSec: rec.durationSec
    }];
  }
  return [];
}
function useMediaUrl(item) {
  const key = item?.key;
  const inlineUrl = item?.inlineUrl || item?.dataUrl;
  const [url, setUrl] = useState(() => inlineUrl || key && mediaUrlCache.get(key) || null);
  useEffect(() => {
    if (inlineUrl) {
      setUrl(inlineUrl);
      return undefined;
    }
    if (!key) {
      setUrl(null);
      return undefined;
    }
    let alive = true;
    mediaGetOrFetch(key).then(v => alive && setUrl(v)).catch(() => alive && setUrl(null));
    return () => {
      alive = false;
    };
  }, [key, inlineUrl]);
  return url;
}

/**
 * ============================================================================
 * 클립보드 · CSV 헬퍼
 * ============================================================================
 */
async function copyTextToClipboard(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 아래 대체 방식으로 재시도
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}
function csvCell(value) {
  const s = value === null || value === undefined ? '' : String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * ============================================================================
 * 저장 데이터 이전: 평문 비밀번호·PIN → 해시, 기록 속 사진·음성 → IndexedDB
 * (바뀐 것이 없으면 null 반환)
 * ============================================================================
 */
async function migrateStoredData(src) {
  let changed = false;
  const next = {
    ...src
  };
  if ('teacherPassword' in next) {
    const legacyPw = next.teacherPassword;
    delete next.teacherPassword;
    // 예전 기본값(1234)은 안전하지 않으므로 새로 설정하도록 비워 둠
    if (legacyPw && legacyPw !== '1234' && !next.teacherPasswordHash) {
      const salt = randomSalt();
      next.teacherSalt = salt;
      next.teacherPasswordHash = await hashTeacherPassword(legacyPw, salt);
    }
    changed = true;
  }

  // 출결 차시를 날짜형으로 바꾸면서 예전 교시형 차시는 모두 삭제 (선생님 요청, 한 번만)
  if (next.sessionFormat !== 'date') {
    next.classes = (next.classes || []).map(dropLegacySessions);
    next.sessionFormat = 'date';
    changed = true;
  }
  const nextClasses = [];
  for (const cls of next.classes || []) {
    let clsChanged = false;
    const students = [];
    for (const st of cls.students || []) {
      if ('pin' in st) {
        const {
          pin,
          ...rest
        } = st;
        const pinHash = !pin || pin === '0000' ? null : await hashStudentPin(st.id, pin);
        students.push({
          ...rest,
          pinHash,
          pinChanged: pinHash ? true : !!st.pinChanged
        });
        clsChanged = true;
      } else {
        students.push(st);
      }
    }
    const records = {};
    for (const [stId, recs] of Object.entries(cls.records || {})) {
      const nextRecs = [];
      for (const rec of recs) {
        if (rec.mediaUrl && !Array.isArray(rec.media)) {
          try {
            const key = `m-${cls.id}-${rec.id}`;
            await mediaPut(key, rec.mediaUrl);
            const {
              mediaUrl,
              mediaTitle,
              mediaSizeKb,
              durationSec,
              ...rest
            } = rec;
            nextRecs.push({
              ...rest,
              media: [{
                kind: rec.type === 'audio' ? 'audio' : 'photo',
                key,
                title: mediaTitle || '',
                sizeKb: mediaSizeKb,
                durationSec
              }]
            });
            clsChanged = true;
          } catch (e) {
            console.error('미디어 이전 실패 (기존 방식으로 유지):', e);
            nextRecs.push(rec);
          }
        } else {
          nextRecs.push(rec);
        }
      }
      records[stId] = nextRecs;
    }
    nextClasses.push(clsChanged ? {
      ...cls,
      students,
      records
    } : cls);
    if (clsChanged) changed = true;
  }
  next.classes = nextClasses;
  return changed ? next : null;
}

/**
 * ============================================================================
 * 앱스크립트 서버 연동 (학생 폰 조회 · 보고서 파일 제출)
 * - 서버에는 학생에게 보여 줄 것만 올림: 명렬, 출결 요약, 공개 점수, 공지, 보고서 과제
 * - 세특 메모·사진·음성, 비공개 점수는 이 기기에만 남음
 * ============================================================================
 */
const SERVER_CFG_KEY = 'hs_credit_server_cfg_v1';
const SERVER_SUBS_KEY = 'hs_credit_server_subs_v1';
const SERVER_URL_RE = /^https:\/\/script\.google\.com\/(a\/[^/]+\/)?macros\/s\/[\w-]+\/exec$/;
// 선생님 앱스크립트 '클래스시트 서버' 배포 주소 (교사 열쇠는 각 기기에서 직접 입력)
const DEFAULT_SERVER_URL = 'https://script.google.com/macros/s/AKfycbysQIei5hDjLMmLK7O8AIHadnck6BKzpsWnnC4BYPTFQDekJhsQMR6NuWsZN8QlH3dy/exec';
async function callServer(cfg, action, payload = {}) {
  if (!cfg || !cfg.url || !cfg.key) throw new Error('서버 주소와 교사 열쇠를 먼저 입력해 주세요.');
  let res;
  try {
    // Content-Type을 지정하지 않아야(text/plain) 앱스크립트가 사전 요청 없이 받음
    res = await fetch(cfg.url, {
      method: 'POST',
      body: JSON.stringify({
        ...payload,
        action,
        key: cfg.key
      })
    });
  } catch {
    throw new Error('서버에 연결하지 못했습니다. 인터넷 연결과 서버 주소를 확인해 주세요.');
  }
  let json;
  try {
    json = await res.json();
  } catch {
    throw new Error(`서버 응답을 읽지 못했습니다 (HTTP ${res.status}). 배포 주소(/exec)가 맞는지 확인해 주세요.`);
  }
  if (!json.ok) throw new Error(json.error || '서버 오류가 발생했습니다.');
  return json;
}

/**
 * 교사 데이터 기기 간 동기화 (데스크톱 ↔ 아이패드)
 * - 데이터 전체를 서버(_교사데이터/교사데이터.json)에 버전 번호와 함께 저장
 * - 사진·음성은 키 이름 그대로 서버 폴더에 파일로 올리고, 다른 기기는 볼 때 받아 옴
 */
const STATE_SYNC_KEY = 'hs_credit_state_sync_v1';
const MEDIA_SYNCED_KEY = 'hs_credit_media_synced_v1';
const STATE_SAVE_DELAY_MS = 8000;
function loadSyncMeta() {
  try {
    return {
      baseVersion: 0,
      dirty: false,
      lastSyncedAt: '',
      ...(JSON.parse(localStorage.getItem(STATE_SYNC_KEY)) || {})
    };
  } catch {
    return {
      baseVersion: 0,
      dirty: false,
      lastSyncedAt: ''
    };
  }
}
function deviceLabel() {
  const ua = typeof navigator !== 'undefined' && navigator.userAgent || '';
  if (/iPad/.test(ua) || /Macintosh/.test(ua) && navigator.maxTouchPoints > 1) return '아이패드';
  if (/iPhone/.test(ua)) return '아이폰';
  if (/Android/.test(ua)) return '안드로이드';
  if (/Windows/.test(ua)) return '윈도우 PC';
  if (/Macintosh/.test(ua)) return '맥';
  return '다른 기기';
}
function loadSyncedMediaKeys() {
  try {
    return new Set(JSON.parse(localStorage.getItem(MEDIA_SYNCED_KEY)) || []);
  } catch {
    return new Set();
  }
}
function markMediaSynced(key) {
  const set = loadSyncedMediaKeys();
  if (set.has(key)) return;
  set.add(key);
  try {
    localStorage.setItem(MEDIA_SYNCED_KEY, JSON.stringify([...set]));
  } catch {
    // 무시
  }
}
function collectMediaKeys(data) {
  const keys = [];
  (data.classes || []).forEach(cls => Object.values(cls.records || {}).forEach(recs => (recs || []).forEach(rec => getRecordMedia(rec).forEach(m => m.key && keys.push(m.key)))));
  return keys;
}

// 이 기기에 없는 사진·음성을 서버에서 받아 오는 함수 (서버 연결 시 App이 채움)
let remoteMediaLoader = null;
async function mediaGetOrFetch(key) {
  const local = await mediaGet(key).catch(() => null);
  if (local || !remoteMediaLoader) return local;
  return remoteMediaLoader(key).catch(() => null);
}
function reportTasksOf(cls) {
  return cls.assessments.filter(a => a.report && a.report.enabled).map(a => ({
    assessmentId: a.id,
    title: a.title,
    guide: a.report.guide || '',
    start: a.report.start || '',
    due: a.report.due || '',
    maxFiles: Math.max(1, Math.min(3, Number(a.report.maxFiles) || 3))
  }));
}
function buildServerPayload(data) {
  return data.classes.map(cls => {
    const publicAs = cls.assessments.filter(a => a.isPublic);
    return {
      classId: cls.id,
      name: cls.name,
      tasks: reportTasksOf(cls),
      notices: data.notices.filter(n => n.classIds.includes(cls.id)).map(({
        id,
        category,
        title,
        content,
        targetDate,
        isPinned,
        createdAt
      }) => ({
        id,
        category,
        title,
        content,
        targetDate,
        isPinned,
        createdAt
      })),
      students: cls.students.map(st => {
        const stats = getStudentAttendanceStats(cls, st.id);
        return {
          studentKey: st.id,
          studentId: st.studentId,
          name: st.name,
          data: {
            attendance: {
              present: stats.present,
              absent: stats.absent,
              late: stats.late,
              rate: cls.sessions.length ? stats.attendanceRate : 100,
              total: cls.sessions.length,
              needsCare: stats.riskLevel !== 'safe',
              sessions: cls.sessions.map(s => [s, cls.attendance[st.id]?.[s] || 'present'])
            },
            scores: publicAs.map(a => ({
              title: a.title,
              maxScore: a.maxScore,
              score: typeof a.scores[st.id] === 'number' ? a.scores[st.id] : null
            })),
            hiddenCount: cls.assessments.length - publicAs.length
          }
        };
      })
    };
  });
}

/**
 * 좌석 분단 구분: 열을 분단 수로 똑같이 나누고, 나머지 열은 앞쪽 분단부터 1열씩 더 줌
 * (예: 8열 4분단 → 2·2·2·2, 7열 3분단 → 3·2·2). 좌석 키(행-열)는 그대로이고 보이는 모양만 바뀜
 */
function groupStartCols(cols, groups) {
  const g = Math.max(1, Math.min(cols, Number(groups) || 1));
  const base = Math.floor(cols / g);
  const extra = cols % g;
  const starts = [];
  let c = 0;
  for (let i = 0; i < g - 1; i++) {
    c += base + (i < extra ? 1 : 0);
    starts.push(c);
  }
  return starts;
}
const AISLE_WIDTH = '14px';
function seatGridTemplate(cols, aisleStarts) {
  const tracks = [];
  for (let c = 0; c < cols; c++) {
    if (aisleStarts.includes(c)) tracks.push(AISLE_WIDTH);
    tracks.push('minmax(0, 1fr)');
  }
  return tracks.join(' ');
}

// 한 줄의 좌석 칸 사이에 통로(빈 칸)를 끼워 넣음
function withAisles(rowCells, aisleStarts, rowIndex) {
  if (!aisleStarts.length) return rowCells;
  const out = [];
  rowCells.forEach((cell, c) => {
    if (aisleStarts.includes(c)) out.push(/*#__PURE__*/React.createElement("div", {
      key: `aisle-${rowIndex}-${c}`,
      "aria-hidden": "true"
    }));
    out.push(cell);
  });
  return out;
}

// 'YYYY-MM-DDTHH:mm' → 'YYYY-MM-DD HH:mm'
const fmtDateTime = s => s ? String(s).replace('T', ' ') : '';

// 분반에서 학생을 빼고 좌석·출결·점수·세특 기록도 함께 정리
function removeStudentsFromClass(cls, studentKeys) {
  const drop = new Set(studentKeys);
  const seats = {};
  Object.entries(cls.seats).forEach(([k, v]) => {
    if (!drop.has(v)) seats[k] = v;
  });
  const attendance = {
    ...cls.attendance
  };
  const records = {
    ...cls.records
  };
  studentKeys.forEach(k => {
    delete attendance[k];
    delete records[k];
  });
  return {
    ...cls,
    students: cls.students.filter(s => !drop.has(s.id)),
    seats,
    attendance,
    records,
    assessments: cls.assessments.map(a => {
      const scores = {
        ...a.scores
      };
      studentKeys.forEach(k => delete scores[k]);
      return {
        ...a,
        scores
      };
    })
  };
}

// '학번 이름' 줄 단위 명렬 해석 (같은 학번은 마지막 줄 기준)
function parseRosterText(text) {
  const map = new Map();
  String(text || '').split('\n').forEach(line => {
    const parts = line.trim().split(/[\s,\t]+/);
    if (parts.length >= 2 && parts[0]) map.set(parts[0], parts.slice(1).join(''));
  });
  return [...map.entries()].map(([studentId, name]) => ({
    studentId,
    name
  }));
}

// D-Day 계산 헬퍼
function calculateDDay(targetDateStr) {
  if (!targetDateStr) return null;
  const today = parseLocalDate(formatKstDate());
  const target = parseLocalDate(targetDateStr);
  const diffTime = target.getTime() - today.getTime();
  const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24));
  if (diffDays === 0) return {
    label: 'D-Day',
    urgent: true,
    passed: false
  };
  if (diffDays > 0) return {
    label: `D-${diffDays}`,
    urgent: diffDays <= 7,
    passed: false
  };
  return {
    label: `종료 (D+${Math.abs(diffDays)})`,
    urgent: false,
    passed: true
  };
}

/**
 * ============================================================================
 * 처음 데이터: 빈 분반 1개로 시작 (샘플 학생·점수·사진 없음)
 * - 다른 기기에서 쓰던 데이터는 잠금 화면의 [다른 기기 데이터 불러오기]로 받음
 * ============================================================================
 */
function buildInitialData() {
  return {
    teacherPasswordHash: null,
    teacherSalt: null,
    sessionFormat: 'date',
    classes: [{
      id: `class-${Date.now()}`,
      name: '내 분반',
      totalSessions: 51,
      rows: 5,
      cols: 6,
      podiumTop: true,
      students: [],
      seats: {},
      sessions: [],
      currentSession: '',
      attendance: {},
      records: {},
      assessments: []
    }],
    notices: []
  };
}

/**
 * ============================================================================
 * 출결 및 이수율 통계 계산 헬퍼 (교사용 이수 경고 수치 vs 학생용 중립 통계 분리)
 * ============================================================================
 */
function getStudentAttendanceStats(cls, studentId) {
  const stAtt = cls.attendance[studentId] || {};
  let present = 0;
  let absent = 0;
  let late = 0;
  cls.sessions.forEach(sess => {
    const status = stAtt[sess] || 'present';
    if (status === 'present') present++;else if (status === 'absent') absent++;else if (status === 'late') late++;
  });
  const recordedTotal = cls.sessions.length || 1;
  const attendanceRate = Math.round((present + late) / recordedTotal * 1000) / 10;

  // 교사 전용 내부 판정 기준 (총 시수의 1/3 결석 시 미이수)
  const maxAllowedAbsences = Math.floor(cls.totalSessions / 3);
  const remainingAbsences = maxAllowedAbsences - absent;
  let riskLevel = 'safe'; // 'safe' | 'warning' | 'danger'
  if (remainingAbsences <= 3) {
    riskLevel = 'danger';
  } else if (remainingAbsences <= 6) {
    riskLevel = 'warning';
  }
  return {
    present,
    absent,
    late,
    recordedTotal,
    attendanceRate,
    maxAllowedAbsences,
    remainingAbsences,
    riskLevel
  };
}

/**
 * ============================================================================
 * 메인 애플리케이션 컴포넌트
 * ============================================================================
 */
export default function App() {
  // 영속 데이터 상태
  const [data, setData] = useState(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && Array.isArray(parsed.classes) && parsed.classes.length > 0) {
          return {
            ...parsed,
            classes: parsed.classes,
            notices: parsed.notices || []
          };
        }
      }
    } catch (e) {
      console.error('로컬스토리지 로드 오류:', e);
    }
    return buildInitialData();
  });

  // 저장 데이터 이전(평문 비밀번호·PIN 해시화, 사진·음성 IndexedDB 이동)이 끝날 때까지 화면 대기
  const [migrationDone, setMigrationDone] = useState(false);
  const initialDataRef = useRef(data);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const migrated = await migrateStoredData(initialDataRef.current);
        if (!cancelled && migrated) setData(migrated);
      } catch (e) {
        console.error('저장 데이터 이전 오류:', e);
      } finally {
        if (!cancelled) setMigrationDone(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // localStorage 자동 저장 (외부 DB 동기화는 보안 정책 정비 전까지 중단)
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch (e) {
      console.error('로컬스토리지 저장 오류:', e);
      showToast('저장 공간이 부족합니다. 오래된 기록을 정리해 주세요.', 'error');
    }
  }, [data]);

  // ---------------------------------------------------------------------------
  // 앱스크립트 서버 연동 상태
  // ---------------------------------------------------------------------------
  const [serverCfg, setServerCfg] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(SERVER_CFG_KEY)) || {
        url: DEFAULT_SERVER_URL,
        key: '',
        autoPush: true
      };
    } catch {
      return {
        url: DEFAULT_SERVER_URL,
        key: '',
        autoPush: true
      };
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(SERVER_CFG_KEY, JSON.stringify(serverCfg));
    } catch {
      // 무시
    }
  }, [serverCfg]);
  const [serverSubs, setServerSubs] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(SERVER_SUBS_KEY)) || {
        list: [],
        pulledAt: ''
      };
    } catch {
      return {
        list: [],
        pulledAt: ''
      };
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(SERVER_SUBS_KEY, JSON.stringify(serverSubs));
    } catch {
      // 무시
    }
  }, [serverSubs]);
  const [syncStatus, setSyncStatus] = useState({
    state: 'idle',
    message: ''
  });
  const serverConnected = !!(serverCfg.url && serverCfg.key && serverCfg.verified);
  const dataRef = useRef(data);
  dataRef.current = data;
  const serverCfgRef = useRef(serverCfg);
  serverCfgRef.current = serverCfg;
  const pushToServer = async (silent = false) => {
    const cfg = serverCfgRef.current;
    if (!(cfg.url && cfg.key && cfg.verified)) return false;
    setSyncStatus({
      state: 'pushing',
      message: ''
    });
    try {
      const r = await callServer(cfg, 'teacher.push', {
        classes: buildServerPayload(dataRef.current)
      });
      setServerCfg(c => ({
        ...c,
        lastPushedAt: r.pushedAt
      }));
      setSyncStatus({
        state: 'ok',
        message: `${r.classes}개 분반 · ${r.students}명 반영`
      });
      if (!silent) showToast(`학생용 데이터를 서버에 올렸습니다. (${r.students}명)`);
      return true;
    } catch (e) {
      setSyncStatus({
        state: 'error',
        message: e.message
      });
      if (!silent) showToast(e.message, 'error');
      return false;
    }
  };
  const pullFromServer = async (silent = false) => {
    const cfg = serverCfgRef.current;
    if (!(cfg.url && cfg.key && cfg.verified)) return false;
    try {
      const r = await callServer(cfg, 'teacher.pull');
      setServerSubs({
        list: r.submissions || [],
        pulledAt: r.pulledAt
      });
      if (!silent) showToast(`제출 현황을 새로 받았습니다. (총 ${(r.submissions || []).length}건)`);
      return true;
    } catch (e) {
      if (!silent) showToast(e.message, 'error');
      return false;
    }
  };

  // 데이터가 바뀌면 8초 뒤 자동으로 서버에 올림
  const pushTimerRef = useRef(null);
  useEffect(() => {
    if (!migrationDone || !serverConnected || !serverCfg.autoPush) return undefined;
    setSyncStatus(s => s.state === 'pushing' ? s : {
      state: 'pending',
      message: ''
    });
    clearTimeout(pushTimerRef.current);
    pushTimerRef.current = setTimeout(() => pushToServer(true), 8000);
    return () => clearTimeout(pushTimerRef.current);
  }, [data, migrationDone, serverConnected, serverCfg.autoPush]);

  // 제출 현황 조회용 색인: classId|assessmentId|studentKey
  const subsIndex = useMemo(() => {
    const m = new Map();
    (serverSubs.list || []).forEach(s => m.set(`${s.classId}|${s.assessmentId}|${s.studentKey}`, s));
    return m;
  }, [serverSubs]);
  const [showReportSettings, setShowReportSettings] = useState(false);
  const [seteukResult, setSeteukResult] = useState(null);
  const [seteukBusy, setSeteukBusy] = useState(false);
  const [showSeteukReview, setShowSeteukReview] = useState(false);

  // 전역 UI 모드: 'teacher' | 'student'
  // 학생 화면은 student.html(실제 서버 연동)로 분리됨. 이 앱은 교사 전용
  const appMode = 'teacher';

  // 교사 모드 잠금 상태 (초기 진입 시 보안을 위해 잠금 상태로 시작)
  const [isTeacherUnlocked, setIsTeacherUnlocked] = useState(false);
  const [lockPasswordInput, setLockPasswordInput] = useState('');
  const [lockError, setLockError] = useState('');
  const [lockBusy, setLockBusy] = useState(false);
  const [setupPw, setSetupPw] = useState('');
  const [setupPw2, setSetupPw2] = useState('');
  const needsTeacherSetup = !data.teacherPasswordHash || !data.teacherSalt;

  // 토스트 알림 상태
  const [toast, setToast] = useState(null);
  const toastTimerRef = useRef(null);
  const showToast = (message, type = 'success') => {
    setToast({
      message,
      type
    });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
    }, 3400);
  };

  // 커스텀 확인 모달
  const [confirmModal, setConfirmModal] = useState(null);

  // 교사 모드 작업 상태
  const [activeClassId, setActiveClassId] = useState(data.classes[0]?.id || 'class-a');
  const [teacherSection, setTeacherSection] = useState('seating'); // 'seating' | 'notices'
  const [seatingTool, setSeatingTool] = useState('attendance'); // 'arrange' | 'attendance' | 'records' | 'assessment'

  // 자리 배치 모드 보조 상태
  const [dragPayload, setDragPayload] = useState(null);
  const [selectedSwapSource, setSelectedSwapSource] = useState(null);
  const [showBulkRosterModal, setShowBulkRosterModal] = useState(false);
  const [showAddClassModal, setShowAddClassModal] = useState(false);
  const [showClassSettings, setShowClassSettings] = useState(false);

  // 세특 기록 모드 상태
  const [highlightNoRecord, setHighlightNoRecord] = useState(false);
  const [recordModalStudentId, setRecordModalStudentId] = useState(null);

  // 수행평가 & 나이스 일람표 탭 상태
  const [assessmentSubView, setAssessmentSubView] = useState('seating'); // 'seating' | 'neis'
  const [selectedAssessmentId, setSelectedAssessmentId] = useState(null);
  const [scoringStudentId, setScoringStudentId] = useState(null);
  const [showAddAssessmentModal, setShowAddAssessmentModal] = useState(false);
  const [showEditAssessmentModal, setShowEditAssessmentModal] = useState(false);

  // 새 차시 추가 모달 & DB/백업 설정 모달
  const [showAddSessionModal, setShowAddSessionModal] = useState(false);
  const [showDbBackupModal, setShowDbBackupModal] = useState(false);
  const activeClass = useMemo(() => data.classes.find(c => c.id === activeClassId) || data.classes[0], [data.classes, activeClassId]);
  useEffect(() => {
    if (activeClass && activeClass.assessments.length > 0) {
      if (!activeClass.assessments.some(a => a.id === selectedAssessmentId)) {
        setSelectedAssessmentId(activeClass.assessments[0].id);
      }
    } else {
      setSelectedAssessmentId(null);
    }
  }, [activeClass, selectedAssessmentId]);
  const updateActiveClass = updater => {
    setData(prev => ({
      ...prev,
      classes: prev.classes.map(cls => cls.id === activeClass.id ? updater(cls) : cls)
    }));
  };

  // ---------------------------------------------------------------------------
  // 교사 데이터 기기 간 동기화 (데스크톱 ↔ 아이패드)
  // - 열 때 서버 최신본 확인 → 바뀐 내용은 8초 뒤 저장 → 서버가 더 새로우면 덮어쓰지 않고 물어봄
  // ---------------------------------------------------------------------------
  const syncMetaRef = useRef(loadSyncMeta());
  const lastSyncedJsonRef = useRef(null);
  const stateSaveTimerRef = useRef(null);
  const syncBusyRef = useRef(false);
  const syncConflictRef = useRef(null);
  const [stateSync, setStateSync] = useState({
    state: 'idle',
    savedAt: syncMetaRef.current.lastSyncedAt,
    message: ''
  });
  const [syncConflict, setSyncConflictState] = useState(null);
  const [initialSyncDone, setInitialSyncDone] = useState(false);
  const syncReady = initialSyncDone || !serverConnected;
  const [conflictOpen, setConflictOpen] = useState(false);
  const [conflictBusy, setConflictBusy] = useState(false);
  const setSyncConflict = v => {
    syncConflictRef.current = v;
    setSyncConflictState(v);
    setConflictOpen(!!v);
  };
  const saveSyncMeta = patch => {
    syncMetaRef.current = {
      ...syncMetaRef.current,
      ...patch
    };
    try {
      localStorage.setItem(STATE_SYNC_KEY, JSON.stringify(syncMetaRef.current));
    } catch {
      // 무시
    }
  };
  const isCfgReady = cfg => !!(cfg && cfg.url && cfg.key && cfg.verified);

  // 서버에서 받은 사진·음성을 이 기기 내부 DB에 저장
  remoteMediaLoader = isCfgReady(serverCfg) ? async mediaKey => {
    const r = await callServer(serverCfgRef.current, 'teacher.getMedia', {
      mediaKey
    });
    if (!r.found) return null;
    await mediaPut(mediaKey, r.dataUrl).catch(() => {});
    markMediaSynced(mediaKey);
    return r.dataUrl;
  } : null;
  const uploadPendingMedia = async () => {
    const cfg = serverCfgRef.current;
    if (!isCfgReady(cfg)) return;
    const synced = loadSyncedMediaKeys();
    for (const key of collectMediaKeys(dataRef.current)) {
      if (synced.has(key)) continue;
      const url = await mediaGet(key).catch(() => null);
      if (!url) continue;
      await callServer(cfg, 'teacher.uploadMedia', {
        mediaKey: key,
        dataUrl: url
      });
      markMediaSynced(key);
    }
  };
  const applyServerState = async r => {
    let st = r.state;
    try {
      const migrated = await migrateStoredData(st);
      if (migrated) st = migrated;
    } catch (e) {
      console.error('서버 데이터 이전 오류:', e);
    }
    // 서버 원본을 기준으로 삼아, 이전 과정에서 바뀐 부분이 있으면 다시 저장되게 함
    lastSyncedJsonRef.current = JSON.stringify(r.state);
    saveSyncMeta({
      baseVersion: r.version,
      dirty: false,
      lastSyncedAt: r.savedAt
    });
    setSyncConflict(null);
    dataRef.current = st;
    setData(st);
    if (!st.classes.some(c => c.id === activeClassId)) setActiveClassId(st.classes[0]?.id);
    setStateSync({
      state: 'saved',
      savedAt: r.savedAt,
      message: ''
    });
  };
  const saveStateNow = async (force = false) => {
    const cfg = serverCfgRef.current;
    if (!isCfgReady(cfg)) return false;
    if (syncConflictRef.current && !force) return false;
    if (syncBusyRef.current) {
      // 다른 동기화가 끝난 뒤 다시 시도
      clearTimeout(stateSaveTimerRef.current);
      stateSaveTimerRef.current = setTimeout(() => saveStateNow(force), 1500);
      return false;
    }
    syncBusyRef.current = true;
    clearTimeout(stateSaveTimerRef.current);
    setStateSync(s => ({
      ...s,
      state: 'saving',
      message: ''
    }));
    try {
      try {
        await uploadPendingMedia();
      } catch (e) {
        console.error('사진·음성 올리기 실패 (다음 저장 때 다시 시도):', e);
      }
      const snapshot = dataRef.current;
      const json = JSON.stringify(snapshot);
      const r = await callServer(cfg, 'teacher.saveState', {
        state: snapshot,
        baseVersion: syncMetaRef.current.baseVersion,
        force,
        device: deviceLabel()
      });
      if (r.conflict) {
        const full = await callServer(cfg, 'teacher.loadState');
        setSyncConflict(full);
        setStateSync(s => ({
          ...s,
          state: 'conflict',
          message: ''
        }));
        return false;
      }
      lastSyncedJsonRef.current = json;
      const stillDirty = JSON.stringify(dataRef.current) !== json;
      saveSyncMeta({
        baseVersion: r.version,
        dirty: stillDirty,
        lastSyncedAt: r.savedAt
      });
      setSyncConflict(null);
      setStateSync({
        state: stillDirty ? 'pending' : 'saved',
        savedAt: r.savedAt,
        message: ''
      });
      if (stillDirty) stateSaveTimerRef.current = setTimeout(() => saveStateNow(), STATE_SAVE_DELAY_MS);
      return true;
    } catch (e) {
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
      setStateSync(s => ({
        ...s,
        state: offline ? 'offline' : 'error',
        message: e.message
      }));
      return false;
    } finally {
      syncBusyRef.current = false;
    }
  };

  // 서버 최신본 확인 (열 때 · 다시 볼 때 · 수동)
  const checkServerState = async (reason = 'focus') => {
    const cfg = serverCfgRef.current;
    if (!isCfgReady(cfg) || syncBusyRef.current) return;
    syncBusyRef.current = true;
    let needSave = false;
    setStateSync(s => ({
      ...s,
      state: 'loading',
      message: ''
    }));
    try {
      const r = await callServer(cfg, 'teacher.loadState');
      const meta = syncMetaRef.current;
      if (!r.version) {
        needSave = true; // 서버가 비어 있음 → 이 기기 데이터를 처음으로 올림
      } else if (r.version === meta.baseVersion) {
        needSave = meta.dirty;
        if (!needSave) setStateSync({
          state: 'saved',
          savedAt: r.savedAt,
          message: ''
        });
      } else if (meta.baseVersion === 0 || meta.dirty) {
        // 이 기기에도 저장 안 된 변경이 있거나, 이 기기가 처음 연결됨 → 덮어쓰지 않고 물어봄
        setSyncConflict({
          ...r,
          firstConnect: meta.baseVersion === 0
        });
        setStateSync(s => ({
          ...s,
          state: 'conflict',
          message: ''
        }));
      } else {
        await applyServerState(r);
        if (reason !== 'init' || r.device !== deviceLabel()) {
          showToast(`다른 기기${r.device ? `(${r.device})` : ''}에서 바뀐 최신 내용을 불러왔습니다.`);
        }
      }
    } catch (e) {
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
      setStateSync(s => ({
        ...s,
        state: offline ? 'offline' : 'error',
        message: e.message
      }));
    } finally {
      syncBusyRef.current = false;
      setInitialSyncDone(true);
    }
    if (needSave) await saveStateNow();
  };

  // 앱을 열고 서버가 연결돼 있으면 최신본부터 확인
  useEffect(() => {
    if (!migrationDone || !serverConnected || initialSyncDone) return;
    checkServerState('init');
  }, [migrationDone, serverConnected, initialSyncDone]);

  // 데이터가 바뀌면 '저장 대기'로 표시하고 8초 뒤 서버에 저장 (오프라인이면 기기에 보관)
  useEffect(() => {
    if (!migrationDone) return undefined;
    const json = JSON.stringify(data);
    if (lastSyncedJsonRef.current === null) {
      lastSyncedJsonRef.current = json; // 처음 연 상태를 기준으로 삼음
      return undefined;
    }
    if (json === lastSyncedJsonRef.current) return undefined;
    if (!syncMetaRef.current.dirty) saveSyncMeta({
      dirty: true
    });
    if (!serverConnected || !initialSyncDone || syncConflictRef.current) return undefined;
    setStateSync(s => s.state === 'saving' ? s : {
      ...s,
      state: 'pending',
      message: ''
    });
    clearTimeout(stateSaveTimerRef.current);
    stateSaveTimerRef.current = setTimeout(() => saveStateNow(), STATE_SAVE_DELAY_MS);
    return undefined;
  }, [data, migrationDone, serverConnected, initialSyncDone]);

  // 아이패드에서 다른 앱을 쓰다 돌아오면 최신본 확인, 떠날 때는 바로 저장 / 인터넷이 다시 되면 저장
  const [todayKey, setTodayKey] = useState(() => todayMonthDayKst());
  const syncHandlersRef = useRef(null);
  syncHandlersRef.current = {
    checkServerState,
    saveStateNow
  };
  useEffect(() => {
    const onVisible = () => {
      const h = syncHandlersRef.current;
      if (document.visibilityState === 'visible') {
        setTodayKey(todayMonthDayKst());
        if (isCfgReady(serverCfgRef.current)) h.checkServerState('focus');
      } else if (syncMetaRef.current.dirty && !syncConflictRef.current) {
        h.saveStateNow();
      }
    };
    const onOnline = () => {
      if (syncMetaRef.current.dirty && !syncConflictRef.current) syncHandlersRef.current.saveStateNow();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
    };
  }, []);

  // 잠금·설정 화면에서 교사 열쇠로 다른 기기 데이터 불러오기 (아이패드 처음 설정용)
  const restoreFromServer = async key => {
    const cfg = {
      ...serverCfgRef.current,
      url: serverCfgRef.current.url || DEFAULT_SERVER_URL,
      key: key.trim()
    };
    if (!SERVER_URL_RE.test(cfg.url)) cfg.url = DEFAULT_SERVER_URL;
    await callServer(cfg, 'teacher.ping');
    const r = await callServer(cfg, 'teacher.loadState');
    if (!r.version) {
      throw new Error('서버에 저장된 교사 데이터가 아직 없습니다. 먼저 데스크톱에서 새 버전 앱을 한 번 열어 주세요.');
    }
    const next = {
      ...cfg,
      verified: true
    };
    serverCfgRef.current = next;
    setServerCfg(next);
    await applyServerState(r);
    setInitialSyncDone(true);
    setLockPasswordInput('');
    setLockError('');
    showToast('다른 기기의 데이터를 불러왔습니다. 그 기기에서 쓰던 교사 비밀번호로 잠금을 풀어 주세요.');
  };

  // 출결 탭을 열면 오늘(한국 시간) 날짜 차시를 자동으로 만들고 선택 (하루 한 차시)
  const skipAutoSessionRef = useRef('');
  useEffect(() => {
    if (!migrationDone || !isTeacherUnlocked || !syncReady || syncConflict) return;
    if (teacherSection !== 'seating' || seatingTool !== 'attendance' || !activeClass) return;
    const today = todayKey;
    if (skipAutoSessionRef.current === `${activeClass.id}|${today}`) return;
    if (activeClass.sessions.includes(today)) {
      if (activeClass.currentSession !== today) updateActiveClass(cls => ({
        ...cls,
        currentSession: today
      }));
      return;
    }
    updateActiveClass(cls => {
      if (cls.sessions.includes(today)) return {
        ...cls,
        currentSession: today
      };
      const nextAtt = {
        ...cls.attendance
      };
      cls.students.forEach(st => {
        nextAtt[st.id] = {
          ...(nextAtt[st.id] || {}),
          [today]: 'present'
        };
      });
      return {
        ...cls,
        sessions: sortSessions([...cls.sessions, today]),
        currentSession: today,
        attendance: nextAtt
      };
    });
  }, [migrationDone, isTeacherUnlocked, syncReady, syncConflict, teacherSection, seatingTool, activeClass?.id, todayKey]);

  // 교사 잠금 해제 핸들러 (해시 비교)
  const handleUnlockTeacher = async e => {
    e.preventDefault();
    if (lockBusy) return;
    setLockBusy(true);
    try {
      const ok = await verifyTeacherPassword(data, lockPasswordInput);
      if (ok) {
        setIsTeacherUnlocked(true);
        setLockPasswordInput('');
        setLockError('');
        showToast('교사 모드가 잠금 해제되었습니다.');
      } else {
        setLockError('교사 비밀번호가 일치하지 않습니다.');
      }
    } catch (err) {
      setLockError(err.message || '비밀번호 확인 중 오류가 발생했습니다.');
    } finally {
      setLockBusy(false);
    }
  };

  // 최초 실행 시 교사 비밀번호 설정
  const handleSetupTeacherPassword = async e => {
    e.preventDefault();
    if (lockBusy) return;
    const pw = setupPw.trim();
    if (pw.length < 4) {
      setLockError('비밀번호는 4자 이상으로 정해 주세요.');
      return;
    }
    if (pw !== setupPw2.trim()) {
      setLockError('두 번 입력한 비밀번호가 서로 다릅니다.');
      return;
    }
    setLockBusy(true);
    try {
      const salt = randomSalt();
      const hash = await hashTeacherPassword(pw, salt);
      setData(prev => ({
        ...prev,
        teacherSalt: salt,
        teacherPasswordHash: hash
      }));
      setSetupPw('');
      setSetupPw2('');
      setLockError('');
      setIsTeacherUnlocked(true);
      showToast('교사 비밀번호가 설정되었습니다. 잊지 않도록 따로 적어 두세요.');
    } catch (err) {
      setLockError(err.message || '비밀번호 설정 중 오류가 발생했습니다.');
    } finally {
      setLockBusy(false);
    }
  };

  // 교사 화면 즉시 잠금
  const handleLockTeacherScreen = () => {
    setIsTeacherUnlocked(false);
    setLockPasswordInput('');
    setLockError('');
    setRecordModalStudentId(null);
    setScoringStudentId(null);
    showToast('교실 공용 PC 보호를 위해 교사 화면이 잠겼습니다.');
  };

  // 미배치 학생 목록
  const unseatedStudents = useMemo(() => {
    if (!activeClass) return [];
    const seatedIds = new Set(Object.values(activeClass.seats));
    return activeClass.students.filter(s => !seatedIds.has(s.id)).sort((a, b) => a.studentId.localeCompare(b.studentId));
  }, [activeClass]);

  // 현재 차시 출결 요약
  const sessionAttendanceSummary = useMemo(() => {
    if (!activeClass) return {
      present: 0,
      absent: 0,
      late: 0,
      riskCount: 0
    };
    let present = 0;
    let absent = 0;
    let late = 0;
    let riskCount = 0;
    activeClass.students.forEach(st => {
      const status = activeClass.attendance[st.id]?.[activeClass.currentSession] || 'present';
      if (status === 'present') present++;else if (status === 'absent') absent++;else if (status === 'late') late++;
      const stats = getStudentAttendanceStats(activeClass, st.id);
      if (stats.riskLevel === 'danger') riskCount++;
    });
    return {
      present,
      absent,
      late,
      riskCount
    };
  }, [activeClass]);

  // 자리 배치 이동/맞바꾸기
  const placeOrSwapSeat = (source, targetSeatKey) => {
    updateActiveClass(cls => {
      const nextSeats = {
        ...cls.seats
      };
      const targetStudentId = nextSeats[targetSeatKey];
      if (source.type === 'roster') {
        nextSeats[targetSeatKey] = source.studentId;
      } else if (source.type === 'seat') {
        if (source.seatKey === targetSeatKey) return cls;
        if (targetStudentId) {
          nextSeats[source.seatKey] = targetStudentId;
          nextSeats[targetSeatKey] = source.studentId;
        } else {
          delete nextSeats[source.seatKey];
          nextSeats[targetSeatKey] = source.studentId;
        }
      }
      return {
        ...cls,
        seats: nextSeats
      };
    });
    setSelectedSwapSource(null);
    setDragPayload(null);
  };
  const handleUnseatStudent = seatKey => {
    updateActiveClass(cls => {
      const nextSeats = {
        ...cls.seats
      };
      delete nextSeats[seatKey];
      return {
        ...cls,
        seats: nextSeats
      };
    });
    setSelectedSwapSource(null);
  };
  const handleResizeGrid = (deltaRows, deltaCols) => {
    updateActiveClass(cls => {
      const newRows = Math.max(2, Math.min(8, cls.rows + deltaRows));
      const newCols = Math.max(3, Math.min(8, cls.cols + deltaCols));
      if (newRows === cls.rows && newCols === cls.cols) return cls;
      const nextSeats = {};
      Object.entries(cls.seats).forEach(([key, stId]) => {
        const [r, c] = key.split('-').map(Number);
        if (r < newRows && c < newCols) {
          nextSeats[key] = stId;
        }
      });
      return {
        ...cls,
        rows: newRows,
        cols: newCols,
        seats: nextSeats
      };
    });
  };

  // 출결 상태 순환 (출석 -> 결석 -> 지각)
  const cycleAttendanceStatus = studentId => {
    const order = ['present', 'absent', 'late'];
    if (!activeClass?.currentSession) {
      showToast('출결 날짜가 없습니다. 출결 탭을 다시 열거나 [지난 날짜 추가]를 눌러 주세요.', 'error');
      return;
    }
    updateActiveClass(cls => {
      const sess = cls.currentSession;
      if (!sess) return cls;
      const current = cls.attendance[studentId]?.[sess] || 'present';
      const next = order[(order.indexOf(current) + 1) % order.length];
      return {
        ...cls,
        attendance: {
          ...cls.attendance,
          [studentId]: {
            ...(cls.attendance[studentId] || {}),
            [sess]: next
          }
        }
      };
    });
  };
  const markAllPresentForSession = () => {
    if (!activeClass?.currentSession) {
      showToast('출결 날짜가 없습니다. 출결 탭을 다시 열거나 [지난 날짜 추가]를 눌러 주세요.', 'error');
      return;
    }
    updateActiveClass(cls => {
      const sess = cls.currentSession;
      if (!sess) return cls;
      const nextAtt = {
        ...cls.attendance
      };
      cls.students.forEach(st => {
        nextAtt[st.id] = {
          ...(nextAtt[st.id] || {}),
          [sess]: 'present'
        };
      });
      return {
        ...cls,
        attendance: nextAtt
      };
    });
    showToast(`${activeClass.currentSession} 전체 학생을 '출석'으로 처리했습니다.`);
  };

  // 좌석 카드 클릭 라우터
  const handleSeatClick = (seatKey, student) => {
    if (seatingTool === 'arrange') {
      if (!selectedSwapSource) {
        if (student) {
          setSelectedSwapSource({
            type: 'seat',
            seatKey,
            studentId: student.id
          });
        }
      } else {
        placeOrSwapSeat(selectedSwapSource, seatKey);
        showToast('좌석 배치가 변경되었습니다.');
      }
      return;
    }
    if (!student) return;
    if (seatingTool === 'attendance') {
      cycleAttendanceStatus(student.id);
    } else if (seatingTool === 'records') {
      setRecordModalStudentId(student.id);
    } else if (seatingTool === 'assessment') {
      setScoringStudentId(student.id);
    }
  };

  // 분단: 분단이 시작되는 열 번호 (첫 분단 제외). 분단 사이에는 통로 칸을 넣음
  // 교탁 시점 반전 = 좌석표를 180도 돌려 보기 (앞뒤와 좌우를 함께 뒤집음). 통로 위치도 화면 순서 기준으로 변환
  const aisleStarts = useMemo(() => {
    if (!activeClass) return [];
    const starts = groupStartCols(activeClass.cols, activeClass.groups || 1);
    return activeClass.podiumTop ? starts : starts.map(s => activeClass.cols - s).sort((a, b) => a - b);
  }, [activeClass?.cols, activeClass?.groups, activeClass?.podiumTop]);
  const displayRowIndices = useMemo(() => {
    if (!activeClass) return [];
    const arr = Array.from({
      length: activeClass.rows
    }, (_, i) => i);
    return activeClass.podiumTop ? arr : arr.reverse();
  }, [activeClass]);
  const displayColIndices = useMemo(() => {
    if (!activeClass) return [];
    const arr = Array.from({
      length: activeClass.cols
    }, (_, i) => i);
    return activeClass.podiumTop ? arr : arr.reverse();
  }, [activeClass]);
  const currentAssessment = useMemo(() => activeClass?.assessments.find(a => a.id === selectedAssessmentId) || null, [activeClass, selectedAssessmentId]);

  // 교사 화면을 열면 제출 현황을 한 번 받아 옴
  useEffect(() => {
    if (isTeacherUnlocked && serverConnected) pullFromServer(true);
  }, [isTeacherUnlocked, serverConnected]);
  const currentReportOn = !!currentAssessment?.report?.enabled;
  const subOf = studentKey => currentAssessment && activeClass ? subsIndex.get(`${activeClass.id}|${currentAssessment.id}|${studentKey}`) || null : null;

  // 세특용 엑셀을 서버의 해당 평가 폴더에 만듦 (드라이브 폴더째 세특 스킬로 넘기기)
  const handleSeteukExport = async () => {
    if (!activeClass || !currentAssessment || seteukBusy) return;
    if (!serverConnected) {
      showToast('먼저 [보안 · 백업 설정]에서 서버를 연결해 주세요.', 'error');
      return;
    }
    setSeteukBusy(true);
    try {
      await pullFromServer(true);
      const cls = dataRef.current.classes.find(c => c.id === activeClass.id);
      const as = cls.assessments.find(a => a.id === currentAssessment.id);
      const header = ['학번', '이름', '과목·분반', '평가영역', '점수', '만점', '출석', '결석', '지각', '교사 관찰 기록', '보고서 제출', '제출 파일', '제출 시각'];
      const latestSubs = new Map((JSON.parse(localStorage.getItem(SERVER_SUBS_KEY) || '{}').list || []).map(s => [`${s.classId}|${s.assessmentId}|${s.studentKey}`, s]));
      const rows = [...cls.students].sort((a, b) => a.studentId.localeCompare(b.studentId)).map(st => {
        const stats = getStudentAttendanceStats(cls, st.id);
        const score = as.scores[st.id];
        const notes = (cls.records[st.id] || []).slice().reverse().map(r => `[${r.date}${r.sessionLabel ? ' ' + r.sessionLabel : ''}] ${(r.tags || []).join(' ')} ${r.text}`.trim()).join('\n');
        const sub = latestSubs.get(`${cls.id}|${as.id}|${st.id}`);
        return [st.studentId, st.name, cls.name, as.title, typeof score === 'number' ? score : '미응시', as.maxScore, stats.present, stats.absent, stats.late, notes, sub ? sub.late ? '늦은 제출' : '제출' : as.report?.enabled ? '미제출' : '', sub ? sub.files.map(f => f.name).join(', ') : '', sub ? sub.submittedAt : ''];
      });
      const r = await callServer(serverCfgRef.current, 'teacher.seteukExport', {
        classId: cls.id,
        className: cls.name,
        assessmentId: as.id,
        assessmentTitle: as.title,
        header,
        rows
      });
      setSeteukResult({
        ...r,
        className: cls.name,
        assessmentTitle: as.title,
        count: rows.length
      });
    } catch (e) {
      showToast(e.message, 'error');
    } finally {
      setSeteukBusy(false);
    }
  };
  return /*#__PURE__*/React.createElement("div", {
    className: "min-h-screen bg-slate-50 text-slate-900 flex flex-col font-sans"
  }, /*#__PURE__*/React.createElement("header", {
    className: "sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200 shadow-2xs"
  }, /*#__PURE__*/React.createElement("div", {
    className: "max-w-7xl mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-2"
  }, /*#__PURE__*/React.createElement("div", {
    className: "flex items-center gap-2.5 min-w-0"
  }, /*#__PURE__*/React.createElement("div", {
    className: `w-9 h-9 rounded-xl flex items-center justify-center text-white font-bold shadow-xs shrink-0 transition-colors ${appMode === 'teacher' ? 'bg-indigo-600' : 'bg-teal-600'}`
  }, /*#__PURE__*/React.createElement(GraduationCap, {
    className: "w-5 h-5"
  })), /*#__PURE__*/React.createElement("div", {
    className: "truncate"
  }, /*#__PURE__*/React.createElement("div", {
    className: "flex items-center gap-1.5"
  }, /*#__PURE__*/React.createElement("span", {
    className: "font-extrabold text-base sm:text-lg tracking-tight text-slate-900 truncate"
  }, "CLASS"), /*#__PURE__*/React.createElement("span", {
    className: "hidden md:inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-600"
  }, "\uACE0\uAD50\uD559\uC810\uC81C \uC774\uB3D9\uC218\uC5C5 \uD3EC\uD138")), /*#__PURE__*/React.createElement("p", {
    className: "text-[11px] text-slate-500 hidden sm:block truncate"
  }, "\uC88C\uC11D\uD45C \uCD9C\uACB0\xB7\uC774\uC218\uC728 \xB7 \uC138\uD2B9 \uBA40\uD2F0\uBBF8\uB514\uC5B4 \uAE30\uB85D \xB7 \uC218\uD589\uD3C9\uAC00 \xB7 \uD559\uC0DD \uACF5\uC9C0 \uD3EC\uD138"))), /*#__PURE__*/React.createElement("a", {
    href: "student.html",
    target: "_blank",
    rel: "noopener",
    title: "\uD559\uC0DD\uB4E4\uC774 \uC4F0\uB294 \uC2E4\uC81C \uD654\uBA74(\uB85C\uADF8\uC778\xB7\uCD9C\uACB0\xB7\uC810\uC218\xB7\uACF5\uC9C0\xB7\uBCF4\uACE0\uC11C \uC81C\uCD9C)\uC744 \uC0C8 \uD0ED\uC73C\uB85C \uC5FD\uB2C8\uB2E4",
    className: "flex items-center gap-1.5 px-3 sm:px-4 py-2 rounded-xl text-xs sm:text-sm font-bold bg-teal-50 text-teal-700 border border-teal-200 hover:bg-teal-100 shrink-0"
  }, /*#__PURE__*/React.createElement(BookOpen, {
    className: "w-4 h-4"
  }), /*#__PURE__*/React.createElement("span", null, "\uD559\uC0DD \uD654\uBA74 \uC5F4\uAE30 \u2197")), /*#__PURE__*/React.createElement("div", {
    className: "flex items-center gap-1.5 shrink-0"
  }, appMode === 'teacher' && isTeacherUnlocked && /*#__PURE__*/React.createElement(React.Fragment, null, serverConnected && /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => syncConflict ? setConflictOpen(true) : checkServerState('manual'),
    title: stateSync.message || '데스크톱·아이패드 자동 동기화 상태 (누르면 지금 서버 최신본을 확인합니다)',
    className: `flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-bold border cursor-pointer whitespace-nowrap ${stateSync.state === 'conflict' || stateSync.state === 'error' ? 'bg-rose-50 text-rose-700 border-rose-200' : stateSync.state === 'offline' ? 'bg-slate-100 text-slate-600 border-slate-300' : stateSync.state === 'saved' || stateSync.state === 'idle' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-amber-50 text-amber-700 border-amber-200'}`
  }, /*#__PURE__*/React.createElement(RotateCcw, {
    className: `w-3 h-3 ${stateSync.state === 'saving' || stateSync.state === 'loading' ? 'animate-spin' : ''}`
  }), /*#__PURE__*/React.createElement("span", null, stateSync.state === 'conflict' ? '충돌 · 확인 필요' : stateSync.state === 'error' ? '동기화 실패' : stateSync.state === 'offline' ? '오프라인 · 기기에 보관' : stateSync.state === 'pending' ? '저장 대기' : stateSync.state === 'saving' ? '저장 중' : stateSync.state === 'loading' ? '확인 중' : `동기화됨${stateSync.savedAt ? ' ' + String(stateSync.savedAt).slice(11, 16) : ''}`)), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => setShowDbBackupModal(true),
    className: "flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 transition-colors cursor-pointer",
    title: "\uAD50\uC0AC \uBE44\uBC00\uBC88\uD638 \uBCC0\uACBD \uBC0F \uD559\uAE30\uB9D0 \uBC31\uC5C5/\uCD08\uAE30\uD654"
  }, /*#__PURE__*/React.createElement(ShieldCheck, {
    className: "w-3.5 h-3.5 text-indigo-600"
  }), /*#__PURE__*/React.createElement("span", {
    className: "hidden md:inline"
  }, "\uBCF4\uC548 \xB7 \uBC31\uC5C5 \xB7 \uC11C\uBC84"), serverConnected && /*#__PURE__*/React.createElement("span", {
    title: syncStatus.message || '학생 조회 서버 연결됨',
    className: `w-2 h-2 rounded-full ${syncStatus.state === 'error' ? 'bg-rose-500' : syncStatus.state === 'pending' || syncStatus.state === 'pushing' ? 'bg-amber-400 animate-pulse' : 'bg-emerald-500'}`
  })), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: handleLockTeacherScreen,
    className: "flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-xl text-xs font-extrabold bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 transition-colors cursor-pointer",
    title: "\uAD50\uC2E4 \uACF5\uC6A9 PC \uC790\uB9AC\uB97C \uBE44\uC6B8 \uB54C \uC989\uC2DC \uD654\uBA74 \uC7A0\uAE08"
  }, /*#__PURE__*/React.createElement(Lock, {
    className: "w-3.5 h-3.5"
  }), /*#__PURE__*/React.createElement("span", {
    className: "hidden sm:inline"
  }, "\uD654\uBA74 \uC7A0\uAE08")))))), !migrationDone ? /*#__PURE__*/React.createElement("main", {
    className: "flex-1 flex items-center justify-center text-sm font-bold text-slate-500"
  }, "\uC800\uC7A5\uB41C \uC218\uC5C5 \uB370\uC774\uD130\uB97C \uBD88\uB7EC\uC624\uB294 \uC911...") : appMode === 'teacher' ? !isTeacherUnlocked && needsTeacherSetup ?
  /*#__PURE__*/
  /* 최초 실행: 교사 비밀번호 직접 설정 (기본 비밀번호 없음) */
  React.createElement("main", {
    className: "flex-1 max-w-md w-full mx-auto px-4 py-10 flex flex-col justify-center"
  }, /*#__PURE__*/React.createElement("div", {
    className: "bg-white rounded-3xl border border-slate-200 shadow-sm p-6 sm:p-8 space-y-6"
  }, /*#__PURE__*/React.createElement("div", {
    className: "text-center space-y-2"
  }, /*#__PURE__*/React.createElement("div", {
    className: "w-14 h-14 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mx-auto"
  }, /*#__PURE__*/React.createElement(KeyRound, {
    className: "w-7 h-7"
  })), /*#__PURE__*/React.createElement("h2", {
    className: "text-xl font-extrabold text-slate-900"
  }, "\uAD50\uC0AC \uBE44\uBC00\uBC88\uD638 \uC124\uC815"), /*#__PURE__*/React.createElement("p", {
    className: "text-xs text-slate-500 leading-relaxed"
  }, "\uCC98\uC74C \uC0AC\uC6A9\uD558\uC2DC\uAC70\uB098 \uAE30\uC874 \uAE30\uBCF8 \uBE44\uBC00\uBC88\uD638(1234)\uB97C \uC4F0\uB358 \uACBD\uC6B0\uC785\uB2C8\uB2E4.", /*#__PURE__*/React.createElement("br", null), "\uAD50\uC0AC \uD654\uBA74\uC744 \uC7A0\uAE00 \uBE44\uBC00\uBC88\uD638\uB97C \uC9C1\uC811 \uC815\uD574 \uC8FC\uC138\uC694. (4\uC790 \uC774\uC0C1)")), /*#__PURE__*/React.createElement("form", {
    onSubmit: handleSetupTeacherPassword,
    className: "space-y-3"
  }, /*#__PURE__*/React.createElement("input", {
    type: "password",
    autoFocus: true,
    required: true,
    value: setupPw,
    onChange: e => {
      setSetupPw(e.target.value);
      setLockError('');
    },
    placeholder: "\uC0C8 \uBE44\uBC00\uBC88\uD638",
    autoComplete: "new-password",
    className: "w-full px-4 py-3 rounded-xl border border-slate-300 text-center text-lg font-extrabold tracking-widest focus:outline-none focus:ring-2 focus:ring-indigo-500"
  }), /*#__PURE__*/React.createElement("input", {
    type: "password",
    required: true,
    value: setupPw2,
    onChange: e => {
      setSetupPw2(e.target.value);
      setLockError('');
    },
    placeholder: "\uD55C \uBC88 \uB354 \uC785\uB825",
    autoComplete: "new-password",
    className: "w-full px-4 py-3 rounded-xl border border-slate-300 text-center text-lg font-extrabold tracking-widest focus:outline-none focus:ring-2 focus:ring-indigo-500"
  }), lockError && /*#__PURE__*/React.createElement("div", {
    className: "p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700 flex items-center gap-2"
  }, /*#__PURE__*/React.createElement(AlertTriangle, {
    className: "w-4 h-4 shrink-0"
  }), /*#__PURE__*/React.createElement("span", null, lockError)), /*#__PURE__*/React.createElement("button", {
    type: "submit",
    disabled: lockBusy,
    className: "w-full py-3 rounded-xl bg-indigo-600 text-white font-extrabold text-sm hover:bg-indigo-700 transition-colors flex items-center justify-center gap-2 shadow-xs cursor-pointer disabled:opacity-60"
  }, /*#__PURE__*/React.createElement(ShieldCheck, {
    className: "w-4 h-4"
  }), /*#__PURE__*/React.createElement("span", null, "\uBE44\uBC00\uBC88\uD638 \uC124\uC815\uD558\uACE0 \uC2DC\uC791\uD558\uAE30"))), /*#__PURE__*/React.createElement("p", {
    className: "text-[11px] text-slate-400 text-center"
  }, "\uBE44\uBC00\uBC88\uD638\uB294 \uC554\uD638\uD654(\uD574\uC2DC)\uB418\uC5B4 \uC800\uC7A5\uB418\uBA70, \uD654\uBA74\uC5D0 \uB2E4\uC2DC \uD45C\uC2DC\uB418\uC9C0 \uC54A\uC2B5\uB2C8\uB2E4."), /*#__PURE__*/React.createElement(RemoteRestorePanel, {
    onRestore: restoreFromServer
  }))) : !isTeacherUnlocked ?
  /*#__PURE__*/
  /* 교실 공용 PC 보안용 교사 비밀번호 잠금 화면 */
  React.createElement("main", {
    className: "flex-1 max-w-md w-full mx-auto px-4 py-10 flex flex-col justify-center"
  }, /*#__PURE__*/React.createElement("div", {
    className: "bg-white rounded-3xl border border-slate-200 shadow-sm p-6 sm:p-8 space-y-6"
  }, /*#__PURE__*/React.createElement("div", {
    className: "text-center space-y-2"
  }, /*#__PURE__*/React.createElement("div", {
    className: "w-14 h-14 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mx-auto"
  }, /*#__PURE__*/React.createElement(ShieldCheck, {
    className: "w-7 h-7"
  })), /*#__PURE__*/React.createElement("h2", {
    className: "text-xl font-extrabold text-slate-900"
  }, "\uAD50\uC0AC \uBAA8\uB4DC \uBCF4\uC548 \uC7A0\uAE08"), /*#__PURE__*/React.createElement("p", {
    className: "text-xs text-slate-500 leading-relaxed"
  }, "\uAD50\uC2E4 \uC804\uC790\uCE60\uD310\xB7\uAD50\uD0C1 \uACF5\uC6A9 PC\uC5D0\uC11C \uAC1C\uC778 \uAD6C\uAE00 \uACC4\uC815 \uB85C\uADF8\uC778 \uC5C6\uC774", /*#__PURE__*/React.createElement("br", null), "\uAD50\uC0AC \uC804\uC6A9 \uBE44\uBC00\uBC88\uD638\uB85C \uC548\uC804\uD558\uAC8C \uC218\uC5C5 \uAE30\uB85D\uC744 \uBCF4\uD638\uD569\uB2C8\uB2E4.")), /*#__PURE__*/React.createElement("form", {
    onSubmit: handleUnlockTeacher,
    className: "space-y-4"
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    className: "block text-xs font-bold text-slate-700 mb-1.5"
  }, "\uAD50\uC0AC \uC804\uC6A9 \uBE44\uBC00\uBC88\uD638"), /*#__PURE__*/React.createElement("input", {
    type: "password",
    autoFocus: true,
    required: true,
    value: lockPasswordInput,
    onChange: e => {
      setLockPasswordInput(e.target.value);
      setLockError('');
    },
    placeholder: "\uBE44\uBC00\uBC88\uD638 \uC785\uB825",
    className: "w-full px-4 py-3 rounded-xl border border-slate-300 text-center text-lg font-extrabold tracking-widest focus:outline-none focus:ring-2 focus:ring-indigo-500"
  })), lockError && /*#__PURE__*/React.createElement("div", {
    className: "p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700 flex items-center gap-2"
  }, /*#__PURE__*/React.createElement(AlertTriangle, {
    className: "w-4 h-4 shrink-0"
  }), /*#__PURE__*/React.createElement("span", null, lockError)), /*#__PURE__*/React.createElement("button", {
    type: "submit",
    disabled: lockBusy,
    className: "w-full py-3 rounded-xl bg-indigo-600 text-white font-extrabold text-sm hover:bg-indigo-700 transition-colors flex items-center justify-center gap-2 shadow-xs cursor-pointer disabled:opacity-60"
  }, /*#__PURE__*/React.createElement(Unlock, {
    className: "w-4 h-4"
  }), /*#__PURE__*/React.createElement("span", null, lockBusy ? '확인 중...' : '교사 모드 잠금 해제'))), /*#__PURE__*/React.createElement("div", {
    className: "pt-3 border-t border-slate-100 flex flex-col items-center gap-2"
  }, /*#__PURE__*/React.createElement("span", {
    className: "text-[11px] text-slate-400"
  }, "\uBE44\uBC00\uBC88\uD638 \uBCC0\uACBD\uC740 \uC7A0\uAE08 \uD574\uC81C \uD6C4 \uC0C1\uB2E8 [\uBCF4\uC548 \xB7 \uBC31\uC5C5 \xB7 \uC11C\uBC84]\uC5D0\uC11C \uAC00\uB2A5\uD569\uB2C8\uB2E4."), !serverConnected && /*#__PURE__*/React.createElement(RemoteRestorePanel, {
    onRestore: restoreFromServer
  })))) :
  /*#__PURE__*/
  /* 잠금 해제된 교사 대시보드 */
  React.createElement("main", {
    className: "flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-6 space-y-5"
  }, /*#__PURE__*/React.createElement("div", {
    className: "flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-white p-3 rounded-2xl border border-slate-200 shadow-2xs"
  }, /*#__PURE__*/React.createElement("div", {
    className: "flex items-center gap-1.5 overflow-x-auto pb-1 lg:pb-0"
  }, data.classes.map(cls => {
    const isSelected = cls.id === activeClass.id;
    return /*#__PURE__*/React.createElement("button", {
      key: cls.id,
      type: "button",
      onClick: () => {
        setActiveClassId(cls.id);
        setSelectedSwapSource(null);
        setScoringStudentId(null);
      },
      className: `flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold whitespace-nowrap transition-all cursor-pointer ${isSelected ? 'bg-indigo-50 text-indigo-700 border border-indigo-200 shadow-2xs' : 'text-slate-600 hover:bg-slate-100 border border-transparent'}`
    }, /*#__PURE__*/React.createElement("span", null, cls.name), /*#__PURE__*/React.createElement("span", {
      className: `px-1.5 py-0.5 rounded-md text-[11px] tabular-nums ${isSelected ? 'bg-indigo-600 text-white' : 'bg-slate-200 text-slate-600'}`
    }, cls.students.length, "\uBA85"));
  }), data.classes.length < MAX_CLASSES ? /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => setShowAddClassModal(true),
    className: "flex items-center gap-1 px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold text-indigo-600 hover:bg-indigo-50 border border-dashed border-indigo-300 whitespace-nowrap transition-colors cursor-pointer"
  }, /*#__PURE__*/React.createElement(Plus, {
    className: "w-4 h-4"
  }), /*#__PURE__*/React.createElement("span", null, "\uBD84\uBC18 \uCD94\uAC00 (", data.classes.length, "/", MAX_CLASSES, ")")) : /*#__PURE__*/React.createElement("span", {
    className: "text-[11px] font-semibold text-slate-400 px-2 whitespace-nowrap"
  }, "\uCD5C\uB300 ", MAX_CLASSES, "\uAC1C \uBD84\uBC18 \uC6B4\uC601 \uC911"), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => setShowClassSettings(true),
    title: "\uBD84\uBC18 \uC774\uB984\xB7\uC2DC\uC218 \uBC14\uAFB8\uAE30, \uD559\uC0DD \uBA85\uB82C \uAD00\uB9AC, \uBD84\uBC18 \uC0AD\uC81C",
    className: "flex items-center gap-1 px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold text-slate-600 hover:bg-slate-100 border border-slate-200 whitespace-nowrap transition-colors cursor-pointer"
  }, /*#__PURE__*/React.createElement(SlidersHorizontal, {
    className: "w-4 h-4"
  }), /*#__PURE__*/React.createElement("span", null, "\uBD84\uBC18 \uC124\uC815"))), /*#__PURE__*/React.createElement("div", {
    className: "flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl self-start lg:self-auto"
  }, /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => setTeacherSection('seating'),
    className: `flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-bold transition-all cursor-pointer ${teacherSection === 'seating' ? 'bg-white text-indigo-700 shadow-2xs' : 'text-slate-600 hover:text-slate-900'}`
  }, /*#__PURE__*/React.createElement(LayoutGrid, {
    className: "w-4 h-4"
  }), /*#__PURE__*/React.createElement("span", null, "\uC88C\uC11D\uD45C \uC218\uC5C5 \uC6B4\uC601")), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => setTeacherSection('notices'),
    className: `flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-bold transition-all cursor-pointer ${teacherSection === 'notices' ? 'bg-white text-indigo-700 shadow-2xs' : 'text-slate-600 hover:text-slate-900'}`
  }, /*#__PURE__*/React.createElement(Megaphone, {
    className: "w-4 h-4"
  }), /*#__PURE__*/React.createElement("span", null, "\uC218\uC5C5 \uACF5\uC9C0 \uAD00\uB9AC")))), teacherSection === 'seating' && activeClass && /*#__PURE__*/React.createElement("div", {
    className: "space-y-4"
  }, /*#__PURE__*/React.createElement("div", {
    className: "grid grid-cols-2 lg:grid-cols-4 gap-2.5"
  }, [{
    id: 'arrange',
    step: '탭 1',
    title: '자리 배치',
    desc: '드래그·터치 자리이동 및 나이스 명렬 등록',
    icon: Users
  }, {
    id: 'attendance',
    step: '탭 2',
    title: '출결 체크',
    desc: '차시별 출석·결석·지각 및 교사 전용 이수 경고',
    icon: UserCheck
  }, {
    id: 'records',
    step: '탭 3',
    title: '세특 기록',
    desc: '관찰 메모·자동압축 보고서 사진·음성 녹음',
    icon: Mic
  }, {
    id: 'assessment',
    step: '탭 4',
    title: '수행평가 & 나이스 일람표',
    desc: '미응시(-)·0점 구분 채점 및 학번순 복사',
    icon: Award
  }].map(tool => {
    const Icon = tool.icon;
    const active = seatingTool === tool.id;
    return /*#__PURE__*/React.createElement("button", {
      key: tool.id,
      type: "button",
      onClick: () => {
        setSeatingTool(tool.id);
        setSelectedSwapSource(null);
        setScoringStudentId(null);
      },
      className: `text-left p-3.5 rounded-2xl border transition-all cursor-pointer ${active ? 'bg-indigo-600 text-white border-indigo-600 shadow-md ring-2 ring-indigo-600/20' : 'bg-white text-slate-800 border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/40'}`
    }, /*#__PURE__*/React.createElement("div", {
      className: "flex items-center justify-between mb-1"
    }, /*#__PURE__*/React.createElement("span", {
      className: `text-xs font-extrabold px-2 py-0.5 rounded-md ${active ? 'bg-white/20 text-white' : 'bg-indigo-50 text-indigo-700'}`
    }, tool.step, " \xB7 ", tool.title), /*#__PURE__*/React.createElement(Icon, {
      className: `w-4 h-4 ${active ? 'text-indigo-100' : 'text-slate-400'}`
    })), /*#__PURE__*/React.createElement("p", {
      className: `text-xs truncate ${active ? 'text-indigo-100' : 'text-slate-500'}`
    }, tool.desc));
  })), /*#__PURE__*/React.createElement("div", {
    className: "bg-white p-3.5 sm:p-4 rounded-2xl border border-slate-200 shadow-2xs"
  }, seatingTool === 'arrange' && /*#__PURE__*/React.createElement("div", {
    className: "flex flex-wrap items-center justify-between gap-3"
  }, /*#__PURE__*/React.createElement("div", {
    className: "flex flex-wrap items-center gap-2"
  }, /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => setShowBulkRosterModal(true),
    className: "flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs sm:text-sm font-bold bg-indigo-600 text-white hover:bg-indigo-700 transition-colors cursor-pointer"
  }, /*#__PURE__*/React.createElement(UserPlus, {
    className: "w-4 h-4"
  }), /*#__PURE__*/React.createElement("span", null, "\uBA85\uB82C\uD45C \uC77C\uAD04 \uB4F1\uB85D (\uD559\uBC88 \uC774\uB984)")), /*#__PURE__*/React.createElement("div", {
    className: "flex items-center gap-1.5 bg-slate-100 px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold"
  }, /*#__PURE__*/React.createElement("span", {
    className: "text-slate-500"
  }, "\uD589:"), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => handleResizeGrid(-1, 0),
    className: "w-6 h-6 rounded-md bg-white border border-slate-300 hover:bg-slate-50 font-bold cursor-pointer"
  }, "-"), /*#__PURE__*/React.createElement("span", {
    className: "w-4 text-center tabular-nums"
  }, activeClass.rows), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => handleResizeGrid(1, 0),
    className: "w-6 h-6 rounded-md bg-white border border-slate-300 hover:bg-slate-50 font-bold cursor-pointer"
  }, "+"), /*#__PURE__*/React.createElement("span", {
    className: "text-slate-300 mx-1"
  }, "|"), /*#__PURE__*/React.createElement("span", {
    className: "text-slate-500"
  }, "\uC5F4:"), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => handleResizeGrid(0, -1),
    className: "w-6 h-6 rounded-md bg-white border border-slate-300 hover:bg-slate-50 font-bold cursor-pointer"
  }, "-"), /*#__PURE__*/React.createElement("span", {
    className: "w-4 text-center tabular-nums"
  }, activeClass.cols), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => handleResizeGrid(0, 1),
    className: "w-6 h-6 rounded-md bg-white border border-slate-300 hover:bg-slate-50 font-bold cursor-pointer"
  }, "+"), /*#__PURE__*/React.createElement("span", {
    className: "text-slate-300 mx-1"
  }, "|"), /*#__PURE__*/React.createElement("span", {
    className: "text-slate-500",
    title: "\uC5F4\uC744 \uBD84\uB2E8 \uC218\uB85C \uB098\uB204\uACE0 \uBD84\uB2E8 \uC0AC\uC774\uC5D0 \uD1B5\uB85C \uAC04\uACA9\uC744 \uB461\uB2C8\uB2E4 (1 = \uAD6C\uBD84 \uC5C6\uC74C)"
  }, "\uBD84\uB2E8:"), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => updateActiveClass(cls => ({
      ...cls,
      groups: Math.max(1, Math.min(cls.cols, cls.groups || 1) - 1)
    })),
    className: "w-6 h-6 rounded-md bg-white border border-slate-300 hover:bg-slate-50 font-bold cursor-pointer"
  }, "-"), /*#__PURE__*/React.createElement("span", {
    className: "w-4 text-center tabular-nums"
  }, Math.max(1, Math.min(activeClass.cols, activeClass.groups || 1))), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => updateActiveClass(cls => ({
      ...cls,
      groups: Math.min(cls.cols, Math.min(cls.cols, cls.groups || 1) + 1)
    })),
    className: "w-6 h-6 rounded-md bg-white border border-slate-300 hover:bg-slate-50 font-bold cursor-pointer"
  }, "+")), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => updateActiveClass(cls => ({
      ...cls,
      podiumTop: !cls.podiumTop
    })),
    className: "flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-200 transition-colors cursor-pointer"
  }, /*#__PURE__*/React.createElement(ArrowUpDown, {
    className: "w-4 h-4 text-indigo-600"
  }), /*#__PURE__*/React.createElement("span", null, "\uAD50\uD0C1 \uC2DC\uC810 \uBC18\uC804 (\uD604\uC7AC: ", activeClass.podiumTop ? '교탁 상단' : '교탁 하단', ")"))), /*#__PURE__*/React.createElement("p", {
    className: "text-xs text-slate-500 flex items-center gap-1.5"
  }, /*#__PURE__*/React.createElement(Info, {
    className: "w-4 h-4 text-indigo-500 shrink-0"
  }), /*#__PURE__*/React.createElement("span", null, "\uC6B0\uCE21 \uBA85\uB82C\uD45C\uC5D0\uC11C ", /*#__PURE__*/React.createElement("strong", null, "\uB4DC\uB798\uADF8"), " \uB610\uB294 ", /*#__PURE__*/React.createElement("strong", null, "\uD130\uCE58 \uC120\uD0DD \uD6C4 \uC88C\uC11D \uD074\uB9AD"), "\uC73C\uB85C \uBC30\uCE58\xB7\uB9DE\uBC14\uAFB8\uAE30"))), seatingTool === 'attendance' && /*#__PURE__*/React.createElement("div", {
    className: "flex flex-wrap items-center justify-between gap-3"
  }, /*#__PURE__*/React.createElement("div", {
    className: "flex flex-wrap items-center gap-2"
  }, /*#__PURE__*/React.createElement("div", {
    className: "flex items-center gap-1.5"
  }, /*#__PURE__*/React.createElement(Calendar, {
    className: "w-4 h-4 text-indigo-600"
  }), /*#__PURE__*/React.createElement("select", {
    value: activeClass.currentSession,
    onChange: e => updateActiveClass(cls => ({
      ...cls,
      currentSession: e.target.value
    })),
    className: "px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
  }, activeClass.sessions.length === 0 && /*#__PURE__*/React.createElement("option", {
    value: ""
  }, "\uCD9C\uACB0 \uB0A0\uC9DC \uC5C6\uC74C"), activeClass.sessions.map(sess => /*#__PURE__*/React.createElement("option", {
    key: sess,
    value: sess
  }, sess)))), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => setShowAddSessionModal(true),
    className: "flex items-center gap-1 px-3 py-2 rounded-xl text-xs font-bold bg-indigo-50 text-indigo-700 hover:bg-indigo-100 border border-indigo-200 cursor-pointer"
  }, /*#__PURE__*/React.createElement(Plus, {
    className: "w-3.5 h-3.5"
  }), /*#__PURE__*/React.createElement("span", null, "\uC9C0\uB09C \uB0A0\uC9DC \uCD94\uAC00")), activeClass.currentSession && /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => {
      const sess = activeClass.currentSession;
      setConfirmModal({
        title: `'${sess}' 출결 날짜를 삭제할까요?`,
        description: '이 날짜의 모든 학생 출결 기록이 지워집니다. 수업이 없던 날 자동으로 생긴 날짜를 지울 때 쓰세요. (오늘 날짜를 지워도 출결 탭을 다시 열면 새로 생깁니다.)',
        confirmLabel: '네, 이 날짜 삭제',
        onConfirm: () => {
          updateActiveClass(cls => {
            const sessions = cls.sessions.filter(s => s !== sess);
            const attendance = {};
            Object.entries(cls.attendance || {}).forEach(([stId, map]) => {
              const {
                [sess]: _removed,
                ...rest
              } = map || {};
              attendance[stId] = rest;
            });
            return {
              ...cls,
              sessions,
              attendance,
              currentSession: sessions[sessions.length - 1] || ''
            };
          });
          skipAutoSessionRef.current = `${activeClass.id}|${sess}`;
          setConfirmModal(null);
          showToast(`'${sess}' 출결 날짜를 삭제했습니다.`);
        }
      });
    },
    className: "flex items-center gap-1 px-3 py-2 rounded-xl text-xs font-semibold bg-white text-slate-500 hover:text-rose-600 hover:bg-rose-50 border border-slate-200 cursor-pointer"
  }, /*#__PURE__*/React.createElement(Trash2, {
    className: "w-3.5 h-3.5"
  }), /*#__PURE__*/React.createElement("span", null, "\uC774 \uB0A0\uC9DC \uC0AD\uC81C")), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: markAllPresentForSession,
    className: "flex items-center gap-1 px-3 py-2 rounded-xl text-xs font-semibold bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 cursor-pointer"
  }, /*#__PURE__*/React.createElement(CheckCircle2, {
    className: "w-3.5 h-3.5"
  }), /*#__PURE__*/React.createElement("span", null, "\uC804\uC6D0 \uCD9C\uC11D \uCC98\uB9AC"))), /*#__PURE__*/React.createElement("div", {
    className: "flex flex-wrap items-center gap-2 text-xs"
  }, /*#__PURE__*/React.createElement("span", {
    className: "px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 font-bold border border-emerald-200"
  }, "\uCD9C\uC11D ", sessionAttendanceSummary.present), /*#__PURE__*/React.createElement("span", {
    className: "px-2.5 py-1 rounded-lg bg-rose-50 text-rose-700 font-bold border border-rose-200"
  }, "\uACB0\uC11D ", sessionAttendanceSummary.absent), /*#__PURE__*/React.createElement("span", {
    className: "px-2.5 py-1 rounded-lg bg-amber-50 text-amber-700 font-bold border border-amber-200"
  }, "\uC9C0\uAC01 ", sessionAttendanceSummary.late), /*#__PURE__*/React.createElement("span", {
    className: "text-slate-300 hidden sm:inline"
  }, "|"), /*#__PURE__*/React.createElement("span", {
    className: "text-slate-600 font-medium"
  }, "\uCD1D ", activeClass.totalSessions, "\uC2DC\uC218 (\uACB0\uC11D", ' ', /*#__PURE__*/React.createElement("strong", {
    className: "text-rose-600"
  }, Math.floor(activeClass.totalSessions / 3), "\uD68C"), ' ', "\uC774\uC0C1 \uBBF8\uC774\uC218 \xB7 \uAD50\uC0AC \uC804\uC6A9 \uACBD\uACE0 \uD45C\uC2DC)"))), seatingTool === 'records' && /*#__PURE__*/React.createElement("div", {
    className: "flex flex-wrap items-center justify-between gap-3"
  }, /*#__PURE__*/React.createElement("div", {
    className: "flex items-center gap-2"
  }, /*#__PURE__*/React.createElement("span", {
    className: "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-50 text-indigo-700 text-xs sm:text-sm font-bold"
  }, /*#__PURE__*/React.createElement(Sparkles, {
    className: "w-4 h-4"
  }), /*#__PURE__*/React.createElement("span", null, "\uC88C\uC11D\uC744 \uD074\uB9AD\uD574 \uAD00\uCC30 \uBA54\uBAA8\xB7\uBCF4\uACE0\uC11C \uC0AC\uC9C4(\uC790\uB3D9 \uC555\uCD95)\xB7\uBC1C\uD45C \uB179\uC74C \uBC0F PIN \uCD08\uAE30\uD654\uB97C \uAD00\uB9AC\uD558\uC138\uC694"))), /*#__PURE__*/React.createElement("div", {
    className: "flex flex-wrap items-center gap-2"
  }, /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => setShowSeteukReview(true),
    title: "\uC138\uD2B9 \uC5D1\uC140\uC744 \uC62C\uB824 \uD559\uC0DD\uC774 \uD559\uC0DD \uD654\uBA74\uC5D0\uC11C \uD655\uC778(\uC774\uC0C1 \uC5C6\uC74C / \uC218\uC815 \uC694\uCCAD)\uD558\uAC8C \uD569\uB2C8\uB2E4",
    className: "flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border bg-indigo-600 text-white border-indigo-600 hover:bg-indigo-700 transition-colors cursor-pointer"
  }, /*#__PURE__*/React.createElement(FileSpreadsheet, {
    className: "w-4 h-4"
  }), /*#__PURE__*/React.createElement("span", null, "\uD559\uC0DD \uC138\uD2B9 \uD655\uC778\uBC1B\uAE30")), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => setHighlightNoRecord(v => !v),
    className: `flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${highlightNoRecord ? 'bg-amber-500 text-white border-amber-500' : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'}`
  }, /*#__PURE__*/React.createElement(Eye, {
    className: "w-4 h-4"
  }), /*#__PURE__*/React.createElement("span", null, highlightNoRecord ? '기록 없는 학생 강조 중' : '기록 0건 학생 강조하기')))), seatingTool === 'assessment' && /*#__PURE__*/React.createElement("div", {
    className: "space-y-3"
  }, /*#__PURE__*/React.createElement("div", {
    className: "flex flex-wrap items-center justify-between gap-3"
  }, /*#__PURE__*/React.createElement("div", {
    className: "flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200"
  }, /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => setAssessmentSubView('seating'),
    className: `flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-extrabold transition-all cursor-pointer ${assessmentSubView === 'seating' ? 'bg-white text-indigo-700 shadow-2xs' : 'text-slate-600 hover:text-slate-900'}`
  }, /*#__PURE__*/React.createElement(LayoutGrid, {
    className: "w-3.5 h-3.5"
  }), /*#__PURE__*/React.createElement("span", null, "\uC88C\uC11D\uD45C \uCC44\uC810 \uBDF0")), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => setAssessmentSubView('neis'),
    className: `flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-extrabold transition-all cursor-pointer ${assessmentSubView === 'neis' ? 'bg-white text-indigo-700 shadow-2xs' : 'text-slate-600 hover:text-slate-900'}`
  }, /*#__PURE__*/React.createElement(FileSpreadsheet, {
    className: "w-3.5 h-3.5"
  }), /*#__PURE__*/React.createElement("span", null, "\uB098\uC774\uC2A4(NEIS) \uC77C\uB78C\uD45C \uBDF0 (\uD559\uBC88\uC21C)"))), currentAssessment && /*#__PURE__*/React.createElement("div", {
    className: "flex items-center gap-2.5 bg-slate-50 px-3.5 py-1.5 rounded-xl border border-slate-200"
  }, /*#__PURE__*/React.createElement("span", {
    className: "text-xs font-bold text-slate-700"
  }, "[", currentAssessment.title, "] \uD559\uC0DD \uD654\uBA74 \uC0C1\uD0DC:"), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => {
      updateActiveClass(cls => ({
        ...cls,
        assessments: cls.assessments.map(a => a.id === currentAssessment.id ? {
          ...a,
          isPublic: !a.isPublic
        } : a)
      }));
      showToast(!currentAssessment.isPublic ? `'${currentAssessment.title}' 점수가 학생 화면에 공개되었습니다.` : `'${currentAssessment.title}' 점수가 '채점중 비공개'로 전환되었습니다.`);
    },
    className: `relative inline-flex h-6 w-11 items-center rounded-full transition-colors cursor-pointer ${currentAssessment.isPublic ? 'bg-emerald-500' : 'bg-slate-300'}`
  }, /*#__PURE__*/React.createElement("span", {
    className: `inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${currentAssessment.isPublic ? 'translate-x-6' : 'translate-x-1'}`
  })), /*#__PURE__*/React.createElement("span", {
    className: `text-xs font-extrabold ${currentAssessment.isPublic ? 'text-emerald-600' : 'text-slate-500'}`
  }, currentAssessment.isPublic ? '학생 공개' : '채점중 비공개'))), /*#__PURE__*/React.createElement("div", {
    className: "flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100"
  }, activeClass.assessments.map(asItem => {
    const isSel = asItem.id === selectedAssessmentId;
    return /*#__PURE__*/React.createElement("button", {
      key: asItem.id,
      type: "button",
      onClick: () => {
        setSelectedAssessmentId(asItem.id);
        setScoringStudentId(null);
      },
      className: `flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${isSel ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs' : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'}`
    }, /*#__PURE__*/React.createElement("span", null, asItem.title), /*#__PURE__*/React.createElement("span", {
      className: `text-[11px] px-1.5 py-0.2 rounded ${isSel ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-600'}`
    }, asItem.maxScore, "\uC810"), asItem.isPublic ? /*#__PURE__*/React.createElement(Eye, {
      className: `w-3.5 h-3.5 ${isSel ? 'text-emerald-200' : 'text-emerald-600'}`
    }) : /*#__PURE__*/React.createElement(EyeOff, {
      className: `w-3.5 h-3.5 ${isSel ? 'text-indigo-200' : 'text-slate-400'}`
    }));
  }), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => setShowAddAssessmentModal(true),
    className: "flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold text-indigo-600 hover:bg-indigo-50 border border-dashed border-indigo-300 cursor-pointer"
  }, /*#__PURE__*/React.createElement(Plus, {
    className: "w-3.5 h-3.5"
  }), /*#__PURE__*/React.createElement("span", null, "\uC0C8 \uD3C9\uAC00 \uC601\uC5ED"))), currentAssessment && /*#__PURE__*/React.createElement("div", {
    className: "flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100"
  }, /*#__PURE__*/React.createElement("div", {
    className: "flex flex-wrap items-center gap-2 text-xs"
  }, /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => setShowEditAssessmentModal(true),
    className: "flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-bold border cursor-pointer bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
  }, /*#__PURE__*/React.createElement(SlidersHorizontal, {
    className: "w-3.5 h-3.5"
  }), /*#__PURE__*/React.createElement("span", null, "\uC601\uC5ED \uC218\uC815\xB7\uC0AD\uC81C")), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => setShowReportSettings(true),
    className: `flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-bold border cursor-pointer ${currentReportOn ? 'bg-teal-50 text-teal-800 border-teal-200 hover:bg-teal-100' : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'}`
  }, /*#__PURE__*/React.createElement(Upload, {
    className: "w-3.5 h-3.5"
  }), /*#__PURE__*/React.createElement("span", null, currentReportOn ? '보고서 제출 받는 중 · 설정' : '보고서 파일 제출 받기 설정')), currentReportOn && /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("span", {
    className: "text-slate-600 font-semibold"
  }, currentAssessment.report.due ? `마감 ${fmtDateTime(currentAssessment.report.due)}` : '마감 없음'), /*#__PURE__*/React.createElement("span", {
    className: "px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 font-bold border border-emerald-200"
  }, "\uC81C\uCD9C", ' ', activeClass.students.filter(s => subOf(s.id)).length, "/", activeClass.students.length), !serverConnected && /*#__PURE__*/React.createElement("span", {
    className: "text-amber-700 font-bold"
  }, "\uC11C\uBC84 \uBBF8\uC5F0\uACB0: \uD559\uC0DD\uC774 \uC544\uC9C1 \uC81C\uCD9C\uD560 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4"))), /*#__PURE__*/React.createElement("div", {
    className: "flex flex-wrap items-center gap-2"
  }, serverConnected && currentReportOn && /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => pullFromServer(false),
    className: "flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-200 cursor-pointer",
    title: serverSubs.pulledAt ? `마지막 확인: ${serverSubs.pulledAt}` : ''
  }, /*#__PURE__*/React.createElement(RotateCcw, {
    className: "w-3.5 h-3.5"
  }), /*#__PURE__*/React.createElement("span", null, "\uC81C\uCD9C \uD604\uD669 \uC0C8\uB85C\uACE0\uCE68")), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: handleSeteukExport,
    disabled: seteukBusy,
    className: "flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-extrabold bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer disabled:opacity-60"
  }, /*#__PURE__*/React.createElement(FileSpreadsheet, {
    className: "w-3.5 h-3.5"
  }), /*#__PURE__*/React.createElement("span", null, seteukBusy ? '세특자료 만드는 중...' : '세특용으로 넘기기')))))), seatingTool === 'assessment' && assessmentSubView === 'neis' ? /*#__PURE__*/React.createElement(NeisRosterView, {
    cls: activeClass,
    selectedAssessmentId: selectedAssessmentId,
    subsIndex: subsIndex,
    onCopySuccess: (msg, type) => showToast(msg, type),
    onOpenStudentRecord: stId => setRecordModalStudentId(stId),
    onOpenScoreModal: stId => setScoringStudentId(stId)
  }) :
  /*#__PURE__*/
  /* 그 외 모든 경우: 메인 좌석표 캔버스 + (자리 배치 시 우측 미배치 명렬표) */
  React.createElement("div", {
    className: "flex flex-col lg:flex-row gap-4 items-start"
  }, /*#__PURE__*/React.createElement("div", {
    className: "flex-1 w-full bg-white p-4 sm:p-6 rounded-2xl border border-slate-200 shadow-2xs overflow-x-auto"
  }, activeClass.podiumTop && /*#__PURE__*/React.createElement("div", {
    className: "mb-5 flex justify-center"
  }, /*#__PURE__*/React.createElement("div", {
    className: "w-56 sm:w-72 py-2 rounded-xl bg-slate-800 text-white text-center text-xs sm:text-sm font-bold tracking-widest shadow-2xs"
  }, "\uAD50 \uD0C1 (\uCE60\uD310 \uBC29\uD5A5)")), /*#__PURE__*/React.createElement("div", {
    className: "grid gap-2.5 sm:gap-3 min-w-[540px]",
    style: {
      gridTemplateColumns: seatGridTemplate(activeClass.cols, aisleStarts)
    }
  }, displayRowIndices.map(r => displayColIndices.map(c => {
    const seatKey = `${r}-${c}`;
    const studentId = activeClass.seats[seatKey];
    const student = activeClass.students.find(s => s.id === studentId);

    // 빈 좌석
    if (!student) {
      const isTargetReady = seatingTool === 'arrange' && selectedSwapSource !== null;
      return /*#__PURE__*/React.createElement("div", {
        key: seatKey,
        onDragOver: e => e.preventDefault(),
        onDrop: e => {
          e.preventDefault();
          if (dragPayload && seatingTool === 'arrange') {
            placeOrSwapSeat(dragPayload, seatKey);
            showToast('빈 좌석에 학생을 배치했습니다.');
          }
        },
        onClick: () => handleSeatClick(seatKey, null),
        className: `h-24 sm:h-28 rounded-xl border-2 border-dashed flex flex-col items-center justify-center text-xs transition-all ${isTargetReady ? 'border-indigo-400 bg-indigo-50/70 text-indigo-600 cursor-pointer animate-pulse' : 'border-slate-200 bg-slate-50/60 text-slate-400'}`
      }, /*#__PURE__*/React.createElement("span", null, isTargetReady ? '여기에 배치' : '공석'));
    }
    const stats = getStudentAttendanceStats(activeClass, student.id);
    const currentStatus = activeClass.attendance[student.id]?.[activeClass.currentSession] || 'present';
    const stRecords = activeClass.records[student.id] || [];
    const memoCount = stRecords.filter(rec => rec.type === 'memo').length;
    const photoCount = stRecords.filter(rec => getRecordMedia(rec).some(m => m.kind === 'photo')).length;
    const audioCount = stRecords.filter(rec => getRecordMedia(rec).some(m => m.kind === 'audio')).length;
    const rawScore = currentAssessment?.scores?.[student.id];
    const isUnexamined = rawScore === null || rawScore === undefined;
    const isSelectedForSwap = seatingTool === 'arrange' && selectedSwapSource?.seatKey === seatKey;
    let cardStyle = 'bg-white border-slate-200 hover:border-indigo-400';
    if (seatingTool === 'attendance') {
      if (stats.riskLevel === 'danger') {
        cardStyle = 'bg-rose-50/70 border-rose-400 ring-1 ring-rose-300';
      } else if (stats.riskLevel === 'warning') {
        cardStyle = 'bg-amber-50/60 border-amber-300';
      } else {
        cardStyle = 'bg-white border-emerald-200 hover:border-emerald-400';
      }
    } else if (seatingTool === 'records' && highlightNoRecord) {
      if (stRecords.length === 0) {
        cardStyle = 'bg-amber-50 border-amber-400 ring-2 ring-amber-300/60';
      } else {
        cardStyle = 'bg-slate-50/70 border-slate-200 opacity-60';
      }
    } else if (isSelectedForSwap) {
      cardStyle = 'bg-indigo-50 border-indigo-600 ring-2 ring-indigo-400';
    }
    return /*#__PURE__*/React.createElement("div", {
      key: seatKey,
      draggable: seatingTool === 'arrange',
      onDragStart: () => {
        if (seatingTool === 'arrange') {
          setDragPayload({
            type: 'seat',
            seatKey,
            studentId: student.id
          });
        }
      },
      onDragOver: e => {
        if (seatingTool === 'arrange') e.preventDefault();
      },
      onDrop: e => {
        e.preventDefault();
        if (dragPayload && seatingTool === 'arrange') {
          placeOrSwapSeat(dragPayload, seatKey);
          showToast('좌석 배치가 변경되었습니다.');
        }
      },
      onClick: () => handleSeatClick(seatKey, student),
      className: `relative h-24 sm:h-28 p-2.5 rounded-xl border-2 flex flex-col justify-between transition-all select-none cursor-pointer shadow-2xs hover:shadow-sm ${cardStyle}`
    }, /*#__PURE__*/React.createElement("div", {
      className: "flex items-center justify-between gap-1"
    }, /*#__PURE__*/React.createElement("span", {
      className: "text-[11px] font-bold text-slate-500 tabular-nums"
    }, student.studentId), seatingTool === 'arrange' && /*#__PURE__*/React.createElement("button", {
      type: "button",
      title: "\uC88C\uC11D \uBE44\uC6B0\uAE30 (\uBA85\uB82C\uB85C \uC774\uB3D9)",
      onClick: e => {
        e.stopPropagation();
        handleUnseatStudent(seatKey);
      },
      className: "p-0.5 rounded hover:bg-rose-100 text-slate-400 hover:text-rose-600 transition-colors cursor-pointer"
    }, /*#__PURE__*/React.createElement(X, {
      className: "w-3.5 h-3.5"
    })), seatingTool === 'attendance' && /*#__PURE__*/React.createElement("span", {
      className: `px-1.5 py-0.5 rounded-md text-[10px] font-extrabold ${currentStatus === 'present' ? 'bg-emerald-100 text-emerald-700' : currentStatus === 'absent' ? 'bg-rose-600 text-white' : 'bg-amber-500 text-white'}`
    }, currentStatus === 'present' ? '출석' : currentStatus === 'absent' ? '결석' : '지각'), seatingTool === 'records' && stRecords.length > 0 && /*#__PURE__*/React.createElement("span", {
      className: "px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-indigo-100 text-indigo-700"
    }, stRecords.length, "\uAC74"), seatingTool === 'assessment' && currentAssessment && (isUnexamined ? /*#__PURE__*/React.createElement("span", {
      className: "px-1.5 py-0.5 rounded-md text-[10px] font-extrabold bg-slate-200 text-slate-700"
    }, "\uBBF8\uC751\uC2DC(-)") : /*#__PURE__*/React.createElement("span", {
      className: "px-1.5 py-0.5 rounded-md text-[11px] font-extrabold bg-indigo-600 text-white tabular-nums"
    }, rawScore, "/", currentAssessment.maxScore))), /*#__PURE__*/React.createElement("div", {
      className: "text-center"
    }, /*#__PURE__*/React.createElement("div", {
      className: "font-extrabold text-sm sm:text-base text-slate-900 tracking-tight truncate"
    }, student.name), seatingTool === 'assessment' && currentReportOn && (() => {
      const sub = subOf(student.id);
      return /*#__PURE__*/React.createElement("span", {
        className: `inline-block mt-0.5 px-1.5 rounded text-[10px] font-extrabold ${!sub ? 'bg-slate-100 text-slate-500' : sub.late ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-700'}`
      }, !sub ? '보고서 미제출' : sub.late ? '늦은 제출' : '보고서 제출');
    })()), /*#__PURE__*/React.createElement("div", {
      className: "flex items-center justify-between text-[10px] sm:text-[11px]"
    }, seatingTool === 'attendance' ? /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("span", {
      className: `font-bold tabular-nums ${stats.riskLevel === 'danger' ? 'text-rose-600' : stats.riskLevel === 'warning' ? 'text-amber-700' : 'text-slate-500'}`
    }, "\uACB0\uC11D ", stats.absent, "\uD68C"), /*#__PURE__*/React.createElement("span", {
      className: `px-1.5 py-0.2 rounded font-extrabold tabular-nums ${stats.riskLevel === 'danger' ? 'bg-rose-100 text-rose-700' : stats.riskLevel === 'warning' ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600'}`,
      title: "\uAD50\uC0AC \uC804\uC6A9: \uBBF8\uC774\uC218 \uAE30\uC900(1/3 \uACB0\uC11D)\uAE4C\uC9C0 \uB0A8\uC740 \uD5C8\uC6A9 \uACB0\uC11D \uC218"
    }, "\uC5EC\uC720 ", Math.max(0, stats.remainingAbsences), "\uD68C")) : seatingTool === 'assessment' && currentAssessment ? /*#__PURE__*/React.createElement("div", {
      className: "w-full flex items-center justify-between gap-1",
      onClick: e => e.stopPropagation()
    }, /*#__PURE__*/React.createElement("button", {
      type: "button",
      onClick: () => {
        const base = isUnexamined ? 0 : rawScore;
        updateActiveClass(cls => ({
          ...cls,
          assessments: cls.assessments.map(a => a.id === currentAssessment.id ? {
            ...a,
            scores: {
              ...a.scores,
              [student.id]: Math.max(0, base - 1)
            }
          } : a)
        }));
      },
      className: "px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 font-bold text-slate-700 cursor-pointer"
    }, "-1"), /*#__PURE__*/React.createElement("button", {
      type: "button",
      onClick: () => setScoringStudentId(student.id),
      className: "text-[10px] text-indigo-600 font-bold hover:underline cursor-pointer"
    }, "\uC810\uC218\xB7\uBBF8\uC751\uC2DC"), /*#__PURE__*/React.createElement("button", {
      type: "button",
      onClick: () => {
        const base = isUnexamined ? 0 : rawScore;
        updateActiveClass(cls => ({
          ...cls,
          assessments: cls.assessments.map(a => a.id === currentAssessment.id ? {
            ...a,
            scores: {
              ...a.scores,
              [student.id]: Math.min(currentAssessment.maxScore, base + 1)
            }
          } : a)
        }));
      },
      className: "px-2 py-0.5 rounded bg-indigo-50 hover:bg-indigo-100 font-bold text-indigo-700 cursor-pointer"
    }, "+1")) : /*#__PURE__*/React.createElement("div", {
      className: "w-full flex items-center justify-center gap-1.5 text-slate-500"
    }, /*#__PURE__*/React.createElement("span", null, "\uD83D\uDCDD", memoCount), /*#__PURE__*/React.createElement("span", null, "\uD83D\uDCF7", photoCount), /*#__PURE__*/React.createElement("span", null, "\uD83C\uDF99\uFE0F", audioCount))));
  })).map((rowCells, ri) => withAisles(rowCells, aisleStarts, ri))), !activeClass.podiumTop && /*#__PURE__*/React.createElement("div", {
    className: "mt-5 flex justify-center"
  }, /*#__PURE__*/React.createElement("div", {
    className: "w-56 sm:w-72 py-2 rounded-xl bg-slate-800 text-white text-center text-xs sm:text-sm font-bold tracking-widest shadow-2xs"
  }, "\uAD50 \uD0C1 (\uCE60\uD310 \uBC29\uD5A5)"))), seatingTool === 'arrange' && /*#__PURE__*/React.createElement("aside", {
    className: "w-full lg:w-72 bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs shrink-0"
  }, /*#__PURE__*/React.createElement("div", {
    className: "flex items-center justify-between mb-3"
  }, /*#__PURE__*/React.createElement("h3", {
    className: "font-extrabold text-sm text-slate-900 flex items-center gap-1.5"
  }, /*#__PURE__*/React.createElement(Users, {
    className: "w-4 h-4 text-indigo-600"
  }), /*#__PURE__*/React.createElement("span", null, "\uBBF8\uBC30\uCE58 \uD559\uC0DD \uBA85\uB82C")), /*#__PURE__*/React.createElement("span", {
    className: "px-2 py-0.5 rounded-full text-xs font-bold bg-indigo-50 text-indigo-700"
  }, unseatedStudents.length, "\uBA85")), unseatedStudents.length === 0 ? /*#__PURE__*/React.createElement("div", {
    className: "py-8 text-center text-xs text-slate-400 bg-slate-50 rounded-xl border border-dashed border-slate-200"
  }, "\uBAA8\uB4E0 \uC218\uAC15\uC0DD\uC774 \uC88C\uC11D\uC5D0 \uBC30\uCE58\uB418\uC5C8\uC2B5\uB2C8\uB2E4.") : /*#__PURE__*/React.createElement("div", {
    className: "space-y-2 max-h-[420px] overflow-y-auto pr-1"
  }, unseatedStudents.map(st => {
    const isSelected = selectedSwapSource?.type === 'roster' && selectedSwapSource?.studentId === st.id;
    return /*#__PURE__*/React.createElement("div", {
      key: st.id,
      draggable: true,
      onDragStart: () => setDragPayload({
        type: 'roster',
        studentId: st.id
      }),
      onClick: () => setSelectedSwapSource(isSelected ? null : {
        type: 'roster',
        studentId: st.id
      }),
      className: `flex items-center justify-between p-2.5 rounded-xl border text-xs font-bold cursor-grab active:cursor-grabbing transition-all ${isSelected ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs' : 'bg-slate-50 hover:bg-indigo-50 text-slate-800 border-slate-200'}`
    }, /*#__PURE__*/React.createElement("div", {
      className: "flex items-center gap-2"
    }, /*#__PURE__*/React.createElement("span", {
      className: `tabular-nums ${isSelected ? 'text-indigo-200' : 'text-slate-500'}`
    }, st.studentId), /*#__PURE__*/React.createElement("span", null, st.name)), /*#__PURE__*/React.createElement("span", {
      className: `text-[10px] px-1.5 py-0.5 rounded ${isSelected ? 'bg-white/20 text-white' : 'bg-white text-slate-500 border border-slate-200'}`
    }, isSelected ? '좌석 클릭' : '드래그/선택'));
  }))))), teacherSection === 'notices' && activeClass && /*#__PURE__*/React.createElement(TeacherNoticesView, {
    classes: data.classes,
    activeClassId: activeClass.id,
    notices: data.notices,
    onAddNotice: newNotice => {
      setData(prev => ({
        ...prev,
        notices: [newNotice, ...prev.notices]
      }));
      showToast('수업 공지가 등록되었습니다.');
    },
    onTogglePin: noticeId => {
      setData(prev => ({
        ...prev,
        notices: prev.notices.map(n => n.id === noticeId ? {
          ...n,
          isPinned: !n.isPinned
        } : n)
      }));
    },
    onDeleteNotice: noticeId => {
      setData(prev => ({
        ...prev,
        notices: prev.notices.filter(n => n.id !== noticeId)
      }));
      showToast('공지사항이 삭제되었습니다.');
    }
  })) : null, /*#__PURE__*/React.createElement("footer", {
    className: "py-4 text-center text-[11px] text-slate-400 select-none"
  }, "by. \uC2DC\uD604\uC324"), recordModalStudentId && activeClass && /*#__PURE__*/React.createElement(StudentRecordModal, {
    cls: activeClass,
    student: activeClass.students.find(s => s.id === recordModalStudentId),
    onClose: () => setRecordModalStudentId(null),
    onError: msg => showToast(msg, 'error'),
    onAddRecord: (studentId, newRec) => {
      updateActiveClass(cls => ({
        ...cls,
        records: {
          ...cls.records,
          [studentId]: [newRec, ...(cls.records[studentId] || [])]
        }
      }));
      showToast('학생 관찰 기록이 저장되었습니다.');
    },
    onDeleteRecord: (studentId, recId) => {
      const target = (activeClass.records[studentId] || []).find(r => r.id === recId);
      if (target) {
        getRecordMedia(target).forEach(m => {
          if (m.key) mediaDelete(m.key).catch(() => {});
        });
      }
      updateActiveClass(cls => ({
        ...cls,
        records: {
          ...cls.records,
          [studentId]: (cls.records[studentId] || []).filter(r => r.id !== recId)
        }
      }));
      showToast('기록이 삭제되었습니다.');
    },
    onResetStudentPin: studentId => {
      updateActiveClass(cls => ({
        ...cls,
        students: cls.students.map(st => st.id === studentId ? {
          ...st,
          pin: undefined,
          pinHash: null,
          pinChanged: false
        } : st)
      }));
      if (serverConnected) {
        callServer(serverCfg, 'teacher.resetPin', {
          classId: activeClass.id,
          studentKey: studentId
        }).then(() => showToast("학생 PIN이 이 기기와 서버 모두에서 '0000'으로 초기화되었습니다.")).catch(e => showToast(`이 기기에서는 초기화했지만 서버 초기화는 실패했습니다: ${e.message}`, 'error'));
      } else {
        showToast("학생 비밀번호가 초기값 '0000'으로 초기화되었습니다.");
      }
    }
  }), scoringStudentId && activeClass && currentAssessment && /*#__PURE__*/React.createElement(ScoreEntryModal, {
    student: activeClass.students.find(s => s.id === scoringStudentId),
    assessment: currentAssessment,
    onClose: () => setScoringStudentId(null),
    onSaveScore: (studentId, scoreValue) => {
      updateActiveClass(cls => ({
        ...cls,
        assessments: cls.assessments.map(a => a.id === currentAssessment.id ? {
          ...a,
          scores: {
            ...a.scores,
            [studentId]: scoreValue
          }
        } : a)
      }));
      setScoringStudentId(null);
      showToast(scoreValue === null ? '미응시(-) 상태로 처리되었습니다. (0점과 구분됨)' : `수행평가 점수(${scoreValue}점)가 저장되었습니다.`);
    }
  }), showReportSettings && currentAssessment && /*#__PURE__*/React.createElement(ReportSettingsModal, {
    assessment: currentAssessment,
    serverConnected: serverConnected,
    onClose: () => setShowReportSettings(false),
    onSave: report => {
      updateActiveClass(cls => ({
        ...cls,
        assessments: cls.assessments.map(a => a.id === currentAssessment.id ? {
          ...a,
          report
        } : a)
      }));
      setShowReportSettings(false);
      showToast(report.enabled ? `'${currentAssessment.title}' 보고서 제출 설정을 저장했습니다.${serverConnected ? ' 잠시 뒤 학생 화면에 반영됩니다.' : ''}` : `'${currentAssessment.title}' 보고서 제출을 닫았습니다.`);
    }
  }), seteukResult && /*#__PURE__*/React.createElement(SeteukResultModal, {
    result: seteukResult,
    onClose: () => setSeteukResult(null),
    onCopied: (m, t) => showToast(m, t)
  }), showSeteukReview && activeClass && /*#__PURE__*/React.createElement(SeteukReviewModal, {
    cls: activeClass,
    serverCfg: serverCfg,
    serverConnected: serverConnected,
    onToast: (m, t) => showToast(m, t),
    onClose: () => setShowSeteukReview(false),
    askConfirm: opts => setConfirmModal({
      ...opts,
      onConfirm: () => {
        setConfirmModal(null);
        opts.onConfirm();
      }
    })
  }), showAddAssessmentModal && /*#__PURE__*/React.createElement(AddAssessmentModal, {
    onClose: () => setShowAddAssessmentModal(false),
    onCreate: (title, maxScore, isPublic) => {
      const newId = `as-${Date.now()}`;
      updateActiveClass(cls => {
        const initialScores = {};
        cls.students.forEach(s => {
          initialScores[s.id] = null; // 신규 영역은 기본 미응시(-) 상태로 시작해 0점 오기입 방지
        });
        return {
          ...cls,
          assessments: [...cls.assessments, {
            id: newId,
            title,
            maxScore,
            isPublic,
            scores: initialScores
          }]
        };
      });
      setSelectedAssessmentId(newId);
      setShowAddAssessmentModal(false);
      showToast(`'${title}' 평가 영역이 추가되었습니다. (기본 상태: 미응시)`);
    }
  }), showEditAssessmentModal && currentAssessment && /*#__PURE__*/React.createElement(AddAssessmentModal, {
    key: currentAssessment.id,
    initial: currentAssessment,
    onClose: () => setShowEditAssessmentModal(false),
    onCreate: (title, maxScore, isPublic) => {
      const editId = currentAssessment.id;
      updateActiveClass(cls => ({
        ...cls,
        assessments: cls.assessments.map(a => a.id === editId ? {
          ...a,
          title,
          maxScore,
          isPublic
        } : a)
      }));
      setShowEditAssessmentModal(false);
      showToast(`'${title}' 평가 영역을 수정했습니다.`);
    },
    onDelete: () => {
      const target = currentAssessment;
      const scored = Object.values(target.scores || {}).filter(v => typeof v === 'number').length;
      setShowEditAssessmentModal(false);
      setConfirmModal({
        title: `'${target.title}' 평가 영역을 삭제할까요?`,
        description: `이 영역과 학생 ${scored}명의 점수${target.report?.enabled ? ', 보고서 제출 설정' : ''}이(가) 지워지고 되돌릴 수 없습니다. 학생이 이미 낸 보고서 파일은 드라이브에 그대로 남습니다. 서버가 연결돼 있으면 학생 화면에서도 사라집니다.`,
        confirmLabel: '네, 영역 삭제',
        onConfirm: () => {
          updateActiveClass(cls => ({
            ...cls,
            assessments: cls.assessments.filter(a => a.id !== target.id)
          }));
          setScoringStudentId(null);
          setConfirmModal(null);
          showToast(`'${target.title}' 평가 영역을 삭제했습니다.`);
        }
      });
    }
  }), showBulkRosterModal && /*#__PURE__*/React.createElement(BulkRosterModal, {
    onClose: () => setShowBulkRosterModal(false),
    onImport: parsedList => {
      // 같은 학번이 여러 번 붙여넣어지면 마지막 줄 기준
      const nameBySid = new Map(parsedList.map(p => [p.studentId, p.name]));
      const existingSids = new Set(activeClass.students.map(s => s.studentId));
      const stamp = Date.now();
      const newStudents = [...nameBySid.entries()].filter(([sid]) => !existingSids.has(sid)).map(([sid, name], i) => ({
        id: `st-${stamp}-${i}-${Math.random().toString(36).slice(2, 6)}`,
        studentId: sid,
        name,
        pinHash: null,
        pinChanged: false
      }));
      updateActiveClass(cls => {
        const currentSids = new Set(cls.students.map(s => s.studentId));
        const updated = cls.students.map(s => nameBySid.has(s.studentId) ? {
          ...s,
          name: nameBySid.get(s.studentId)
        } : s);
        return {
          ...cls,
          students: [...updated, ...newStudents.filter(s => !currentSids.has(s.studentId))]
        };
      });
      showToast(`${nameBySid.size}명 처리 완료 (신규 ${newStudents.length}명 추가됨)`);
      setShowBulkRosterModal(false);
    }
  }), showClassSettings && activeClass && /*#__PURE__*/React.createElement(ClassSettingsModal, {
    cls: activeClass,
    classCount: data.classes.length,
    onClose: () => setShowClassSettings(false),
    onSaveInfo: (name, totalSessions) => {
      updateActiveClass(cls => ({
        ...cls,
        name,
        totalSessions
      }));
      showToast('분반 정보를 저장했습니다.');
    },
    onUpdateStudent: (studentKey, studentId, name) => {
      updateActiveClass(cls => ({
        ...cls,
        students: cls.students.map(s => s.id === studentKey ? {
          ...s,
          studentId,
          name
        } : s)
      }));
      showToast(`${studentId} ${name} 학생 정보를 고쳤습니다.`);
    },
    onDeleteStudent: student => {
      setConfirmModal({
        title: `${student.studentId} ${student.name} 학생을 명렬에서 삭제할까요?`,
        description: '이 학생의 좌석, 출결, 수행평가 점수, 세특 기록(사진·음성 포함)이 함께 지워지고 되돌릴 수 없습니다. 서버가 연결돼 있으면 학생 화면 로그인도 막힙니다. 이미 제출된 보고서 파일은 드라이브에 남습니다.',
        confirmLabel: '네, 학생 삭제',
        onConfirm: () => {
          (activeClass.records[student.id] || []).forEach(r => getRecordMedia(r).forEach(m => m.key && mediaDelete(m.key).catch(() => {})));
          updateActiveClass(cls => removeStudentsFromClass(cls, [student.id]));
          setConfirmModal(null);
          showToast(`${student.studentId} ${student.name} 학생을 삭제했습니다.`);
        }
      });
    },
    onReplaceRoster: parsedList => {
      setConfirmModal({
        title: `명렬을 통째로 바꿀까요? (새 학생 ${parsedList.length}명)`,
        description: `지금 학생 ${activeClass.students.length}명과 그 학생들의 좌석·출결·차시 목록·수행평가 점수·세특 기록(사진·음성 포함)을 모두 지우고 새 명렬로 시작합니다. 분반 이름, 좌석 틀, 평가 영역 이름은 남습니다. 되돌릴 수 없으니 필요하면 먼저 백업하세요.`,
        confirmLabel: '네, 명렬 통째로 바꾸기',
        onConfirm: () => {
          Object.values(activeClass.records || {}).forEach(recs => recs.forEach(r => getRecordMedia(r).forEach(m => m.key && mediaDelete(m.key).catch(() => {}))));
          const stamp = Date.now();
          updateActiveClass(cls => {
            const students = parsedList.map((p, i) => ({
              id: `st-${stamp}-${i}-${Math.random().toString(36).slice(2, 6)}`,
              studentId: p.studentId,
              name: p.name,
              pinHash: null,
              pinChanged: false
            }));
            // 좌석은 미배치로 시작 (오른쪽 미배치 명렬에서 직접 배치)
            return {
              ...cls,
              students,
              seats: {},
              sessions: [],
              currentSession: '',
              attendance: {},
              records: {},
              assessments: cls.assessments.map(a => ({
                ...a,
                scores: {}
              }))
            };
          });
          setConfirmModal(null);
          setShowClassSettings(false);
          showToast(`새 명렬 ${parsedList.length}명으로 바꿨습니다. 좌석은 [자리 배치]에서 직접 배치해 주세요.`);
        }
      });
    },
    onDeleteClass: () => {
      setConfirmModal({
        title: `'${activeClass.name}' 분반을 삭제할까요?`,
        description: `이 분반의 학생 ${activeClass.students.length}명과 좌석·출결·수행평가·세특 기록(사진·음성 포함)이 모두 지워지고 되돌릴 수 없습니다. 이 분반에만 올린 공지도 함께 지워집니다.`,
        confirmLabel: '네, 분반 삭제',
        onConfirm: () => {
          const removedId = activeClass.id;
          Object.values(activeClass.records || {}).forEach(recs => recs.forEach(r => getRecordMedia(r).forEach(m => m.key && mediaDelete(m.key).catch(() => {}))));
          const remaining = data.classes.filter(c => c.id !== removedId);
          setData(prev => ({
            ...prev,
            classes: prev.classes.filter(c => c.id !== removedId),
            notices: prev.notices.map(n => ({
              ...n,
              classIds: n.classIds.filter(id => id !== removedId)
            })).filter(n => n.classIds.length > 0)
          }));
          setActiveClassId(remaining[0]?.id);
          setConfirmModal(null);
          setShowClassSettings(false);
          showToast('분반을 삭제했습니다.');
        }
      });
    }
  }), showAddClassModal && /*#__PURE__*/React.createElement(AddClassModal, {
    onClose: () => setShowAddClassModal(false),
    onCreate: newClassObj => {
      setData(prev => ({
        ...prev,
        classes: [...prev.classes, newClassObj]
      }));
      setActiveClassId(newClassObj.id);
      setShowAddClassModal(false);
      showToast(`'${newClassObj.name}' 분반이 생성되었습니다.`);
    }
  }), showAddSessionModal && activeClass && /*#__PURE__*/React.createElement(AddSessionModal, {
    onClose: () => setShowAddSessionModal(false),
    onAdd: sessionLabel => {
      if (activeClass.sessions.includes(sessionLabel)) {
        updateActiveClass(cls => ({
          ...cls,
          currentSession: sessionLabel
        }));
        setShowAddSessionModal(false);
        showToast(`'${sessionLabel}'은(는) 이미 있는 날짜라 그 날짜를 선택했습니다.`);
        return;
      }
      updateActiveClass(cls => {
        if (cls.sessions.includes(sessionLabel)) return cls;
        const nextAtt = {
          ...cls.attendance
        };
        cls.students.forEach(st => {
          nextAtt[st.id] = {
            ...(nextAtt[st.id] || {}),
            [sessionLabel]: 'present'
          };
        });
        return {
          ...cls,
          sessions: sortSessions([...cls.sessions, sessionLabel]),
          currentSession: sessionLabel,
          attendance: nextAtt
        };
      });
      setShowAddSessionModal(false);
      showToast(`'${sessionLabel}' 출결 날짜가 추가되었습니다.`);
    }
  }), showDbBackupModal && /*#__PURE__*/React.createElement(SecurityBackupModal, {
    onClose: () => setShowDbBackupModal(false),
    serverCfg: serverCfg,
    syncStatus: syncStatus,
    onConnectServer: async (url, key) => {
      const cfg = {
        ...serverCfgRef.current,
        url,
        key
      };
      const r = await callServer(cfg, 'teacher.ping');
      const next = {
        ...cfg,
        verified: true
      };
      serverCfgRef.current = next;
      setServerCfg(next);
      showToast('서버에 연결되었습니다. 학생용 데이터를 올립니다.');
      await pushToServer(false);
      await pullFromServer(true);
      return r;
    },
    onDisconnectServer: () => {
      setServerCfg(c => ({
        ...c,
        verified: false
      }));
      setSyncStatus({
        state: 'idle',
        message: ''
      });
      setInitialSyncDone(false);
      setSyncConflict(null);
      clearTimeout(stateSaveTimerRef.current);
      showToast('서버 연결을 끊었습니다. 학생 화면은 마지막으로 올린 내용으로 남아 있습니다.');
    },
    onToggleAutoPush: v => setServerCfg(c => ({
      ...c,
      autoPush: v
    })),
    onPushNow: () => pushToServer(false),
    onCopy: async (text, label) => {
      const ok = await copyTextToClipboard(text);
      showToast(ok ? `${label}을(를) 복사했습니다.` : '복사에 실패했습니다.', ok ? 'success' : 'error');
    },
    onChangeTeacherPassword: async (currentPw, newPw) => {
      const ok = await verifyTeacherPassword(data, currentPw);
      if (!ok) return '현재 비밀번호가 일치하지 않습니다.';
      const salt = randomSalt();
      const hash = await hashTeacherPassword(newPw, salt);
      setData(prev => ({
        ...prev,
        teacherSalt: salt,
        teacherPasswordHash: hash
      }));
      showToast('교사 모드 잠금 비밀번호가 변경되었습니다.');
      return null;
    },
    onExportJsonBackup: async () => {
      try {
        // 사진·음성은 IndexedDB에서 꺼내 백업 파일 안에 함께 담음
        const exportData = JSON.parse(JSON.stringify(data));
        let missing = 0;
        for (const cls of exportData.classes) {
          for (const recs of Object.values(cls.records || {})) {
            for (const rec of recs) {
              for (const m of rec.media || []) {
                if (m.key) {
                  const url = await mediaGetOrFetch(m.key);
                  if (url) m.dataUrl = url;else missing++;
                }
              }
            }
          }
        }
        const blob = new Blob([JSON.stringify(exportData, null, 2)], {
          type: 'application/json;charset=utf-8;'
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `CLASS_학기말백업_${formatKstDate()}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        showToast(missing > 0 ? `백업 파일을 내려받았지만 사진·음성 ${missing}개를 찾지 못했습니다.` : '학기말 전체 백업(JSON) 파일이 다운로드되었습니다. 교육청 구글 드라이브에 보관하세요.', missing > 0 ? 'error' : 'success');
      } catch (err) {
        console.error(err);
        showToast('백업 파일을 만드는 중 오류가 발생했습니다.', 'error');
      }
    },
    onResetSemesterData: () => {
      setShowDbBackupModal(false);
      setConfirmModal({
        title: '학기말 학생 데이터를 초기화할까요? (2단계 최종 확인)',
        description: '모든 분반의 학생 명렬·좌석·출결·수행평가 점수·세특 기록(사진·음성 포함)을 지웁니다. 분반 이름, 좌석 틀, 총 시수, 평가 영역 이름과 공지, 교사 비밀번호는 남습니다. 백업(JSON)을 먼저 내려받으셨는지 확인해 주세요. 되돌릴 수 없습니다.',
        confirmLabel: '네, 전체 데이터 초기화 실행',
        onConfirm: () => {
          setData(prev => ({
            ...prev,
            classes: prev.classes.map(cls => ({
              ...cls,
              students: [],
              seats: {},
              sessions: [],
              currentSession: '',
              attendance: {},
              records: {},
              assessments: cls.assessments.map(a => ({
                ...a,
                scores: {}
              }))
            }))
          }));
          mediaClearAll().catch(() => {});
          setRecordModalStudentId(null);
          setScoringStudentId(null);
          setConfirmModal(null);
          showToast('학기말 학생 데이터가 초기화되었습니다.');
        }
      });
    }
  }), syncConflict && conflictOpen && appMode === 'teacher' && isTeacherUnlocked && /*#__PURE__*/React.createElement("div", {
    className: "fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
  }, /*#__PURE__*/React.createElement("div", {
    className: "bg-white rounded-2xl max-w-md w-full p-6 shadow-xl border border-slate-200 space-y-4"
  }, /*#__PURE__*/React.createElement("div", {
    className: "flex items-start gap-3"
  }, /*#__PURE__*/React.createElement("div", {
    className: "w-10 h-10 rounded-xl bg-amber-100 text-amber-600 flex items-center justify-center shrink-0"
  }, /*#__PURE__*/React.createElement(AlertTriangle, {
    className: "w-5 h-5"
  })), /*#__PURE__*/React.createElement("div", {
    className: "space-y-1"
  }, /*#__PURE__*/React.createElement("h3", {
    className: "font-extrabold text-base text-slate-900"
  }, syncConflict.firstConnect ? '서버에 다른 기기의 수업 데이터가 있어요. 불러올까요?' : '다른 기기에서 바뀐 내용이 있어요. 불러올까요?'), /*#__PURE__*/React.createElement("p", {
    className: "text-xs sm:text-sm text-slate-600 leading-relaxed"
  }, "\uC11C\uBC84 \uCD5C\uC2E0\uBCF8: ", /*#__PURE__*/React.createElement("strong", null, syncConflict.device || '다른 기기'), syncConflict.savedAt ? ` · ${syncConflict.savedAt}` : '', " \uC800\uC7A5", /*#__PURE__*/React.createElement("br", null), syncConflict.firstConnect ? '불러오면 이 기기에 있던 데이터는 서버 내용으로 바뀝니다.' : '불러오면 이 기기에서 아직 저장하지 못한 변경은 사라집니다.', ' ', "\uC774 \uAE30\uAE30 \uB0B4\uC6A9\uC774 \uB9DE\uB2E4\uBA74 [\uC774 \uAE30\uAE30 \uB0B4\uC6A9\uC73C\uB85C \uC800\uC7A5]\uC744 \uB204\uB974\uC138\uC694. (\uADF8\uB7EC\uBA74 \uC11C\uBC84 \uCD5C\uC2E0\uBCF8\uC774 \uC774 \uAE30\uAE30 \uB0B4\uC6A9\uC73C\uB85C \uBC14\uB01D\uB2C8\uB2E4)"))), /*#__PURE__*/React.createElement("div", {
    className: "flex flex-wrap justify-end gap-2 pt-2"
  }, /*#__PURE__*/React.createElement("button", {
    type: "button",
    disabled: conflictBusy,
    onClick: () => setConflictOpen(false),
    className: "px-3 py-2 rounded-xl text-xs sm:text-sm font-bold text-slate-500 hover:bg-slate-100 cursor-pointer disabled:opacity-60"
  }, "\uB098\uC911\uC5D0"), /*#__PURE__*/React.createElement("button", {
    type: "button",
    disabled: conflictBusy,
    onClick: async () => {
      setConflictBusy(true);
      try {
        const ok = await saveStateNow(true);
        if (ok) showToast('이 기기 내용으로 서버에 저장했습니다.');else showToast('저장하지 못했습니다. 인터넷 연결을 확인해 주세요.', 'error');
      } finally {
        setConflictBusy(false);
      }
    },
    className: "px-3 py-2 rounded-xl text-xs sm:text-sm font-bold bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-60"
  }, "\uC774 \uAE30\uAE30 \uB0B4\uC6A9\uC73C\uB85C \uC800\uC7A5"), /*#__PURE__*/React.createElement("button", {
    type: "button",
    disabled: conflictBusy,
    onClick: async () => {
      setConflictBusy(true);
      try {
        const r = syncConflict.state ? syncConflict : await callServer(serverCfgRef.current, 'teacher.loadState');
        await applyServerState(r);
        showToast('서버의 최신 내용을 불러왔습니다.');
      } catch (e) {
        showToast(e.message, 'error');
      } finally {
        setConflictBusy(false);
      }
    },
    className: "px-3 py-2 rounded-xl text-xs sm:text-sm font-bold bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer disabled:opacity-60"
  }, "\uC11C\uBC84 \uB0B4\uC6A9 \uBD88\uB7EC\uC624\uAE30")))), confirmModal && /*#__PURE__*/React.createElement("div", {
    className: "fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
  }, /*#__PURE__*/React.createElement("div", {
    className: "bg-white rounded-2xl max-w-md w-full p-6 shadow-xl border border-slate-200 space-y-4"
  }, /*#__PURE__*/React.createElement("div", {
    className: "flex items-start gap-3"
  }, /*#__PURE__*/React.createElement("div", {
    className: "w-10 h-10 rounded-xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0"
  }, /*#__PURE__*/React.createElement(AlertTriangle, {
    className: "w-5 h-5"
  })), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("h3", {
    className: "font-extrabold text-base text-slate-900"
  }, confirmModal.title), /*#__PURE__*/React.createElement("p", {
    className: "text-xs sm:text-sm text-slate-600 mt-1 leading-relaxed"
  }, confirmModal.description))), /*#__PURE__*/React.createElement("div", {
    className: "flex justify-end gap-2 pt-2"
  }, /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => setConfirmModal(null),
    className: "px-4 py-2 rounded-xl text-xs sm:text-sm font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
  }, "\uCDE8\uC18C"), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: confirmModal.onConfirm,
    className: "px-4 py-2 rounded-xl text-xs sm:text-sm font-bold bg-rose-600 text-white hover:bg-rose-700 cursor-pointer"
  }, confirmModal.confirmLabel || '확인')))), toast && /*#__PURE__*/React.createElement("div", {
    className: "fixed bottom-5 right-5 z-50 max-w-sm bg-slate-900 text-white px-4 py-3 rounded-xl shadow-lg flex items-center gap-2.5 text-xs sm:text-sm font-semibold"
  }, toast.type === 'error' ? /*#__PURE__*/React.createElement(AlertTriangle, {
    className: "w-4 h-4 text-rose-400 shrink-0"
  }) : /*#__PURE__*/React.createElement(CheckCircle2, {
    className: "w-4 h-4 text-emerald-400 shrink-0"
  }), /*#__PURE__*/React.createElement("span", null, toast.message)));
}

/**
 * ============================================================================
 * 서브 컴포넌트 1: 나이스(NEIS) 일람표 학번순 정렬 뷰 (탭 4 하위 뷰)
 * ============================================================================
 */
function NeisRosterView({
  cls,
  selectedAssessmentId,
  subsIndex,
  onCopySuccess,
  onOpenStudentRecord,
  onOpenScoreModal
}) {
  const [searchTerm, setSearchTerm] = useState('');
  const [copyTargetId, setCopyTargetId] = useState(selectedAssessmentId || cls.assessments[0]?.id || 'all');
  useEffect(() => {
    if (selectedAssessmentId) {
      setCopyTargetId(selectedAssessmentId);
    }
  }, [selectedAssessmentId]);
  const reportAs = cls.assessments.find(a => a.id === selectedAssessmentId && a.report?.enabled) || null;
  const sortedStudents = useMemo(() => {
    return [...cls.students].sort((a, b) => a.studentId.localeCompare(b.studentId)).filter(s => s.studentId.includes(searchTerm.trim()) || s.name.includes(searchTerm.trim()));
  }, [cls.students, searchTerm]);

  // 나이스 붙여넣기용 점수 열 복사 (미응시 null은 빈칸으로 복사해 0점 오기입 방지)
  const handleCopyScoresForNeis = async () => {
    const formatCell = val => val === null || val === undefined ? '' : String(val);
    const lines = sortedStudents.map(st => {
      if (copyTargetId === 'all') {
        return cls.assessments.map(a => formatCell(a.scores[st.id])).join('\t');
      }
      const targetAs = cls.assessments.find(a => a.id === copyTargetId);
      return formatCell(targetAs?.scores[st.id]);
    });
    const text = lines.join('\n');
    const copied = await copyTextToClipboard(text);
    if (!copied) {
      onCopySuccess('클립보드 복사에 실패했습니다. 브라우저의 클립보드 권한을 확인하거나 CSV 내보내기를 이용해 주세요.', 'error');
      return;
    }
    const targetName = copyTargetId === 'all' ? '전체 수행평가 영역' : cls.assessments.find(a => a.id === copyTargetId)?.title || '선택 영역';
    onCopySuccess(`학번순 정렬된 [${targetName}] 점수 열(${sortedStudents.length}명)이 복사되었습니다. 미응시(-)는 빈칸으로 복사되어 0점 오입력을 방지합니다.`);
  };

  // CSV 다운로드
  const handleDownloadCsv = () => {
    const headers = ['학번', '이름', '출석', '결석', '지각', '교사용_잔여결석여유', '이수상태', ...cls.assessments.map(a => `${a.title}(${a.maxScore})`), '응시영역합계'];
    const rows = sortedStudents.map(st => {
      const stats = getStudentAttendanceStats(cls, st.id);
      const formattedScores = cls.assessments.map(a => {
        const v = a.scores[st.id];
        return v === null || v === undefined ? '미응시(-)' : v;
      });
      const totalScore = cls.assessments.reduce((acc, a) => {
        const v = a.scores[st.id];
        return acc + (typeof v === 'number' ? v : 0);
      }, 0);
      const statusLabel = stats.riskLevel === 'danger' ? '미이수위험' : stats.riskLevel === 'warning' ? '주의' : '정상';
      return [st.studentId, st.name, stats.present, stats.absent, stats.late, Math.max(0, stats.remainingAbsences), statusLabel, ...formattedScores, totalScore].map(csvCell).join(',');
    });
    const csvContent = '\uFEFF' + [headers.map(csvCell).join(','), ...rows].join('\r\n');
    const blob = new Blob([csvContent], {
      type: 'text/csv;charset=utf-8;'
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `${cls.name}_나이스일람표정리.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    onCopySuccess('학번순 CSV 엑셀 파일이 다운로드되었습니다.');
  };
  return /*#__PURE__*/React.createElement("div", {
    className: "bg-white rounded-2xl border border-slate-200 shadow-2xs p-4 sm:p-6 space-y-4"
  }, /*#__PURE__*/React.createElement("div", {
    className: "flex flex-col lg:flex-row lg:items-center justify-between gap-3"
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("h2", {
    className: "text-base sm:text-lg font-extrabold text-slate-900 flex items-center gap-2"
  }, /*#__PURE__*/React.createElement(ClipboardList, {
    className: "w-5 h-5 text-indigo-600"
  }), /*#__PURE__*/React.createElement("span", null, "\uB098\uC774\uC2A4(NEIS) \uC77C\uB78C\uD45C \uAE30\uC900 \uD559\uBC88\uC21C \uC815\uB82C\uD45C")), /*#__PURE__*/React.createElement("p", {
    className: "text-xs text-slate-500 mt-0.5"
  }, "\uAD50\uC2E4 \uC88C\uC11D \uC704\uCE58\uC640 \uBB34\uAD00\uD558\uAC8C ", /*#__PURE__*/React.createElement("strong", null, "\uD559\uBC88 \uC624\uB984\uCC28\uC21C"), "\uC73C\uB85C \uC815\uB82C\uB418\uBA70, ", /*#__PURE__*/React.createElement("strong", null, "\uBBF8\uC751\uC2DC(-)"), "\uC640 ", /*#__PURE__*/React.createElement("strong", null, "0\uC810"), "\uC744 \uBA85\uD655\uD788 \uAD6C\uBD84\uD569\uB2C8\uB2E4.")), /*#__PURE__*/React.createElement("div", {
    className: "flex flex-wrap items-center gap-2"
  }, /*#__PURE__*/React.createElement("div", {
    className: "relative"
  }, /*#__PURE__*/React.createElement(Search, {
    className: "w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
  }), /*#__PURE__*/React.createElement("input", {
    type: "text",
    value: searchTerm,
    onChange: e => setSearchTerm(e.target.value),
    placeholder: "\uD559\uBC88 \uB610\uB294 \uC774\uB984 \uAC80\uC0C9",
    className: "pl-8 pr-3 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 w-40 sm:w-48"
  })), /*#__PURE__*/React.createElement("select", {
    value: copyTargetId,
    onChange: e => setCopyTargetId(e.target.value),
    className: "px-3 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm font-semibold bg-slate-50"
  }, cls.assessments.map(a => /*#__PURE__*/React.createElement("option", {
    key: a.id,
    value: a.id
  }, a.title, " \uC5F4\uB9CC \uBCF5\uC0AC")), /*#__PURE__*/React.createElement("option", {
    value: "all"
  }, "\uC804\uCCB4 \uC218\uD589\uD3C9\uAC00 \uC5F4 \uBCF5\uC0AC")), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: handleCopyScoresForNeis,
    className: "flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold bg-indigo-600 text-white hover:bg-indigo-700 transition-colors cursor-pointer"
  }, /*#__PURE__*/React.createElement(Copy, {
    className: "w-4 h-4"
  }), /*#__PURE__*/React.createElement("span", null, "\uC810\uC218 \uC5F4 \uD074\uB9BD\uBCF4\uB4DC \uBCF5\uC0AC")), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: handleDownloadCsv,
    className: "flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-200 transition-colors cursor-pointer"
  }, /*#__PURE__*/React.createElement(Download, {
    className: "w-4 h-4"
  }), /*#__PURE__*/React.createElement("span", null, "CSV \uB0B4\uBCF4\uB0B4\uAE30")))), /*#__PURE__*/React.createElement("div", {
    className: "overflow-x-auto border border-slate-200 rounded-xl"
  }, /*#__PURE__*/React.createElement("table", {
    className: "w-full text-left border-collapse text-xs sm:text-sm"
  }, /*#__PURE__*/React.createElement("thead", null, /*#__PURE__*/React.createElement("tr", {
    className: "bg-slate-100 text-slate-700 border-b border-slate-200 font-bold"
  }, /*#__PURE__*/React.createElement("th", {
    className: "py-3 px-3 text-center w-12"
  }, "\uC21C\uBC88"), /*#__PURE__*/React.createElement("th", {
    className: "py-3 px-3"
  }, "\uD559\uBC88"), /*#__PURE__*/React.createElement("th", {
    className: "py-3 px-3"
  }, "\uC774\uB984"), /*#__PURE__*/React.createElement("th", {
    className: "py-3 px-2 text-center"
  }, "\uCD9C\uC11D"), /*#__PURE__*/React.createElement("th", {
    className: "py-3 px-2 text-center"
  }, "\uACB0\uC11D"), /*#__PURE__*/React.createElement("th", {
    className: "py-3 px-2 text-center"
  }, "\uC9C0\uAC01"), /*#__PURE__*/React.createElement("th", {
    className: "py-3 px-3 text-center"
  }, "\uC774\uC218 \uC0C1\uD0DC (\uAD50\uC0AC\uC6A9)"), cls.assessments.map(a => /*#__PURE__*/React.createElement("th", {
    key: a.id,
    className: "py-3 px-3 text-center bg-indigo-50/60 text-indigo-900"
  }, a.title, /*#__PURE__*/React.createElement("span", {
    className: "block text-[10px] font-normal text-indigo-600"
  }, "(", a.maxScore, "\uC810 \uB9CC\uC810 \xB7 ", a.isPublic ? '공개' : '비공개', ")"))), /*#__PURE__*/React.createElement("th", {
    className: "py-3 px-3 text-center font-extrabold"
  }, "\uC751\uC2DC \uD569\uACC4"), reportAs && /*#__PURE__*/React.createElement("th", {
    className: "py-3 px-3 text-center bg-teal-50/70 text-teal-900"
  }, reportAs.title, " \uBCF4\uACE0\uC11C"), /*#__PURE__*/React.createElement("th", {
    className: "py-3 px-3 text-center"
  }, "\uC138\uD2B9 \uC790\uB8CC"))), /*#__PURE__*/React.createElement("tbody", {
    className: "divide-y divide-slate-100"
  }, sortedStudents.map((st, idx) => {
    const stats = getStudentAttendanceStats(cls, st.id);
    const recCount = (cls.records[st.id] || []).length;
    const totalScore = cls.assessments.reduce((sum, a) => {
      const val = a.scores[st.id];
      return sum + (typeof val === 'number' ? val : 0);
    }, 0);
    return /*#__PURE__*/React.createElement("tr", {
      key: st.id,
      className: "hover:bg-slate-50/90 transition-colors"
    }, /*#__PURE__*/React.createElement("td", {
      className: "py-2.5 px-3 text-center text-slate-400 tabular-nums"
    }, idx + 1), /*#__PURE__*/React.createElement("td", {
      className: "py-2.5 px-3 font-bold text-slate-700 tabular-nums"
    }, st.studentId), /*#__PURE__*/React.createElement("td", {
      className: "py-2.5 px-3 font-extrabold text-slate-900"
    }, st.name), /*#__PURE__*/React.createElement("td", {
      className: "py-2.5 px-2 text-center tabular-nums text-emerald-700 font-semibold"
    }, stats.present), /*#__PURE__*/React.createElement("td", {
      className: "py-2.5 px-2 text-center tabular-nums text-rose-600 font-bold"
    }, stats.absent), /*#__PURE__*/React.createElement("td", {
      className: "py-2.5 px-2 text-center tabular-nums text-amber-600 font-semibold"
    }, stats.late), /*#__PURE__*/React.createElement("td", {
      className: "py-2.5 px-3 text-center"
    }, stats.riskLevel === 'danger' ? /*#__PURE__*/React.createElement("span", {
      className: "inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-extrabold bg-rose-100 text-rose-700"
    }, "\uBBF8\uC774\uC218 \uC704\uD5D8 (\uC5EC\uC720 ", Math.max(0, stats.remainingAbsences), "\uD68C)") : stats.riskLevel === 'warning' ? /*#__PURE__*/React.createElement("span", {
      className: "inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800"
    }, "\uC8FC\uC758 (\uC5EC\uC720 ", stats.remainingAbsences, "\uD68C)") : /*#__PURE__*/React.createElement("span", {
      className: "inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700"
    }, "\uC548\uC804 (\uC5EC\uC720 ", stats.remainingAbsences, "\uD68C)")), cls.assessments.map(a => {
      const val = a.scores[st.id];
      const isUnexamined = val === null || val === undefined;
      return /*#__PURE__*/React.createElement("td", {
        key: a.id,
        onClick: () => onOpenScoreModal(st.id),
        title: "\uD074\uB9AD\uD558\uC5EC \uC810\uC218 \uB610\uB294 \uBBF8\uC751\uC2DC(-) \uC218\uC815",
        className: "py-2.5 px-3 text-center font-bold tabular-nums bg-indigo-50/20 text-slate-800 cursor-pointer hover:bg-indigo-100/60"
      }, isUnexamined ? /*#__PURE__*/React.createElement("span", {
        className: "px-2 py-0.5 rounded bg-slate-200 text-slate-700 text-xs font-extrabold"
      }, "\uBBF8\uC751\uC2DC(-)") : val === 0 ? /*#__PURE__*/React.createElement("span", {
        className: "px-2 py-0.5 rounded bg-rose-100 text-rose-700 text-xs font-extrabold"
      }, "0\uC810") : /*#__PURE__*/React.createElement("span", null, val));
    }), /*#__PURE__*/React.createElement("td", {
      className: "py-2.5 px-3 text-center font-extrabold tabular-nums text-indigo-700"
    }, totalScore), reportAs && (() => {
      const sub = subsIndex?.get(`${cls.id}|${reportAs.id}|${st.id}`);
      return /*#__PURE__*/React.createElement("td", {
        className: "py-2.5 px-3 text-center text-xs"
      }, !sub ? /*#__PURE__*/React.createElement("span", {
        className: "px-2 py-0.5 rounded bg-slate-100 text-slate-500 font-bold"
      }, "\uBBF8\uC81C\uCD9C") : /*#__PURE__*/React.createElement("div", {
        className: "space-y-0.5"
      }, /*#__PURE__*/React.createElement("span", {
        className: `px-2 py-0.5 rounded font-extrabold ${sub.late ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-700'}`
      }, sub.late ? '늦은 제출' : '제출'), sub.files.map(f => /*#__PURE__*/React.createElement("a", {
        key: f.id,
        href: f.url,
        target: "_blank",
        rel: "noreferrer",
        className: "block text-indigo-600 hover:underline truncate max-w-[180px] mx-auto",
        title: f.name
      }, f.name)), /*#__PURE__*/React.createElement("span", {
        className: "block text-[10px] text-slate-400"
      }, sub.submittedAt)));
    })(), /*#__PURE__*/React.createElement("td", {
      className: "py-2.5 px-3 text-center"
    }, /*#__PURE__*/React.createElement("button", {
      type: "button",
      onClick: () => onOpenStudentRecord(st.id),
      className: "inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-slate-100 hover:bg-indigo-100 text-slate-700 hover:text-indigo-700 transition-colors cursor-pointer"
    }, /*#__PURE__*/React.createElement("span", null, recCount, "\uAC74 \uBCF4\uAE30"))));
  })))));
}

/**
 * ============================================================================
 * 서브 컴포넌트 2: 교사용 수업 공지 관리 뷰
 * ============================================================================
 */
function TeacherNoticesView({
  classes,
  activeClassId,
  notices,
  onAddNotice,
  onTogglePin,
  onDeleteNotice
}) {
  const [category, setCategory] = useState('수행평가');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [targetDate, setTargetDate] = useState('');
  const [isPinned, setIsPinned] = useState(false);
  const [postToAllClasses, setPostToAllClasses] = useState(true);
  const classNotices = useMemo(() => {
    return notices.filter(n => n.classIds.includes(activeClassId)).sort((a, b) => Number(b.isPinned) - Number(a.isPinned));
  }, [notices, activeClassId]);
  const handleSubmit = e => {
    e.preventDefault();
    if (!title.trim() || !content.trim()) return;
    const targetIds = postToAllClasses ? classes.map(c => c.id) : [activeClassId];
    onAddNotice({
      id: `not-${Date.now()}`,
      classIds: targetIds,
      category,
      title: title.trim(),
      content: content.trim(),
      targetDate,
      isPinned,
      createdAt: formatKstDate()
    });
    setTitle('');
    setContent('');
    setTargetDate('');
    setIsPinned(false);
  };
  return /*#__PURE__*/React.createElement("div", {
    className: "grid grid-cols-1 lg:grid-cols-12 gap-5 items-start"
  }, /*#__PURE__*/React.createElement("form", {
    onSubmit: handleSubmit,
    className: "lg:col-span-5 bg-white p-5 rounded-2xl border border-slate-200 shadow-2xs space-y-4"
  }, /*#__PURE__*/React.createElement("div", {
    className: "flex items-center justify-between"
  }, /*#__PURE__*/React.createElement("h2", {
    className: "font-extrabold text-base text-slate-900 flex items-center gap-2"
  }, /*#__PURE__*/React.createElement(Megaphone, {
    className: "w-5 h-5 text-indigo-600"
  }), /*#__PURE__*/React.createElement("span", null, "\uC0C8 \uC218\uC5C5 \uACF5\uC9C0 \uB4F1\uB85D")), /*#__PURE__*/React.createElement("span", {
    className: "text-[11px] font-semibold text-teal-700 bg-teal-50 px-2 py-0.5 rounded-md"
  }, "\uD559\uC0DD \uBAA8\uB4DC \uC989\uC2DC \uBC18\uC601")), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    className: "block text-xs font-bold text-slate-600 mb-1.5"
  }, "\uACF5\uC9C0 \uBD84\uB958"), /*#__PURE__*/React.createElement("div", {
    className: "grid grid-cols-3 gap-2"
  }, ['지필평가', '수행평가', '수업안내'].map(cat => /*#__PURE__*/React.createElement("button", {
    key: cat,
    type: "button",
    onClick: () => setCategory(cat),
    className: `py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${category === cat ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'}`
  }, cat)))), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    className: "block text-xs font-bold text-slate-600 mb-1"
  }, "\uACF5\uC9C0 \uC81C\uBAA9"), /*#__PURE__*/React.createElement("input", {
    type: "text",
    required: true,
    value: title,
    onChange: e => setTitle(e.target.value),
    placeholder: "\uC608: \uAE30\uB9D0\uACE0\uC0AC \uC11C\uB2F5\uD615 \uCC44\uC810 \uAE30\uC900 \uBC0F \uC218\uC5C5 \uC7A5\uC18C \uC548\uB0B4",
    className: "w-full px-3 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
  })), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    className: "block text-xs font-bold text-slate-600 mb-1"
  }, "\uD3C9\uAC00\uC77C / \uC81C\uCD9C \uB9C8\uAC10\uC77C (\uC120\uD0DD \uC2DC \uD559\uC0DD \uD654\uBA74\uC5D0 D-Day \uD45C\uC2DC)"), /*#__PURE__*/React.createElement("input", {
    type: "date",
    value: targetDate,
    onChange: e => setTargetDate(e.target.value),
    className: "w-full px-3 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
  })), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    className: "block text-xs font-bold text-slate-600 mb-1"
  }, "\uC0C1\uC138 \uC548\uB0B4 (\uC2DC\uD5D8 \uBC94\uC704, \uCC44\uC810 \uB8E8\uBE0C\uB9AD, \uC900\uBE44\uBB3C \uB4F1)"), /*#__PURE__*/React.createElement("textarea", {
    rows: 4,
    required: true,
    value: content,
    onChange: e => setContent(e.target.value),
    placeholder: "\uD559\uC0DD\uB4E4\uC774 \uD655\uC778\uD560 \uC2DC\uD5D8 \uBC94\uC704\uB098 \uC218\uD589\uD3C9\uAC00 \uCC44\uC810 \uAE30\uC900\uC744 \uC785\uB825\uD558\uC138\uC694.",
    className: "w-full px-3 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
  })), /*#__PURE__*/React.createElement("div", {
    className: "space-y-2 pt-1"
  }, /*#__PURE__*/React.createElement("label", {
    className: "flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer"
  }, /*#__PURE__*/React.createElement("input", {
    type: "checkbox",
    checked: postToAllClasses,
    onChange: e => setPostToAllClasses(e.target.checked),
    className: "w-4 h-4 rounded text-indigo-600"
  }), /*#__PURE__*/React.createElement("span", null, "\uBAA8\uB4E0 \uBD84\uBC18(", classes.length, "\uAC1C \uBC18)\uC5D0 \uB3D9\uC2DC \uACF5\uC9C0")), /*#__PURE__*/React.createElement("label", {
    className: "flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer"
  }, /*#__PURE__*/React.createElement("input", {
    type: "checkbox",
    checked: isPinned,
    onChange: e => setIsPinned(e.target.checked),
    className: "w-4 h-4 rounded text-indigo-600"
  }), /*#__PURE__*/React.createElement("span", null, "\uC0C1\uB2E8 \uC911\uC694 \uACF5\uC9C0\uB85C \uACE0\uC815\uD558\uAE30"))), /*#__PURE__*/React.createElement("button", {
    type: "submit",
    className: "w-full py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-bold hover:bg-indigo-700 transition-colors cursor-pointer"
  }, "\uACF5\uC9C0\uC0AC\uD56D \uAC8C\uC2DC\uD558\uAE30")), /*#__PURE__*/React.createElement("div", {
    className: "lg:col-span-7 space-y-3"
  }, /*#__PURE__*/React.createElement("div", {
    className: "flex items-center justify-between px-1"
  }, /*#__PURE__*/React.createElement("h3", {
    className: "font-extrabold text-sm sm:text-base text-slate-800"
  }, "\uAC8C\uC2DC\uB41C \uACF5\uC9C0 \uBAA9\uB85D (", classNotices.length, "\uAC74)"), /*#__PURE__*/React.createElement("span", {
    className: "text-xs text-slate-500"
  }, "\uACE0\uC815 \uACF5\uC9C0\uAC00 \uC0C1\uB2E8\uC5D0 \uC6B0\uC120 \uB178\uCD9C\uB429\uB2C8\uB2E4")), classNotices.map(notice => {
    const dday = calculateDDay(notice.targetDate);
    return /*#__PURE__*/React.createElement("div", {
      key: notice.id,
      className: `bg-white p-4 sm:p-5 rounded-2xl border transition-all ${notice.isPinned ? 'border-indigo-300 bg-indigo-50/20 shadow-2xs' : 'border-slate-200'}`
    }, /*#__PURE__*/React.createElement("div", {
      className: "flex items-start justify-between gap-2 mb-2"
    }, /*#__PURE__*/React.createElement("div", {
      className: "flex flex-wrap items-center gap-1.5"
    }, notice.isPinned && /*#__PURE__*/React.createElement("span", {
      className: "inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-extrabold bg-indigo-600 text-white"
    }, /*#__PURE__*/React.createElement(Pin, {
      className: "w-3 h-3"
    }), "\uACE0\uC815"), /*#__PURE__*/React.createElement("span", {
      className: `px-2 py-0.5 rounded-md text-[11px] font-extrabold ${notice.category === '지필평가' ? 'bg-rose-100 text-rose-700' : notice.category === '수행평가' ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-700'}`
    }, notice.category), dday && /*#__PURE__*/React.createElement("span", {
      className: `px-2 py-0.5 rounded-md text-[11px] font-extrabold ${dday.urgent ? 'bg-rose-600 text-white' : 'bg-teal-100 text-teal-800'}`
    }, dday.label), notice.classIds.length > 1 && /*#__PURE__*/React.createElement("span", {
      className: "text-[11px] text-slate-400 font-medium"
    }, "\u2022 ", notice.classIds.length, "\uAC1C \uBD84\uBC18 \uACF5\uD1B5")), /*#__PURE__*/React.createElement("div", {
      className: "flex items-center gap-1 shrink-0"
    }, /*#__PURE__*/React.createElement("button", {
      type: "button",
      onClick: () => onTogglePin(notice.id),
      title: notice.isPinned ? '고정 해제' : '상단 고정',
      className: `p-1.5 rounded-lg border text-xs transition-colors cursor-pointer ${notice.isPinned ? 'bg-indigo-100 text-indigo-700 border-indigo-200' : 'bg-white text-slate-400 border-slate-200 hover:text-slate-700'}`
    }, /*#__PURE__*/React.createElement(Pin, {
      className: "w-3.5 h-3.5"
    })), /*#__PURE__*/React.createElement("button", {
      type: "button",
      onClick: () => onDeleteNotice(notice.id),
      title: "\uACF5\uC9C0 \uC0AD\uC81C",
      className: "p-1.5 rounded-lg border border-slate-200 text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
    }, /*#__PURE__*/React.createElement(Trash2, {
      className: "w-3.5 h-3.5"
    })))), /*#__PURE__*/React.createElement("h4", {
      className: "font-extrabold text-sm sm:text-base text-slate-900 mb-2"
    }, notice.title), /*#__PURE__*/React.createElement("p", {
      className: "text-xs sm:text-sm text-slate-600 whitespace-pre-line leading-relaxed bg-slate-50 p-3 rounded-xl border border-slate-100"
    }, notice.content), /*#__PURE__*/React.createElement("div", {
      className: "mt-2 flex items-center justify-between text-[11px] text-slate-400"
    }, /*#__PURE__*/React.createElement("span", null, "\uB4F1\uB85D\uC77C: ", notice.createdAt), notice.targetDate && /*#__PURE__*/React.createElement("span", null, "\uAE30\uC900\uC77C: ", notice.targetDate)));
  })));
}

/**
 * ============================================================================
 * 서브 컴포넌트 3: 학생 세특 기록(자동 압축 사진·음성·메모) & 타임라인 & PIN 초기화 모달
 * ============================================================================
 */
function RecordPhoto({
  item,
  onZoom
}) {
  const url = useMediaUrl(item);
  return /*#__PURE__*/React.createElement("div", {
    className: "pt-1"
  }, url ? /*#__PURE__*/React.createElement("img", {
    src: url,
    alt: item.title || '보고서 사진',
    onClick: () => onZoom(url),
    className: "w-full max-h-56 object-contain rounded-xl border border-slate-200 bg-slate-50 cursor-zoom-in"
  }) : /*#__PURE__*/React.createElement("div", {
    className: "py-6 text-center text-xs text-slate-400 bg-slate-50 rounded-xl border border-dashed border-slate-200"
  }, "\uC0AC\uC9C4\uC744 \uBD88\uB7EC\uC624\uB294 \uC911\uC774\uAC70\uB098 \uC774 \uAE30\uAE30\uC5D0 \uC800\uC7A5\uB41C \uC0AC\uC9C4\uC774 \uC5C6\uC2B5\uB2C8\uB2E4."), /*#__PURE__*/React.createElement("p", {
    className: "text-[11px] text-slate-400 mt-1"
  }, "\uD83D\uDCF7 ", item.title, ' ', item.sizeKb ? `(${item.sizeKb} KB 압축본)` : '', " \xB7 \uD074\uB9AD\uD558\uC5EC \uD06C\uAC8C \uBCF4\uAE30"));
}
function RecordAudio({
  item
}) {
  const url = useMediaUrl(item);
  return /*#__PURE__*/React.createElement("div", {
    className: "pt-1 bg-slate-50 p-2.5 rounded-xl border border-slate-200"
  }, /*#__PURE__*/React.createElement("div", {
    className: "flex items-center gap-1.5 text-xs font-bold text-slate-700 mb-1.5"
  }, /*#__PURE__*/React.createElement(Volume2, {
    className: "w-4 h-4 text-rose-600"
  }), /*#__PURE__*/React.createElement("span", null, item.title || '발표 음성 녹음')), url ? /*#__PURE__*/React.createElement("audio", {
    controls: true,
    src: url,
    className: "w-full h-8"
  }) : /*#__PURE__*/React.createElement("p", {
    className: "text-[11px] text-slate-400"
  }, "\uB179\uC74C\uC744 \uBD88\uB7EC\uC624\uB294 \uC911\uC774\uAC70\uB098 \uC774 \uAE30\uAE30\uC5D0 \uC800\uC7A5\uB41C \uB179\uC74C\uC774 \uC5C6\uC2B5\uB2C8\uB2E4."));
}
function StudentRecordModal({
  cls,
  student,
  onClose,
  onError,
  onAddRecord,
  onDeleteRecord,
  onResetStudentPin
}) {
  const [activeTab, setActiveTab] = useState('add');
  const [memoText, setMemoText] = useState('');
  const [selectedTags, setSelectedTags] = useState([]);
  const [photoPreview, setPhotoPreview] = useState(null);
  const [photoTitle, setPhotoTitle] = useState('');
  const [photoSizeKb, setPhotoSizeKb] = useState(null);

  // 음성 녹음 상태
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [audioDataUrl, setAudioDataUrl] = useState(null);
  const [audioError, setAudioError] = useState('');
  const mediaRecorderRef = useRef(null);
  const audioChunksRef = useRef([]);
  const timerRef = useRef(null);
  const [zoomedImg, setZoomedImg] = useState(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
    };
  }, []);
  if (!student) return null;
  const studentRecords = cls.records[student.id] || [];
  const stats = getStudentAttendanceStats(cls, student.id);
  const toggleTag = tag => {
    setSelectedTags(prev => prev.includes(tag) ? prev.filter(t => t !== tag) : [...prev, tag]);
  };

  // 클라이언트 사이드 자동 사진 압축 (최대 1000px, JPEG 0.75)
  const handleImageUpload = e => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPhotoTitle(file.name.replace(/\.[^.]+$/, '.jpg'));
    const reader = new FileReader();
    reader.onload = ev => {
      const img = new Image();
      img.onload = () => {
        const compressed = compressImageSourceToJpeg(img, 1000, 0.75);
        setPhotoPreview(compressed.dataUrl);
        setPhotoSizeKb(compressed.sizeKb);
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  };

  // 음성 녹음 시작
  const startVoiceRecording = async () => {
    setAudioError('');
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error('마이크 미지원 환경');
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true
      });
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];
      recorder.ondataavailable = e => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(audioChunksRef.current, {
          type: 'audio/webm'
        });
        const reader = new FileReader();
        reader.onloadend = () => {
          setAudioDataUrl(reader.result);
        };
        reader.readAsDataURL(blob);
        stream.getTracks().forEach(t => t.stop());
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
      setRecordSeconds(0);
      timerRef.current = setInterval(() => {
        setRecordSeconds(s => s + 1);
      }, 1000);
    } catch {
      setAudioError('마이크 권한이 없거나 장치를 찾을 수 없습니다. 브라우저 주소창 옆 권한 설정에서 마이크를 허용해 주세요.');
    }
  };
  const stopVoiceRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    if (timerRef.current) clearInterval(timerRef.current);
    setIsRecording(false);
  };
  const handleSaveNewRecord = async () => {
    if (saving) return;
    if (!memoText.trim() && selectedTags.length === 0 && !photoPreview && !audioDataUrl) {
      return;
    }
    const todayStr = formatKstDate();
    const recId = `rec-${Date.now()}`;
    let recType = 'memo';
    if (photoPreview) recType = 'photo';else if (audioDataUrl) recType = 'audio';

    // 사진·음성은 IndexedDB에 저장하고 기록에는 열쇠(key)만 남김 (둘 다 첨부해도 모두 저장)
    const media = [];
    setSaving(true);
    try {
      if (photoPreview) {
        const key = `m-${cls.id}-${recId}-photo`;
        await mediaPut(key, photoPreview);
        media.push({
          kind: 'photo',
          key,
          title: photoTitle || '보고서사진.jpg',
          sizeKb: photoSizeKb || undefined
        });
      }
      if (audioDataUrl) {
        const key = `m-${cls.id}-${recId}-audio`;
        await mediaPut(key, audioDataUrl);
        const ext = audioDataUrl.startsWith('data:audio/wav') ? 'wav' : 'webm';
        media.push({
          kind: 'audio',
          key,
          title: `발표녹음_${cls.currentSession || todayStr}.${ext}`,
          durationSec: Math.max(1, recordSeconds)
        });
      }
    } catch (err) {
      console.error(err);
      media.forEach(m => mediaDelete(m.key).catch(() => {}));
      setSaving(false);
      onError?.('사진·음성을 이 기기에 저장하지 못했습니다. 브라우저 저장 공간을 확인해 주세요.');
      return;
    }
    setSaving(false);
    onAddRecord(student.id, {
      id: recId,
      date: todayStr,
      sessionLabel: cls.currentSession,
      type: recType,
      tags: selectedTags,
      text: memoText.trim() || (photoPreview && audioDataUrl ? '탐구 보고서 사진 및 발표 음성 기록' : recType === 'photo' ? '탐구 보고서 및 활동지 사진 기록' : recType === 'audio' ? '수업 중 발표 음성 녹음 기록' : '수업 관찰 키워드 기록'),
      media
    });
    setMemoText('');
    setSelectedTags([]);
    setPhotoPreview(null);
    setPhotoTitle('');
    setPhotoSizeKb(null);
    setAudioDataUrl(null);
    setRecordSeconds(0);
    setActiveTab('timeline');
  };
  return /*#__PURE__*/React.createElement("div", {
    className: "fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
  }, /*#__PURE__*/React.createElement("div", {
    className: "bg-white rounded-2xl max-w-2xl w-full shadow-2xl border border-slate-200 overflow-hidden my-auto"
  }, /*#__PURE__*/React.createElement("div", {
    className: "bg-slate-900 text-white p-4 sm:p-5 flex items-center justify-between gap-3"
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("div", {
    className: "flex items-center gap-2"
  }, /*#__PURE__*/React.createElement("span", {
    className: "px-2 py-0.5 rounded-md bg-indigo-500 text-xs font-extrabold tabular-nums"
  }, student.studentId), /*#__PURE__*/React.createElement("h3", {
    className: "text-lg font-extrabold"
  }, student.name), /*#__PURE__*/React.createElement("span", {
    className: "text-xs text-slate-300"
  }, "(", cls.name, ")")), /*#__PURE__*/React.createElement("p", {
    className: "text-xs text-slate-300 mt-1"
  }, "\uCD9C\uC11D\uB960 ", stats.attendanceRate, "% \xB7 \uACB0\uC11D ", stats.absent, "\uD68C (\uAD50\uC0AC\uC6A9 \uC5EC\uC720", ' ', Math.max(0, stats.remainingAbsences), "\uD68C) \xB7 \uB204\uC801 \uAE30\uB85D ", studentRecords.length, "\uAC74")), /*#__PURE__*/React.createElement("div", {
    className: "flex items-center gap-2"
  }, /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => onResetStudentPin(student.id),
    className: "flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold text-amber-200 transition-colors cursor-pointer"
  }, /*#__PURE__*/React.createElement(KeyRound, {
    className: "w-3.5 h-3.5"
  }), /*#__PURE__*/React.createElement("span", null, "\uD559\uC0DD PIN \uCD08\uAE30\uD654 (0000)")), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: onClose,
    className: "p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer"
  }, /*#__PURE__*/React.createElement(X, {
    className: "w-5 h-5"
  })))), /*#__PURE__*/React.createElement("div", {
    className: "flex border-b border-slate-200 bg-slate-50 px-4 pt-2 gap-2"
  }, /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => setActiveTab('add'),
    className: `px-4 py-2.5 rounded-t-xl text-xs sm:text-sm font-extrabold border-t border-x transition-colors cursor-pointer ${activeTab === 'add' ? 'bg-white text-indigo-700 border-slate-200 -mb-px' : 'bg-transparent text-slate-500 border-transparent hover:text-slate-800'}`
  }, "+ \uC0C8 \uAD00\uCC30\xB7\uC0AC\uC9C4\xB7\uB179\uC74C \uCD94\uAC00"), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => setActiveTab('timeline'),
    className: `px-4 py-2.5 rounded-t-xl text-xs sm:text-sm font-extrabold border-t border-x transition-colors cursor-pointer ${activeTab === 'timeline' ? 'bg-white text-indigo-700 border-slate-200 -mb-px' : 'bg-transparent text-slate-500 border-transparent hover:text-slate-800'}`
  }, "\uD559\uAE30\uB9D0 \uC138\uD2B9 \uD0C0\uC784\uB77C\uC778 (", studentRecords.length, ")")), activeTab === 'add' && /*#__PURE__*/React.createElement("div", {
    className: "p-4 sm:p-5 space-y-4 max-h-[70vh] overflow-y-auto"
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    className: "block text-xs font-bold text-slate-600 mb-1.5"
  }, "\uBE60\uB978 \uAD00\uCC30 \uD0DC\uADF8 (\uB2E4\uC911 \uC120\uD0DD \uAC00\uB2A5)"), /*#__PURE__*/React.createElement("div", {
    className: "flex flex-wrap gap-1.5"
  }, QUICK_TAGS.map(tag => {
    const active = selectedTags.includes(tag);
    return /*#__PURE__*/React.createElement("button", {
      key: tag,
      type: "button",
      onClick: () => toggleTag(tag),
      className: `px-3 py-1.5 rounded-full text-xs font-bold border transition-all cursor-pointer ${active ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs' : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-indigo-50'}`
    }, tag);
  }))), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    className: "block text-xs font-bold text-slate-600 mb-1"
  }, "\uC218\uC5C5 \uC911 \uAD00\uCC30 \uB0B4\uC6A9 \uBA54\uBAA8"), /*#__PURE__*/React.createElement("textarea", {
    rows: 3,
    value: memoText,
    onChange: e => setMemoText(e.target.value),
    placeholder: "\uC608: \uC0BC\uD22C \uD604\uC0C1 \uC2E4\uD5D8\uC5D0\uC11C \uC800\uC7A5\uC561\uACFC \uACE0\uC7A5\uC561\uC758 \uC138\uD3EC \uBD80\uD53C \uBCC0\uD654\uB97C \uC815\uD655\uD788 \uBE44\uAD50 \uC124\uBA85\uD568.",
    className: "w-full px-3 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
  })), /*#__PURE__*/React.createElement("div", {
    className: "grid grid-cols-1 sm:grid-cols-2 gap-3"
  }, /*#__PURE__*/React.createElement("div", {
    className: "p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2.5"
  }, /*#__PURE__*/React.createElement("div", {
    className: "flex items-center justify-between"
  }, /*#__PURE__*/React.createElement("span", {
    className: "text-xs font-extrabold text-slate-800 flex items-center gap-1.5"
  }, /*#__PURE__*/React.createElement(Camera, {
    className: "w-4 h-4 text-indigo-600"
  }), /*#__PURE__*/React.createElement("span", null, "\uBCF4\uACE0\uC11C \uC0AC\uC9C4 (\uC790\uB3D9 \uC555\uCD95)")), /*#__PURE__*/React.createElement("span", {
    className: "text-[10px] font-semibold text-slate-400"
  }, "\uCD5C\uB300 1000px \xB7 JPEG 75%")), /*#__PURE__*/React.createElement("div", {
    className: "flex flex-wrap gap-1.5"
  }, /*#__PURE__*/React.createElement("label", {
    className: "flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer"
  }, /*#__PURE__*/React.createElement(Upload, {
    className: "w-3.5 h-3.5"
  }), /*#__PURE__*/React.createElement("span", null, "\uC0AC\uC9C4 \uC120\uD0DD/\uCD2C\uC601"), /*#__PURE__*/React.createElement("input", {
    type: "file",
    accept: "image/*",
    capture: "environment",
    onChange: handleImageUpload,
    className: "hidden"
  }))), photoPreview && /*#__PURE__*/React.createElement("div", {
    className: "space-y-1.5"
  }, /*#__PURE__*/React.createElement("div", {
    className: "relative rounded-lg overflow-hidden border border-slate-300 bg-white"
  }, /*#__PURE__*/React.createElement("img", {
    src: photoPreview,
    alt: "\uCCA8\uBD80 \uBBF8\uB9AC\uBCF4\uAE30",
    className: "w-full h-28 object-cover"
  }), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => {
      setPhotoPreview(null);
      setPhotoTitle('');
      setPhotoSizeKb(null);
    },
    className: "absolute top-1 right-1 p-1 rounded-full bg-slate-900/70 text-white hover:bg-rose-600 cursor-pointer"
  }, /*#__PURE__*/React.createElement(X, {
    className: "w-3.5 h-3.5"
  }))), photoSizeKb && /*#__PURE__*/React.createElement("div", {
    className: "flex items-center justify-between text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-md border border-emerald-200"
  }, /*#__PURE__*/React.createElement("span", null, "\u2713 \uC790\uB3D9 \uC555\uCD95 \uC644\uB8CC"), /*#__PURE__*/React.createElement("span", {
    className: "tabular-nums"
  }, photoSizeKb, " KB")))), /*#__PURE__*/React.createElement("div", {
    className: "p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2.5"
  }, /*#__PURE__*/React.createElement("div", {
    className: "flex items-center justify-between"
  }, /*#__PURE__*/React.createElement("span", {
    className: "text-xs font-extrabold text-slate-800 flex items-center gap-1.5"
  }, /*#__PURE__*/React.createElement(Mic, {
    className: "w-4 h-4 text-rose-600"
  }), /*#__PURE__*/React.createElement("span", null, "\uBC1C\uD45C \uC74C\uC131 \uB179\uC74C")), isRecording && /*#__PURE__*/React.createElement("span", {
    className: "text-[11px] font-extrabold text-rose-600 animate-pulse tabular-nums"
  }, "\u25CF 00:", String(recordSeconds).padStart(2, '0'))), /*#__PURE__*/React.createElement("div", {
    className: "flex flex-wrap gap-1.5"
  }, !isRecording ? /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: startVoiceRecording,
    className: "flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-600 text-white hover:bg-rose-700 text-xs font-bold cursor-pointer"
  }, /*#__PURE__*/React.createElement(Mic, {
    className: "w-3.5 h-3.5"
  }), /*#__PURE__*/React.createElement("span", null, "\uB179\uC74C \uC2DC\uC791")) : /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: stopVoiceRecording,
    className: "flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 text-white text-xs font-bold cursor-pointer"
  }, /*#__PURE__*/React.createElement(Square, {
    className: "w-3.5 h-3.5"
  }), /*#__PURE__*/React.createElement("span", null, "\uB179\uC74C \uC911\uC9C0"))), audioError && /*#__PURE__*/React.createElement("p", {
    className: "text-[11px] text-amber-700 bg-amber-50 p-2 rounded-lg border border-amber-200 leading-snug"
  }, audioError), audioDataUrl && /*#__PURE__*/React.createElement("div", {
    className: "space-y-1"
  }, /*#__PURE__*/React.createElement("audio", {
    controls: true,
    src: audioDataUrl,
    className: "w-full h-8"
  }), /*#__PURE__*/React.createElement("div", {
    className: "flex justify-between items-center text-[11px] text-slate-500"
  }, /*#__PURE__*/React.createElement("span", null, "\uB179\uC74C \uD30C\uC77C \uC900\uBE44 \uC644\uB8CC"), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => setAudioDataUrl(null),
    className: "text-rose-600 hover:underline cursor-pointer"
  }, "\uC0AD\uC81C"))))), /*#__PURE__*/React.createElement("div", {
    className: "flex justify-end gap-2 pt-2 border-t border-slate-100"
  }, /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: onClose,
    className: "px-4 py-2 rounded-xl text-xs sm:text-sm font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
  }, "\uB2EB\uAE30"), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: handleSaveNewRecord,
    disabled: saving,
    className: "px-5 py-2 rounded-xl text-xs sm:text-sm font-bold bg-indigo-600 text-white hover:bg-indigo-700 transition-colors cursor-pointer disabled:opacity-60"
  }, saving ? '저장 중...' : '관찰 기록 저장하기'))), activeTab === 'timeline' && /*#__PURE__*/React.createElement("div", {
    className: "p-4 sm:p-5 space-y-4 max-h-[70vh] overflow-y-auto"
  }, /*#__PURE__*/React.createElement("div", {
    className: "p-3.5 rounded-xl bg-indigo-50/70 border border-indigo-100 flex flex-wrap items-center justify-between gap-2 text-xs"
  }, /*#__PURE__*/React.createElement("div", {
    className: "font-bold text-indigo-950"
  }, "\uC218\uD589\uD3C9\uAC00:", ' ', cls.assessments.map(a => {
    const v = a.scores[student.id];
    return `${a.title} ${v === null || v === undefined ? '미응시(-)' : `${v}/${a.maxScore}점`}`;
  }).join(' · ')), /*#__PURE__*/React.createElement("div", {
    className: "text-indigo-700 font-semibold"
  }, "\uCD9C\uC11D ", stats.present, " \xB7 \uACB0\uC11D ", stats.absent, " \xB7 \uC9C0\uAC01 ", stats.late)), studentRecords.length === 0 ? /*#__PURE__*/React.createElement("div", {
    className: "py-12 text-center text-sm text-slate-400 bg-slate-50 rounded-2xl border border-dashed border-slate-200"
  }, "\uC544\uC9C1 \uAE30\uB85D\uB41C \uAD00\uCC30 \uBA54\uBAA8\xB7\uC0AC\uC9C4\xB7\uC74C\uC131\uC774 \uC5C6\uC2B5\uB2C8\uB2E4.") : /*#__PURE__*/React.createElement("div", {
    className: "space-y-3"
  }, studentRecords.map(rec => /*#__PURE__*/React.createElement("div", {
    key: rec.id,
    className: "p-4 rounded-xl border border-slate-200 bg-white shadow-2xs space-y-2"
  }, /*#__PURE__*/React.createElement("div", {
    className: "flex items-center justify-between gap-2"
  }, /*#__PURE__*/React.createElement("div", {
    className: "flex flex-wrap items-center gap-1.5"
  }, /*#__PURE__*/React.createElement("span", {
    className: "text-xs font-extrabold text-slate-700"
  }, rec.date, " (", rec.sessionLabel, ")"), rec.tags?.map(t => /*#__PURE__*/React.createElement("span", {
    key: t,
    className: "px-2 py-0.5 rounded-full text-[11px] font-bold bg-indigo-50 text-indigo-700"
  }, t))), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => onDeleteRecord(student.id, rec.id),
    className: "text-slate-400 hover:text-rose-600 p-1 cursor-pointer",
    title: "\uAE30\uB85D \uC0AD\uC81C"
  }, /*#__PURE__*/React.createElement(Trash2, {
    className: "w-4 h-4"
  }))), /*#__PURE__*/React.createElement("p", {
    className: "text-xs sm:text-sm text-slate-800 leading-relaxed"
  }, rec.text), getRecordMedia(rec).map((item, i) => item.kind === 'photo' ? /*#__PURE__*/React.createElement(RecordPhoto, {
    key: item.key || i,
    item: item,
    onZoom: setZoomedImg
  }) : /*#__PURE__*/React.createElement(RecordAudio, {
    key: item.key || i,
    item: item
  }))))))), zoomedImg && /*#__PURE__*/React.createElement("div", {
    onClick: () => setZoomedImg(null),
    className: "fixed inset-0 z-60 bg-black/80 flex items-center justify-center p-4 cursor-zoom-out"
  }, /*#__PURE__*/React.createElement("img", {
    src: zoomedImg,
    alt: "\uBCF4\uACE0\uC11C \uD655\uB300",
    className: "max-w-full max-h-[90vh] rounded-xl shadow-2xl bg-white"
  })));
}

/**
 * ============================================================================
 * 서브 컴포넌트 4: 수행평가 점수 / 미응시(-) 구분 입력 모달
 * ============================================================================
 */
function ScoreEntryModal({
  student,
  assessment,
  onClose,
  onSaveScore
}) {
  const initialVal = assessment.scores[student?.id];
  const [isUnexamined, setIsUnexamined] = useState(initialVal === null || initialVal === undefined);
  const [val, setVal] = useState(initialVal === null || initialVal === undefined ? '0' : String(initialVal));
  if (!student || !assessment) return null;
  const handleConfirm = e => {
    e.preventDefault();
    if (isUnexamined) {
      onSaveScore(student.id, null);
    } else {
      const num = Math.max(0, Math.min(assessment.maxScore, Number(val) || 0));
      onSaveScore(student.id, num);
    }
  };
  return /*#__PURE__*/React.createElement("div", {
    className: "fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
  }, /*#__PURE__*/React.createElement("form", {
    onSubmit: handleConfirm,
    className: "bg-white rounded-2xl max-w-sm w-full p-5 shadow-xl border border-slate-200 space-y-4"
  }, /*#__PURE__*/React.createElement("div", {
    className: "flex items-center justify-between"
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("span", {
    className: "text-xs font-bold text-indigo-600"
  }, assessment.title), /*#__PURE__*/React.createElement("h3", {
    className: "font-extrabold text-base text-slate-900"
  }, student.studentId, " ", student.name)), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: onClose,
    className: "p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
  }, /*#__PURE__*/React.createElement(X, {
    className: "w-5 h-5"
  }))), /*#__PURE__*/React.createElement("div", {
    className: "grid grid-cols-2 gap-2 bg-slate-100 p-1 rounded-xl"
  }, /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => setIsUnexamined(false),
    className: `py-2 rounded-lg text-xs font-extrabold transition-all cursor-pointer ${!isUnexamined ? 'bg-white text-indigo-700 shadow-2xs' : 'text-slate-600 hover:text-slate-900'}`
  }, "\uC810\uC218 \uC785\uB825 (0 ~ ", assessment.maxScore, "\uC810)"), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => setIsUnexamined(true),
    className: `py-2 rounded-lg text-xs font-extrabold transition-all cursor-pointer ${isUnexamined ? 'bg-slate-800 text-white shadow-2xs' : 'text-slate-600 hover:text-slate-900'}`
  }, "\uBBF8\uC751\uC2DC (-) \uCC98\uB9AC")), !isUnexamined ? /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    className: "block text-xs font-bold text-slate-600 mb-1.5"
  }, "\uC810\uC218 \uC785\uB825 (0\uC810\uACFC \uBBF8\uC751\uC2DC\uB294 \uBCC4\uB3C4\uB85C \uAD6C\uBD84\uB429\uB2C8\uB2E4)"), /*#__PURE__*/React.createElement("div", {
    className: "flex items-center gap-2"
  }, /*#__PURE__*/React.createElement("input", {
    type: "number",
    step: "0.5",
    min: "0",
    max: assessment.maxScore,
    autoFocus: true,
    value: val,
    onChange: e => setVal(e.target.value),
    className: "flex-1 px-3 py-2.5 rounded-xl border border-slate-300 text-lg font-extrabold text-center tabular-nums focus:outline-none focus:ring-2 focus:ring-indigo-500"
  }), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => setVal('0'),
    className: "px-2.5 py-2.5 rounded-xl bg-rose-50 text-rose-700 text-xs font-extrabold hover:bg-rose-100 border border-rose-200 cursor-pointer"
  }, "0\uC810"), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => setVal(String(assessment.maxScore)),
    className: "px-2.5 py-2.5 rounded-xl bg-indigo-50 text-indigo-700 text-xs font-extrabold hover:bg-indigo-100 border border-indigo-200 cursor-pointer"
  }, "\uB9CC\uC810(", assessment.maxScore, ")"))) : /*#__PURE__*/React.createElement("div", {
    className: "p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 leading-relaxed"
  }, "\uACB0\uC2DC\xB7\uBBF8\uC81C\uCD9C \uB4F1\uC73C\uB85C \uC544\uC9C1 \uC810\uC218\uB97C \uBD80\uC5EC\uD558\uC9C0 \uC54A\uC740 ", /*#__PURE__*/React.createElement("strong", null, "\uBBF8\uC751\uC2DC(-)"), " \uC0C1\uD0DC\uB85C \uC800\uC7A5\uD569\uB2C8\uB2E4. \uB098\uC774\uC2A4 \uC77C\uB78C\uD45C \uBCF5\uC0AC \uC2DC 0\uC810\uC73C\uB85C \uC624\uC785\uB825\uB418\uC9C0 \uC54A\uB3C4\uB85D \uBE48\uCE78\uC73C\uB85C \uBCF5\uC0AC\uB429\uB2C8\uB2E4."), /*#__PURE__*/React.createElement("div", {
    className: "flex justify-end gap-2"
  }, /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: onClose,
    className: "px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
  }, "\uCDE8\uC18C"), /*#__PURE__*/React.createElement("button", {
    type: "submit",
    className: "px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer"
  }, "\uC800\uC7A5\uD558\uAE30"))));
}

/**
 * ============================================================================
 * 서브 컴포넌트 5: 새 수행평가 영역 추가 모달
 * ============================================================================
 */
// initial이 있으면 '영역 수정' 모드 (이름·만점·공개 여부 수정, 영역 삭제)
function AddAssessmentModal({
  onClose,
  onCreate,
  initial = null,
  onDelete = null
}) {
  const isEdit = !!initial;
  const [title, setTitle] = useState(initial ? initial.title : '');
  const [maxScore, setMaxScore] = useState(initial ? initial.maxScore : 20);
  const [isPublic, setIsPublic] = useState(initial ? !!initial.isPublic : false);
  const [formError, setFormError] = useState('');
  const handleSubmit = e => {
    e.preventDefault();
    if (!title.trim()) return;
    const max = Math.max(1, Number(maxScore) || 20);
    if (isEdit) {
      // 이미 입력한 점수가 새 만점보다 높으면 몰래 잘리지 않도록 저장을 막음
      const over = Object.values(initial.scores || {}).filter(v => typeof v === 'number' && v > max).length;
      if (over > 0) {
        setFormError(`새 만점(${max}점)보다 높은 점수가 ${over}명 있어요. 점수를 먼저 고치거나 만점을 그 이상으로 정해 주세요.`);
        return;
      }
    }
    onCreate(title.trim(), max, isPublic);
  };
  return /*#__PURE__*/React.createElement("div", {
    className: "fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
  }, /*#__PURE__*/React.createElement("form", {
    onSubmit: handleSubmit,
    className: "bg-white rounded-2xl max-w-md w-full p-5 shadow-xl border border-slate-200 space-y-4"
  }, /*#__PURE__*/React.createElement("div", {
    className: "flex items-center justify-between"
  }, /*#__PURE__*/React.createElement("h3", {
    className: "font-extrabold text-base text-slate-900"
  }, isEdit ? '수행평가 영역 수정' : '새 수행평가 영역 추가'), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: onClose,
    className: "p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
  }, /*#__PURE__*/React.createElement(X, {
    className: "w-5 h-5"
  }))), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    className: "block text-xs font-bold text-slate-600 mb-1"
  }, "\uD3C9\uAC00 \uC601\uC5ED\uBA85"), /*#__PURE__*/React.createElement("input", {
    type: "text",
    required: true,
    value: title,
    onChange: e => {
      setTitle(e.target.value);
      setFormError('');
    },
    placeholder: "\uC608: \uC2E4\uD5D8\uC2E4\uC2B5\uBCF4\uACE0\uC11C, \uB17C\uC220\uD615\uD3C9\uAC00",
    className: "w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
  })), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    className: "block text-xs font-bold text-slate-600 mb-1"
  }, "\uB9CC\uC810 \uBC30\uC810"), /*#__PURE__*/React.createElement("input", {
    type: "number",
    min: "1",
    max: "100",
    value: maxScore,
    onChange: e => {
      setMaxScore(e.target.value);
      setFormError('');
    },
    className: "w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
  })), /*#__PURE__*/React.createElement("label", {
    className: "flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer"
  }, /*#__PURE__*/React.createElement("input", {
    type: "checkbox",
    checked: isPublic,
    onChange: e => setIsPublic(e.target.checked),
    className: "w-4 h-4 rounded text-indigo-600"
  }), /*#__PURE__*/React.createElement("span", null, isEdit ? '학생 화면에 점수 공개 (체크 해제 시 채점중 비공개)' : '생성 즉시 학생 화면에 점수 공개 (체크 해제 시 채점중 비공개)')), isEdit && /*#__PURE__*/React.createElement("p", {
    className: "text-[11px] text-slate-500"
  }, "\uC774\uBBF8 \uC785\uB825\uD55C \uD559\uC0DD \uC810\uC218\uB294 \uADF8\uB300\uB85C \uB0A8\uC2B5\uB2C8\uB2E4."), formError && /*#__PURE__*/React.createElement("p", {
    className: "text-xs font-bold text-rose-600"
  }, formError), /*#__PURE__*/React.createElement("div", {
    className: "flex items-center justify-end gap-2 pt-2"
  }, isEdit && onDelete && /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: onDelete,
    className: "mr-auto flex items-center gap-1 px-3 py-2 rounded-xl text-xs font-bold text-rose-600 hover:bg-rose-50 border border-rose-200 cursor-pointer"
  }, /*#__PURE__*/React.createElement(Trash2, {
    className: "w-3.5 h-3.5"
  }), /*#__PURE__*/React.createElement("span", null, "\uC774 \uC601\uC5ED \uC0AD\uC81C")), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: onClose,
    className: "px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
  }, "\uCDE8\uC18C"), /*#__PURE__*/React.createElement("button", {
    type: "submit",
    className: "px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer"
  }, isEdit ? '저장' : '영역 추가'))));
}

/**
 * ============================================================================
 * 서브 컴포넌트 6: 명렬표 일괄 등록 모달
 * ============================================================================
 */
function BulkRosterModal({
  onClose,
  onImport
}) {
  const [rawText, setRawText] = useState('21001 김하늘\n21005 이준영\n21012 박서현');
  const handleParse = e => {
    e.preventDefault();
    const lines = rawText.split('\n');
    const parsed = [];
    lines.forEach(line => {
      const cleaned = line.trim();
      if (!cleaned) return;
      const parts = cleaned.split(/[\s,\t]+/);
      if (parts.length >= 2) {
        parsed.push({
          studentId: parts[0],
          name: parts.slice(1).join('')
        });
      }
    });
    if (parsed.length > 0) {
      onImport(parsed);
    }
  };
  return /*#__PURE__*/React.createElement("div", {
    className: "fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
  }, /*#__PURE__*/React.createElement("form", {
    onSubmit: handleParse,
    className: "bg-white rounded-2xl max-w-md w-full p-5 shadow-xl border border-slate-200 space-y-4"
  }, /*#__PURE__*/React.createElement("div", {
    className: "flex items-center justify-between"
  }, /*#__PURE__*/React.createElement("h3", {
    className: "font-extrabold text-base text-slate-900"
  }, "\uBA85\uB82C\uD45C \uC77C\uAD04 \uB4F1\uB85D (\uD559\uBC88 \uC774\uB984)"), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: onClose,
    className: "p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
  }, /*#__PURE__*/React.createElement(X, {
    className: "w-5 h-5"
  }))), /*#__PURE__*/React.createElement("p", {
    className: "text-xs text-slate-600 leading-relaxed"
  }, "\uB098\uC774\uC2A4 \uC5D1\uC140 \uBA85\uB82C\uD45C\uC5D0\uC11C ", /*#__PURE__*/React.createElement("strong", null, "\uD559\uBC88"), "\uACFC ", /*#__PURE__*/React.createElement("strong", null, "\uC774\uB984"), " \uC5F4\uC744 \uBCF5\uC0AC\uD574 \uD55C \uC904\uC5D0 \uD55C \uBA85\uC529 \uBD99\uC5EC\uB123\uC73C\uC138\uC694. \uB3D9\uBA85\uC774\uC778\uC774 \uC788\uC5B4\uB3C4 5\uC790\uB9AC \uD559\uBC88\uC744 \uAE30\uBCF8 \uD0A4\uB85C \uC548\uC804\uD558\uAC8C \uAD6C\uBD84\uD569\uB2C8\uB2E4."), /*#__PURE__*/React.createElement("textarea", {
    rows: 6,
    value: rawText,
    onChange: e => setRawText(e.target.value),
    placeholder: '20103 김민준\n20211 이서연\n20307 박지훈',
    className: "w-full px-3 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500"
  }), /*#__PURE__*/React.createElement("div", {
    className: "flex justify-end gap-2"
  }, /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: onClose,
    className: "px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
  }, "\uCDE8\uC18C"), /*#__PURE__*/React.createElement("button", {
    type: "submit",
    className: "px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer"
  }, "\uBA85\uB82C\uD45C \uBC18\uC601\uD558\uAE30"))));
}

/**
 * ============================================================================
 * 서브 컴포넌트 7: 새 분반 추가 모달 (최대 10개 분반 지원)
 * ============================================================================
 */
function AddClassModal({
  onClose,
  onCreate
}) {
  const [name, setName] = useState('');
  const [totalSessions, setTotalSessions] = useState(51);
  const [rows, setRows] = useState(4);
  const [cols, setCols] = useState(5);
  const [rosterText, setRosterText] = useState('');
  const handleSubmit = e => {
    e.preventDefault();
    if (!name.trim()) return;
    const newClassId = `class-${Date.now()}`;
    const students = [];
    rosterText.split('\n').forEach((line, idx) => {
      const parts = line.trim().split(/[\s,\t]+/);
      if (parts.length >= 2) {
        students.push({
          id: `${newClassId}-st-${idx}`,
          studentId: parts[0],
          name: parts.slice(1).join(''),
          pinHash: null,
          pinChanged: false
        });
      }
    });

    // 차시는 날짜만(오늘), 좌석은 미배치로 시작 (오른쪽 미배치 명렬에서 직접 배치)
    const firstSession = todayMonthDayKst();
    const attendance = {};
    const seats = {};
    students.forEach(st => {
      attendance[st.id] = {
        [firstSession]: 'present'
      };
    });
    const scores1 = {};
    students.forEach(st => scores1[st.id] = null);
    onCreate({
      id: newClassId,
      name: name.trim(),
      totalSessions: Math.max(10, Number(totalSessions) || 51),
      rows: Number(rows) || 4,
      cols: Number(cols) || 5,
      podiumTop: true,
      students,
      seats,
      sessions: [firstSession],
      currentSession: firstSession,
      attendance,
      records: {},
      assessments: [{
        id: `${newClassId}-as1`,
        title: '탐구보고서',
        maxScore: 20,
        isPublic: true,
        scores: scores1
      }]
    });
  };
  return /*#__PURE__*/React.createElement("div", {
    className: "fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
  }, /*#__PURE__*/React.createElement("form", {
    onSubmit: handleSubmit,
    className: "bg-white rounded-2xl max-w-md w-full p-5 shadow-xl border border-slate-200 space-y-4"
  }, /*#__PURE__*/React.createElement("div", {
    className: "flex items-center justify-between"
  }, /*#__PURE__*/React.createElement("h3", {
    className: "font-extrabold text-base text-slate-900"
  }, "\uC0C8 \uC774\uB3D9\uC218\uC5C5 \uBD84\uBC18 \uCD94\uAC00"), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: onClose,
    className: "p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
  }, /*#__PURE__*/React.createElement(X, {
    className: "w-5 h-5"
  }))), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    className: "block text-xs font-bold text-slate-600 mb-1"
  }, "\uBD84\uBC18 \uC774\uB984 \uBC0F \uC2DC\uAC04"), /*#__PURE__*/React.createElement("input", {
    type: "text",
    required: true,
    value: name,
    onChange: e => setName(e.target.value),
    placeholder: "\uC608: \uACBD\uC81C 2-3 (\uC6D41\xB7\uC2183)",
    className: "w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
  })), /*#__PURE__*/React.createElement("div", {
    className: "grid grid-cols-3 gap-2"
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    className: "block text-xs font-bold text-slate-600 mb-1"
  }, "\uCD1D \uC2DC\uC218"), /*#__PURE__*/React.createElement("input", {
    type: "number",
    min: "15",
    max: "100",
    value: totalSessions,
    onChange: e => setTotalSessions(e.target.value),
    className: "w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
  })), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    className: "block text-xs font-bold text-slate-600 mb-1"
  }, "\uC88C\uC11D \uD589"), /*#__PURE__*/React.createElement("input", {
    type: "number",
    min: "2",
    max: "8",
    value: rows,
    onChange: e => setRows(e.target.value),
    className: "w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
  })), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    className: "block text-xs font-bold text-slate-600 mb-1"
  }, "\uC88C\uC11D \uC5F4"), /*#__PURE__*/React.createElement("input", {
    type: "number",
    min: "3",
    max: "8",
    value: cols,
    onChange: e => setCols(e.target.value),
    className: "w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
  }))), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    className: "block text-xs font-bold text-slate-600 mb-1"
  }, "\uC218\uAC15\uC0DD \uBA85\uB82C\uD45C (\uD559\uBC88 \uC774\uB984)"), /*#__PURE__*/React.createElement("textarea", {
    rows: 4,
    value: rosterText,
    onChange: e => setRosterText(e.target.value),
    placeholder: '한 줄에 한 명씩 학번과 이름 (비워 두고 나중에 넣어도 됩니다)\n예: 20104 김도윤\n20118 이지우',
    className: "w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-mono"
  })), /*#__PURE__*/React.createElement("div", {
    className: "flex justify-end gap-2"
  }, /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: onClose,
    className: "px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
  }, "\uCDE8\uC18C"), /*#__PURE__*/React.createElement("button", {
    type: "submit",
    className: "px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer"
  }, "\uBD84\uBC18 \uC0DD\uC131"))));
}

/**
 * ============================================================================
 * 서브 컴포넌트 7-2: 다른 기기 데이터 불러오기 (아이패드 처음 설정 · 교사 열쇠 입력)
 * ============================================================================
 */
function RemoteRestorePanel({
  onRestore
}) {
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  if (!open) {
    return /*#__PURE__*/React.createElement("button", {
      type: "button",
      onClick: () => setOpen(true),
      className: "w-full py-2.5 rounded-xl border border-teal-200 bg-teal-50 text-teal-800 text-xs font-bold hover:bg-teal-100 cursor-pointer flex items-center justify-center gap-1.5"
    }, /*#__PURE__*/React.createElement(Download, {
      className: "w-4 h-4"
    }), /*#__PURE__*/React.createElement("span", null, "\uB2E4\uB978 \uAE30\uAE30 \uB370\uC774\uD130 \uBD88\uB7EC\uC624\uAE30 (\uAD50\uC0AC \uC5F4\uC1E0 \uC785\uB825)"));
  }
  const submit = async e => {
    e.preventDefault();
    if (busy) return;
    if (key.trim().length < 20) {
      setMsg('교사 열쇠를 정확히 붙여 넣어 주세요.');
      return;
    }
    setBusy(true);
    setMsg('');
    try {
      await onRestore(key);
    } catch (err) {
      setMsg(err.message || '불러오지 못했습니다.');
    } finally {
      setBusy(false);
    }
  };
  return /*#__PURE__*/React.createElement("form", {
    onSubmit: submit,
    className: "p-3 rounded-xl border border-teal-200 bg-teal-50/60 space-y-2"
  }, /*#__PURE__*/React.createElement("p", {
    className: "text-[11px] text-slate-600 leading-relaxed"
  }, "\uB370\uC2A4\uD06C\uD1B1\uC5D0\uC11C \uC4F0\uB358 \uC218\uC5C5 \uB370\uC774\uD130\uC640 \uAD50\uC0AC \uBE44\uBC00\uBC88\uD638\uB97C \uC774 \uAE30\uAE30\uB85C \uB0B4\uB824\uBC1B\uC2B5\uB2C8\uB2E4. \uC774 \uAE30\uAE30\uC5D0 \uC788\uB358 \uB370\uC774\uD130\uB294 \uC11C\uBC84 \uB0B4\uC6A9\uC73C\uB85C \uBC14\uB01D\uB2C8\uB2E4."), /*#__PURE__*/React.createElement("input", {
    type: "password",
    autoFocus: true,
    value: key,
    onChange: e => {
      setKey(e.target.value);
      setMsg('');
    },
    placeholder: "\uAD50\uC0AC \uC5F4\uC1E0",
    autoComplete: "off",
    className: "w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono"
  }), msg && /*#__PURE__*/React.createElement("p", {
    className: "text-xs font-bold text-rose-600"
  }, msg), /*#__PURE__*/React.createElement("div", {
    className: "flex justify-end gap-2"
  }, /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => setOpen(false),
    className: "px-3 py-2 rounded-xl text-xs font-bold text-slate-500 hover:bg-white cursor-pointer"
  }, "\uCDE8\uC18C"), /*#__PURE__*/React.createElement("button", {
    type: "submit",
    disabled: busy,
    className: "px-4 py-2 rounded-xl bg-teal-600 text-white text-xs font-bold hover:bg-teal-700 cursor-pointer disabled:opacity-60"
  }, busy ? '불러오는 중...' : '불러오기')));
}

/**
 * ============================================================================
 * 서브 컴포넌트 8: 수업 날짜 추가 모달 (지난 수업 날짜를 넣을 때. 오늘 차시는 자동 생성)
 * ============================================================================
 */
function AddSessionModal({
  onClose,
  onAdd
}) {
  const [dateStr, setDateStr] = useState(() => todayMonthDayKst());
  const [formError, setFormError] = useState('');

  // 날짜는 '11/5', '11.5', '11-5' 모두 받아 'MM/DD'로 통일
  const dateMatch = /^(\d{1,2})\s*[/.\-]\s*(\d{1,2})$/.exec(dateStr.trim());
  const dateValid = !!dateMatch && Number(dateMatch[1]) >= 1 && Number(dateMatch[1]) <= 12 && Number(dateMatch[2]) >= 1 && Number(dateMatch[2]) <= 31;
  const normalizedDate = dateValid ? `${pad2(Number(dateMatch[1]))}/${pad2(Number(dateMatch[2]))}` : dateStr.trim();
  const handleSubmit = e => {
    e.preventDefault();
    if (!dateValid) {
      setFormError('날짜는 월/일 형식으로 입력해 주세요. 예: 11/30');
      return;
    }
    onAdd(normalizedDate);
  };
  return /*#__PURE__*/React.createElement("div", {
    className: "fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
  }, /*#__PURE__*/React.createElement("form", {
    onSubmit: handleSubmit,
    className: "bg-white rounded-2xl max-w-sm w-full p-5 shadow-xl border border-slate-200 space-y-4"
  }, /*#__PURE__*/React.createElement("div", {
    className: "flex items-center justify-between"
  }, /*#__PURE__*/React.createElement("h3", {
    className: "font-extrabold text-base text-slate-900"
  }, "\uC218\uC5C5 \uB0A0\uC9DC \uCD94\uAC00"), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: onClose,
    className: "p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
  }, /*#__PURE__*/React.createElement(X, {
    className: "w-5 h-5"
  }))), /*#__PURE__*/React.createElement("p", {
    className: "text-xs text-slate-500"
  }, "\uC624\uB298 \uB0A0\uC9DC\uB294 \uCD9C\uACB0 \uD0ED\uC744 \uC5F4\uBA74 \uC790\uB3D9\uC73C\uB85C \uB9CC\uB4E4\uC5B4\uC9D1\uB2C8\uB2E4. ", /*#__PURE__*/React.createElement("strong", null, "\uC9C0\uB09C \uC218\uC5C5 \uB0A0\uC9DC"), "\uB97C \uB123\uC744 \uB54C\uB9CC \uC4F0\uC138\uC694. (\uD558\uB8E8 \uD55C \uCC28\uC2DC)"), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    className: "block text-xs font-bold text-slate-600 mb-1"
  }, "\uC218\uC5C5 \uB0A0\uC9DC (\uC6D4/\uC77C)"), /*#__PURE__*/React.createElement("input", {
    type: "text",
    required: true,
    value: dateStr,
    onChange: e => {
      setDateStr(e.target.value);
      setFormError('');
    },
    placeholder: "\uC608: 11/30",
    className: "w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-bold"
  })), dateValid && /*#__PURE__*/React.createElement("div", {
    className: "p-2.5 rounded-xl bg-indigo-50 text-xs font-bold text-indigo-800 text-center"
  }, "\uCD94\uAC00\uB420 \uB0A0\uC9DC: ", normalizedDate), formError && /*#__PURE__*/React.createElement("p", {
    className: "text-xs font-bold text-rose-600"
  }, formError), /*#__PURE__*/React.createElement("div", {
    className: "flex justify-end gap-2"
  }, /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: onClose,
    className: "px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
  }, "\uCDE8\uC18C"), /*#__PURE__*/React.createElement("button", {
    type: "submit",
    className: "px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer"
  }, "\uCD94\uAC00\uD558\uAE30"))));
}

/**
 * ============================================================================
 * 서브 컴포넌트 7-1: 분반 설정 (이름·시수, 학생 명렬 관리, 분반 삭제)
 * ============================================================================
 */
function ClassSettingsModal({
  cls,
  classCount,
  onClose,
  onSaveInfo,
  onUpdateStudent,
  onDeleteStudent,
  onReplaceRoster,
  onDeleteClass
}) {
  const [name, setName] = useState(cls.name);
  const [totalSessions, setTotalSessions] = useState(cls.totalSessions);
  const [infoMsg, setInfoMsg] = useState('');
  const [edits, setEdits] = useState({}); // studentKey -> { studentId, name }
  const [rowErr, setRowErr] = useState({});
  const [search, setSearch] = useState('');
  const [rosterText, setRosterText] = useState('');
  const [rosterErr, setRosterErr] = useState('');
  const sorted = useMemo(() => [...cls.students].sort((a, b) => a.studentId.localeCompare(b.studentId)).filter(s => !search.trim() || s.studentId.includes(search.trim()) || s.name.includes(search.trim())), [cls.students, search]);
  const parsedRoster = useMemo(() => parseRosterText(rosterText), [rosterText]);
  const saveInfo = e => {
    e.preventDefault();
    const n = name.trim();
    const t = Number(totalSessions);
    if (!n) {
      setInfoMsg('분반 이름을 입력해 주세요.');
      return;
    }
    if (!Number.isFinite(t) || t < 10 || t > 200) {
      setInfoMsg('총 시수는 10~200 사이로 입력해 주세요.');
      return;
    }
    onSaveInfo(n, Math.round(t));
    setInfoMsg('저장했습니다.');
  };
  const editOf = s => edits[s.id] || {
    studentId: s.studentId,
    name: s.name
  };
  const setEdit = (s, patch) => {
    setEdits(prev => ({
      ...prev,
      [s.id]: {
        ...editOf(s),
        ...patch
      }
    }));
    setRowErr(prev => ({
      ...prev,
      [s.id]: ''
    }));
  };
  const saveRow = s => {
    const e = editOf(s);
    const sid = e.studentId.trim();
    const nm = e.name.trim();
    if (!sid || !nm) {
      setRowErr(p => ({
        ...p,
        [s.id]: '학번과 이름을 모두 입력해 주세요.'
      }));
      return;
    }
    if (cls.students.some(o => o.id !== s.id && o.studentId === sid)) {
      setRowErr(p => ({
        ...p,
        [s.id]: '같은 학번이 이미 있습니다.'
      }));
      return;
    }
    onUpdateStudent(s.id, sid, nm);
    setEdits(prev => {
      const next = {
        ...prev
      };
      delete next[s.id];
      return next;
    });
  };
  return /*#__PURE__*/React.createElement("div", {
    className: "fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
  }, /*#__PURE__*/React.createElement("div", {
    className: "bg-white rounded-2xl max-w-2xl w-full shadow-2xl border border-slate-200 overflow-hidden my-auto"
  }, /*#__PURE__*/React.createElement("div", {
    className: "bg-slate-900 text-white p-4 sm:p-5 flex items-center justify-between"
  }, /*#__PURE__*/React.createElement("div", {
    className: "flex items-center gap-2 min-w-0"
  }, /*#__PURE__*/React.createElement(SlidersHorizontal, {
    className: "w-5 h-5 text-indigo-400 shrink-0"
  }), /*#__PURE__*/React.createElement("h3", {
    className: "font-extrabold text-base sm:text-lg truncate"
  }, "\uBD84\uBC18 \uC124\uC815 \xB7 ", cls.name)), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: onClose,
    className: "p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer"
  }, /*#__PURE__*/React.createElement(X, {
    className: "w-5 h-5"
  }))), /*#__PURE__*/React.createElement("div", {
    className: "p-5 space-y-5 max-h-[75vh] overflow-y-auto"
  }, /*#__PURE__*/React.createElement("form", {
    onSubmit: saveInfo,
    className: "p-4 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-3"
  }, /*#__PURE__*/React.createElement("h4", {
    className: "font-extrabold text-sm text-slate-900"
  }, "1. \uBD84\uBC18 \uC815\uBCF4"), /*#__PURE__*/React.createElement("div", {
    className: "grid grid-cols-1 sm:grid-cols-4 gap-2"
  }, /*#__PURE__*/React.createElement("div", {
    className: "sm:col-span-3"
  }, /*#__PURE__*/React.createElement("label", {
    className: "block text-xs font-bold text-slate-600 mb-1"
  }, "\uBD84\uBC18 \uC774\uB984 (\uAD50\uACFC\uBA85\xB7\uC694\uC77C \uAD50\uC2DC)"), /*#__PURE__*/React.createElement("input", {
    type: "text",
    value: name,
    onChange: e => {
      setName(e.target.value);
      setInfoMsg('');
    },
    placeholder: "\uC608: \uD1B5\uD569\uACFC\uD559 1\uBC18 (\uC6D42\xB7\uBAA93)",
    className: "w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm font-bold"
  })), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    className: "block text-xs font-bold text-slate-600 mb-1"
  }, "\uCD1D \uC2DC\uC218"), /*#__PURE__*/React.createElement("input", {
    type: "number",
    min: "10",
    max: "200",
    value: totalSessions,
    onChange: e => {
      setTotalSessions(e.target.value);
      setInfoMsg('');
    },
    className: "w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm font-bold"
  }))), /*#__PURE__*/React.createElement("div", {
    className: "flex items-center justify-between gap-2"
  }, /*#__PURE__*/React.createElement("p", {
    className: `text-xs font-bold ${infoMsg === '저장했습니다.' ? 'text-emerald-600' : 'text-rose-600'}`
  }, infoMsg), /*#__PURE__*/React.createElement("button", {
    type: "submit",
    className: "px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 cursor-pointer"
  }, "\uBD84\uBC18 \uC815\uBCF4 \uC800\uC7A5"))), /*#__PURE__*/React.createElement("div", {
    className: "p-4 rounded-2xl border border-slate-200 space-y-3"
  }, /*#__PURE__*/React.createElement("div", {
    className: "flex flex-wrap items-center justify-between gap-2"
  }, /*#__PURE__*/React.createElement("h4", {
    className: "font-extrabold text-sm text-slate-900"
  }, "2. \uD559\uC0DD \uBA85\uB82C (", cls.students.length, "\uBA85)"), /*#__PURE__*/React.createElement("input", {
    type: "text",
    value: search,
    onChange: e => setSearch(e.target.value),
    placeholder: "\uD559\uBC88\xB7\uC774\uB984 \uAC80\uC0C9",
    className: "px-3 py-1.5 rounded-xl border border-slate-300 text-xs w-36"
  })), /*#__PURE__*/React.createElement("p", {
    className: "text-[11px] text-slate-500"
  }, "\uD559\uBC88\uC774\uB098 \uC774\uB984\uC744 \uACE0\uCE5C \uB4A4 [\uC800\uC7A5]\uC744 \uB204\uB974\uC138\uC694. \uD559\uBC88\uC744 \uBC14\uAFB8\uBA74 \uD559\uC0DD \uD654\uBA74\uC5D0\uB294 \uC0C8 \uD559\uBC88\uC73C\uB85C \uB85C\uADF8\uC778\uD569\uB2C8\uB2E4(PIN\uC740 \uADF8\uB300\uB85C)."), cls.students.length === 0 ? /*#__PURE__*/React.createElement("div", {
    className: "py-6 text-center text-xs text-slate-400 bg-slate-50 rounded-xl border border-dashed border-slate-200"
  }, "\uD559\uC0DD\uC774 \uC5C6\uC2B5\uB2C8\uB2E4. \uC544\uB798 [\uBA85\uB82C \uD1B5\uC9F8\uB85C \uBC14\uAFB8\uAE30]\uB85C \uBA85\uB82C\uC744 \uB123\uC5B4 \uC8FC\uC138\uC694.") : /*#__PURE__*/React.createElement("div", {
    className: "max-h-72 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100"
  }, sorted.map(s => {
    const e = editOf(s);
    const dirty = e.studentId !== s.studentId || e.name !== s.name;
    return /*#__PURE__*/React.createElement("div", {
      key: s.id,
      className: "px-3 py-2"
    }, /*#__PURE__*/React.createElement("div", {
      className: "flex items-center gap-2"
    }, /*#__PURE__*/React.createElement("input", {
      type: "text",
      value: e.studentId,
      onChange: ev => setEdit(s, {
        studentId: ev.target.value
      }),
      className: "w-24 px-2 py-1.5 rounded-lg border border-slate-300 text-xs font-bold tabular-nums"
    }), /*#__PURE__*/React.createElement("input", {
      type: "text",
      value: e.name,
      onChange: ev => setEdit(s, {
        name: ev.target.value
      }),
      className: "flex-1 min-w-0 px-2 py-1.5 rounded-lg border border-slate-300 text-xs font-bold"
    }), /*#__PURE__*/React.createElement("button", {
      type: "button",
      disabled: !dirty,
      onClick: () => saveRow(s),
      className: "px-2.5 py-1.5 rounded-lg bg-indigo-600 text-white text-[11px] font-bold cursor-pointer disabled:opacity-30"
    }, "\uC800\uC7A5"), /*#__PURE__*/React.createElement("button", {
      type: "button",
      onClick: () => onDeleteStudent(s),
      title: "\uD559\uC0DD \uC0AD\uC81C",
      className: "p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
    }, /*#__PURE__*/React.createElement(Trash2, {
      className: "w-4 h-4"
    }))), rowErr[s.id] && /*#__PURE__*/React.createElement("p", {
      className: "mt-1 text-[11px] font-bold text-rose-600"
    }, rowErr[s.id]));
  })), /*#__PURE__*/React.createElement("div", {
    className: "pt-2 border-t border-slate-100 space-y-2"
  }, /*#__PURE__*/React.createElement("h5", {
    className: "text-xs font-extrabold text-slate-800"
  }, "\uBA85\uB82C \uD1B5\uC9F8\uB85C \uBC14\uAFB8\uAE30 (\uC0C8 \uD559\uAE30\xB7\uC0C8 \uBA85\uB2E8\uC73C\uB85C \uBC14\uAFC0 \uB54C)"), /*#__PURE__*/React.createElement("p", {
    className: "text-[11px] text-slate-500"
  }, "\uB098\uC774\uC2A4 \uBA85\uB82C\uD45C\uC5D0\uC11C \uD559\uBC88\uACFC \uC774\uB984\uC744 \uD55C \uC904\uC5D0 \uD55C \uBA85\uC529 \uBD99\uC5EC \uB123\uC73C\uC138\uC694. \uC9C0\uAE08 \uD559\uC0DD\uACFC \uADF8 \uCD9C\uACB0\xB7\uC810\uC218\xB7\uAE30\uB85D\uC740 \uBAA8\uB450 \uC9C0\uC6CC\uC9D1\uB2C8\uB2E4. \uD559\uC0DD\uB9CC \uBA87 \uBA85 \uCD94\uAC00\uD558\uB824\uBA74 \uC790\uB9AC \uBC30\uCE58 \uD0ED\uC758 [\uBA85\uB82C\uD45C \uC77C\uAD04 \uB4F1\uB85D]\uC744 \uC4F0\uC138\uC694."), /*#__PURE__*/React.createElement("textarea", {
    rows: 4,
    value: rosterText,
    onChange: e => {
      setRosterText(e.target.value);
      setRosterErr('');
    },
    placeholder: '20101 김하늘\n20102 이준영\n20103 박서현',
    className: "w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-mono"
  }), /*#__PURE__*/React.createElement("div", {
    className: "flex items-center justify-between gap-2"
  }, /*#__PURE__*/React.createElement("span", {
    className: "text-[11px] text-slate-500"
  }, parsedRoster.length > 0 ? `인식된 학생 ${parsedRoster.length}명` : ''), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => {
      if (parsedRoster.length === 0) {
        setRosterErr('학번과 이름을 한 줄에 한 명씩 입력해 주세요.');
        return;
      }
      onReplaceRoster(parsedRoster);
    },
    className: "px-3 py-2 rounded-xl bg-amber-600 text-white text-xs font-bold hover:bg-amber-700 cursor-pointer"
  }, "\uBA85\uB82C \uD1B5\uC9F8\uB85C \uBC14\uAFB8\uAE30")), rosterErr && /*#__PURE__*/React.createElement("p", {
    className: "text-[11px] font-bold text-rose-600"
  }, rosterErr))), /*#__PURE__*/React.createElement("div", {
    className: "p-4 rounded-2xl border border-rose-200 bg-rose-50/50 space-y-2"
  }, /*#__PURE__*/React.createElement("h4", {
    className: "font-extrabold text-sm text-rose-900"
  }, "3. \uBD84\uBC18 \uC0AD\uC81C"), /*#__PURE__*/React.createElement("p", {
    className: "text-xs text-slate-600"
  }, "\uC774 \uBD84\uBC18\uACFC \uD559\uC0DD \uAE30\uB85D \uC804\uCCB4\uB97C \uC9C0\uC6C1\uB2C8\uB2E4. \uB354 \uC774\uC0C1 \uAC00\uB974\uCE58\uC9C0 \uC54A\uB294 \uBD84\uBC18\uC744 \uC815\uB9AC\uD560 \uB54C \uC4F0\uC138\uC694."), /*#__PURE__*/React.createElement("button", {
    type: "button",
    disabled: classCount <= 1,
    onClick: onDeleteClass,
    className: "flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-extrabold hover:bg-rose-700 cursor-pointer disabled:opacity-40"
  }, /*#__PURE__*/React.createElement(Trash2, {
    className: "w-4 h-4"
  }), /*#__PURE__*/React.createElement("span", null, classCount <= 1 ? '마지막 분반은 삭제할 수 없습니다' : '이 분반 삭제'))))));
}

/**
 * ============================================================================
 * 서브 컴포넌트 8-1: 수행평가 보고서 파일 제출 설정 모달
 * ============================================================================
 */
function ReportSettingsModal({
  assessment,
  serverConnected,
  onClose,
  onSave
}) {
  const r = assessment.report || {};
  const [enabled, setEnabled] = useState(r.enabled ?? true);
  const [start, setStart] = useState(r.start || '');
  const [due, setDue] = useState(r.due || '');
  const [maxFiles, setMaxFiles] = useState(r.maxFiles || 3);
  const [guide, setGuide] = useState(r.guide || '');
  const [err, setErr] = useState('');
  const handleSubmit = e => {
    e.preventDefault();
    if (enabled && start && due && start > due) {
      setErr('시작 시각이 마감 시각보다 늦습니다.');
      return;
    }
    onSave({
      enabled,
      start,
      due,
      maxFiles: Math.max(1, Math.min(3, Number(maxFiles) || 3)),
      guide: guide.trim()
    });
  };
  return /*#__PURE__*/React.createElement("div", {
    className: "fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
  }, /*#__PURE__*/React.createElement("form", {
    onSubmit: handleSubmit,
    className: "bg-white rounded-2xl max-w-md w-full p-5 shadow-xl border border-slate-200 space-y-4 my-auto"
  }, /*#__PURE__*/React.createElement("div", {
    className: "flex items-center justify-between"
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("span", {
    className: "text-xs font-bold text-teal-700"
  }, "\uBCF4\uACE0\uC11C \uD30C\uC77C \uC81C\uCD9C \uC124\uC815"), /*#__PURE__*/React.createElement("h3", {
    className: "font-extrabold text-base text-slate-900"
  }, assessment.title)), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: onClose,
    className: "p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
  }, /*#__PURE__*/React.createElement(X, {
    className: "w-5 h-5"
  }))), /*#__PURE__*/React.createElement("label", {
    className: "flex items-center gap-2 text-sm font-bold text-slate-800 cursor-pointer"
  }, /*#__PURE__*/React.createElement("input", {
    type: "checkbox",
    checked: enabled,
    onChange: e => setEnabled(e.target.checked),
    className: "w-4 h-4 rounded"
  }), /*#__PURE__*/React.createElement("span", null, "\uD559\uC0DD \uD654\uBA74\uC5D0\uC11C \uBCF4\uACE0\uC11C \uD30C\uC77C \uC81C\uCD9C \uBC1B\uAE30")), /*#__PURE__*/React.createElement("div", {
    className: "grid grid-cols-2 gap-2"
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    className: "block text-xs font-bold text-slate-600 mb-1"
  }, "\uC81C\uCD9C \uC2DC\uC791 (\uBE44\uC6B0\uBA74 \uBC14\uB85C)"), /*#__PURE__*/React.createElement("input", {
    type: "datetime-local",
    value: start,
    onChange: e => {
      setStart(e.target.value);
      setErr('');
    },
    className: "w-full px-2 py-2 rounded-xl border border-slate-300 text-xs"
  })), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    className: "block text-xs font-bold text-slate-600 mb-1"
  }, "\uB9C8\uAC10 (\uBE44\uC6B0\uBA74 \uB9C8\uAC10 \uC5C6\uC74C)"), /*#__PURE__*/React.createElement("input", {
    type: "datetime-local",
    value: due,
    onChange: e => {
      setDue(e.target.value);
      setErr('');
    },
    className: "w-full px-2 py-2 rounded-xl border border-slate-300 text-xs"
  }))), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    className: "block text-xs font-bold text-slate-600 mb-1"
  }, "\uD559\uC0DD 1\uBA85\uB2F9 \uD30C\uC77C \uC218"), /*#__PURE__*/React.createElement("select", {
    value: maxFiles,
    onChange: e => setMaxFiles(Number(e.target.value)),
    className: "w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-bold bg-white"
  }, /*#__PURE__*/React.createElement("option", {
    value: 1
  }, "1\uAC1C"), /*#__PURE__*/React.createElement("option", {
    value: 2
  }, "\uCD5C\uB300 2\uAC1C"), /*#__PURE__*/React.createElement("option", {
    value: 3
  }, "\uCD5C\uB300 3\uAC1C"))), /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("label", {
    className: "block text-xs font-bold text-slate-600 mb-1"
  }, "\uACFC\uC81C \uC548\uB0B4 (\uC8FC\uC81C, \uBD84\uB7C9, \uCC44\uC810 \uAE30\uC900 \uB4F1)"), /*#__PURE__*/React.createElement("textarea", {
    rows: 4,
    value: guide,
    onChange: e => setGuide(e.target.value),
    placeholder: "\uC608: \uC0BC\uD22C \uC2E4\uD5D8 \uACB0\uACFC\uB97C \uBC14\uD0D5\uC73C\uB85C \uD0D0\uAD6C \uBCF4\uACE0\uC11C\uB97C \uC791\uC131\uD574 PDF\uB098 \uD55C\uAE00 \uD30C\uC77C\uB85C \uC81C\uCD9C\uD558\uC138\uC694.",
    className: "w-full px-3 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm"
  })), /*#__PURE__*/React.createElement("div", {
    className: "p-3 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-600 leading-relaxed"
  }, "PDF\xB7\uD55C\uAE00(hwp\xB7hwpx)\xB7\uC6CC\uB4DC\xB7\uD30C\uC6CC\uD3EC\uC778\uD2B8\xB7jpg\xB7png, \uD30C\uC77C\uB2F9 10MB\uAE4C\uC9C0 \uBC1B\uC2B5\uB2C8\uB2E4. \uB9C8\uAC10 \uB4A4\uC5D0\uB3C4 \uBC1B\uB418 '\uB2A6\uC740 \uC81C\uCD9C'\uB85C \uD45C\uC2DC\uB429\uB2C8\uB2E4. \uD30C\uC77C\uC740 \uC120\uC0DD\uB2D8 \uB4DC\uB77C\uC774\uBE0C ", /*#__PURE__*/React.createElement("strong", null, "\uC218\uC5C5\uC571_\uBCF4\uACE0\uC11C\uC81C\uCD9C/\uBD84\uBC18/\uD3C9\uAC00"), " \uD3F4\uB354\uC5D0 '\uD559\uBC88_\uC774\uB984_\uD3C9\uAC00\uBA85'\uC73C\uB85C \uC800\uC7A5\uB429\uB2C8\uB2E4.", !serverConnected && /*#__PURE__*/React.createElement("span", {
    className: "block mt-1 font-bold text-amber-700"
  }, "\uC544\uC9C1 \uC11C\uBC84\uAC00 \uC5F0\uACB0\uB418\uC9C0 \uC54A\uC544 \uD559\uC0DD\uC774 \uC81C\uCD9C\uD560 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4. [\uBCF4\uC548 \xB7 \uBC31\uC5C5 \xB7 \uC11C\uBC84]\uC5D0\uC11C \uC5F0\uACB0\uD574 \uC8FC\uC138\uC694.")), err && /*#__PURE__*/React.createElement("p", {
    className: "text-xs font-bold text-rose-600"
  }, err), /*#__PURE__*/React.createElement("div", {
    className: "flex justify-end gap-2"
  }, /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: onClose,
    className: "px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
  }, "\uCDE8\uC18C"), /*#__PURE__*/React.createElement("button", {
    type: "submit",
    className: "px-4 py-2 rounded-xl text-xs font-bold bg-teal-600 text-white hover:bg-teal-700 cursor-pointer"
  }, "\uC800\uC7A5\uD558\uAE30"))));
}

/**
 * ============================================================================
 * 서브 컴포넌트 8-3: 학생 세특 확인받기
 * - 세특 엑셀(학번·이름·세특)을 읽어 서버에 올림 → 학생 화면에서 '이상 없음' / '수정 요청'
 * - 엑셀 읽기·쓰기는 SheetJS(공식 CDN)를 처음 쓸 때만 불러옴
 * ============================================================================
 */
const SHEETJS_URL = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs';
let sheetJsPromise = null;
function loadSheetJs() {
  if (!sheetJsPromise) {
    sheetJsPromise = import(SHEETJS_URL).catch(() => {
      sheetJsPromise = null;
      throw new Error('엑셀 읽기 도구를 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.');
    });
  }
  return sheetJsPromise;
}

// 나이스 기준 바이트: 한글 등 3, 영문·숫자·공백 1, 줄바꿈 2
function neisBytes(text) {
  let n = 0;
  for (const ch of String(text || '')) {
    if (ch === '\n') n += 2;else if (ch.charCodeAt(0) <= 0x7f) n += 1;else n += 3;
  }
  return n;
}
const SETEUK_STATUS_STYLE = {
  미확인: 'bg-slate-100 text-slate-600 border-slate-200',
  이상없음: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  수정요청: 'bg-rose-50 text-rose-700 border-rose-200'
};

// 엑셀 행(2차원 배열)에서 학번·이름·세특 열을 찾아 분반 명렬과 맞춤
function parseSeteukRows(aoa, cls) {
  const norm = v => String(v ?? '').replace(/\s+/g, '');
  const pad2 = v => String(v ?? '').trim().replace(/\.0$/, '').padStart(2, '0');
  let hi = -1;
  let col = null;
  for (let i = 0; i < Math.min(15, aoa.length); i++) {
    const cells = (aoa[i] || []).map(norm);
    const idCol = cells.findIndex(c => /학번/.test(c));
    const gradeCol = cells.findIndex(c => /^학년$/.test(c));
    const banCol = cells.findIndex(c => /^반$/.test(c));
    const numCol = cells.findIndex(c => /^(번호|번)$/.test(c));
    let nameCol = cells.findIndex(c => /^(이름|성명|학생명|학생이름)$/.test(c));
    if (nameCol < 0) nameCol = cells.findIndex(c => /이름|성명/.test(c));
    const textCol = cells.findIndex((c, k) => k !== idCol && k !== nameCol && /세특|특기사항|세부능력|내용|기재/.test(c));
    const hasId = idCol >= 0 || gradeCol >= 0 && banCol >= 0 && numCol >= 0;
    if (hasId && textCol >= 0) {
      hi = i;
      col = {
        idCol,
        gradeCol,
        banCol,
        numCol,
        nameCol,
        textCol
      };
      break;
    }
  }
  if (hi < 0) {
    return {
      error: "첫 줄(제목 줄)에서 '학번'과 '세특'(또는 '내용'·'특기사항') 열을 찾지 못했습니다. 열 제목을 확인해 주세요. 학번 대신 '학년·반·번호' 열이 있어도 됩니다."
    };
  }
  const byId = new Map(cls.students.map(s => [String(s.studentId).trim(), s]));
  const matched = [];
  const problems = [];
  const used = new Set();
  for (let r = hi + 1; r < aoa.length; r++) {
    const row = aoa[r] || [];
    const text = String(row[col.textCol] ?? '').replace(/\r\n?/g, '\n').trim();
    const sid = col.idCol >= 0 ? String(row[col.idCol] ?? '').trim().replace(/\.0$/, '') : row[col.banCol] !== '' && row[col.numCol] !== '' ? `${String(row[col.gradeCol] ?? '').trim()}${pad2(row[col.banCol])}${pad2(row[col.numCol])}` : '';
    const name = col.nameCol >= 0 ? String(row[col.nameCol] ?? '').trim() : '';
    if (!text && !sid && !name) continue;
    const label = `${r + 1}번째 줄 ${sid} ${name}`.trim();
    let st = sid ? byId.get(sid) : null;
    if (st && name && norm(name) !== norm(st.name)) {
      problems.push({
        label,
        reason: `학번은 명렬에 있지만 이름이 다릅니다 (명렬: ${st.name})`
      });
      continue;
    }
    if (!st && !sid && name) {
      const same = cls.students.filter(s => norm(s.name) === norm(name));
      if (same.length === 1) st = same[0];
    }
    if (!st) {
      problems.push({
        label,
        reason: '이 분반 명렬에 없는 학생입니다'
      });
      continue;
    }
    if (!text) {
      problems.push({
        label,
        reason: '세특 내용이 비어 있습니다'
      });
      continue;
    }
    if (used.has(st.id)) {
      problems.push({
        label,
        reason: '같은 학생이 두 번 나옵니다 (처음 것만 올림)'
      });
      continue;
    }
    used.add(st.id);
    matched.push({
      studentKey: st.id,
      studentId: st.studentId,
      name: st.name,
      text,
      bytes: neisBytes(text)
    });
  }
  matched.sort((a, b) => String(a.studentId).localeCompare(String(b.studentId)));
  const missing = cls.students.filter(s => !used.has(s.id)).sort((a, b) => String(a.studentId).localeCompare(String(b.studentId)));
  return {
    matched,
    problems,
    missing
  };
}
function SeteukReviewModal({
  cls,
  serverCfg,
  serverConnected,
  onToast,
  onClose,
  askConfirm
}) {
  const [status, setStatus] = useState(null); // { open, rows, now }
  const [busy, setBusy] = useState('');
  const [preview, setPreview] = useState(null); // { fileName, matched, problems, missing }
  const [filter, setFilter] = useState('all');
  const [expanded, setExpanded] = useState(null);
  const fileRef = useRef(null);
  const run = async (label, fn) => {
    if (busy) return;
    setBusy(label);
    try {
      await fn();
    } catch (e) {
      onToast(e.message, 'error');
    } finally {
      setBusy('');
    }
  };
  const refresh = () => run('불러오는 중', async () => {
    const r = await callServer(serverCfg, 'teacher.seteukStatus', {
      classId: cls.id
    });
    setStatus(r);
  });
  useEffect(() => {
    if (serverConnected) refresh();
  }, [cls.id, serverConnected]);
  const handleFile = e => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    run('엑셀 읽는 중', async () => {
      const XLSX = await loadSheetJs();
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, {
        type: 'array'
      });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const aoa = XLSX.utils.sheet_to_json(ws, {
        header: 1,
        raw: false,
        defval: ''
      });
      const parsed = parseSeteukRows(aoa, cls);
      if (parsed.error) throw new Error(parsed.error);
      if (!parsed.matched.length) throw new Error('명렬과 맞는 학생이 한 명도 없습니다. 분반과 학번을 확인해 주세요.');
      setPreview({
        fileName: file.name,
        ...parsed
      });
    });
  };
  const upload = () => run('올리는 중', async () => {
    const r = await callServer(serverCfg, 'teacher.seteukUpload', {
      classId: cls.id,
      rows: preview.matched.map(({
        studentKey,
        studentId,
        name,
        text
      }) => ({
        studentKey,
        studentId,
        name,
        text
      }))
    });
    setStatus(r);
    setPreview(null);
    onToast(`${r.rows.length}명 세특을 올렸습니다. (새로 바뀜 ${r.changed}명 · 응답 유지 ${r.kept}명)${r.open ? '' : ' 학생에게 보이려면 [학생에게 공개]를 누르세요.'}`, 'success');
  });
  const setOpen = open => run(open ? '공개하는 중' : '마감하는 중', async () => {
    const r = await callServer(serverCfg, 'teacher.seteukSetOpen', {
      classId: cls.id,
      open
    });
    setStatus(r);
    onToast(open ? '학생 화면에 세특을 공개했습니다.' : '세특 확인을 마감했습니다. 학생 화면에서 더 이상 보이지 않습니다.', 'success');
  });
  const clearAll = () => askConfirm({
    title: `'${cls.name}' 세특 확인 자료를 모두 지울까요?`,
    description: '서버에 올린 세특과 학생 응답(이상 없음·수정 요청)이 모두 지워지고 마감됩니다. 필요하면 먼저 [결과 엑셀 내려받기]로 보관하세요.',
    confirmLabel: '모두 지우기',
    onConfirm: () => run('지우는 중', async () => {
      const r = await callServer(serverCfg, 'teacher.seteukClear', {
        classId: cls.id
      });
      setStatus(r);
      onToast('세특 확인 자료를 지웠습니다.', 'success');
    })
  });

  // 명렬(학번순) 기준으로 서버 응답을 붙임
  const rowsByKey = new Map((status?.rows || []).map(r => [r.studentKey, r]));
  const list = [...cls.students].sort((a, b) => String(a.studentId).localeCompare(String(b.studentId))).map(st => ({
    st,
    s: rowsByKey.get(st.id) || null
  }));
  const counts = {
    all: 0,
    미확인: 0,
    이상없음: 0,
    수정요청: 0,
    없음: 0
  };
  list.forEach(({
    s
  }) => {
    if (!s) counts.없음++;else {
      counts.all++;
      counts[s.status] = (counts[s.status] || 0) + 1;
    }
  });
  const shown = list.filter(({
    s
  }) => filter === 'all' ? true : filter === '없음' ? !s : s && s.status === filter);
  const downloadResult = () => run('엑셀 만드는 중', async () => {
    const XLSX = await loadSheetJs();
    const aoa = [['학번', '이름', '상태', '수정 요청 내용', '응답 시각', '세특', '바이트']];
    list.forEach(({
      st,
      s
    }) => {
      aoa.push([st.studentId, st.name, s ? s.status : '세특 없음', s ? s.comment : '', s ? s.respondedAt : '', s ? s.text : '', s ? neisBytes(s.text) : '']);
    });
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = [{
      wch: 8
    }, {
      wch: 8
    }, {
      wch: 9
    }, {
      wch: 40
    }, {
      wch: 18
    }, {
      wch: 80
    }, {
      wch: 7
    }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '세특확인');
    const d = new Date();
    const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    XLSX.writeFile(wb, `세특확인_${cls.name.replace(/[\\/:*?"<>|]/g, '_')}_${stamp}.xlsx`);
  });
  const btn = 'px-3 py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-default';
  return /*#__PURE__*/React.createElement("div", {
    className: "fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
  }, /*#__PURE__*/React.createElement("div", {
    className: "bg-white rounded-2xl max-w-4xl w-full max-h-[92vh] overflow-y-auto p-4 sm:p-5 shadow-xl border border-slate-200 space-y-4"
  }, /*#__PURE__*/React.createElement("div", {
    className: "flex items-start justify-between gap-2"
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("span", {
    className: "text-xs font-bold text-indigo-600"
  }, "\uD559\uC0DD \uC138\uD2B9 \uD655\uC778\uBC1B\uAE30"), /*#__PURE__*/React.createElement("h3", {
    className: "font-extrabold text-base text-slate-900"
  }, cls.name)), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: onClose,
    className: "p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
  }, /*#__PURE__*/React.createElement(X, {
    className: "w-5 h-5"
  }))), !serverConnected ? /*#__PURE__*/React.createElement("div", {
    className: "p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs sm:text-sm font-bold text-amber-800"
  }, "\uBA3C\uC800 [\uBCF4\uC548 \xB7 \uBC31\uC5C5 \uC124\uC815]\uC5D0\uC11C \uC11C\uBC84\uB97C \uC5F0\uACB0\uD574 \uC8FC\uC138\uC694. \uD559\uC0DD \uD654\uBA74\uC73C\uB85C \uC138\uD2B9\uC744 \uBCF4\uB0B4\uB824\uBA74 \uC11C\uBC84\uAC00 \uD544\uC694\uD569\uB2C8\uB2E4.") : /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("div", {
    className: "p-3 sm:p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3"
  }, /*#__PURE__*/React.createElement("div", {
    className: "flex flex-wrap items-center justify-between gap-2"
  }, /*#__PURE__*/React.createElement("div", {
    className: "text-xs text-slate-600 leading-relaxed"
  }, /*#__PURE__*/React.createElement("strong", {
    className: "text-slate-800"
  }, "\u2460 \uC138\uD2B9 \uC5D1\uC140 \uC62C\uB9AC\uAE30"), " \xB7 \uCCAB \uC904\uC5D0 ", /*#__PURE__*/React.createElement("b", null, "\uD559\uBC88 \xB7 \uC774\uB984 \xB7 \uC138\uD2B9"), "(\uB610\uB294 \uB0B4\uC6A9\xB7\uD2B9\uAE30\uC0AC\uD56D) \uC5F4 \uC81C\uBAA9\uC774 \uC788\uB294 \uC5D1\uC140(.xlsx \xB7 .csv). \uD559\uBC88 \uB300\uC2E0 \uD559\uB144\xB7\uBC18\xB7\uBC88\uD638 \uC5F4\uC774\uC5B4\uB3C4 \uB429\uB2C8\uB2E4.", /*#__PURE__*/React.createElement("br", null), "\uB2E4\uC2DC \uC62C\uB9AC\uBA74 ", /*#__PURE__*/React.createElement("b", null, "\uB0B4\uC6A9\uC774 \uBC14\uB010 \uD559\uC0DD\uB9CC"), " '\uBBF8\uD655\uC778'\uC73C\uB85C \uB3CC\uC544\uAC00\uACE0, \uADF8\uB300\uB85C\uC778 \uD559\uC0DD\uC740 \uC751\uB2F5\uC774 \uB0A8\uC2B5\uB2C8\uB2E4."), /*#__PURE__*/React.createElement("input", {
    ref: fileRef,
    type: "file",
    accept: ".xlsx,.xls,.csv",
    className: "hidden",
    onChange: handleFile
  }), /*#__PURE__*/React.createElement("button", {
    type: "button",
    disabled: !!busy,
    onClick: () => fileRef.current && fileRef.current.click(),
    className: `${btn} flex items-center gap-1.5 bg-white text-slate-700 border-slate-300 hover:bg-slate-100`
  }, /*#__PURE__*/React.createElement(Upload, {
    className: "w-4 h-4"
  }), /*#__PURE__*/React.createElement("span", null, "\uC5D1\uC140 \uD30C\uC77C \uACE0\uB974\uAE30"))), preview && /*#__PURE__*/React.createElement("div", {
    className: "p-3 rounded-xl bg-white border border-indigo-200 space-y-2"
  }, /*#__PURE__*/React.createElement("div", {
    className: "text-xs font-bold text-slate-800"
  }, preview.fileName, " \u2192 \uBA85\uB82C\uACFC \uB9DE\uB294 \uD559\uC0DD ", /*#__PURE__*/React.createElement("span", {
    className: "text-indigo-600"
  }, preview.matched.length, "\uBA85"), (() => {
    const over = preview.matched.filter(m => m.bytes > 1500).length;
    const max = Math.max(...preview.matched.map(m => m.bytes));
    return /*#__PURE__*/React.createElement("span", {
      className: "text-slate-500 font-semibold"
    }, ' ', "\xB7 \uCD5C\uB300 ", max.toLocaleString(), "\uBC14\uC774\uD2B8", over ? ` · 1500바이트 넘는 학생 ${over}명` : '');
  })()), preview.problems.length > 0 && /*#__PURE__*/React.createElement("div", {
    className: "p-2 rounded-lg bg-rose-50 border border-rose-200 text-[11px] text-rose-800 space-y-0.5 max-h-32 overflow-y-auto"
  }, /*#__PURE__*/React.createElement("div", {
    className: "font-extrabold"
  }, "\uC62C\uB9AC\uC9C0 \uC54A\uB294 \uC904 ", preview.problems.length, "\uAC1C"), preview.problems.map((p, i) => /*#__PURE__*/React.createElement("div", {
    key: i
  }, "\xB7 ", p.label, ": ", p.reason))), preview.missing.length > 0 && /*#__PURE__*/React.createElement("div", {
    className: "p-2 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-800"
  }, /*#__PURE__*/React.createElement("span", {
    className: "font-extrabold"
  }, "\uD30C\uC77C\uC5D0 \uC5C6\uB294 \uD559\uC0DD ", preview.missing.length, "\uBA85"), " (\uC62C\uB9AC\uBA74 \uC774 \uD559\uC0DD\uB4E4\uC740 \uD559\uC0DD \uD654\uBA74\uC5D0 \uC138\uD2B9\uC774 \uBCF4\uC774\uC9C0 \uC54A\uC2B5\uB2C8\uB2E4): ", preview.missing.map(s => `${s.studentId} ${s.name}`).join(', ')), /*#__PURE__*/React.createElement("div", {
    className: "flex justify-end gap-2"
  }, /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => setPreview(null),
    className: `${btn} bg-white text-slate-600 border-slate-200 hover:bg-slate-100`
  }, "\uCDE8\uC18C"), /*#__PURE__*/React.createElement("button", {
    type: "button",
    disabled: !!busy,
    onClick: upload,
    className: `${btn} bg-indigo-600 text-white border-indigo-600 hover:bg-indigo-700`
  }, busy === '올리는 중' ? '올리는 중...' : `${preview.matched.length}명 서버에 올리기`)))), /*#__PURE__*/React.createElement("div", {
    className: "flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl border border-slate-200"
  }, /*#__PURE__*/React.createElement("div", {
    className: "text-xs sm:text-sm font-bold text-slate-800 flex items-center gap-2"
  }, /*#__PURE__*/React.createElement("span", null, "\u2461 \uD559\uC0DD \uD654\uBA74 \uACF5\uAC1C"), status ? status.open ? /*#__PURE__*/React.createElement("span", {
    className: "px-2 py-0.5 rounded-md bg-emerald-600 text-white text-[11px]"
  }, "\uACF5\uAC1C \uC911") : /*#__PURE__*/React.createElement("span", {
    className: "px-2 py-0.5 rounded-md bg-slate-200 text-slate-700 text-[11px]"
  }, "\uBE44\uACF5\uAC1C(\uB9C8\uAC10)") : /*#__PURE__*/React.createElement("span", {
    className: "text-[11px] text-slate-400"
  }, "\uD655\uC778 \uC911...")), /*#__PURE__*/React.createElement("div", {
    className: "flex flex-wrap gap-2"
  }, /*#__PURE__*/React.createElement("button", {
    type: "button",
    disabled: !!busy,
    onClick: refresh,
    className: `${btn} flex items-center gap-1 bg-white text-slate-700 border-slate-200 hover:bg-slate-100`
  }, /*#__PURE__*/React.createElement(RotateCcw, {
    className: "w-3.5 h-3.5"
  }), /*#__PURE__*/React.createElement("span", null, busy === '불러오는 중' ? '불러오는 중...' : '새로고침')), status && (status.open ? /*#__PURE__*/React.createElement("button", {
    type: "button",
    disabled: !!busy,
    onClick: () => setOpen(false),
    className: `${btn} flex items-center gap-1 bg-slate-700 text-white border-slate-700 hover:bg-slate-800`
  }, /*#__PURE__*/React.createElement(EyeOff, {
    className: "w-3.5 h-3.5"
  }), /*#__PURE__*/React.createElement("span", null, "\uD655\uC778 \uB9C8\uAC10")) : /*#__PURE__*/React.createElement("button", {
    type: "button",
    disabled: !!busy || !status.rows.length,
    onClick: () => setOpen(true),
    title: status.rows.length ? '' : '먼저 세특 엑셀을 올려 주세요',
    className: `${btn} flex items-center gap-1 bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-700`
  }, /*#__PURE__*/React.createElement(Eye, {
    className: "w-3.5 h-3.5"
  }), /*#__PURE__*/React.createElement("span", null, "\uD559\uC0DD\uC5D0\uAC8C \uACF5\uAC1C"))))), /*#__PURE__*/React.createElement("div", {
    className: "space-y-2"
  }, /*#__PURE__*/React.createElement("div", {
    className: "flex flex-wrap items-center gap-1.5"
  }, /*#__PURE__*/React.createElement("span", {
    className: "text-xs sm:text-sm font-bold text-slate-800 mr-1"
  }, "\u2462 \uD655\uC778 \uD604\uD669"), [['all', `전체 ${counts.all}`], ['미확인', `미확인 ${counts.미확인}`], ['이상없음', `이상 없음 ${counts.이상없음}`], ['수정요청', `수정 요청 ${counts.수정요청}`], ...(counts.없음 ? [['없음', `세특 없음 ${counts.없음}`]] : [])].map(([k, label]) => /*#__PURE__*/React.createElement("button", {
    key: k,
    type: "button",
    onClick: () => setFilter(k),
    className: `px-2.5 py-1 rounded-lg text-[11px] font-extrabold border cursor-pointer ${filter === k ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`
  }, label))), /*#__PURE__*/React.createElement("div", {
    className: "border border-slate-200 rounded-xl overflow-hidden"
  }, shown.length === 0 ? /*#__PURE__*/React.createElement("div", {
    className: "p-4 text-center text-xs text-slate-400 font-bold"
  }, status && !status.rows.length ? '아직 올린 세특이 없습니다.' : '해당하는 학생이 없습니다.') : shown.map(({
    st,
    s
  }) => {
    const isOpen = expanded === st.id;
    return /*#__PURE__*/React.createElement("div", {
      key: st.id,
      className: "border-b border-slate-100 last:border-b-0"
    }, /*#__PURE__*/React.createElement("button", {
      type: "button",
      onClick: () => setExpanded(isOpen ? null : st.id),
      disabled: !s,
      className: "w-full text-left px-3 py-2 flex flex-wrap items-center gap-2 hover:bg-slate-50 cursor-pointer disabled:cursor-default"
    }, /*#__PURE__*/React.createElement("span", {
      className: "font-mono text-xs text-slate-500 w-12"
    }, st.studentId), /*#__PURE__*/React.createElement("span", {
      className: "text-xs sm:text-sm font-bold text-slate-900 w-16 truncate"
    }, st.name), /*#__PURE__*/React.createElement("span", {
      className: `px-2 py-0.5 rounded-md border text-[11px] font-extrabold ${s ? SETEUK_STATUS_STYLE[s.status] || SETEUK_STATUS_STYLE.미확인 : 'bg-white text-slate-400 border-dashed border-slate-300'}`
    }, s ? s.status === '이상없음' ? '이상 없음' : s.status === '수정요청' ? '수정 요청' : s.status : '세특 없음'), s && s.comment && /*#__PURE__*/React.createElement("span", {
      className: "flex-1 min-w-[10rem] text-[11px] sm:text-xs text-rose-700 font-semibold truncate"
    }, s.comment), s && s.respondedAt && /*#__PURE__*/React.createElement("span", {
      className: "ml-auto text-[10px] text-slate-400 font-mono"
    }, s.respondedAt.slice(5, 16))), isOpen && s && /*#__PURE__*/React.createElement("div", {
      className: "px-3 pb-3 space-y-2"
    }, s.comment && /*#__PURE__*/React.createElement("div", {
      className: "p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-900 whitespace-pre-line"
    }, /*#__PURE__*/React.createElement("b", null, "\uD559\uC0DD \uC218\uC815 \uC694\uCCAD:"), " ", s.comment), /*#__PURE__*/React.createElement("div", {
      className: "p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-800 leading-relaxed whitespace-pre-line"
    }, s.text), /*#__PURE__*/React.createElement("div", {
      className: "text-[10px] text-slate-400 font-semibold"
    }, neisBytes(s.text).toLocaleString(), "\uBC14\uC774\uD2B8 \xB7 \uC62C\uB9B0 \uC2DC\uAC01 ", s.uploadedAt)));
  }))), /*#__PURE__*/React.createElement("div", {
    className: "flex flex-wrap justify-between gap-2 pt-1"
  }, /*#__PURE__*/React.createElement("button", {
    type: "button",
    disabled: !!busy || !status || !status.rows.length,
    onClick: clearAll,
    className: `${btn} flex items-center gap-1 bg-white text-rose-600 border-rose-200 hover:bg-rose-50`
  }, /*#__PURE__*/React.createElement(Trash2, {
    className: "w-3.5 h-3.5"
  }), /*#__PURE__*/React.createElement("span", null, "\uC774 \uBD84\uBC18 \uC138\uD2B9 \uD655\uC778 \uC790\uB8CC \uBAA8\uB450 \uC9C0\uC6B0\uAE30")), /*#__PURE__*/React.createElement("button", {
    type: "button",
    disabled: !!busy || !status || !status.rows.length,
    onClick: downloadResult,
    className: `${btn} flex items-center gap-1 bg-white text-slate-700 border-slate-300 hover:bg-slate-100`
  }, /*#__PURE__*/React.createElement(Download, {
    className: "w-3.5 h-3.5"
  }), /*#__PURE__*/React.createElement("span", null, "\uACB0\uACFC \uC5D1\uC140 \uB0B4\uB824\uBC1B\uAE30"))))));
}

/**
 * ============================================================================
 * 서브 컴포넌트 8-2: 세특용으로 넘기기 결과 (드라이브 폴더 경로 안내)
 * ============================================================================
 */
function SeteukResultModal({
  result,
  onClose,
  onCopied
}) {
  const folderRel = (result.folderPath || '').split('/').slice(0, -1).join('\\');
  const localPath = `G:\\내 드라이브\\${folderRel}`;
  const prompt = `${localPath} 폴더로 세특 워크플로우 시작해줘`;
  const copy = async (text, label) => {
    const ok = await copyTextToClipboard(text);
    onCopied(ok ? `${label}을(를) 복사했습니다.` : '복사에 실패했습니다.', ok ? 'success' : 'error');
  };
  return /*#__PURE__*/React.createElement("div", {
    className: "fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
  }, /*#__PURE__*/React.createElement("div", {
    className: "bg-white rounded-2xl max-w-lg w-full p-5 shadow-xl border border-slate-200 space-y-4"
  }, /*#__PURE__*/React.createElement("div", {
    className: "flex items-start justify-between gap-2"
  }, /*#__PURE__*/React.createElement("div", null, /*#__PURE__*/React.createElement("span", {
    className: "text-xs font-bold text-indigo-600"
  }, "\uC138\uD2B9\uC6A9\uC73C\uB85C \uB118\uAE30\uAE30 \uC644\uB8CC"), /*#__PURE__*/React.createElement("h3", {
    className: "font-extrabold text-base text-slate-900"
  }, result.className, " \xB7 ", result.assessmentTitle, " (", result.count, "\uBA85)")), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: onClose,
    className: "p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
  }, /*#__PURE__*/React.createElement(X, {
    className: "w-5 h-5"
  }))), /*#__PURE__*/React.createElement("p", {
    className: "text-xs text-slate-600 leading-relaxed"
  }, "\uD559\uC0DD\uB4E4\uC774 \uB0B8 \uBCF4\uACE0\uC11C \uD30C\uC77C\uACFC \uAC19\uC740 \uB4DC\uB77C\uC774\uBE0C \uD3F4\uB354\uC5D0 ", /*#__PURE__*/React.createElement("strong", null, "\uC138\uD2B9\uC790\uB8CC \uC5D1\uC140"), "(\uD559\uBC88\xB7\uC774\uB984\xB7\uC810\uC218\xB7\uCD9C\uACB0\xB7\uAD50\uC0AC \uAD00\uCC30 \uAE30\uB85D\xB7\uC81C\uCD9C \uD30C\uC77C \uC774\uB984)\uC744 \uB9CC\uB4E4\uC5C8\uC2B5\uB2C8\uB2E4. \uC774 PC\uC758 \uAD6C\uAE00 \uB4DC\uB77C\uC774\uBE0C \uB3D9\uAE30\uD654\uAC00 \uB05D\uB098\uBA74 \uC544\uB798 \uD3F4\uB354\uB97C \uC138\uD2B9 \uC6CC\uD06C\uD50C\uB85C\uC6B0 \uC2A4\uD0AC\uC5D0 \uADF8\uB300\uB85C \uB118\uAE30\uBA74 \uB429\uB2C8\uB2E4."), /*#__PURE__*/React.createElement("div", {
    className: "space-y-2"
  }, /*#__PURE__*/React.createElement("div", {
    className: "p-3 rounded-xl bg-slate-50 border border-slate-200"
  }, /*#__PURE__*/React.createElement("div", {
    className: "text-[11px] font-bold text-slate-500 mb-1"
  }, "PC \uD3F4\uB354 (\uAD6C\uAE00 \uB4DC\uB77C\uC774\uBE0C \uB370\uC2A4\uD06C\uD1B1)"), /*#__PURE__*/React.createElement("div", {
    className: "flex items-center justify-between gap-2"
  }, /*#__PURE__*/React.createElement("code", {
    className: "text-xs font-mono text-slate-800 break-all"
  }, localPath), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => copy(localPath, '폴더 경로'),
    className: "shrink-0 px-2 py-1 rounded-lg bg-white border border-slate-300 text-[11px] font-bold cursor-pointer"
  }, "\uBCF5\uC0AC"))), /*#__PURE__*/React.createElement("div", {
    className: "p-3 rounded-xl bg-indigo-50 border border-indigo-200"
  }, /*#__PURE__*/React.createElement("div", {
    className: "text-[11px] font-bold text-indigo-700 mb-1"
  }, "Claude\uC5D0\uAC8C \uC774\uB807\uAC8C \uB9D0\uD558\uC138\uC694"), /*#__PURE__*/React.createElement("div", {
    className: "flex items-center justify-between gap-2"
  }, /*#__PURE__*/React.createElement("span", {
    className: "text-xs font-bold text-indigo-950 break-all"
  }, prompt), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => copy(prompt, '요청 문장'),
    className: "shrink-0 px-2 py-1 rounded-lg bg-white border border-indigo-300 text-[11px] font-bold cursor-pointer"
  }, "\uBCF5\uC0AC")))), /*#__PURE__*/React.createElement("div", {
    className: "flex flex-wrap justify-end gap-2"
  }, /*#__PURE__*/React.createElement("a", {
    href: result.folderUrl,
    target: "_blank",
    rel: "noreferrer",
    className: "px-3 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold hover:bg-slate-200"
  }, "\uB4DC\uB77C\uC774\uBE0C \uD3F4\uB354 \uC5F4\uAE30"), /*#__PURE__*/React.createElement("a", {
    href: result.fileUrl,
    target: "_blank",
    rel: "noreferrer",
    className: "px-3 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700"
  }, "\uC138\uD2B9\uC790\uB8CC \uC5D1\uC140 \uBCF4\uAE30"))));
}

/**
 * ============================================================================
 * 서브 컴포넌트 9: 교사 비밀번호 변경 · 학기말 백업/초기화 모달
 * (외부 DB(Supabase) 연동은 보안 정책 정비 전까지 숨김)
 * ============================================================================
 */
function SecurityBackupModal({
  onClose,
  serverCfg,
  syncStatus,
  onConnectServer,
  onDisconnectServer,
  onToggleAutoPush,
  onPushNow,
  onCopy,
  onChangeTeacherPassword,
  onExportJsonBackup,
  onResetSemesterData
}) {
  const [srvUrl, setSrvUrl] = useState(serverCfg.url || DEFAULT_SERVER_URL);
  const [srvKey, setSrvKey] = useState(serverCfg.key || '');
  const [srvBusy, setSrvBusy] = useState(false);
  const [srvMsg, setSrvMsg] = useState(null);
  const connected = !!(serverCfg.url && serverCfg.key && serverCfg.verified);
  const handleConnect = async e => {
    e.preventDefault();
    const url = srvUrl.trim();
    const key = srvKey.trim();
    if (!SERVER_URL_RE.test(url)) {
      setSrvMsg({
        type: 'error',
        text: '앱스크립트 배포 주소(https://script.google.com/macros/s/…/exec)를 붙여 넣어 주세요.'
      });
      return;
    }
    if (key.length < 20) {
      setSrvMsg({
        type: 'error',
        text: '교사 열쇠를 정확히 붙여 넣어 주세요. (setup 실행 로그에 나온 값)'
      });
      return;
    }
    setSrvBusy(true);
    setSrvMsg(null);
    try {
      await onConnectServer(url, key);
      setSrvMsg({
        type: 'success',
        text: '연결되었습니다.'
      });
    } catch (err) {
      setSrvMsg({
        type: 'error',
        text: err.message
      });
    } finally {
      setSrvBusy(false);
    }
  };
  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [newPw2, setNewPw2] = useState('');
  const [pwMsg, setPwMsg] = useState(null); // { type: 'error' | 'success', text }
  const [pwBusy, setPwBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const handleChangePassword = async e => {
    e.preventDefault();
    if (pwBusy) return;
    const next = newPw.trim();
    if (next.length < 4) {
      setPwMsg({
        type: 'error',
        text: '새 비밀번호는 4자 이상으로 정해 주세요.'
      });
      return;
    }
    if (next !== newPw2.trim()) {
      setPwMsg({
        type: 'error',
        text: '새 비밀번호 두 칸이 서로 다릅니다.'
      });
      return;
    }
    setPwBusy(true);
    try {
      const err = await onChangeTeacherPassword(currentPw, next);
      if (err) {
        setPwMsg({
          type: 'error',
          text: err
        });
      } else {
        setPwMsg({
          type: 'success',
          text: '비밀번호가 변경되었습니다.'
        });
        setCurrentPw('');
        setNewPw('');
        setNewPw2('');
      }
    } catch (ex) {
      setPwMsg({
        type: 'error',
        text: ex.message || '비밀번호 변경 중 오류가 발생했습니다.'
      });
    } finally {
      setPwBusy(false);
    }
  };
  return /*#__PURE__*/React.createElement("div", {
    className: "fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
  }, /*#__PURE__*/React.createElement("div", {
    className: "bg-white rounded-2xl max-w-2xl w-full shadow-2xl border border-slate-200 overflow-hidden my-auto"
  }, /*#__PURE__*/React.createElement("div", {
    className: "bg-slate-900 text-white p-4 sm:p-5 flex items-center justify-between"
  }, /*#__PURE__*/React.createElement("div", {
    className: "flex items-center gap-2"
  }, /*#__PURE__*/React.createElement(SlidersHorizontal, {
    className: "w-5 h-5 text-indigo-400"
  }), /*#__PURE__*/React.createElement("h3", {
    className: "font-extrabold text-base sm:text-lg"
  }, "\uBCF4\uC548 \xB7 \uBC31\uC5C5 \xB7 \uD559\uC0DD \uC870\uD68C \uC11C\uBC84")), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: onClose,
    className: "p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer"
  }, /*#__PURE__*/React.createElement(X, {
    className: "w-5 h-5"
  }))), /*#__PURE__*/React.createElement("div", {
    className: "p-5 space-y-5 max-h-[72vh] overflow-y-auto"
  }, /*#__PURE__*/React.createElement("div", {
    className: "p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 leading-relaxed"
  }, /*#__PURE__*/React.createElement("span", {
    className: "font-bold text-slate-700"
  }, "\uD604\uC7AC \uC800\uC7A5 \uBC29\uC2DD: "), "\uC11C\uBC84\uB97C \uC5F0\uACB0\uD558\uBA74 \uC218\uC5C5 \uAE30\uB85D \uC804\uCCB4(\uC0AC\uC9C4\xB7\uC74C\uC131 \uD3EC\uD568)\uAC00 \uC120\uC0DD\uB2D8 \uAD6C\uAE00 \uB4DC\uB77C\uC774\uBE0C ", /*#__PURE__*/React.createElement("strong", null, "\uC218\uC5C5\uC571_\uBCF4\uACE0\uC11C\uC81C\uCD9C/_\uAD50\uC0AC\uB370\uC774\uD130"), "\uD3F4\uB354(\uBE44\uACF5\uAC1C)\uC5D0 \uC790\uB3D9 \uC800\uC7A5\uB418\uC5B4 \uB370\uC2A4\uD06C\uD1B1\xB7\uC544\uC774\uD328\uB4DC\uAC00 \uAC19\uC740 \uB370\uC774\uD130\uB97C \uC501\uB2C8\uB2E4. \uB2E4\uB978 \uAE30\uAE30\uB294 \uC7A0\uAE08 \uD654\uBA74\uC758 [\uB2E4\uB978 \uAE30\uAE30 \uB370\uC774\uD130 \uBD88\uB7EC\uC624\uAE30]\uC5D0 \uAD50\uC0AC \uC5F4\uC1E0\uB97C \uB123\uC73C\uBA74 \uB429\uB2C8\uB2E4. \uD559\uC0DD\uC5D0\uAC8C\uB294 \uBCF4\uC5EC \uC904 \uB0B4\uC6A9(\uBA85\uB82C\xB7\uCD9C\uACB0 \uC694\uC57D\xB7\uACF5\uAC1C \uC810\uC218\xB7\uACF5\uC9C0\xB7\uBCF4\uACE0\uC11C \uACFC\uC81C)\uB9CC \uACF5\uAC1C\uB429\uB2C8\uB2E4. \uD559\uAE30 \uC911\uC5D0\uB3C4 \uAC00\uB054 \uBC31\uC5C5 \uD30C\uC77C\uC744 \uB0B4\uB824\uBC1B\uC544 \uB450\uC138\uC694."), /*#__PURE__*/React.createElement("form", {
    onSubmit: handleConnect,
    className: "p-4 rounded-2xl border border-teal-200 bg-teal-50/40 space-y-3"
  }, /*#__PURE__*/React.createElement("div", {
    className: "flex items-center justify-between gap-2"
  }, /*#__PURE__*/React.createElement("h4", {
    className: "font-extrabold text-sm text-slate-900 flex items-center gap-1.5"
  }, /*#__PURE__*/React.createElement(Upload, {
    className: "w-4 h-4 text-teal-600"
  }), /*#__PURE__*/React.createElement("span", null, "\uD559\uC0DD \uC870\uD68C \xB7 \uBCF4\uACE0\uC11C \uC81C\uCD9C \uC11C\uBC84 (\uC571\uC2A4\uD06C\uB9BD\uD2B8)")), /*#__PURE__*/React.createElement("span", {
    className: `text-[11px] font-extrabold px-2 py-0.5 rounded-md ${connected ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'}`
  }, connected ? '연결됨' : '연결 안 됨')), /*#__PURE__*/React.createElement("input", {
    type: "url",
    value: srvUrl,
    onChange: e => {
      setSrvUrl(e.target.value);
      setSrvMsg(null);
    },
    placeholder: "\uBC30\uD3EC \uC8FC\uC18C https://script.google.com/macros/s/\u2026/exec",
    className: "w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono"
  }), /*#__PURE__*/React.createElement("input", {
    type: "password",
    value: srvKey,
    onChange: e => {
      setSrvKey(e.target.value);
      setSrvMsg(null);
    },
    placeholder: "\uAD50\uC0AC \uC5F4\uC1E0 (\uC571\uC2A4\uD06C\uB9BD\uD2B8 setup \uC2E4\uD589 \uB85C\uADF8\uC5D0 \uB098\uC628 \uAC12)",
    autoComplete: "off",
    className: "w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono"
  }), srvMsg && /*#__PURE__*/React.createElement("p", {
    className: `text-xs font-bold ${srvMsg.type === 'error' ? 'text-rose-600' : 'text-emerald-600'}`
  }, srvMsg.text), /*#__PURE__*/React.createElement("div", {
    className: "flex flex-wrap items-center gap-2"
  }, /*#__PURE__*/React.createElement("button", {
    type: "submit",
    disabled: srvBusy,
    className: "px-4 py-2 rounded-xl bg-teal-600 text-white text-xs font-bold hover:bg-teal-700 cursor-pointer disabled:opacity-60"
  }, srvBusy ? '연결 확인 중...' : connected ? '다시 연결' : '연결 시험 및 저장'), connected && /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: onPushNow,
    className: "px-3 py-2 rounded-xl bg-white border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
  }, "\uC9C0\uAE08 \uD559\uC0DD\uC6A9 \uB370\uC774\uD130 \uC62C\uB9AC\uAE30"), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: () => onCopy(serverCfg.url, '학생용 주소'),
    className: "px-3 py-2 rounded-xl bg-white border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
  }, "\uD559\uC0DD\uC5D0\uAC8C \uB098\uB220 \uC904 \uC8FC\uC18C \uBCF5\uC0AC"), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: onDisconnectServer,
    className: "px-3 py-2 rounded-xl text-xs font-bold text-slate-500 hover:text-rose-600 cursor-pointer"
  }, "\uC5F0\uACB0 \uB04A\uAE30"))), connected && /*#__PURE__*/React.createElement("div", {
    className: "space-y-1.5 text-xs text-slate-600"
  }, /*#__PURE__*/React.createElement("label", {
    className: "flex items-center gap-2 font-bold text-slate-700 cursor-pointer"
  }, /*#__PURE__*/React.createElement("input", {
    type: "checkbox",
    checked: serverCfg.autoPush !== false,
    onChange: e => onToggleAutoPush(e.target.checked),
    className: "w-4 h-4 rounded"
  }), /*#__PURE__*/React.createElement("span", null, "\uBC14\uB010 \uB0B4\uC6A9\uC744 \uC790\uB3D9\uC73C\uB85C \uC62C\uB9AC\uAE30 (8\uCD08 \uB4A4)")), /*#__PURE__*/React.createElement("p", null, "\uB9C8\uC9C0\uB9C9\uC73C\uB85C \uC62C\uB9B0 \uC2DC\uAC01: ", /*#__PURE__*/React.createElement("strong", null, serverCfg.lastPushedAt || '없음'), syncStatus.state === 'error' && /*#__PURE__*/React.createElement("span", {
    className: "block text-rose-600 font-bold"
  }, "\uC62C\uB9AC\uAE30 \uC2E4\uD328: ", syncStatus.message), (syncStatus.state === 'pending' || syncStatus.state === 'pushing') && /*#__PURE__*/React.createElement("span", {
    className: "block text-amber-700 font-bold"
  }, "\uACE7 \uC62C\uB77C\uAC11\uB2C8\uB2E4...")))), /*#__PURE__*/React.createElement("form", {
    onSubmit: handleChangePassword,
    className: "p-4 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-3"
  }, /*#__PURE__*/React.createElement("h4", {
    className: "font-extrabold text-sm text-slate-900 flex items-center gap-1.5"
  }, /*#__PURE__*/React.createElement(KeyRound, {
    className: "w-4 h-4 text-indigo-600"
  }), /*#__PURE__*/React.createElement("span", null, "\uAD50\uC0AC \uC7A0\uAE08 \uBE44\uBC00\uBC88\uD638 \uBCC0\uACBD")), /*#__PURE__*/React.createElement("div", {
    className: "grid grid-cols-1 sm:grid-cols-3 gap-2"
  }, /*#__PURE__*/React.createElement("input", {
    type: "password",
    required: true,
    value: currentPw,
    onChange: e => {
      setCurrentPw(e.target.value);
      setPwMsg(null);
    },
    placeholder: "\uD604\uC7AC \uBE44\uBC00\uBC88\uD638",
    autoComplete: "current-password",
    className: "px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm font-bold"
  }), /*#__PURE__*/React.createElement("input", {
    type: "password",
    required: true,
    value: newPw,
    onChange: e => {
      setNewPw(e.target.value);
      setPwMsg(null);
    },
    placeholder: "\uC0C8 \uBE44\uBC00\uBC88\uD638 (4\uC790 \uC774\uC0C1)",
    autoComplete: "new-password",
    className: "px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm font-bold"
  }), /*#__PURE__*/React.createElement("input", {
    type: "password",
    required: true,
    value: newPw2,
    onChange: e => {
      setNewPw2(e.target.value);
      setPwMsg(null);
    },
    placeholder: "\uC0C8 \uBE44\uBC00\uBC88\uD638 \uD655\uC778",
    autoComplete: "new-password",
    className: "px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm font-bold"
  })), /*#__PURE__*/React.createElement("div", {
    className: "flex items-center justify-between gap-2"
  }, /*#__PURE__*/React.createElement("p", {
    className: `text-xs font-bold ${pwMsg?.type === 'error' ? 'text-rose-600' : 'text-emerald-600'}`
  }, pwMsg?.text || ''), /*#__PURE__*/React.createElement("button", {
    type: "submit",
    disabled: pwBusy,
    className: "px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 cursor-pointer disabled:opacity-60 shrink-0"
  }, pwBusy ? '확인 중...' : '비밀번호 변경'))), /*#__PURE__*/React.createElement("div", {
    className: "p-4 rounded-2xl border border-indigo-200 bg-indigo-50/50 space-y-2.5"
  }, /*#__PURE__*/React.createElement("h4", {
    className: "font-extrabold text-sm text-indigo-950"
  }, "1\uB2E8\uACC4: \uD559\uAE30\uB9D0 \uC804\uCCB4 \uBC31\uC5C5 \uB2E4\uC6B4\uB85C\uB4DC (\uAD50\uC721\uCCAD \uAD6C\uAE00 \uB4DC\uB77C\uC774\uBE0C \uBCF4\uAD00\uC6A9)"), /*#__PURE__*/React.createElement("p", {
    className: "text-xs text-slate-600 leading-relaxed"
  }, "\uD559\uAE30 \uB9D0 \uB098\uC774\uC2A4 \uC131\uC801\xB7\uC138\uD2B9 \uB9C8\uAC10\uC774 \uB05D\uB098\uBA74 \uBAA8\uB4E0 \uBD84\uBC18\uC758 \uCD9C\uACB0, \uC218\uD589\uD3C9\uAC00, \uAD00\uCC30 \uBA54\uBAA8\xB7\uC0AC\uC9C4\xB7\uC74C\uC131 \uBC31\uC5C5\uBCF8\uC744 JSON \uD30C\uC77C\uB85C \uB0B4\uB824\uBC1B\uC544 ", /*#__PURE__*/React.createElement("strong", null, "\uAD50\uC721\uCCAD \uAD6C\uAE00 \uB4DC\uB77C\uC774\uBE0C"), "\uC5D0 \uACF5\uC801\uC73C\uB85C \uBCF4\uAD00\uD558\uC138\uC694."), /*#__PURE__*/React.createElement("button", {
    type: "button",
    disabled: exporting,
    onClick: async () => {
      setExporting(true);
      try {
        await onExportJsonBackup();
      } finally {
        setExporting(false);
      }
    },
    className: "flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 text-white text-xs font-extrabold hover:bg-indigo-700 cursor-pointer disabled:opacity-60"
  }, /*#__PURE__*/React.createElement(Download, {
    className: "w-4 h-4"
  }), /*#__PURE__*/React.createElement("span", null, exporting ? '백업 파일 만드는 중...' : '학기말 전체 백업 다운로드 (JSON)'))), /*#__PURE__*/React.createElement("div", {
    className: "p-4 rounded-2xl border border-rose-200 bg-rose-50/50 space-y-2.5"
  }, /*#__PURE__*/React.createElement("h4", {
    className: "font-extrabold text-sm text-rose-900"
  }, "2\uB2E8\uACC4: \uD559\uAE30\uB9D0 \uD559\uC0DD \uB370\uC774\uD130 \uCD08\uAE30\uD654 (\uAC1C\uC778\uC815\uBCF4 \uD30C\uAE30)"), /*#__PURE__*/React.createElement("p", {
    className: "text-xs text-slate-600 leading-relaxed"
  }, "\uBC31\uC5C5 \uD30C\uC77C\uC744 \uAD50\uC721\uCCAD \uB4DC\uB77C\uC774\uBE0C\uC5D0 \uC548\uC804\uD558\uAC8C \uC800\uC7A5\uD55C \uB4A4, \uC774 \uBE0C\uB77C\uC6B0\uC800\uC5D0 \uB0A8\uC740 \uD559\uC0DD \uBA85\uB82C\xB7\uCD9C\uACB0\xB7\uC810\uC218\xB7\uAE30\uB85D(\uC0AC\uC9C4\xB7\uC74C\uC131 \uD3EC\uD568)\uC744 \uC9C0\uC6C1\uB2C8\uB2E4. \uBD84\uBC18 \uD2C0\uACFC \uD3C9\uAC00 \uC601\uC5ED \uC774\uB984\uC740 \uB2E4\uC74C \uD559\uAE30\uC5D0 \uB2E4\uC2DC \uC4F8 \uC218 \uC788\uB3C4\uB85D \uB0A8\uAE41\uB2C8\uB2E4."), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: onResetSemesterData,
    className: "flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-rose-600 text-white text-xs font-extrabold hover:bg-rose-700 cursor-pointer"
  }, /*#__PURE__*/React.createElement(RotateCcw, {
    className: "w-4 h-4"
  }), /*#__PURE__*/React.createElement("span", null, "\uD559\uAE30\uB9D0 \uD559\uC0DD \uB370\uC774\uD130 \uCD08\uAE30\uD654"))))));
}