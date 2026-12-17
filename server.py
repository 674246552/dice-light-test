"""Dice Light · 骰子灯光规范库 · 本地服务
平时双击桌面的「Dice Light」快捷方式（pythonw server.py --open）：没有黑色窗口，服务在后台运行，
最后一个软件窗口关掉几秒后自动退出。「启动灯光规范库.bat」是带黑色窗口的调试启动方式。
  · 提供软件界面（app/ 目录）
  · 把灯光规范库保存在 data/library.json（每次修改自动保存；旧版本留在 data/backups/，最多保留 60 份）
  · 「导出给游戏」生成的文件写进 导出/ 目录
  · --open：用 Chrome（没有就用 Edge）的独立应用窗口打开软件；服务已经在运行时只再开一个窗口；
            每个窗口和服务保持一条 /api/live 连接，全部断开约 5 秒后服务自动退出
  · --data=目录：换一个数据目录（测试用）
实体骰子试灯用 Web Bluetooth，只能在 Chrome / Edge 的 localhost 页面使用，所以软件要经由这个服务打开。
只用 Python 标准库，不需要安装任何依赖。"""
import base64, hashlib, http.client, http.server, json, os, re, shutil, subprocess, sys, threading, time, webbrowser, zlib
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from itertools import count

ROOT = os.path.dirname(os.path.abspath(__file__))
APP = os.path.join(ROOT, 'app')
_data_arg = [a.split('=', 1)[1] for a in sys.argv[1:] if a.startswith('--data=')]
DATA = os.path.abspath(_data_arg[0]) if _data_arg else os.path.join(ROOT, 'data')
DB = os.path.join(DATA, 'library.json')
BACKUPS = os.path.join(DATA, 'backups')
EXPORTS = os.path.join(ROOT, '导出')
KEEP_BACKUPS = 60
BACKUP_GAP = 120  # 秒：两次备份至少间隔这么久（连续编辑不会刷出几百份）
OPEN = '--open' in sys.argv
WATCH = OPEN or '--watch' in sys.argv  # 所有窗口关掉后自动退出（--watch：只退出、不自己开窗口，测试用）
args = [a for a in sys.argv[1:] if not a.startswith('--')]
PORT = int(args[0]) if args else 8820
SIGNATURE = 'dice-light-v9'


def instance_id(root, data):
    # 同名项目、测试数据目录可能同时存在。只向页面公开路径摘要。
    paths = [os.path.normcase(os.path.realpath(d)).replace('\\', '/') for d in (root, data)]
    return hashlib.sha256('\n'.join(paths).encode()).hexdigest()


IDENTITY = {'app': SIGNATURE, 'instance': instance_id(ROOT, DATA)}

for d in (DATA, BACKUPS, EXPORTS):
    os.makedirs(d, exist_ok=True)

# pythonw 启动时没有控制台：输出写进 data/server.log（超过 1 MB 就从头写）
if sys.stdout is None or sys.stderr is None:
    _log = os.path.join(DATA, 'server.log')
    try:
        if os.path.getsize(_log) > 1 << 20:
            os.remove(_log)
    except OSError:
        pass
    sys.stdout = sys.stderr = open(_log, 'a', encoding='utf-8', buffering=1)

# 打开着的软件窗口数（每个窗口一条 /api/live 连接）
_live = 0
_live_lock = threading.Lock()
_ever_live = False
_zero_since = time.time()

_db_lock = threading.Lock()
_last_backup = 0.0


def backup(force=False):
    """覆盖 library.json 之前先留一份旧版本"""
    global _last_backup
    if not os.path.exists(DB) or (not force and time.time() - _last_backup < BACKUP_GAP):
        return
    stamp = datetime.now().strftime('%Y%m%d-%H%M%S-%f')
    shutil.copy2(DB, os.path.join(BACKUPS, f'library-{stamp}.json'))
    _last_backup = time.time()
    olds = sorted(f for f in os.listdir(BACKUPS) if f.startswith('library-') and f.endswith('.json'))
    for f in olds[:-KEEP_BACKUPS]:
        try:
            os.remove(os.path.join(BACKUPS, f))
        except OSError:
            pass


def write_atomic(path, text):
    tmp = path + '.tmp'
    with open(tmp, 'w', encoding='utf-8', newline='\n') as f:
        f.write(text)
    os.replace(tmp, path)


def safe_name(name, ext):
    name = re.sub(r'[\\/:*?"<>|\x00-\x1f]+', '_', str(name)).strip(' .')[:80]
    name = name.encode('utf-8')[:220].decode('utf-8', 'ignore').rstrip(' .') or '灯效'
    # Windows 设备名即使带扩展名也不能作为普通文件名。
    if re.fullmatch(r'CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[0-9¹²³]', name.split('.')[0].rstrip(), re.I):
        name = '_' + name
    return name + ext


