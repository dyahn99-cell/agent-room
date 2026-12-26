#!/usr/bin/env node
// Agent Room 자동 테스트 (가짜 AI 사용). 실행: node test/run-tests.js
const { spawn } = require('child_process');
const fs = require('fs'), path = require('path'), os = require('os');
const ROOT = path.resolve(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ar-test-'));
const BIN = path.join(TMP, 'bin'); fs.mkdirSync(BIN);
for (const k of ['claude', 'codex', 'opencode', 'acpagent', 'agy']) fs.symlinkSync(path.join(__dirname, 'mock-agent.js'), path.join(BIN, k));
fs.chmodSync(path.join(__dirname, 'mock-agent.js'), 0o755);
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.default.json')));
for (const k in cfg.agents) cfg.agents[k].command = path.join(BIN, k === 'antigravity' ? 'agy' : k);
cfg.agents.codex.sandbox = 'off'; cfg.port = 8791; cfg.notify = false;
fs.writeFileSync(path.join(TMP, 'config.json'), JSON.stringify(cfg));
const DATA = path.join(TMP, 'data'), LOG = path.join(TMP, 'mock.log');
const W = (n) => { const d = path.join(TMP, 'work', n); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'README.md'), '# 원본\n'); return d; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let TOK, results = [];
const B = 'http://127.0.0.1:8791';
const api = async (p, o = {}) => { const r = await fetch(B + p, { ...o, headers: { 'x-token': TOK, 'content-type': 'application/json' } }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
const room = async (rid) => (await api('/api/rooms/' + rid)).body;
const idle = async (rid) => { for (let i = 0; i < 80; i++) { await sleep(150); const r = await room(rid); if (!r.busy && !r.queue.length) return r; } throw new Error('timeout'); };
const check = (name, ok, info = '') => { results.push([name, ok]); console.log(`${ok ? '✅' : '❌'} ${name}${ok ? '' : '  → ' + info}`); };
const newRoom = async (title, cwd, teamId) => (await api('/api/rooms', { method: 'POST', body: JSON.stringify({ title, cwd, teamId }) })).body.id;

(async () => {
  // 관리자 우편함 테스트용 로컬 원격 저장소 (inbox 브랜치)
  const { execFileSync } = require('child_process');
  const BARE = path.join(TMP, 'remote.git'); execFileSync('git', ['init', '-q', '--bare', BARE]);
  const SEED = path.join(TMP, 'seed'); execFileSync('git', ['init', '-q', '-b', 'inbox', SEED]);
  fs.mkdirSync(path.join(SEED, 'replies')); fs.writeFileSync(path.join(SEED, 'replies', '.keep'), '');
  const G = (cwd, ...a) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a]).toString();
  G(SEED, 'add', '-A'); G(SEED, 'commit', '-qm', 'init'); G(SEED, 'push', '-q', BARE, 'inbox');
  // 가짜 텔레그램 서버
  const TG = { updates: [], sent: [], answers: [], n: 1 };
  const tgPush = (u) => { TG.updates.push({ update_id: TG.n++, ...u }); };
  const tgSrv = require('http').createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    const mm = req.url.match(/^\/bot([^/]+)\/(\w+)/); const j = (o) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (!mm) { res.writeHead(404); return res.end(); }
    if (mm[1] !== '123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ') return j({ ok: false, description: 'Unauthorized' });
    const b = body ? JSON.parse(body) : {};
    if (mm[2] === 'getMe') return j({ ok: true, result: { username: 'my_room_bot' } });
    if (mm[2] === 'sendMessage') { TG.sent.push(b); return j({ ok: true, result: {} }); }
    if (mm[2] === 'answerCallbackQuery') { TG.answers.push(b); return j({ ok: true, result: true }); }
    if (mm[2] === 'getUpdates') { for (let i = 0; i < 6; i++) { const u = TG.updates.filter((x) => x.update_id >= (b.offset || 0)); if (u.length) return j({ ok: true, result: u }); await sleep(50); } return j({ ok: true, result: [] }); }
    j({ ok: true, result: {} });
  }).listen(8792, '127.0.0.1');
  const srv = spawn('node', [path.join(ROOT, 'server.js')], { env: { ...process.env, AGENT_ROOM_NO_APT: '1', AGENT_ROOM_TG_API: 'http://127.0.0.1:8792', AGENT_ROOM_INBOX_REMOTE: BARE, AGENT_ROOM_CONFIG: path.join(TMP, 'config.json'), AGENT_ROOM_DATA: DATA, HOME: path.join(TMP, 'home'), MOCK_LOG: LOG, AGENT_ROOM_TEST_SNAPSHOT_DELAY: '800', CODEX_HOME: path.join(TMP, 'codexhome') }, stdio: ['ignore', 'pipe', 'pipe'] });
  let srvOut = ''; srv.stdout.on('data', (d) => srvOut += d); srv.stderr.on('data', (d) => srvOut += d);
  for (let i = 0; i < 50 && !fs.existsSync(path.join(DATA, 'url.txt')); i++) await sleep(100);
  TOK = fs.readFileSync(path.join(DATA, 'token'), 'utf8').trim();
  try {
    // 1. 스냅샷 중 중지하면 AI가 실행되지 않음
    { const d = W('stop'); const rid = await newRoom('중지', d);
      await api(`/api/rooms/${rid}`, { method: 'PATCH', body: JSON.stringify({ writer: 'claude' }) });
      fs.writeFileSync(LOG, '');
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '@클로드 고쳐줘' }) });
      await sleep(300); await api(`/api/rooms/${rid}/stop`, { method: 'POST' });
      const r = await idle(rid); const m = r.messages.filter((x) => x.role === 'agent').pop();
      check('스냅샷 중 중지 → AI 실행 안 됨', m.status === 'stopped' && !fs.readFileSync(LOG, 'utf8').includes('=====') && !fs.existsSync(path.join(d, 'hello-claude.txt')), JSON.stringify(m.status)); }
    // 2. 폴더를 바꾸면 이전 체크포인트로 되돌리기 거부
    { const d = W('rv1'); const d2 = W('rv2'); const rid = await newRoom('되돌리기', d);
      await api(`/api/rooms/${rid}`, { method: 'PATCH', body: JSON.stringify({ writer: 'claude' }) });
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '@클로드 작업' }) });
      let r = await idle(rid); const m = r.messages.find((x) => x.checkpoint);
      check('작성 작업 후 변경 기록', m && m.changes && m.changes.length > 0, JSON.stringify(m && m.changes));
      await api(`/api/rooms/${rid}`, { method: 'PATCH', body: JSON.stringify({ cwd: d2 }) });
      const bad = await api(`/api/rooms/${rid}/revert`, { method: 'POST', body: JSON.stringify({ checkpoint: m.checkpoint }) });
      check('다른 폴더에서는 되돌리기 거부', bad.status === 409 && fs.readFileSync(path.join(d2, 'README.md'), 'utf8') === '# 원본\n', bad.status);
      await api(`/api/rooms/${rid}`, { method: 'PATCH', body: JSON.stringify({ cwd: d }) });
      const ok = await api(`/api/rooms/${rid}/revert`, { method: 'POST', body: JSON.stringify({ checkpoint: m.checkpoint }) });
      check('원래 폴더에서는 되돌리기 성공', ok.status === 200 && !fs.existsSync(path.join(d, 'hello-claude.txt')) && fs.readFileSync(path.join(d, 'README.md'), 'utf8') === '# 원본\n', ok.status);
      r = await room(rid); const sm = r.messages.filter((x) => x.undoCheckpoint).pop();
      const un = await api(`/api/rooms/${rid}/revert`, { method: 'POST', body: JSON.stringify({ checkpoint: sm.undoCheckpoint }) });
      check('되돌리기 취소', un.status === 200 && fs.existsSync(path.join(d, 'hello-claude.txt')), un.status);
      const fake = await api(`/api/rooms/${rid}/revert`, { method: 'POST', body: JSON.stringify({ checkpoint: 'abcdef1234' }) });
      check('방에 없는 체크포인트 거부', fake.status === 404, fake.status); }
    // 3. 실패한 AI의 @멘션은 다음 AI를 부르지 않음 + 읽음 위치 되돌림
    { const d = W('fail'); const rid = await newRoom('실패', d);
      fs.writeFileSync(LOG, '');
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '@클로드 실패멘션 해봐' }) });
      let r = await idle(rid); const ag = r.messages.filter((x) => x.role === 'agent');
      check('실패하면 오류 처리 + 다음 AI 안 부름', ag.length === 1 && ag[0].status === 'error', JSON.stringify(ag.map((x) => x.agent + ':' + x.status)));
      fs.writeFileSync(LOG, '');
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '@클로드 다시' }) });
      await idle(rid);
      check('실패 후 다음 요청에 이전 메시지 다시 포함', fs.readFileSync(LOG, 'utf8').includes('실패멘션 해봐'), 'prompt missing'); }
    // 4. 삭제한 방이 되살아나지 않음
    { const d = W('del'); const rid = await newRoom('삭제', d);
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '@클로드 안녕' }) });
      await sleep(200); await api(`/api/rooms/${rid}`, { method: 'DELETE' }); await sleep(2500);
      check('삭제한 방 파일 안 살아남', !fs.existsSync(path.join(DATA, 'rooms', rid + '.json')) && !fs.existsSync(path.join(d, 'hello-claude.txt')), 'resurrected'); }
    // 5. 홈 폴더 작성 권한 차단
    { const rid = await newRoom('홈', os.homedir());
      const r = await api(`/api/rooms/${rid}`, { method: 'PATCH', body: JSON.stringify({ writer: 'claude' }) });
      check('홈 폴더에는 작성 권한 거부', r.status === 400, r.status); }
    // 6. 비밀 파일은 스냅샷 제외
    { const d = W('secret'); fs.writeFileSync(path.join(d, '.env'), 'KEY=1'); fs.mkdirSync(path.join(d, '.ssh')); fs.writeFileSync(path.join(d, '.ssh', 'id_ed25519'), 'x');
      const rid = await newRoom('비밀', d);
      await api(`/api/rooms/${rid}`, { method: 'PATCH', body: JSON.stringify({ writer: 'claude' }) });
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '@클로드 작업' }) });
      await idle(rid);
      const gd = fs.readdirSync(path.join(DATA, 'shadow')).find((x) => x.startsWith(rid));
      const ls = require('child_process').execFileSync('git', ['--git-dir', path.join(DATA, 'shadow', gd), 'ls-tree', '-r', '--name-only', 'HEAD']).toString();
      check('.env·.ssh 스냅샷 제외', !/\.env|\.ssh/.test(ls), ls); }
    // 7. HTML 미리보기: 샌드박스 헤더, 상대 경로, 폴더 밖 차단, 토큰 필요
    { const d = W('html'); fs.mkdirSync(path.join(d, 'deck')); fs.writeFileSync(path.join(d, 'deck', 'index.html'), '<h1>슬라이드</h1>'); fs.writeFileSync(path.join(d, 'deck', 'a.css'), 'h1{}');
      const rid = await newRoom('html', d);
      const r1 = await fetch(`${B}/view/${rid}/${TOK}/deck/index.html`);
      check('HTML 미리보기 + 샌드박스', r1.status === 200 && /sandbox/.test(r1.headers.get('content-security-policy') || '') && /text\/html/.test(r1.headers.get('content-type')), r1.status);
      const r2 = await fetch(`${B}/view/${rid}/${TOK}/deck/a.css`);
      check('상대 경로 파일(css)도 열림', r2.status === 200, r2.status);
      const r3 = await fetch(`${B}/view/${rid}/${TOK}/..%2F..%2Fdata%2Ftoken`);
      check('폴더 밖 파일 차단', r3.status === 403 || r3.status === 404, r3.status);
      const r4 = await fetch(`${B}/view/${rid}/wrongtokenwrongtokenwrongtoken12/deck/index.html`);
      check('토큰 틀리면 거부', r4.status === 401, r4.status); }
    // 8. 자동 호출: 본문 언급·인용은 안 부르고, '다음:' 줄만 부름
    { const d = W('call'); const rid = await newRoom('호출', d);
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '@클로드 언급만 해봐' }) });
      let r = await idle(rid); let ag = r.messages.filter((x) => x.role === 'agent').map((x) => x.agent);
      check('본문에서 이름만 말하면 호출 안 함', ag.join() === 'claude', ag.join());
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '@클로드 넘겨 봐' }) });
      r = await idle(rid); ag = r.messages.filter((x) => x.role === 'agent').map((x) => x.agent);
      check("'다음:' 줄은 다음 AI 호출", ag.slice(1).join() === 'claude,opencode', ag.join()); }
    // 9. 토론 모드: 순서·라운드·정리, 자동 호출 없음
    { const d = W('debate'); const rid = await newRoom('토론', d);
      await api(`/api/rooms/${rid}`, { method: 'PATCH', body: JSON.stringify({ agents: { codex: { noSandbox: true } } }) });
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '핑퐁 주제로 토론', debate: { participants: ['claude', 'codex'], rounds: 2, summarizer: 'opencode' } }) });
      const r = await idle(rid); const ag = r.messages.filter((x) => x.role === 'agent');
      const seq = ag.map((x) => x.agent + (x.debate ? (x.debate.final ? ':정리' : ':' + x.debate.round) : '')).join(',');
      check('토론 순서 (클로드→코덱스 ×2, 오픈코드 정리)', seq === 'claude:1,codex:1,claude:2,codex:2,opencode:정리', seq); }
    // 10. 위험 명령 차단이 세 AI에 전달됨
    { const d = W('block'); const rid = await newRoom('차단', d); fs.writeFileSync(LOG, '');
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '@클로드 안녕' }) }); await idle(rid);
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '@오픈코드 안녕' }) }); await idle(rid);
      const log = fs.readFileSync(LOG, 'utf8');
      check('클로드에 git push 차단 전달', log.includes('Bash(git push:*)'), 'missing');
      check('오픈코드에 차단 권한 전달', /perm=\{"bash":\{"\*":"allow","git push":"deny"/.test(log), 'missing');
      const rules = path.join(TMP, 'codexhome', 'rules', 'agent-room.rules');
      check('코덱스 차단 규칙 파일 생성', fs.existsSync(rules) && fs.readFileSync(rules, 'utf8').includes('prefix_rule(pattern=["git","push"], decision="forbidden")'), 'no rules'); }
    // 10b. 작성 권한 없는 checker도 Bash는 못 받음 ("작성 권한 없음" 표시와 실제 실행 권한을 맞춤)
    { const d = W('checker-no-bash'); const rid = await newRoom('확인담당', d); fs.writeFileSync(LOG, '');
      await api(`/api/rooms/${rid}`, { method: 'PATCH', body: JSON.stringify({ agents: { claude: { role: 'checker' } } }) });
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '@클로드 확인해줘' }) }); await idle(rid);
      const log = fs.readFileSync(LOG, 'utf8');
      check('작성 권한 없는 checker는 Bash 허용 목록에 없음', log.includes('"--allowedTools","Read Glob Grep WebSearch WebFetch"'), log.match(/args=\[[^\]]*\]/)?.[0] || 'no args'); }
    // 11. 방 메모가 프롬프트에 들어감
    { const d = W('memo'); const rid = await newRoom('메모', d); fs.writeFileSync(LOG, '');
      await api(`/api/rooms/${rid}`, { method: 'PATCH', body: JSON.stringify({ memo: 'slides 폴더 안에서만 작업' }) });
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '@클로드 시작' }) }); await idle(rid);
      check('방 메모가 AI에게 전달', fs.readFileSync(LOG, 'utf8').includes('[방 메모 — 꼭 지킬 것] slides 폴더 안에서만 작업'), 'missing'); }
    // 12. 방 기억: AI가 정리 → 저장·본문에서 숨김·다음 프롬프트 전달·사용자 수정·이전 버전 복구
    { const d = W('mem'); const rid = await newRoom('기억', d); fs.writeFileSync(LOG, '');
      await api(`/api/rooms/${rid}`, { method: 'PATCH', body: JSON.stringify({ agents: { codex: { noSandbox: true } } }) });
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '@클로드 이거 기억해' }) });
      let r = await idle(rid); const m = r.messages.filter((x) => x.role === 'agent').pop();
      check('AI가 정리한 기억 저장', /슬라이드는 10장/.test(r.memory) && r.memoryBy === 'claude', r.memory);
      check('기억 블록은 메시지에서 숨김 + 정리 표시', !m.text.includes('<기억>') && m.memoryUpdate && m.memoryUpdate.added === 2, JSON.stringify(m.memoryUpdate));
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '@코덱스 확인' }) }); await idle(rid);
      check('기억이 다른 AI에게 전달', /\[방 기억 — 지금까지 합의한 내용\]\n- claude 합의: 슬라이드는 10장/.test(fs.readFileSync(LOG, 'utf8')), 'missing');
      r = (await api(`/api/rooms/${rid}/memory`, { method: 'POST', body: JSON.stringify({ text: '- 슬라이드는 12장' }) })).body;
      check('사용자가 기억 수정', r.memory === '- 슬라이드는 12장' && r.memoryBy === 'user', r.memory);
      const idx = r.memoryHistory[r.memoryHistory.length - 1].i;
      r = (await api(`/api/rooms/${rid}/memory`, { method: 'POST', body: JSON.stringify({ restore: idx }) })).body;
      check('이전 버전으로 복구', /슬라이드는 10장/.test(r.memory), r.memory);
      const ex = await api(`/api/rooms/${rid}/memexport`, { method: 'POST' });
      check('DECISIONS.md 내보내기', ex.status === 200 && /슬라이드는 10장/.test(fs.readFileSync(path.join(d, 'DECISIONS.md'), 'utf8')), ex.status); }
    // 13. 코덱스 샌드박스가 안 되면 기본 거부, 허용하면 실행 + 스냅샷
    { const d = W('nosb'); const rid = await newRoom('샌드박스', d); fs.writeFileSync(LOG, '');
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '@코덱스 안녕' }) });
      let r = await idle(rid); let m = r.messages.filter((x) => x.role === 'agent').pop();
      check('샌드박스 없으면 코덱스 실행 거부', m.status === 'error' && m.needsNoSandbox && !fs.readFileSync(LOG, 'utf8').includes('===== codex'), m.status);
      await api(`/api/rooms/${rid}`, { method: 'PATCH', body: JSON.stringify({ agents: { codex: { noSandbox: true } } }) });
      await api(`/api/rooms/${rid}/retry`, { method: 'POST', body: JSON.stringify({ msgId: m.id }) });
      r = await idle(rid); m = r.messages.filter((x) => x.role === 'agent').pop();
      check('허용하면 실행 + 스냅샷 보호', m.status === 'done' && !!m.checkpoint && /danger-full-access/.test(fs.readFileSync(LOG, 'utf8')), m.status + ' cp=' + !!m.checkpoint); }
    // 14. 확정한 기억 줄은 AI가 정리하면서 빼도 다시 들어감
    { const d = W('appr'); const rid = await newRoom('확정', d);
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '@클로드 이거 기억해' }) }); let r = await idle(rid);
      const line = r.memory.split('\n')[0];
      r = (await api(`/api/rooms/${rid}/memline`, { method: 'POST', body: JSON.stringify({ line, action: 'approve' }) })).body;
      check('기억 줄 확정', r.memoryMeta[line] && r.memoryMeta[line].approved, JSON.stringify(r.memoryMeta));
      fs.writeFileSync(LOG, '');
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '@클로드 정리다시' }) }); r = await idle(rid);
      check('AI가 빼도 확정 줄은 유지', r.memory.includes(line) && r.memory.includes('새로 정한 것') && !r.memory.includes('색은 주황'), r.memory);
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '@클로드 확인' }) }); await idle(rid);
      check('확정 줄은 [확정] 표시로 전달', fs.readFileSync(LOG, 'utf8').includes('[확정] ' + line), 'missing');
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '@클로드 덧붙여' }) }); r = await idle(rid);
      const ls = r.memory.split('\n');
      check('확정 줄에 덧붙이면 원래 줄 + 새 줄로 분리', ls.filter((x) => x.startsWith(line.replace(/[.。]\s*$/, ''))).length === 1 && ls.includes(line) && ls.includes('- 그리고 덧붙임'), r.memory); }
    // 15. 아이디어 보관함
    { const d = W('idea'); const rid = await newRoom('아이디어', d);
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '@클로드 아이디어줘' }) }); let r = await idle(rid);
      check('AI의 "아이디어:" 줄 수집', (r.ideas || []).some((i) => i.text === '다음엔 사례 영상도 넣자' && i.by === 'claude'), JSON.stringify(r.ideas));
      r = (await api(`/api/rooms/${rid}/ideas`, { method: 'POST', body: JSON.stringify({ text: '표지에 현장 사진' }) })).body;
      const it = r.ideas.find((i) => i.text === '표지에 현장 사진');
      r = (await api(`/api/rooms/${rid}/ideas`, { method: 'POST', body: JSON.stringify({ promote: it.id }) })).body;
      check('아이디어 → 확정 기억', r.memory.includes('- 표지에 현장 사진') && r.memoryMeta['- 표지에 현장 사진'].approved && !r.ideas.some((i) => i.id === it.id), r.memory); }
    // 16. 관리자 우편함: 보내기 → 원격에 파일 → 답장 push → 방에 관리자 메시지
    { const d = W('mgr'); const rid = await newRoom('관리자', d);
      await api(`/api/rooms/${rid}/memory`, { method: 'POST', body: JSON.stringify({ text: '- 5번부터 만들기' }) });
      const sres = await api(`/api/rooms/${rid}/manager`, { method: 'POST', body: JSON.stringify({ note: '2단계 부탁해' }) });
      const id = sres.body.id;
      G(SEED, 'pull', '-q', BARE, 'inbox');
      const doc = fs.existsSync(path.join(SEED, 'inbox', id + '.md')) ? fs.readFileSync(path.join(SEED, 'inbox', id + '.md'), 'utf8') : '';
      check('관리자에게 보내기 (우편함에 파일 생성)', sres.status === 200 && /2단계 부탁해/.test(doc) && /\[확정\] - 5번부터 만들기/.test(doc), sres.status + ' ' + JSON.stringify(sres.body));
      fs.writeFileSync(path.join(SEED, 'replies', id + '.md'), '# 반영했어요\n- v0.9.0에 5번 넣음');
      G(SEED, 'add', '-A'); G(SEED, 'commit', '-qm', 'reply'); G(SEED, 'push', '-q', BARE, 'HEAD:inbox');
      await api(`/api/rooms/${rid}/managercheck`, { method: 'POST' });
      const r = await room(rid); const mm = r.messages.find((x) => x.role === 'manager');
      check('관리자 답장이 방에 표시 (AI에게도 전달)', mm && /v0\.9\.0에 5번 넣음/.test(mm.text) && mm.forAgents && r.managerSent[0].replied, JSON.stringify(r.managerSent));
      fs.writeFileSync(LOG, '');
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '@클로드 관리자가 뭐래?' }) }); await idle(rid);
      check('AI가 관리자 답장을 봄', /\[관리자\] # 반영했어요/.test(fs.readFileSync(LOG, 'utf8')), 'missing'); }
    // 17. 이어가기
    { const d = W('cont'); const rid = await newRoom('원래 방', d);
      await api(`/api/rooms/${rid}/memory`, { method: 'POST', body: JSON.stringify({ text: '- 12장\n- 주황' }) });
      await api(`/api/rooms/${rid}/ideas`, { method: 'POST', body: JSON.stringify({ text: '영상 넣기' }) });
      const nr = (await api(`/api/rooms/${rid}/continue`, { method: 'POST', body: JSON.stringify({ title: '이어진 방' }) })).body;
      const full = await room(nr.id);
      check('기억·아이디어 가지고 이어가기', full.title === '이어진 방' && full.memory.includes('- 12장') && full.memoryMeta['- 12장'].approved && full.ideas.length === 1 && full.messages[0].forAgents, JSON.stringify({ m: full.memory, i: full.ideas.length })); }
    // 18. 갤러리·성적표·브리핑
    { const d = W('gal'); const rid = await newRoom('갤러리', d);
      await api(`/api/rooms/${rid}`, { method: 'PATCH', body: JSON.stringify({ writer: 'claude' }) });
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '@클로드 페이지 만들어' }) }); await idle(rid);
      const g = (await api('/api/gallery')).body;
      check('갤러리에 HTML 결과물', g.some((x) => x.roomId === rid && x.path === 'slides/index.html' && x.kind === 'html'), JSON.stringify(g.slice(0, 3)));
      const st = (await api('/api/stats?days=7')).body;
      check('성적표 집계', st.agents.claude.turns > 5 && st.agents.claude.error >= 1 && st.agents.claude.approved >= 0, JSON.stringify(st.agents.claude));
      const b = (await api('/api/briefings', { method: 'POST', body: JSON.stringify({ kind: 'daily' }) })).body;
      check('브리핑 생성', /AI가 \d+번 답했어요/.test(b.text) && /클로드: 답/.test(b.text), b.text); }
    // 19. 전문가(페르소나): 만든 전문가가 이름으로 불리고, 엔진·지시문·모델이 그대로 적용
    { const st = (await api('/api/state')).body;
      check('기본 패널·전문가 준비', st.teams.some((t) => t.id === 'panel4') && ['marcus', 'hunter', 'sage', 'ledger', 'claude', 'codex', 'opencode'].every((id) => st.agents.some((a) => a.id === id)), JSON.stringify(st.agents.map((a) => a.id)));
      const pr = (await api('/api/personas', { method: 'POST', body: JSON.stringify({ name: '뮤즈', emoji: '🎨', color: '#DB2777', engine: 'opencode', model: 'meta/muse-spark', description: '아이디어 발산', systemPrompt: '너는 뮤즈, 엉뚱한 아이디어 담당이야.' }) })).body;
      const d = W('persona'); const rid = await newRoom('전문가', d);
      await api(`/api/rooms/${rid}`, { method: 'PATCH', body: JSON.stringify({ members: ['claude', pr.id] }) });
      fs.writeFileSync(LOG, '');
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '@뮤즈 아이디어 하나' }) });
      const r = await idle(rid); const m = r.messages.filter((x) => x.role === 'agent').pop();
      const log = fs.readFileSync(LOG, 'utf8');
      check('이름으로 부르면 그 전문가가 답함 (엔진=오픈코드)', m.agent === pr.id && log.includes('===== opencode') && log.includes('meta/muse-spark'), m.agent);
      check('전문가 지시문이 전달', log.includes('너는 뮤즈, 엉뚱한 아이디어 담당이야.') && log.includes('"뮤즈"'), 'missing');
      check('방 멤버 표시', JSON.stringify(r.members) === JSON.stringify(['claude', pr.id]), JSON.stringify(r.members));
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '@코덱스 안녕' }) });
      const r2 = await idle(rid);
      check('방에 없는 멤버는 안 부름', !r2.messages.some((x) => x.role === 'agent' && x.agent === 'codex') && r2.messages.some((x) => x.role === 'system' && /방에 없거나/.test(x.text)), 'called'); }
    // 20. 같은 엔진 전문가 둘은 대화 기록을 따로 가짐
    { const d = W('twins'); const rid = await newRoom('같은엔진', d, 'panel4');
      const r0 = await room(rid);
      check('패널로 방 만들기', JSON.stringify(r0.members) === JSON.stringify(['marcus', 'hunter', 'sage', 'ledger']) && r0.teamName === '4인 전문가 패널', JSON.stringify(r0.members));
      await api(`/api/rooms/${rid}`, { method: 'PATCH', body: JSON.stringify({ agents: { sage: { noSandbox: true } } }) });
      fs.writeFileSync(LOG, '');
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '@마커스 시작' }) }); await idle(rid);
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '@레저 숫자' }) }); await idle(rid);
      const log = fs.readFileSync(LOG, 'utf8').split('===== ').filter(Boolean);
      const lg = log.find((x) => x.includes('너는 레저'));
      check('같은 엔진이어도 새 세션 + 패널 규칙 전달', lg && /resumed=false/.test(lg) && lg.includes('[이 패널의 공통 규칙]'), lg ? lg.slice(0, 120) : 'no ledger run'); }
    // 21. 작업 기록장
    { const a = (await api('/api/activity?limit=500')).body;
      check('작업 기록장에 실행·승인·되돌리기 기록', a.some((x) => x.type === 'turn') && a.some((x) => x.type === 'revert') && a.some((x) => x.type === 'files') && a.some((x) => x.type === 'members'), [...new Set(a.map((x) => x.type))].join(',')); }
    // 22. 자료 폴더: 전문가별 참고 자료
    { const d = W('know'); const rid = await newRoom('자료', d, 'panel4');
      const up = (pid, name, body) => fetch(B + `/api/knowledge/${pid}?name=` + encodeURIComponent(name), { method: 'POST', headers: { 'x-token': TOK }, body }).then((r) => r.json());
      await up('ledger', '단가표.txt', 'AMS20 단가 120원\n');
      const docx = path.join(TMP, 'spec.docx');
      let office = true;
      try { execFileSync('python3', ['-c', `import zipfile,sys\nz=zipfile.ZipFile(sys.argv[1],'w')\nz.writestr('word/document.xml','<w:document><w:body><w:p><w:r><w:t>정격 압력 0.7MPa</w:t></w:r></w:p><w:p><w:r><w:t>IO-Link 지원</w:t></w:r></w:p></w:body></w:document>')\nz.close()`, docx]); } catch { office = false; }
      if (office) await up('ledger', '사양서.docx', fs.readFileSync(docx));
      await up('ledger', '../../../evil name?.txt', 'x');
      let k; for (let i = 0; i < 30; i++) { await sleep(150); k = (await api('/api/knowledge/ledger')).body; if (!k.files.some((f) => f.text === 'pending' || f.text === 'none')) break; }
      check('자료 올리기 + 위험한 파일 이름 정리', k.files.some((f) => f.name === '단가표.txt') && k.files.every((f) => !/[\/?]/.test(f.name) && !f.name.startsWith('.')) && !fs.existsSync(path.join(TMP, 'evil name?.txt')) && k.files.length === (office ? 3 : 2), JSON.stringify(k.files));
      if (office && k.tools.zip) {
        const t = (await api('/api/knowledge/ledger/text?name=' + encodeURIComponent('사양서.docx'))).body;
        check('워드 파일에서 글자 추출', /정격 압력 0\.7MPa\nIO-Link 지원/.test(t.text) && k.files.find((f) => f.name === '사양서.docx').text === 'ok', JSON.stringify(t));
      }
      const st0 = (await api('/api/state')).body;
      check('전문가 카드에 자료 개수', st0.agents.find((a) => a.id === 'ledger').know === (office ? 3 : 2) && st0.agents.find((a) => a.id === 'marcus').know === 0, 'count');
      fs.writeFileSync(LOG, '');
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '@레저 자료봐' }) }); const r = await idle(rid);
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '@마커스 자료봐' }) }); const r2 = await idle(rid);
      const log = fs.readFileSync(LOG, 'utf8').split('===== ').filter(Boolean);
      const lg = log.find((x) => x.includes('너는 레저')) || '', mk = log.find((x) => x.includes('너는 마커스')) || '';
      const kd = path.join(DATA, 'knowledge', 'ledger');
      check('자료 폴더가 그 전문가에게만 전달', lg.includes('[자료 폴더') && lg.includes('단가표.txt') && lg.includes('"--add-dir","' + kd + '"') && !mk.includes('[자료 폴더') && !mk.includes('--add-dir'), lg.slice(0, 200));
      if (office && k.tools.zip) check('추출본 안내가 프롬프트에', lg.includes('"사양서.docx.txt"에서 읽어'), 'no hint');
      const m = r.messages.filter((x) => x.role === 'agent' && x.agent === 'ledger').pop();
      const m2 = r2.messages.filter((x) => x.role === 'agent' && x.agent === 'marcus').pop();
      check('출처 표시: 있는 파일만 확인됨', m.cites && m.cites.find((c) => c.name === '단가표.txt').ok && m.cites.find((c) => c.name === '없는파일.pdf').ok === false && !m2.cites, JSON.stringify(m.cites));
      fs.writeFileSync(LOG, '');
      await api('/api/personas', { method: 'POST', body: JSON.stringify({ id: 'hunter', name: '헌터', engine: 'opencode', systemPrompt: '너는 헌터' }) });
      await up('hunter', '고객.md', '# 고객');
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '@헌터 봐줘' }) }); await idle(rid);
      const hl = fs.readFileSync(LOG, 'utf8');
      check('오픈코드에는 자료 폴더 읽기 허용이 전달', hl.includes('external_directory') && hl.includes(path.join(DATA, 'knowledge', 'hunter')), hl.slice(0, 300));
      await fetch(B + '/api/knowledge/ledger?name=' + encodeURIComponent('단가표.txt'), { method: 'DELETE', headers: { 'x-token': TOK } });
      const k2 = (await api('/api/knowledge/ledger')).body;
      check('자료 빼기', !k2.files.some((f) => f.name === '단가표.txt'), JSON.stringify(k2.files)); }
    // 23. 블라인드 라운드
    { const d = W('blind'); const rid = await newRoom('블라인드', d, 'panel4');
      await api(`/api/rooms/${rid}`, { method: 'PATCH', body: JSON.stringify({ writer: 'marcus' }) });
      fs.writeFileSync(LOG, '');
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '어느 쪽이 나아?', debate: { blind: true, participants: ['marcus', 'ledger'], summarizer: 'marcus' } }) });
      const r = await idle(rid);
      const log = fs.readFileSync(LOG, 'utf8').split('===== ').filter((x) => x.trim());
      const ag = r.messages.filter((x) => x.role === 'agent');
      check('블라인드: 참가자 둘 + 정리 순서', ag.map((x) => x.agent).join(',') === 'marcus,ledger,marcus' && ag[2].blind.final && ag[0].blind.bid === ag[1].blind.bid, ag.map((x) => x.agent).join(','));
      check('블라인드: 뒷사람이 앞사람 답을 못 봄', log[1] && log[1].includes('블라인드 라운드야') && !log[1].includes('[마커스]'), (log[1] || '').slice(0, 200));
      check('블라인드: 모두 읽기 전용', /writer=false/.test(log[0]) && /writer=false/.test(log[1]) && !fs.existsSync(path.join(d, 'hello-claude.txt')), 'writer ran');
      check('블라인드: 정리 담당은 모든 답을 봄', log[2] && log[2].includes('[레저]') && log[2].includes('비교해서'), (log[2] || '').slice(-700));
      fs.writeFileSync(LOG, '');
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '@레저 이어서' }) }); await idle(rid);
      const lg = fs.readFileSync(LOG, 'utf8');
      check('블라인드가 끝나면 가려졌던 답을 나중에 보여줌', lg.includes('[마커스] 클로드입니다'), lg.slice(0, 300)); }
    // 23b. 흐름 화면: 카드 답, 골라 섞기, 만들어 줘
    { const d = W('flow'); const rid = await newRoom('흐름', d);
      fs.writeFileSync(LOG, '');
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '뭘 먼저 말할까?', debate: { blind: true, card: true, participants: ['claude', 'codex', 'opencode'], summarizer: null } }) });
      let r = await idle(rid);
      const q = r.messages.find((x) => x.role === 'user'); const cards = r.messages.filter((x) => x.role === 'agent');
      check('흐름: 질문 하나에 카드 답 여러 개', q.card && cards.length >= 2 && cards.every((x) => x.card && x.blind.bid === q.blind.bid) && cards[0].text.startsWith('고객 고민부터'), JSON.stringify(cards.map((x) => [x.agent, x.card, x.text.slice(0, 20)])));
      check('흐름: 카드 형식 요청이 전달됨', fs.readFileSync(LOG, 'utf8').includes('카드 형식으로 답해'), 'no note');
      const one = await api(`/api/rooms/${rid}/mix`, { method: 'POST', body: JSON.stringify({ bid: q.blind.bid, picks: [cards[0].id] }) });
      check('흐름: 하나만으로는 섞지 않음', one.status === 400, one.status);
      fs.writeFileSync(LOG, '');
      await api(`/api/rooms/${rid}/mix`, { method: 'POST', body: JSON.stringify({ bid: q.blind.bid, picks: [cards[0].id, cards[1].id] }) });
      r = await idle(rid); const mixed = r.messages.filter((x) => x.role === 'agent').pop(); const mlog = fs.readFileSync(LOG, 'utf8');
      check('흐름: 고른 것만 섞음 (읽기 전용)', mixed.mix && mixed.mix.bid === q.blind.bid && mixed.text.startsWith('배관 그림') && /writer=false/.test(mlog) && mlog.includes('[클로드의 의견]') && (mlog.match(/의 의견\]\n/g) || []).length === 2, JSON.stringify([mixed.mix, mixed.text, cards.map((x) => x.agent), mlog.slice(0, 200)]));
      check('흐름: 만들기 전에는 파일이 없음', !fs.existsSync(path.join(d, 'slides')) && !r.writer, r.writer);
      const mk = await api(`/api/rooms/${rid}/make`, { method: 'POST', body: JSON.stringify({ picks: [mixed.id] }) });
      r = await idle(rid);
      check('흐름: 만들어 줘 → 한 명이 만들고 검토까지', mk.status === 200 && r.job.stage === 'done' && r.writer === r.job.lead && fs.existsSync(path.join(d, 'slides', 'index.html')), JSON.stringify([mk.status, r.job, r.writer]));
      const bad = await api(`/api/rooms/${rid}/make`, { method: 'POST', body: JSON.stringify({ picks: ['nope'] }) });
      check('흐름: 고른 게 없으면 만들지 않음', bad.status === 400, bad.status); }
    // 24. ACP 엔진 전문가
    { const d = W('acp'); const rid = await newRoom('ACP', d);
      const bad = await api('/api/personas', { method: 'POST', body: JSON.stringify({ name: '빈명령', engine: 'acp' }) });
      const pr = (await api('/api/personas', { method: 'POST', body: JSON.stringify({ name: '제미나이', engine: 'acp', acpCommand: path.join(BIN, 'acpagent') + ' --experimental-acp', systemPrompt: '너는 제미나이야.' }) })).body;
      await api(`/api/rooms/${rid}`, { method: 'PATCH', body: JSON.stringify({ members: ['claude', pr.id] }) });
      fs.writeFileSync(LOG, '');
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '@제미나이 안녕' }) });
      const r = await idle(rid); const m = r.messages.filter((x) => x.role === 'agent').pop();
      const lg = fs.readFileSync(LOG, 'utf8');
      check('ACP: 명령 없으면 저장 거절', bad.status === 400, bad.status);
      check('ACP 에이전트가 답함', m.agent === pr.id && m.status === 'done' && m.text === 'ACP 에이전트입니다. 쓰기는 거절당했어요.' && lg.includes('--experimental-acp') && lg.includes('너는 제미나이야.'), JSON.stringify([m.status, m.text]));
      check('ACP: 읽기 전용이면 쓰기 요청 거절', m.steps.some((x) => /^거절: Write notes/.test(x.title)) && m.steps.some((x) => /Read README/.test(x.title)) && !fs.existsSync(path.join(d, 'notes.txt')), JSON.stringify(m.steps.map((x) => x.title)));
      await api(`/api/rooms/${rid}`, { method: 'PATCH', body: JSON.stringify({ writer: pr.id }) });
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '@제미나이 써줘' }) });
      const r2 = await idle(rid); const m2 = r2.messages.filter((x) => x.role === 'agent').pop();
      check('ACP: 작성 권한이 있으면 허용 + 변경 기록', m2.text.includes('파일을 썼어요') && fs.existsSync(path.join(d, 'notes.txt')) && (m2.changes || []).some((f) => f.path === 'notes.txt'), JSON.stringify([m2.text, m2.changes]));
      await api('/api/personas', { method: 'POST', body: JSON.stringify({ id: pr.id, name: '제미나이', engine: 'acp', acpCommand: 'no-such-agent-xyz --acp' }) });
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '@제미나이 다시' }) });
      const r3 = await idle(rid); const m3 = r3.messages.filter((x) => x.role === 'agent').pop();
      check('ACP: 없는 명령이면 바로 안내', m3.status === 'error' && /실행 명령을 찾을 수 없어요/.test(m3.errorHint || ''), m3.errorHint); }
    // 25. 텔레그램
    { const d = W('tg'); const rid = await newRoom('폰방', d); const d2 = W('tg2'); const rid2 = await newRoom('다른방', d2);
      const wait = async (fn) => { for (let i = 0; i < 60; i++) { if (fn()) return true; await sleep(100); } return false; };
      const badTok = await api('/api/telegram', { method: 'POST', body: JSON.stringify({ token: '999999:ZZZZZZZZZZZZZZZZZZZZZZZZZZ' }) });
      const c = (await api('/api/telegram', { method: 'POST', body: JSON.stringify({ token: '123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ' }) })).body;
      check('텔레그램: 틀린 토큰 거절, 맞는 토큰은 연결 코드 발급', badTok.status === 400 && c.connected && c.bot === 'my_room_bot' && /^\d{6}$/.test(c.code) && !c.paired, JSON.stringify([badTok.status, c]));
      check('텔레그램: 토큰은 화면에 다시 내보내지 않음', !JSON.stringify(c).includes('ABCDEFG') && !JSON.stringify((await api('/api/state')).body).includes('ABCDEFG'), 'leak');
      await api('/api/telegram', { method: 'POST', body: JSON.stringify({ roomId: rid }) });
      tgPush({ message: { chat: { id: 666, type: 'private' }, text: '@클로드 남의 폰이야' } });
      tgPush({ message: { chat: { id: 777, type: 'private' }, text: c.code } });
      await wait(() => TG.sent.some((x) => x.chat_id === 777 && /연결됐어요/.test(x.text)));
      const st = (await api('/api/telegram')).body;
      check('텔레그램: 코드를 보낸 폰만 주인이 됨', st.paired && TG.sent.some((x) => x.chat_id === 666 && /연결 코드/.test(x.text)) && !(await room(rid)).messages.some((x) => /남의 폰/.test(x.text)), JSON.stringify(st));
      tgPush({ message: { chat: { id: 666, type: 'private' }, text: '@클로드 몰래 시키기' } });
      tgPush({ message: { chat: { id: 777, type: 'private' }, text: '@클로드 폰에서 안녕' } });
      await wait(() => TG.sent.some((x) => /클로드\n클로드입니다/.test(x.text)));
      const r = await idle(rid);
      check('텔레그램: 폰에서 보낸 글이 방에 들어가고 답이 폰으로 옴', r.messages.some((x) => x.role === 'user' && x.via === 'telegram' && x.text === '@클로드 폰에서 안녕') && TG.sent.some((x) => x.chat_id === 777 && /클로드입니다/.test(x.text)), JSON.stringify(TG.sent.slice(-2)));
      check('텔레그램: 주인이 아닌 사람 글은 무시', !r.messages.some((x) => /몰래/.test(x.text)), 'intruder');
      await api(`/api/rooms/${rid}`, { method: 'PATCH', body: JSON.stringify({ writer: 'claude' }) });
      tgPush({ message: { chat: { id: 777, type: 'private' }, text: '@클로드 고쳐줘' } });
      await wait(() => TG.sent.some((x) => x.reply_markup && /바뀐 파일/.test(x.text)));
      const withKb = TG.sent.filter((x) => x.reply_markup).pop();
      const kb = withKb ? withKb.reply_markup.inline_keyboard[0] : [];
      await idle(rid);
      tgPush({ callback_query: { id: 'q1', data: kb[2] && kb[2].callback_data, message: { chat: { id: 777 } } } });
      await wait(() => TG.answers.some((x) => x.callback_query_id === 'q1'));
      check('텔레그램: 되돌리기 버튼이 실제로 파일을 되돌림', kb.length === 3 && !fs.existsSync(path.join(d, 'hello-claude.txt')) && /되돌렸어요/.test((TG.answers.find((x) => x.callback_query_id === 'q1') || {}).text || ''), JSON.stringify([kb.length, TG.answers]));
      tgPush({ callback_query: { id: 'q2', data: kb[1] && kb[1].callback_data, message: { chat: { id: 777 } } } });
      await wait(() => TG.answers.some((x) => x.callback_query_id === 'q2'));
      tgPush({ message: { chat: { id: 777, type: 'private' }, text: '색을 파랑으로' } });
      await wait(() => false === true || TG.sent.filter((x) => /클로드입니다/.test(x.text)).length >= 3);
      const r4 = await idle(rid);
      check('텔레그램: 반려 이유가 다음 지시가 됨', r4.messages.some((x) => x.role === 'user' && /반려: 색을 파랑으로/.test(x.text)) && r4.messages.some((x) => x.review === 'rejected'), 'no reject');
      tgPush({ message: { chat: { id: 777, type: 'private' }, text: '/방' } });
      await wait(() => TG.sent.some((x) => /어느 방/.test(x.text)));
      const list = TG.sent.filter((x) => /어느 방/.test(x.text)).pop();
      const other = list && list.reply_markup.inline_keyboard.map((x) => x[0]).find((x) => /다른방/.test(x.text));
      tgPush({ callback_query: { id: 'q3', data: other && other.callback_data, message: { chat: { id: 777 } } } });
      await wait(() => TG.answers.some((x) => x.callback_query_id === 'q3'));
      tgPush({ message: { chat: { id: 777, type: 'private' }, text: '여기는 다른방' } });
      await wait(() => false); const rr = await idle(rid2);
      check('텔레그램: /방으로 방 바꾸기', rr.messages.some((x) => x.role === 'user' && x.text === '여기는 다른방'), JSON.stringify(rr.messages.map((x) => x.text).slice(-2)));
      const off = (await api('/api/telegram', { method: 'POST', body: JSON.stringify({ disconnect: true }) })).body;
      check('텔레그램: 연결 끊기', !off.connected && !off.paired, JSON.stringify(off)); }
    // 28. 안티그래비티(agy) 엔진
    { const d = W('agy'); const rid = await newRoom('안티', d);
      const st = (await api('/api/state')).body; const ag = st.agents.find((a) => a.id === 'antigravity');
      const r0 = await room(rid);
      check('안티그래비티: 기본 전문가로 있지만 새 방 기본 멤버는 아님', ag && ag.engine === 'antigravity' && ag.available && !r0.members.includes('antigravity') && JSON.stringify(r0.members) === JSON.stringify(['claude', 'codex', 'opencode']), JSON.stringify([ag, r0.members]));
      await api(`/api/rooms/${rid}`, { method: 'PATCH', body: JSON.stringify({ members: ['claude', 'antigravity'] }) });
      fs.writeFileSync(LOG, '');
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '@안티그래비티 안녕' }) });
      const r = await idle(rid); const m = r.messages.filter((x) => x.role === 'agent').pop();
      const lg = fs.readFileSync(LOG, 'utf8');
      check('안티그래비티가 답함 (읽기 전용 · 구독 키 비움)', m.agent === 'antigravity' && m.status === 'done' && /안티그래비티입니다/.test(m.text) && /writer=false/.test(lg) && lg.includes('"--sandbox"') && !lg.includes('accept-edits') && lg.includes('gkey=""'), JSON.stringify([m.status, m.text, lg.slice(0, 300)]));
      { fs.writeFileSync(LOG, '');
        await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '@안티그래비티 또 안녕' }) }); await idle(rid);
        const lg2 = fs.readFileSync(LOG, 'utf8'); const us = (await api('/api/usage')).body;
        check('안티그래비티: 실제 이벤트 형식(step_update)·사용 토큰 집계·대화 이어가기', ((us.antigravity || {}).tokensToday || 0) >= 1060 && lg2.includes('"--conversation","agy-conv-1"'), JSON.stringify([us.antigravity, lg2.slice(0, 300)])); }
      const mods = (await api('/api/models')).body;
      { const lg3 = fs.readFileSync(LOG, 'utf8'); check('안티그래비티에도 위험 명령 거절 규칙 전달 (git push)', lg3.includes('--settings') && lg3.includes('command(git push)'), lg3.slice(0, 300)); }
      { const om = ((mods.opencode || {}).models || []).map((x) => x.id);
        check('오픈코드 모델: 날짜·특수문자 붙은 이름도 목록에 (딥시크 @1217)', om.includes('deepseek/deepseek-v4@1217') && om.includes('openrouter/deepseek/deepseek-r2:free') && om.includes('opencode/big-pickle'), JSON.stringify(om)); }
      const am = (mods.antigravity || {}).models || [];
      check('안티그래비티 모델 목록 (agy models)', am.length === 4 && am[1].id === 'gemini-3.1-pro-high' && /Gemini 3.1 Pro \(High\)/.test(am[1].name) && am[3].id === 'claude-opus-5-5', JSON.stringify(am));
      check('모델 이름에 버전이 보임 (클로드·코덱스)', (mods.claude.models.find((x) => x.id === 'claude-opus-5-5') || {}).name === 'Opus 5.5' && mods.claude.models.some((x) => /최신 자동/.test(x.name)), JSON.stringify(mods.claude.models.map((x) => x.name)));
      await api(`/api/rooms/${rid}`, { method: 'PATCH', body: JSON.stringify({ agents: { antigravity: { model: 'gemini-3.1-pro-high' } } }) });
      fs.writeFileSync(LOG, '');
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '@안티그래비티 모델확인' }) }); await idle(rid);
      check('안티그래비티: 고른 모델을 --model 로 전달', fs.readFileSync(LOG, 'utf8').includes('"--model","gemini-3.1-pro-high"'), fs.readFileSync(LOG, 'utf8').slice(0, 200));
      await api(`/api/rooms/${rid}`, { method: 'PATCH', body: JSON.stringify({ agents: { claude: { model: 'claude-newmodel-9' } } }) });
      { const cm = ((await api('/api/models')).body.claude || {}).models || []; check('직접 입력한 클로드 모델이 목록에 남음', cm.some((x) => x.id === 'claude-newmodel-9' && /직접 입력/.test(x.name)), JSON.stringify(cm.slice(-3))); }
      await api(`/api/rooms/${rid}`, { method: 'PATCH', body: JSON.stringify({ agents: { claude: { model: '' } } }) });
      await api(`/api/rooms/${rid}`, { method: 'PATCH', body: JSON.stringify({ agents: { antigravity: { model: '' } } }) });
      await api(`/api/rooms/${rid}`, { method: 'PATCH', body: JSON.stringify({ writer: 'antigravity' }) });
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '@안티그래비티 써줘' }) });
      const r2 = await idle(rid); const m2 = r2.messages.filter((x) => x.role === 'agent').pop();
      check('안티그래비티: 작성 권한이면 accept-edits + 변경 기록', fs.existsSync(path.join(d, 'hello-agy.txt')) && (m2.changes || []).some((f) => f.path === 'hello-agy.txt') && /accept-edits/.test(fs.readFileSync(LOG, 'utf8')), JSON.stringify([m2.status, m2.changes]));
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '@안티그래비티 실패해봐' }) });
      const r3 = await idle(rid); const m3 = r3.messages.filter((x) => x.role === 'agent').pop();
      check('안티그래비티: 실패 결과를 안내로 바꿈', m3.status === 'error' && /사용량 한도/.test(m3.errorHint || ''), JSON.stringify([m3.status, m3.errorHint, m3.errorDetail])); }
    // 27. 연결 확인(ping): 토큰 없이도 응답, 비밀 정보는 없음
    { const r = await fetch(B + '/api/ping'); const j = await r.json();
      check('연결 확인 ping', r.status === 200 && j.ok === true && /^\d+\.\d+\.\d+$/.test(j.v) && Object.keys(j).length === 2, JSON.stringify(j)); }
    // 26. 방 템플릿
    { const t = (await api('/api/templates')).body;
      const d = W('tpl'); const rid = (await api('/api/rooms', { method: 'POST', body: JSON.stringify({ title: '', cwd: d, templateId: 'compare' }) })).body.id;
      const r = await room(rid);
      const su = t.find((x) => x.id === 'selfup');
      check('기본 템플릿: 앱 스스로 업그레이드 (계획→수정→후기, push 금지)', su && /계획 커밋/.test(su.memo) && /후기/.test(su.memo) && /git push/.test(su.memo) && su.teamId === 'basic', JSON.stringify(su && su.name));
      { const l = (await api('/api/selfup')).body; const v = await api('/api/selfup/verify', { method: 'POST', body: JSON.stringify({ name: 'nope' }) }); const ap = await api('/api/selfup/apply', { method: 'POST', body: JSON.stringify({ name: 'nope' }) }); const rb = await api('/api/selfup/rollback', { method: 'POST' });
        check('스스로 업그레이드: 목록·없는 항목 거절·되돌릴 기록 없음', Array.isArray(l.upgrades) && v.status === 404 && ap.status === 404 && rb.status === 404, JSON.stringify([l, v.status, ap.status, rb.status])); }
      check('템플릿으로 방 만들기 (패널 + 방 메모)', t.length >= 4 && JSON.stringify(r.members) === JSON.stringify(['marcus', 'hunter', 'sage', 'ledger']) && /공정하게 비교/.test(r.memo || ''), JSON.stringify([t.length, r.members, r.memo]));
    { if (require('fs').existsSync(path.join(ROOT, '.git'))) { const rr = (await api('/api/selfup/start', { method: 'POST', body: JSON.stringify({ kind: 'research' }) })).body; const rm = rr.roomId ? await room(rr.roomId) : {};
        check('조사해서 배우기: 복사본 방 + 승인 전 작성 권한 없음', !!rr.branch && rm.writer === null && rm.pendingWriter === 'claude' && /docs\/research/.test(rm.memo || '') && /고치지 마/.test(rr.kickoff || ''), JSON.stringify([rr.error, rm.writer, rm.pendingWriter]));
        if (rr.roomId) { const say = async (t) => { await api(`/api/rooms/${rr.roomId}/messages`, { method: 'POST', body: JSON.stringify({ text: t }) }); await api(`/api/rooms/${rr.roomId}/stop`, { method: 'POST' }); return room(rr.roomId); };
          const no = []; for (const t of ['승인 안 해', '승인하지 마', '아직 진행해도 돼?', '진행해 보면 어떨까']) no.push((await say(t)).writer);
          check('승인 게이트: 거절·질문 문장은 승인으로 안 봄', no.every((w) => w === null), JSON.stringify(no));
          const yes = await say('1번 승인');
          check('승인 게이트: "1번 승인" 뒤에 작성 권한 생김', yes.writer === 'claude' && !yes.pendingWriter, JSON.stringify([yes.writer, yes.pendingWriter])); }
        if (rr.branch) { execFileSync('git', ['-C', ROOT, 'worktree', 'remove', '--force', rm.cwd]); execFileSync('git', ['-C', ROOT, 'branch', '-qD', rr.branch]); } } }
      const t2 = (await api('/api/templates', { method: 'POST', body: JSON.stringify({ name: '주간 회의', kickoff: '이번 주: ()', mode: 'blind', fromRoom: rid }) })).body;
      const mine = t2.find((x) => x.name === '주간 회의');
      const rid2 = (await api('/api/rooms', { method: 'POST', body: JSON.stringify({ title: 'x', cwd: d, templateId: mine.id }) })).body.id;
      const r2 = await room(rid2);
      const t3 = (await api('/api/templates', { method: 'POST', body: JSON.stringify({ remove: mine.id }) })).body;
      check('지금 방을 템플릿으로 저장·사용·삭제', mine.mode === 'blind' && JSON.stringify(r2.members) === JSON.stringify(r.members) && /공정하게/.test(r2.memo) && !t3.some((x) => x.id === mine.id), JSON.stringify([mine, r2.members])); }
    // 일 맡기기: 계획 → 승인 → 제작 → 레드팀 → 고치기
    for (const team of [false, true]) {
      fs.writeFileSync(LOG, '');
      const res = (await api('/api/jobs', { method: 'POST', body: JSON.stringify({ text: '세미나 자료 만들어줘', team }) })).body;
      const rid = res.room.id; let r = await idle(rid);
      const label = team ? '팀' : '혼자';
      check(`일 맡기기(${label}): 새 폴더 + 승인 전 작성 권한 없음`, r.cwd.startsWith(path.join(TMP, 'home', 'AgentRoom')) && !r.writer && r.pendingWriter === 'claude' && r.job.stage === 'plan' && !fs.readFileSync(LOG, 'utf8').includes('writer=true'), JSON.stringify([r.cwd, r.writer, r.job]));
      fs.writeFileSync(LOG, '');
      await api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: '승인' }) });
      r = await idle(rid);
      const runs = fs.readFileSync(LOG, 'utf8').match(/===== \w+ writer=\w+/g) || [];
      check(`일 맡기기(${label}): 승인 뒤 ${team ? '제작→레드팀→고치기' : '제작 한 번'} 후 완료`, r.job.stage === 'done' && r.writer === 'claude' && runs.length === (team ? 3 : 1) && /writer=true/.test(runs[0]) && fs.existsSync(path.join(r.cwd, 'slides', 'index.html')) && (!team || (/writer=false/.test(runs[1]) && /writer=true/.test(runs[2]))), JSON.stringify([r.job, runs, r.messages.slice(-6).map((m) => [m.agent || m.role, m.status, m.text.slice(0, 120)])]));
    }
    { const rid = (await api('/api/jobs', { method: 'POST', body: JSON.stringify({ text: '계산기 만들어줘', team: false }) })).body.room.id; await idle(rid);
      const say = (t) => api(`/api/rooms/${rid}/messages`, { method: 'POST', body: JSON.stringify({ text: t }) });
      await say('승인'); await sleep(100); await api(`/api/rooms/${rid}/stop`, { method: 'POST' }); let r = await idle(rid); const s1 = r.job.stage;
      await say('계속 만들어줘'); r = await idle(rid);
      check('일 맡기기: 중지하면 멈춤 → "계속"이면 이어서 완료', s1 === 'stopped' && r.job.stage === 'done', JSON.stringify([s1, r.job])); }
    check('일 맡기기: 빈 요청은 거절', (await api('/api/jobs', { method: 'POST', body: JSON.stringify({ text: ' ' }) })).status === 400);
  } catch (e) { check('테스트 실행', false, e.stack); }
  tgSrv.close(); tgSrv.closeAllConnections && tgSrv.closeAllConnections();
  srv.kill('SIGTERM'); await sleep(500);
  const fail = results.filter((r) => !r[1]).length;
  console.log(`\n${results.length - fail}/${results.length} 통과`);
  if (fail) console.log(srvOut.slice(-1500));
  fs.rmSync(TMP, { recursive: true, force: true });
  process.exit(fail ? 1 : 0);
})();
