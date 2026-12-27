const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const project = path.resolve(__dirname, '..');
const macCLI = '/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code';
const cli =
  process.env.VSCODE_CLI ||
  process.env.VSCODE_EXECUTABLE_PATH ||
  (process.platform === 'darwin' && fs.existsSync(macCLI) ? macCLI : 'code');
const temp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'better-tree-host-'));
const repo = path.join(temp, 'fixture');
try {
  const files = {
    'src/components/LoginForm.tsx': '// 登录表单\nexport function LoginForm() {}\n',
    'src/hooks/useAuth.ts': '// 会话状态\nexport const useAuth = () => null;\n',
    'src/features/README.md': '# 业务模块\n\n按领域组织的功能\n',
    'src/features/profile/中文 页面.ts': '// 用户资料\n',
    'node_modules/ignore.js': '// 不应导出\n',
    'dist/generated.js': '// 不应导出\n',
  };
  for (const [relative, value] of Object.entries(files)) {
    const target = path.join(repo, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, value);
  }
  fs.mkdirSync(path.join(repo, 'empty'));
  if (process.argv.includes('--bench')) {
    const wide = path.join(temp, 'wide');
    fs.mkdirSync(path.join(wide, 'destination'), { recursive: true });
    for (let i = 0; i < 9999; i++) fs.writeFileSync(path.join(wide, 'sample-' + i + '.ts'), '');
  }
  const env = { ...process.env, BETTER_TREE_TEST_ROOT: temp };
  // Do not reuse the caller's running editor, its remote CLI, or a portable profile.
  for (const key of ['VSCODE_IPC_HOOK_CLI', 'VSCODE_IPC_HOOK', 'VSCODE_PORTABLE', 'ELECTRON_RUN_AS_NODE']) {
    delete env[key];
  }
  const profile = [
    '--user-data-dir=' + path.join(temp, 'profile'),
    '--extensions-dir=' + path.join(temp, 'extensions'),
  ];
  const run = (args, executable = cli) => {
    const result = spawnSync(executable, [...profile, ...args], {
      cwd: project,
      env,
      stdio: executable === cli ? 'inherit' : 'pipe',
      timeout: 120000,
    });
    if (result.status !== 0 && result.stderr) process.stderr.write(result.stderr);
    return result;
  };
  const installed = process.argv.includes('--installed');
  let driver = project;
  if (installed) {
    const install = run(['--install-extension', path.join(project, 'better-tree.vsix')]);
    if (install.error || install.status !== 0) throw install.error ?? Error('无法安装待测 VSIX');
    // VS Code requires a development extension for the test runner. Load the actual product from the VSIX.
    driver = path.join(temp, 'driver');
    fs.mkdirSync(driver);
    fs.writeFileSync(
      path.join(driver, 'package.json'),
      JSON.stringify({
        name: 'better-tree-test-driver',
        publisher: 'local',
        engines: { vscode: '^1.96.0' },
        version: '0.0.1',
        main: './main.js',
        activationEvents: [],
      })
    );
    fs.writeFileSync(path.join(driver, 'main.js'), 'exports.activate = () => {};');
    env.BETTER_TREE_INSTALLED = path.join(temp, 'extensions');
  } else {
    delete env.BETTER_TREE_INSTALLED;
  }
  // On macOS the CLI can keep waiting for its window marker after the test host
  // has exited successfully. Wait for the isolated application process directly.
  const macHost = '/Applications/Visual Studio Code.app/Contents/MacOS/Code';
  const host = cli === macCLI && fs.existsSync(macHost) ? macHost : cli;
  const result = run(
    [
      repo,
      '--new-window',
      ...(host === cli ? ['--wait'] : []),
      ...(installed ? [] : ['--disable-extensions']),
      '--disable-workspace-trust',
      '--skip-welcome',
      '--skip-release-notes',
      '--disable-telemetry',
      '--disable-updates',
      '--extensionDevelopmentPath=' + driver,
      '--extensionTestsPath=' + path.join(project, 'tests/host/index.js'),
    ],
    host
  );
  if (result.error) throw result.error;
  // A successful CLI launch by itself does not prove that the extension tests ran.
  const report = path.join(temp, 'result.json');
  if (!fs.existsSync(report)) throw new Error('VS Code 未生成宿主测试报告，退出码 ' + result.status);
  const { passed, error, benchmark } = JSON.parse(fs.readFileSync(report, 'utf8'));
  if (!passed || result.status !== 0) throw new Error(error || '宿主退出码 ' + result.status);
  console.log('Better Tree 扩展宿主测试通过：' + passed.join('、'));
  if (benchmark) {
    console.log('本机扩展宿主，10,000 个根层条目，5 次独立会话，单位 ms。');
    console.log(
      '面板计时含实际 Webview、状态传输、可见行 DOM 创建和说明请求回传。草稿用内存存储，不含编辑器启动、屏幕合成及说明提取。'
    );
    console.table(benchmark);
    if (+benchmark['open panel'].median > 2000 || +benchmark['move + panel'].median > 200) {
      throw new Error('面板中位耗时超出首屏 2 s 或批量移动 200 ms 目标');
    }
  }
} finally {
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