def export_resource(data):
    """动画写 JSON，主题写二进制与配套说明。同名导出共享同一个编号。"""
    if not isinstance(data, dict) or not isinstance(data.get('name'), str) or not isinstance(data.get('content'), str):
        raise ValueError('资源名称或内容无效')
    ext, content = data.get('ext'), data['content']
    if ext == '.diceanim':
        if not isinstance(json.loads(content), dict):
            raise ValueError('动画文件需要 JSON 对象')
        files = [('', content.encode('utf-8'))]
    elif ext == '.dicecfg' and isinstance(data.get('meta'), dict):
        blob = base64.b64decode(content, validate=True)
        if (not 36 <= len(blob) <= 2048 or blob[:3] != b'\xce\xd1\x09'
                or zlib.crc32(blob[:-4]) != int.from_bytes(blob[-4:], 'little')):
            raise ValueError('V9 主题格式或 CRC32 校验无效')
        meta = json.dumps(data['meta'], ensure_ascii=False, indent=2) + '\n'
        files = [('.meta.json', meta.encode('utf-8')), ('', blob)]
    else:
        raise ValueError('资源类型或主题说明无效')

    stem = safe_name(data['name'], '')
    for index in count(1):
        suffix = '' if index == 1 else f' ({index})'
        path = os.path.join(EXPORTS, stem + suffix + ext)
        created = []
        try:
            for ending, payload in files:
                # 独占创建，避免同时导出、已有文件或符号链接造成覆盖。
                with open(path + ending, 'xb') as f:
                    created.append(path + ending)
                    f.write(payload)
            return path
        except OSError as exc:
            for filename in created:
                os.remove(filename)
            if not isinstance(exc, FileExistsError):
                raise


def read_db():
    if not os.path.exists(DB):
        return {'empty': True}
    with open(DB, encoding='utf-8') as f:
        return json.load(f)


