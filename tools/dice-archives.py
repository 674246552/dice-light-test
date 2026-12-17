"""仅从压缩包读取灯效与主题，不向文件系统解压。"""
import base64
import json
import sys
import zipfile

for path in sys.argv[1:]:
    with zipfile.ZipFile(path) as archive:
        for name in sorted(archive.namelist()):
            if name.lower().endswith(('.diceanim', '.dicecfg', '.dicecfg.meta.json', '.dicecfgpart')):
                data = base64.b64encode(archive.read(name)).decode('ascii')
                print(json.dumps([path + '!/' + name, data]))
