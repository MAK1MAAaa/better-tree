const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const { devNull } = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const vscode = require('vscode');

function makeHistory(temp) {
  assert.equal(temp, process.env.BETTER_TREE_TEST_ROOT);
  assert.ok(path.basename(temp).startsWith('better-tree-host-'));
  const cwd = fs.mkdtempSync(path.join(temp, 'revisions-'));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  Object.assign(env, {
    GIT_CONFIG_GLOBAL: devNull,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Better Tree Test',
    GIT_COMMITTER_NAME: 'Better Tree Test',
    GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_EMAIL: 'test@example.invalid',
  });
  const git = (...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8', timeout: 10000 });
  git('init', '-q', '-b', 'main');
  const name = '版本 ' + path.basename(cwd) + '.txt';
  const file = path.join(cwd, name);
  const commit = (text) => {
    fs.writeFileSync(file, text);
    git('add', '--', name);
    git('commit', '-qm', text);
    return git('rev-parse', 'HEAD').trim();
  };
  const parent = commit('第一次提交');
  const hash = commit('第二次提交');
  fs.writeFileSync(file, '本地未提交的修改');
  return {
    root: vscode.Uri.file(cwd),
    name,
    parent,
    hash,
    file,
    blob: (ref) => git('cat-file', 'blob', ref + ':' + name),
  };
}

exports.checkRevisions = async function checkRevisions(ext, temp) {
  const { HistorySession, Revisions } = require(path.join(ext.extensionPath, 'out/history/revisions.js'));
  const { root, name, parent, hash, file, blob } = makeHistory(temp);
  const revisions = new Revisions();
  const session = new HistorySession(revisions);
  let sequence = 0;
  async function run(type, params = {}) {
    const messages = [];
    await session.run(root, { type, sequence: ++sequence, ...params }, (message) => messages.push(message));
    for (const msg of messages) {
      assert.equal(msg.root, root.toString());
      assert.equal(msg.sequence, sequence);
    }
    return messages;
  }

  // Each invocation uses a unique file name, so no unrelated diff or editor can be closed.
  const ownTabs = () =>
    vscode.window.tabGroups.all
      .flatMap((group) => group.tabs)
      .filter(
        ({ input }) =>
          input instanceof vscode.TabInputTextDiff &&
          [input.original, input.modified].every(
            (uri) => uri.scheme === 'better-tree-revision' && path.posix.basename(uri.path) === name
          )
      );
  const document = (uri) =>
    vscode.workspace.textDocuments.find((doc) => doc.uri.toString() === uri.toString());
  try {
    const [page, paged] = await run('historyPage');
    assert.equal(page.type, 'historyPage', page.message);
    assert.equal(paged.type, 'done');
    assert.deepEqual(
      page.commits.map((c) => c.hash),
      [hash, parent],
      page.reason
    );
    const [comparison, compared] = await run('historyCompare', { hash, parentIndex: 0 });
    assert.equal(comparison.type, 'historyCompare', comparison.message);
    assert.equal(compared.type, 'done');
    assert.equal(comparison.parent, parent);
    assert.equal(comparison.hash, hash);
    assert.deepEqual(comparison.changes, [{ kind: 'modified', before: name, after: name }]);
    const [invalid] = await run('historyDiff', { hash, index: comparison.changes.length });
    assert.equal(invalid.type, 'failed');
    assert.match(invalid.message, /重新选择文件/);
    assert.equal(ownTabs().length, 0);

    const [opened] = await run('historyDiff', { hash, index: 0 });
    assert.equal(opened.type, 'done', opened.message);
    // Command completion can precede the tab and text-document events in the extension host.
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      const tab = ownTabs()[0];
      if (tab?.isActive && document(tab.input.original) && document(tab.input.modified)) break;
      await delay(50);
    }
    const tabs = ownTabs();
    assert.equal(tabs.length, 1, '未打开预期的 VS Code 文本差异标签');
    const [tab] = tabs;
    assert.ok(tab.isActive);
    const before = document(tab.input.original);
    const after = document(tab.input.modified);
    assert.ok(before && after, '未读取到对比两端的历史文本');
    assert.equal(before.getText(), blob(parent));
    assert.equal(after.getText(), blob(hash));
    assert.equal(fs.readFileSync(file, 'utf8'), '本地未提交的修改');
  } finally {
    session.reset();
    try {
      const tabs = ownTabs();
      if (tabs.length) await vscode.window.tabGroups.close(tabs, true);
    } finally {
      revisions.dispose();
    }
  }
};
