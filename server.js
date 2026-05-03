'use strict';
// akl-mail — 웹메일 서버 (port 39029)
// Maildir 형식 읽기, akl-api Bearer 인증
// Maildir 위치: /home/kimjin/mail/{username}/

const http  = require('http');
const fs    = require('fs');
const path  = require('path');
const https = require('https');

const PORT      = 39029;
const MAIL_BASE = '/home/kimjin/mail';
const AUTH_URL  = 'http://localhost:39000/api/auth/userinfo';

// ── 유틸 ────────────────────────────────────────────────
function readFile(p) {
  try { return fs.readFileSync(p, 'utf8'); } catch(e) { return null; }
}

function json(res, status, data) {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8'});
  res.end(JSON.stringify(data));
}

function html(res, content) {
  res.writeHead(200, {'Content-Type':'text/html; charset=utf-8'});
  res.end(content);
}

// ── 인증 ────────────────────────────────────────────────
function getUser(req, cb) {
  const auth = req.headers['authorization'] || '';
  if (!auth.startsWith('Bearer ')) return cb(null);
  const token = auth.slice(7);
  const url = new URL(AUTH_URL);
  const opts = { hostname: url.hostname, port: url.port || 80, path: url.pathname, method: 'GET',
    headers: { Authorization: 'Bearer ' + token } };
  const r = http.request(opts, res => {
    let body = '';
    res.on('data', c => body += c);
    res.on('end', () => {
      try {
        const d = JSON.parse(body);
        cb(d.success ? d.data : null);
      } catch(e) { cb(null); }
    });
  });
  r.on('error', () => cb(null));
  r.end();
}

// ── Maildir 파서 ─────────────────────────────────────────
function parseHeaders(raw) {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const headers = {};
  let current = '';
  for (const line of lines) {
    if (line === '') break; // 헤더 끝
    if (line.match(/^\s/) && current) {
      headers[current] += ' ' + line.trim();
    } else {
      const m = line.match(/^([^:]+):\s*(.*)/);
      if (m) { current = m[1].toLowerCase(); headers[current] = m[2]; }
    }
  }
  return headers;
}

function parseBody(raw) {
  const sep = raw.indexOf('\n\n');
  return sep >= 0 ? raw.slice(sep + 2) : raw;
}

function decodeHeader(val) {
  if (!val) return '';
  // =?UTF-8?B?...?= 디코딩
  return val.replace(/=\?([^?]+)\?([BQ])\?([^?]*)\?=/gi, (m, charset, enc, data) => {
    try {
      if (enc.toUpperCase() === 'B') return Buffer.from(data, 'base64').toString('utf8');
      return data.replace(/_/g, ' ').replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h,16)));
    } catch(e) { return m; }
  });
}

function listMails(username) {
  const base = path.join(MAIL_BASE, username);
  const mails = [];
  for (const folder of ['new', 'cur']) {
    const dir = path.join(base, folder);
    if (!fs.existsSync(dir)) continue;
    const files = fs.readdirSync(dir).sort().reverse();
    for (const file of files) {
      const fp = path.join(dir, file);
      const stat = fs.statSync(fp);
      const raw = readFile(fp);
      if (!raw) continue;
      const headers = parseHeaders(raw);
      mails.push({
        id: Buffer.from(fp).toString('base64url'),
        folder,
        from: decodeHeader(headers['from'] || ''),
        subject: decodeHeader(headers['subject'] || '(제목 없음)'),
        date: headers['date'] || '',
        size: stat.size,
        read: folder === 'cur',
      });
    }
  }
  return mails;
}

function getMail(id) {
  try {
    const fp = Buffer.from(id, 'base64url').toString();
    const raw = readFile(fp);
    if (!raw) return null;
    const headers = parseHeaders(raw);
    const body = parseBody(raw);
    // cur로 이동 (읽음 처리)
    if (fp.includes('/new/')) {
      const newPath = fp.replace('/new/', '/cur/');
      try { fs.renameSync(fp, newPath); } catch(e) {}
    }
    return {
      from:    decodeHeader(headers['from'] || ''),
      to:      decodeHeader(headers['to'] || ''),
      subject: decodeHeader(headers['subject'] || '(제목 없음)'),
      date:    headers['date'] || '',
      body:    body,
    };
  } catch(e) { return null; }
}

