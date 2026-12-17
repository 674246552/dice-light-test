// 普通脚本才能从 file: 运行。此处只查找本项目的服务，应用模块始终从 HTTP 加载。
(() => {
  const panel = document.getElementById('startup');
  const message = (title, note, retry = false) => {
    panel.querySelector('h1').textContent = title;
    panel.querySelector('p').textContent = note;
    panel.querySelector('button').hidden = !retry;
  };
  async function findService() {
    const dir = decodeURIComponent(new URL('../', location.href).pathname).replace(/\/$/, '');
    const root = /^\/[A-Za-z]:\//.test(dir) ? dir.slice(1).toLowerCase() : dir;
    const paths = new TextEncoder().encode(root + '\n' + root + '/data');
    const digest = await crypto.subtle.digest('SHA-256', paths);
    const instance = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
    return Promise.any(Array.from({ length: 10 }, async (_, i) => {
      const base = 'http://127.0.0.1:' + (8820 + i) + '/';
      const response = await fetch(base + 'api/ping', {
        cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(1800),
      });
      if (response.ok) {
        const data = await response.json();
        if (data.app === 'dice-light-v9' && data.instance === instance) return base;
      }
      throw new Error('服务不匹配');
    }));
  }
  if (location.protocol === 'file:') {
    message('正在查找 Dice Light', '正在连接此项目的本地服务…');
    findService().then(url => location.replace(url)).catch(() => {
      message('请先启动 Dice Light',
        '双击桌面的「Dice Light」快捷方式，或运行项目目录中的「启动灯光规范库.bat」。\n启动后会自动打开灯效库，也可以在这里重新加载。', true);
    });
    return;
  }

  const timer = setTimeout(() => message('加载时间较长', '请检查本地服务是否仍在运行。', true), 10000);
  import('./app.mjs').then(() => panel.remove()).catch(error => {
    console.error('启动失败', error);
    message('无法打开灯效库', '请重新启动 Dice Light 后再试。\n' + error.message, true);
  }).finally(() => clearTimeout(timer));
})();
