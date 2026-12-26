// Use actual temporary files and inject only the subset normally provided by
// the extension host; restore module loading immediately after the import.
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const uri = (fsPath) => ({ scheme: 'file', fsPath, toString: () => fsPath });
const type = (item) => (item.isSymbolicLink() ? 64 : item.isDirectory() ? 2 : 1);
const vscode = {
  Uri: { joinPath: (root, ...parts) => uri(path.join(root.fsPath, ...parts)) },
  FileType: { File: 1, Directory: 2, SymbolicLink: 64 },
  FilePermission: { Readonly: 1 },
  CancellationError: class CancellationError extends Error {},
  workspace: {
    isTrusted: true,
    textDocuments: [],
    fs: {
      stat: async (file) => {
        try {
          const stat = await fs.lstat(file.fsPath);
          return { type: type(stat), size: stat.size };
        } catch (error) {
          if (error.code === 'ENOENT') error.code = 'FileNotFound';
          throw error;
        }
      },
      readDirectory: async (folder) =>
        (await fs.readdir(folder.fsPath, { withFileTypes: true })).map((item) => [
          item.name.normalize('NFC'),
          type(item),
        ]),
      readFile: (file) => fs.readFile(file.fsPath),
      writeFile: (file, data) => fs.writeFile(file.fsPath, data),
      rename: (from, to) => fs.rename(from.fsPath, to.fsPath),
      delete: (file) => fs.unlink(file.fsPath),
    },
  },
};

function loadWithVSCode(name) {
  const load = Module._load;
  try {
    Module._load = function (id, ...rest) {
      return id === 'vscode' ? vscode : load.call(this, id, ...rest);
    };
    return require(name);
  } finally {
    Module._load = load;
  }
}

async function fixture(t, files) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'better-tree-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(root, name);
    await fs.mkdir(content === null ? file : path.dirname(file), { recursive: true });
    if (content !== null) await fs.writeFile(file, content);
  }
  return uri(root);
}

module.exports = { fixture, loadWithVSCode, vscode };