def save_db(data, base, force):
    # 比对版本、备份和替换文件属于同一次写入，避免两个窗口基于同一版本同时保存成功。
    with _db_lock:
        current = read_db().get('savedAt', '')
        if base is not None and base != current:
            return {'error': 'conflict', 'savedAt': current}, 409
        now = datetime.now()
        if current and current >= now.isoformat(timespec='microseconds'):
            now = datetime.fromisoformat(current) + timedelta(microseconds=1)
        data['savedAt'] = now.isoformat(timespec='microseconds')
        backup(force=force)
        write_atomic(DB, json.dumps(data, ensure_ascii=False, indent=1))
        return {'ok': True, 'savedAt': data['savedAt']}, 200


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.mjs': 'text/javascript', '.js': 'text/javascript'}

    def __init__(self, *a, **k):
        super().__init__(*a, directory=APP, **k)

    def end_headers(self):
        # 直接打开 index.html 时仅允许读取服务标识，不开放资源和用户数据接口。
        if self.path == '/api/ping' and self.command == 'GET' and self.headers.get('Origin') == 'null':
            self.send_header('Access-Control-Allow-Origin', 'null')
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def log_message(self, *a):
        if not WATCH:
            super().log_message(*a)

    def live(self):
        """一直不结束的事件流：连接断开 = 这个窗口关了"""
        global _live, _ever_live, _zero_since
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.end_headers()
        with _live_lock:
            _live += 1
            _ever_live = True
        try:
            self.wfile.write(b'retry: 2000\n\n')
            while True:
                self.wfile.write(b': ping\n\n')
                self.wfile.flush()
                time.sleep(2)
        except Exception:
            pass
        finally:
            with _live_lock:
                _live -= 1
                if _live == 0:
                    _zero_since = time.time()

    def reply(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def body(self):
        n = int(self.headers.get('Content-Length') or 0)
        return json.loads(self.rfile.read(n).decode('utf-8') or 'null')

    def do_GET(self):
        if self.path == '/api/ping':
            return self.reply(IDENTITY)
        if self.path.startswith('/api/live'):
            return self.live()
        if self.path.startswith('/api/db'):
            with _db_lock:
                data = read_db()
            return self.reply(data)
        if self.path.partition('?')[0] in ('/', '/index.html'):
            # 在旧窗口关闭倒计时内重新打开时，给新窗口时间初始化。
            global _zero_since
            with _live_lock:
                if not _live:
                    _zero_since = time.time()
        return super().do_GET()

    def do_POST(self):
        try:
            data = self.body()
            if self.path.startswith('/api/db'):
                if not isinstance(data, dict) or not isinstance(data.get('effects'), list) or not isinstance(data.get('suites'), list):
                    return self.reply({'error': '数据格式不对，没有保存'}, 400)
                base = self.headers.get('X-Base-Saved', data.get('savedAt'))
                return self.reply(*save_db(data, base, 'backup=1' in self.path))
            if self.path.partition('?')[0] == '/api/resource':
                path = export_resource(data)
                return self.reply({'ok': True, 'path': path, 'file': os.path.basename(path)})
            if self.path.startswith('/api/export'):
                ext = '.json' if data.get('ext') == '.json' else '.mjs'
                path = os.path.join(EXPORTS, safe_name(data.get('name'), ext))
                write_atomic(path, str(data.get('content', '')))
                return self.reply({'ok': True, 'path': path, 'file': os.path.basename(path)})
            if self.path.startswith('/api/open'):
                target = {'export': EXPORTS, 'data': DATA, 'backups': BACKUPS}.get(data.get('which'), EXPORTS)
                if hasattr(os, 'startfile'):
                    os.startfile(target)
                return self.reply({'ok': True, 'path': target})
            return self.reply({'error': 'unknown'}, 404)
        except ValueError as e:
            return self.reply({'error': str(e)}, 400)
        except Exception as e:  # 出错时告诉界面，界面会提示“没保存上”
            return self.reply({'error': str(e)}, 500)


def ours(p):
    conn = http.client.HTTPConnection('127.0.0.1', p, timeout=0.5)
    try:
        conn.request('GET', '/api/ping')
        with conn.getresponse() as r:
            return r.status == 200 and json.loads(r.read(1024)) == IDENTITY
    except (OSError, http.client.HTTPException, ValueError):
        return False
    finally:
        conn.close()


def running_port(ports):
    # 即使低端口已释放，也要先复用更高端口的同一项目，避免两套服务同时写库。
    with ThreadPoolExecutor(max_workers=10) as pool:
        matches = pool.map(ours, ports)
        return next((p for p, match in zip(ports, matches) if match), None)


class LocalServer(http.server.ThreadingHTTPServer):
    # Windows 的 SO_REUSEADDR 允许两个监听器抢占同一端口。
    allow_reuse_address = os.name != 'nt'


def open_app(url):
    """独立的应用窗口（没有地址栏，像一个桌面软件）；用自己的配置目录，不影响平时的浏览器"""
    la = os.environ.get('LOCALAPPDATA', '')
    for exe in (r'C:\Program Files\Google\Chrome\Application\chrome.exe',
                r'C:\Program Files (x86)\Google\Chrome\Application\chrome.exe',
                os.path.join(la, r'Google\Chrome\Application\chrome.exe'),
                r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
                r'C:\Program Files\Microsoft\Edge\Application\msedge.exe'):
        if os.path.exists(exe):
            prof = os.path.join(la or ROOT, 'DiceLight', 'edge' if 'msedge' in exe else 'chrome')
            subprocess.Popen([exe, f'--app={url}', '--window-size=1600,960', f'--user-data-dir={prof}',
                              '--no-first-run', '--no-default-browser-check'])
            return
    webbrowser.open(url)


def watchdog(server):
    """--open 模式：所有窗口都关掉约 5 秒后退出；启动后 2 分钟都没有窗口连上也退出"""
    start = time.time()
    while True:
        time.sleep(1)
        with _live_lock:
            n, ever, zero = _live, _ever_live, _zero_since
        if n:
            continue
        if (ever and time.time() - zero > 5) or (not ever and time.time() - start > 120):
            print('软件窗口都已关闭，服务退出。', flush=True)
            server.shutdown()
            return


def already_running(p):
    """服务已经在跑：再开一个窗口。返回 False 表示它刚好在退出，需要自己启动"""
    open_app(f'http://127.0.0.1:{p}/')
    for _ in range(10):  # 旧服务可能正好在“窗口全关了”的倒计时里，确认它接住了新窗口
        time.sleep(1)
        if not ours(p):
            return False
    print(f'灯光规范库已经在运行（端口 {p}），已再打开一个窗口。')
    return True


if __name__ == '__main__':
    ports = range(PORT, PORT + 10)
    previous = running_port(ports) if OPEN else None
    if previous is not None and already_running(previous):
        sys.exit(0)
    for p in ports:
        try:
            server = LocalServer(('127.0.0.1', p), Handler)
            break
        except OSError:
            continue
    else:
        sys.exit('找不到可用端口')
    url = f'http://127.0.0.1:{p}/'
    print('Dice Light · 骰子灯光规范库')
    print(f'地址：{url}')
    print(f'数据：{DB}')
    if WATCH:
        print('关闭所有软件窗口后，这个服务会自动退出。')
        threading.Thread(target=watchdog, args=(server,), daemon=True).start()
    if OPEN:
        open_app(url)
    if not WATCH:
        print('使用期间请保持这个窗口打开；关闭它，软件就不能保存了。')
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    server.server_close()
