const vscode = require('vscode');
const assert = require('node:assert/strict');
const path = require('node:path');

// The unmodified Webview asks for the notes of its visible rows after each render.
// This measures row creation and the message round trip, not the compositor or file reads.
exports.createPanel = function createPanel(extension) {
  const { html } = require(path.join(extension.extensionPath, 'out/panel'));
  const panel = vscode.window.createWebviewPanel(
    'betterTree.test',
    'Better Tree · 测试',
    vscode.ViewColumn.Active,
    {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(extension.extensionUri, 'webview')],
    }
  );
  function receive(type) {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        listener.dispose();
        reject(Error('等待 Webview 消息超时 ' + type));
      }, 10000);
      const listener = panel.webview.onDidReceiveMessage((message) => {
        if (message.type !== type) return;
        clearTimeout(timeout);
        listener.dispose();
        resolve(message);
      });
    });
  }
  return {
    async refactor(folder, review, token) {
      const ready = receive('ready');
      const page = html(extension, panel.webview);
      const nonce = page.match(/<script nonce="([^"]+)"/)[1];
      const driver = `<script nonce="${nonce}">
        window.addEventListener('message', ({ data }) => {
          if (data.type !== 'state') return;
          const $ = (s) => document.querySelector(s);
          if (!data.generated) {
            $('.row[data-id="src/components"]').click();
            $('.row[data-id="src/hooks"]').dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
            $('#export').click();
            [...document.querySelectorAll('#menu button')].find((b) => b.textContent.includes('选中子树')).click();
            $('#dialog').close();
            $('#plan').click();
            $('#dialog textarea').value = '把登录界面和会话放在一起';
            $('#buttons .primary').click();
          } else {
            if ($('#dual').getAttribute('aria-pressed') !== 'true' ||
                !$('#impactAll').textContent.includes('影响 2 个文件') || !$('.plan-reason') ||
                $('.row[data-id="empty"]') || !$('.row[data-id="src/features"]')) return;
            $('#mapTab').click();
            $('.map-impact').click();
            if ($('#dual').getAttribute('aria-pressed') !== 'true' || $('#clearImpact').hidden) return;
            $('#clearImpact').click();
            $('#single').click();
            if (!$('.row[data-id="src"] .impact-badge') || !$('.row[data-id="empty"]')) return;
            $('#undo').click();
          }
        });
      </script>`;
      panel.webview.html = page.replace('</body>', driver + '</body>');
      await ready;
      const root = folder.uri.toString();
      const state = () => ({
        type: 'state', ...review.snapshot(), trusted: true, root, roots: [{ key: root, name: folder.name }],
      });
      const submitted = Promise.all([receive('export'), receive('plan')]);
      await panel.webview.postMessage({ ...state(), view: 'single' });
      const [exported, planned] = await submitted;
      assert.deepEqual(exported.options.selected, ['src/components', 'src/hooks']);
      assert.equal(exported.options.mode, 'subtree');
      const md = await review.output(exported.options, token);
      assert.match(md, /LoginForm\.tsx/);
      assert.match(md, /useAuth\.ts/);
      assert.doesNotMatch(md, /profile|features/);
      assert.deepEqual(planned.ids, exported.options.selected);
      assert.equal(planned.goal, '把登录界面和会话放在一起');
      assert.equal(planned.draftId, review.currentDraft);
      const { signal } = new AbortController();
      const input = await review.planInput(planned.ids, signal);
      const ids = input.entries.filter((e) => e.kind === 'file').map((e) => e.id);
      assert.equal(ids.length, 2);
      const plan = {
        summary: '登录功能集中到认证模块',
        reasons: ids.map((id) => ({ id, reason: '统一维护登录功能' })),
        actions: [
          { type: 'create', id: '/test', parent: 'src/features', name: 'auth' },
          { type: 'move', ids, parent: '/test' },
        ],
      };
      await review.applyPlan(input, plan, planned.goal, signal);
      const undo = receive('undo');
      await panel.webview.postMessage({ ...state(), view: 'dual', generated: true });
      await undo;
      await review.history('undo');
      assert.ok(!review.snapshot().rows.some((r) => r.change));
      await review.history('redo');
      assert.equal(review.snapshot().rows.filter((r) => r.change).length, 3);
      await review.history('reset');
    },
    async confirmMigration(snapshot, folder) {
      const ready = receive('ready');
      const page = html(extension, panel.webview);
      // Only the isolated test panel gets this click driver. Exercise the production
      // conflict list and dialog and observe the message emitted by the submit button.
      const nonce = page.match(/<script nonce="([^"]+)"/)[1];
      const driver = `<script nonce="${nonce}">
        window.addEventListener('message', ({ data }) => {
          if (data.type !== 'state') return;
          document.getElementById('conflicts').click();
          document.querySelector('#tray .traytop button').click();
          const dialog = document.getElementById('dialog');
          const pair = dialog.querySelectorAll('.migration-pair span');
          const row = data.rows.find((r) => r.change);
          if (dialog.open && pair.length === 2 && pair[0].textContent === row.id && pair[1].textContent === row.path)
            dialog.querySelector('#buttons .primary').click();
        });
      </script>`;
      panel.webview.html = page.replace('</body>', driver + '</body>');
      await ready;
      const root = folder.uri.toString();
      const submitted = receive('confirmMigration');
      await panel.webview.postMessage({
        type: 'state', ...snapshot, trusted: true, view: 'dual', root, roots: [{ key: root, name: folder.name }],
      });
      const msg = await submitted;
      assert.equal(msg.root, root);
      assert.equal(msg.draftId, snapshot.draftId);
      return msg.draftId;
    },
    async open() {
      const ready = receive('ready');
      panel.webview.html = html(extension, panel.webview);
      await ready;
    },
    async requestOverview(snapshot, folder) {
      const root = folder.uri.toString();
      const requested = receive('loadAll');
      await panel.webview.postMessage({
        type: 'state',
        ...snapshot,
        view: 'overview',
        trusted: true,
        root,
        roots: [{ key: root, name: folder.name }],
      });
      const msg = await requested;
      assert.equal(msg.root, root);
      return msg.sequence;
    },
    async render(snapshot, folder, scan) {
      const root = folder.uri.toString();
      const drawn = receive('describe');
      await panel.webview.postMessage({
        type: 'state',
        ...snapshot,
        trusted: true,
        root,
        roots: [{ key: root, name: folder.name }],
      });
      const message = await drawn;
      if (scan) await panel.webview.postMessage({ type: 'done', sequence: scan });
      assert.equal(message.root, root);
      assert.ok(message.ids.length > 0 && message.ids.length < 200, '只应请求可见行的说明');
      assert.ok(message.ids.includes('destination'));
    },
    dispose: () => panel.dispose(),
  };
};
