# akl-mail — AKL 웹메일 서비스

> akl.kr 도메인 기반 독립 메일서버 + 웹메일 UI

## 개요

| 항목 | 내용 |
|------|------|
| 포트 | 39029 |
| URL | https://mail.akl.kr |
| 서버 | 73 서버 (123.212.111.26) |
| SMTP | Postfix (포트 25) |
| DKIM | OpenDKIM (/etc/opendkim/keys/akl.kr/) |
| Maildir | /home/kimjin/mail/{username}/ |
| 인증 | akl-api Bearer (localhost:39000) |

## 메일서버 구성

### Postfix (SMTP)
- 설정: `/etc/postfix/main.cf`
- 가상 메일박스: `/etc/postfix/vmailbox`
- Maildir 저장 위치: `/home/kimjin/mail/`

```
virtual_mailbox_domains = akl.kr
virtual_mailbox_base = /home/kimjin/mail
virtual_mailbox_maps = hash:/etc/postfix/vmailbox
virtual_uid_maps = static:1002  (kimjin)
virtual_gid_maps = static:1002
```

### OpenDKIM
- 설정: `/etc/opendkim.conf`
- akl.kr 키: `/etc/opendkim/keys/akl.kr/mail.private`
- 서명 테이블: `/etc/opendkim/signing.table`

### DNS 레코드 (가비아에 등록됨)
| 타입 | 호스트 | 값 |
|------|--------|-----|
| MX | @ | mail.akl.kr. (우선순위 10) |
| TXT | @ | v=spf1 ip4:123.212.111.26 mx ~all |
| TXT | mail._domainkey | v=DKIM1; h=sha256; k=rsa; p=... |
| TXT | _dmarc | v=DMARC1; p=none; rua=mailto:postmaster@akl.kr |
| A | mail | 123.212.111.26 |

## 메일 계정

| 주소 | Maildir | 설명 |
|------|---------|------|
| admin@akl.kr | /home/kimjin/mail/admin/ | 관리자 |
| postmaster@akl.kr | /home/kimjin/mail/admin/ | → admin으로 수렴 |
| noreply@akl.kr | /home/kimjin/mail/admin/ | 발송 전용 |

### 계정 추가 방법 (root 필요)
```bash
# 1. vmailbox에 추가
echo "newuser@akl.kr  newuser/" >> /etc/postfix/vmailbox
postmap /etc/postfix/vmailbox

# 2. Maildir 생성
mkdir -p /home/kimjin/mail/newuser/{new,cur,tmp}
chown -R 1002:1002 /home/kimjin/mail/newuser

# 3. Postfix 리로드
systemctl reload postfix
```

### akl-api 사용자 → 메일함 매핑
`server.js`의 `getMailbox()` 함수에서 결정:
- role=admin 또는 email 로컬파트가 admin → `admin` 메일함
- 그 외 → email의 로컬파트 (예: `kim@akl.kr` → `kim` 메일함)

## 웹메일 API

```
GET  /             → 받은편지함 UI
GET  /login        → 로그인 페이지
POST /api/auth/login      → akl-api 로그인 proxy
GET  /api/mail/list       → 메일 목록 (Bearer 인증)
GET  /api/mail/view/:id   → 메일 상세 (읽음 처리 포함)
POST /api/mail/send       → 메일 발송 (Postfix 경유)
GET  /health
```

메일 ID는 파일 경로의 base64url 인코딩 값.

## 서비스 관리

```bash
# PM2 상태
sudo -u kim pm2 status akl-mail

# 재시작
sudo -u kim pm2 restart akl-mail

# 로그
sudo -u kim pm2 logs akl-mail

# Postfix 상태
systemctl status postfix

# 메일 큐 확인
mailq

# 테스트 발송
echo "test" | sendmail -f noreply@akl.kr admin@akl.kr
```

## 파일 구조

```
/home/kimjin/services/akl-mail/
├── server.js          # Node.js 웹메일 서버 (메인)
├── package.json
├── ecosystem.config.js
├── README.md          # 이 파일
└── app/
    ├── index.html     # 받은편지함 UI
    └── login.html     # 로그인 페이지

/home/kimjin/mail/
└── admin/             # admin@akl.kr 메일함
    ├── new/           # 미읽음
    ├── cur/           # 읽음
    └── tmp/

/etc/postfix/
├── main.cf            # Postfix 메인 설정
└── vmailbox           # 가상 메일박스 목록

/etc/opendkim/keys/akl.kr/
├── mail.private       # DKIM 개인키
└── mail.txt           # DKIM 공개키 (DNS 등록용)
```

## 연관 서비스

| 서비스 | 포트 | 역할 |
|--------|------|------|
| akl-api | 39000 | Bearer 인증 |
| akl-estimate-email | 39028 | 견적서 이메일 발송 (Postfix 경유) |
| akl-mail | 39029 | 웹메일 UI |

## 초기 설정 (sudo 필요)

처음 설치 후 아래 실행 필요:
```bash
sudo bash /tmp/mail_virtual.sh   # Postfix 가상 mailbox 설정
sudo bash /tmp/mail_nginx_setup.sh  # nginx + mailbox 통합 설정
```

또는 수동:
```bash
sudo postconf -e "virtual_mailbox_domains = akl.kr"
sudo postconf -e "virtual_mailbox_base = /home/kimjin/mail"
sudo postconf -e "virtual_mailbox_maps = hash:/etc/postfix/vmailbox"
sudo postconf -e "virtual_uid_maps = static:1002"
sudo postconf -e "virtual_gid_maps = static:1002"
sudo postmap /etc/postfix/vmailbox
sudo systemctl reload postfix
```