// ── AKL 사용자 → 메일함 이름 매핑 ────────────────────────
function getMailbox(userData) {
  // userId 또는 email 기반으로 mailbox 결정
  // 예: admin 역할 → admin, 일반 사용자 → email의 로컬 파트
  const email = (userData.email || '').split('@')[0];
  const role  = userData.role || '';
  if (role === 'admin' || email === 'admin') return 'admin';
  return email;
}

// ── HTTP 서버 ────────────────────────────────────────────
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p   = url.pathname;

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  // 정적 HTML
  if (p === '/' || p === '/index.html') {
    const content = readFile(path.join(__dirname, 'app/index.html'));
    if (content) { html(res, content); } else { json(res, 404, {error:'not found'}); }
    return;
  }
  if (p === '/login' || p === '/login.html') {
    const content = readFile(path.join(__dirname, 'app/login.html'));
    if (content) { html(res, content); } else { json(res, 404, {error:'not found'}); }
    return;
  }

  // auth proxy
  if (p === '/api/auth/login' && req.method === 'POST') {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => {
      const r = http.request({ hostname:'127.0.0.1', port:39000, path:'/api/auth/login', method:'POST',
        headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body)} }, upstream => {
        let rb = '';
        upstream.on('data', c => rb += c);
        upstream.on('end', () => {
          res.writeHead(upstream.statusCode, {'Content-Type':'application/json'});
          res.end(rb);
        });
      });
      r.on('error', () => json(res, 500, {success:false,error:'auth error'}));
      r.write(body); r.end();
    });
    return;
  }

  // health
  if (p === '/health') { json(res, 200, {service:'akl-mail',status:'ok',port:PORT}); return; }

  // API — 인증 필요
  if (p === '/api/mail/list' && req.method === 'GET') {
    getUser(req, user => {
      if (!user) { json(res, 401, {success:false,error:'인증 필요'}); return; }
      const mbox = getMailbox(user);
      const mails = listMails(mbox);
      json(res, 200, {success:true, data:mails, mailbox: mbox + '@akl.kr'});
    });
    return;
  }

  if (p.startsWith('/api/mail/view/') && req.method === 'GET') {
    getUser(req, user => {
      if (!user) { json(res, 401, {success:false,error:'인증 필요'}); return; }
      const id = p.slice('/api/mail/view/'.length);
      const mail = getMail(decodeURIComponent(id));
      if (!mail) { json(res, 404, {success:false,error:'메일을 찾을 수 없습니다'}); return; }
      json(res, 200, {success:true, data:mail});
    });
    return;
  }

  if (p === '/api/mail/send' && req.method === 'POST') {
    getUser(req, user => {
      if (!user) { json(res, 401, {success:false,error:'인증 필요'}); return; }
      let body = '';
      req.on('data', c => body += c);
      req.on('end', () => {
        let d;
        try { d = JSON.parse(body); } catch(e) { json(res, 400, {success:false,error:'잘못된 요청'}); return; }
        const { to, subject, text } = d;
        if (!to || !subject) { json(res, 400, {success:false,error:'수신자와 제목 필요'}); return; }
        const mbox = getMailbox(user);
        const fromAddr = mbox + '@akl.kr';
        const nodemailer = require('/home/kimjin/services/estimate/node_modules/nodemailer');
        const transporter = nodemailer.createTransport({
          host: '127.0.0.1', port: 25, secure: false,
          tls: { rejectUnauthorized: false }
        });
        transporter.sendMail({ from: fromAddr, to, subject, text: text || '' })
          .then(() => json(res, 200, {success:true,message:'발송 완료'}))
          .catch(err => json(res, 500, {success:false,error:err.message}));
      });
    });
    return;
  }

  json(res, 404, {error:'not found'});
});

server.listen(PORT, () => console.log('[akl-mail] port=' + PORT));
