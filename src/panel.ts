import * as vscode from 'vscode';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

export function html(context: Pick<vscode.ExtensionContext, 'extensionUri'>, webview: vscode.Webview) {
  const resource = (name: string) => vscode.Uri.joinPath(context.extensionUri, 'webview', name);
  return readFileSync(resource('index.html').fsPath, 'utf8')
    .replaceAll('__SOURCE__', webview.cspSource)
    .replaceAll('__NONCE__', randomBytes(20).toString('hex'))
    .replace('__MAPCSS__', webview.asWebviewUri(resource('overview.css')).toString())
    .replace('__GITCSS__', webview.asWebviewUri(resource('history.css')).toString())
    .replace('__SETTINGS_CSS__', webview.asWebviewUri(resource('settings.css')).toString())
    .replace('__SETTINGS_JS__', webview.asWebviewUri(resource('settings.js')).toString())
    .replace('__MODELS_JS__', webview.asWebviewUri(resource('models.js')).toString())
    .replace('__MAPJS__', webview.asWebviewUri(resource('overview.js')).toString())
    .replace('__REVIEW_JS__', webview.asWebviewUri(resource('review.js')).toString())
    .replace('__GITJS__', webview.asWebviewUri(resource('history.js')).toString())
    .replace('__CSS__', webview.asWebviewUri(resource('style.css')).toString())
    .replace('__JS__', webview.asWebviewUri(resource('app.js')).toString());
}
