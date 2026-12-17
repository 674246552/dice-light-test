import base64
import http.client
import http.server
import importlib.util
import json
import shutil
import sys
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path
from unittest.mock import patch


class LocalServerTests(unittest.TestCase):
    def setUp(self):
        # 在临时目录中启动服务，隔离 data、导出以及用户自己的服务端口。
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        script = self.root / 'server.py'
        shutil.copyfile(Path(__file__).resolve().parents[1] / 'server.py', script)
        spec = importlib.util.spec_from_file_location('isolated_server', script)
        self.module = importlib.util.module_from_spec(spec)
        with patch.object(sys, 'argv', [str(script), '--watch']):
            spec.loader.exec_module(self.module)
        self.exports = Path(self.module.EXPORTS)
        service = http.server.ThreadingHTTPServer(('127.0.0.1', 0), self.module.Handler)
        self.addCleanup(service.server_close)
        self.address = service.server_address
        thread = threading.Thread(target=service.serve_forever, args=(0.02,), daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(service.shutdown)

    def request(self, data=None, path='/api/resource', base=None):
        conn = http.client.HTTPConnection(*self.address, timeout=5)
        headers = {'Content-Type': 'application/json'}
        if base is not None:
            headers['X-Base-Saved'] = base
        try:
            if data is None:
                conn.request('GET', path)
            else:
                conn.request('POST', path, json.dumps(data).encode(), headers)
            response = conn.getresponse()
            return response.status, json.loads(response.read())
        finally:
            conn.close()

    def test_launcher_only_reuses_this_project_and_data_directory(self):
        m = self.module
        port = self.address[1]
        self.assertEqual(self.request(path='/api/ping'), (200, m.IDENTITY))
        self.assertTrue(m.ours(port))
        other = m.instance_id(m.ROOT, str(self.root / 'alternate-data'))
        self.assertNotEqual(other, m.IDENTITY['instance'])
        self.assertNotEqual(m.instance_id(str(self.root / 'other'), m.DATA), m.IDENTITY['instance'])
        for reply in [{'app': 'dice-light-local'}, {'app': m.SIGNATURE, 'instance': other}]:
            original_reply = m.Handler.reply
            def alternate(handler, data):
                original_reply(handler, reply)
            with patch.object(m.Handler, 'reply', alternate):
                self.assertFalse(m.ours(port))
        with patch.object(m, 'ours', side_effect=lambda p: p == 8822):
            self.assertEqual(m.running_port(range(8820, 8830)), 8822)
            self.assertIsNone(m.running_port(range(8820, 8822)))

    def test_file_page_can_only_check_the_instance(self):
        for path, origin, allowed in [('/api/ping', 'null', 'null'), ('/api/db', 'null', None),
                                      ('/api/ping', 'https://example.org', None)]:
            conn = http.client.HTTPConnection(*self.address, timeout=5)
            try:
                conn.request('GET', path, headers={'Origin': origin})
                with conn.getresponse() as response:
                    self.assertEqual(response.getheader('Access-Control-Allow-Origin'), allowed)
                    self.assertNotIn(str(self.root), response.read().decode())
            finally:
                conn.close()

    def test_animations_use_safe_unique_names(self):
        data = {'name': r'../..\灯效:冲击', 'ext': '.diceanim', 'content': '{"name":"星光"}' + '\n'}
        with ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(self.request, [data] * 4))
        self.assertEqual(len({result['file'] for _, result in results}), 4)
        for status, result in results:
            self.assertEqual(status, 200)
            path = Path(result['path'])
            self.assertEqual(path.parent, self.exports)
            self.assertEqual(path.suffix, '.diceanim')
            self.assertEqual(path.read_bytes(), data['content'].encode())
        status, result = self.request({**data, 'name': 'NUL'})
        self.assertEqual(status, 200)
        self.assertEqual(result['file'], '_NUL.diceanim')

    def test_theme_preserves_existing_files_and_exports_matching_metadata(self):
        data = {'name': '点数', 'ext': '.dicecfg', 'meta': {'description': '内置点数'},
                'content': 'ztEJAAAAAAAAAAEA/gBAADMuMTQAAAAAAAAAAAAAAAD22kmF'}
        config = self.exports / '点数.dicecfg'
        sidecar = self.exports / '点数 (2).dicecfg.meta.json'
        for existing in (config, sidecar):
            existing.write_bytes(b'original')
        status, result = self.request(data)
        self.assertEqual(status, 200)
        self.assertEqual(result['file'], '点数 (3).dicecfg')
        self.assertEqual(Path(result['path']).read_bytes(), base64.b64decode(data['content']))
        saved_meta = Path(result['path'] + '.meta.json')
        self.assertEqual(json.loads(saved_meta.read_text(encoding='utf-8')), data['meta'])
        self.assertEqual(len(list(self.exports.iterdir())), 4)
        for existing in (config, sidecar):
            self.assertEqual(existing.read_bytes(), b'original')

    def test_reject_invalid_resource_without_partial_files(self):
        data = {'name': '主题', 'ext': '.dicecfg', 'meta': {}, 'content': '?'}
        for invalid in (data, {**data, 'content': 'AAAA'}, {**data, 'ext': '.diceanim'},
                        {**data, 'ext': '/../server.py'}, {**data, 'meta': None}):
            status, result = self.request(invalid)
            self.assertEqual(status, 400)
            self.assertIn('error', result)
        self.assertFalse(list(self.exports.iterdir()))

    def test_simultaneous_updates_and_stale_beacons(self):
        class FrozenClock(datetime):
            @classmethod
            def now(cls):
                return cls(2026, 12, 16)

        self.module.datetime = FrozenClock
        doc = {'effects': [], 'suites': []}
        self.assertEqual(self.request(path='/api/db'), (200, {'empty': True}))
        status, saved = self.request(doc, '/api/db', '')
        self.assertEqual(status, 200)
        base = saved['savedAt']

        def edit(value):
            return self.request({**doc, 'value': value}, '/api/db', base)

        with ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(edit, range(4)))
        self.assertEqual(sorted(status for status, _ in results), [200, 409, 409, 409])
        saved = self.request(path='/api/db')[1]
        self.assertNotEqual(saved['savedAt'], base)
        self.assertEqual(saved['value'], next(i for i, (status, _) in enumerate(results) if status == 200))
        status, conflict = self.request({**doc, 'savedAt': base}, '/api/db')
        self.assertEqual(status, 409)
        self.assertEqual(conflict, {'error': 'conflict', 'savedAt': saved['savedAt']})
        self.assertEqual(self.request(path='/api/db'), (200, saved))
        self.assertEqual(self.request(saved, '/api/db')[0], 200)
        self.assertEqual(len(list(Path(self.module.BACKUPS).glob('library-*.json'))), 1)


if __name__ == '__main__':
    unittest.main()
