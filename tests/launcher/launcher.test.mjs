import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const csc = [
  path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
  path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
].find((candidate) => fs.existsSync(candidate));
const skip = process.platform !== 'win32' || !csc;
const launcherScript = path.join(root, 'OFMP-Launcher.cmd');
let tempRoot;
let recorderExe;

const recorderSource = [
  'using System;',
  'using System.Diagnostics;',
  'using System.IO;',
  'using System.Text;',
  'class Recorder',
  '{',
  '    static int Main(string[] args)',
  '    {',
  '        string output = Environment.GetEnvironmentVariable("RECORDER_OUT");',
  '        if (string.IsNullOrEmpty(output)) return 2;',
  '        StringBuilder builder = new StringBuilder();',
  '        builder.Append("cwd=").Append(Environment.CurrentDirectory).Append("\\n");',
  '        builder.Append("count=").Append(args.Length).Append("\\n");',
  '        foreach (string arg in args)',
  '            builder.Append("arg=").Append(Convert.ToBase64String(Encoding.UTF8.GetBytes(arg))).Append("\\n");',
  '        builder.Append("exe=").Append(Convert.ToBase64String(Encoding.UTF8.GetBytes(Process.GetCurrentProcess().MainModule.FileName))).Append("\\n");',
  '        string runAsNode = Environment.GetEnvironmentVariable("ELECTRON_RUN_AS_NODE");',
  '        builder.Append("runasnode=").Append(runAsNode == null ? "<null>" : Convert.ToBase64String(Encoding.UTF8.GetBytes(runAsNode))).Append("\\n");',
  '        string pluginRoot = Environment.GetEnvironmentVariable("OFMP_PLUGIN_ROOT");',
  '        builder.Append("pluginroot=").Append(pluginRoot == null ? "<null>" : Convert.ToBase64String(Encoding.UTF8.GetBytes(pluginRoot))).Append("\\n");',
  '        File.WriteAllText(output, builder.ToString(), new UTF8Encoding(false));',
  '        return 0;',
  '    }',
  '}',
].join('\n');

function compileRecorder(target) {
  const sourcePath = target.replace(/\.exe$/i, '.cs');
  fs.writeFileSync(sourcePath, recorderSource);
  const result = spawnSync(csc, ['/nologo', '/target:winexe', '/optimize+', '/out:' + target, sourcePath], { stdio: 'inherit' });
  assert.equal(result.status, 0, 'recorder compilation failed');
}

function hasLowIntegrityLabel(file) {
  const listing = path.join(tempRoot, 'icacls-' + process.hrtime.bigint() + '.txt');
  const command = '"icacls "' + file + '" > "' + listing + '" 2>&1"';
  spawnSync('cmd.exe', ['/d', '/s', '/c', command], {
    stdio: 'ignore',
    timeout: 15000,
    windowsHide: true,
    windowsVerbatimArguments: true,
  });
  if (!fs.existsSync(listing)) return false;
  const text = fs.readFileSync(listing, 'utf8');
  fs.rmSync(listing, { force: true });
  return /Low Mandatory Level/i.test(text);
}

function launcherDirectory(parent, name) {
  const directory = path.join(parent, name);
  fs.mkdirSync(directory, { recursive: true });
  fs.copyFileSync(launcherScript, path.join(directory, 'OFMP-Launcher.cmd'));
  return directory;
}

function quoteForCmd(value) {
  if (!/[\s"]/.test(value)) return value;
  return '"' + value.replace(/"/g, '""') + '"';
}

function runLauncher(launcherDir, args, options = {}) {
  const output = options.output || path.join(launcherDir, 'recorder.out');
  const stageRoot = options.stageRoot || fs.mkdtempSync(path.join(tempRoot, 'stage-'));
  const env = {
    ...process.env,
    RECORDER_OUT: output,
    OFMP_LAUNCHER_NO_PAUSE: '1',
    OFMP_LAUNCHER_STAGE_ROOT: stageRoot,
  };
  if (options.forceStage) env.OFMP_LAUNCHER_STAGE_ALWAYS = '1';
  else delete env.OFMP_LAUNCHER_STAGE_ALWAYS;
  delete env.OFMP_PLUGIN_ROOT;
  if (options.env) Object.assign(env, options.env);
  if (options.pathPrefix) {
    let currentPath = '';
    for (const key of Object.keys(env)) {
      if (key.toLowerCase() === 'path') {
        currentPath = env[key];
        delete env[key];
      }
    }
    env.PATH = options.pathPrefix + ';' + currentPath;
  }
  delete env.OFMP_EXE;
  if (options.override !== undefined) env.OFMP_EXE = options.override;
  const launcher = path.join(launcherDir, 'OFMP-Launcher.cmd');
  const commandLine = '""' + launcher + '" ' + args.map(quoteForCmd).join(' ') + '"';
  const result = spawnSync('cmd.exe', ['/d', '/s', '/c', commandLine], {
    cwd: options.cwd || launcherDir,
    env,
    stdio: 'ignore',
    timeout: 15000,
    windowsHide: true,
    windowsVerbatimArguments: true,
  });
  return { ...result, output, stageRoot };
}

async function waitForOutput(file) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (fs.existsSync(file) && fs.statSync(file).size > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.fail('launched program did not write its arguments');
}

function readRecorder(file) {
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean);
  const decode = (line) => Buffer.from(line.slice(line.indexOf('=') + 1), 'base64').toString('utf8');
  const exeLine = lines.find((line) => line.startsWith('exe='));
  const runAsLine = lines.find((line) => line.startsWith('runasnode='));
  const pluginRootLine = lines.find((line) => line.startsWith('pluginroot='));
  return {
    cwd: lines.find((line) => line.startsWith('cwd=')).slice(4),
    count: Number(lines.find((line) => line.startsWith('count=')).slice(6)),
    args: lines.filter((line) => line.startsWith('arg=')).map((line) => Buffer.from(line.slice(4), 'base64').toString('utf8')),
    exe: decode(exeLine),
    runAsNode: runAsLine.endsWith('=<null>') ? null : decode(runAsLine),
    pluginRoot: pluginRootLine.endsWith('=<null>') ? null : decode(pluginRootLine),
  };
}

function samePath(left, right) {
  return path.resolve(left).toLowerCase() === path.resolve(right).toLowerCase();
}

const forwardedArguments = ['--flag', 'path with spaces\\map.ofmp', 'trailing\\', '中文地图.ofmp', 'tab\there'];

before(() => {
  if (skip) return;
  tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ofmp-launcher-'));
  recorderExe = path.join(tempRoot, 'recorder.exe');
  compileRecorder(recorderExe);
});

after(() => {
  if (tempRoot) fs.rmSync(tempRoot, { recursive: true, force: true });
});

test('cmd launcher finds release/native OFMP.exe from a higher directory and forwards every argument unchanged', { skip }, async () => {
  const repo = path.join(tempRoot, 'packaged');
  const launcherDir = launcherDirectory(path.join(repo, 'release'), 'launcher');
  const packagedDir = path.join(repo, 'release', 'native', 'OFMP-win32-x64');
  fs.mkdirSync(packagedDir, { recursive: true });
  fs.copyFileSync(recorderExe, path.join(packagedDir, 'OFMP.exe'));
  const workingDirectory = path.join(tempRoot, 'packaged-cwd');
  fs.mkdirSync(workingDirectory, { recursive: true });
  const run = runLauncher(launcherDir, forwardedArguments, { cwd: workingDirectory });
  assert.equal(run.status, 0);
  await waitForOutput(run.output);
  const recorded = readRecorder(run.output);
  assert.equal(recorded.cwd, workingDirectory);
  assert.equal(recorded.count, forwardedArguments.length);
  assert.deepEqual(recorded.args, forwardedArguments);
  assert.ok(samePath(recorded.pluginRoot, packagedDir), 'the plugin root defaults to the discovered program folder');
});

test('cmd launcher prefers OFMP.exe beside itself', { skip }, async () => {
  const directory = launcherDirectory(tempRoot, 'beside');
  fs.copyFileSync(recorderExe, path.join(directory, 'OFMP.exe'));
  const args = ['one.ofmp'];
  const run = runLauncher(directory, args);
  assert.equal(run.status, 0);
  await waitForOutput(run.output);
  const recorded = readRecorder(run.output);
  assert.deepEqual(recorded.args, args);
  assert.ok(samePath(recorded.pluginRoot, directory), 'the plugin root points at the folder beside the launcher');
});

test('cmd launcher stages development Electron and prepends the app directory', { skip }, async () => {
  const app = path.join(tempRoot, 'dev-app');
  const launcherDir = launcherDirectory(path.join(app, 'release'), 'launcher');
  fs.mkdirSync(path.join(app, 'electron'), { recursive: true });
  fs.writeFileSync(path.join(app, 'electron', 'main.cjs'), '');
  const electronDir = path.join(app, 'node_modules', 'electron', 'dist');
  fs.mkdirSync(electronDir, { recursive: true });
  fs.copyFileSync(recorderExe, path.join(electronDir, 'electron.exe'));
  const args = ['dev.ofmp'];
  const run = runLauncher(launcherDir, args, { forceStage: true });
  assert.equal(run.status, 0);
  await waitForOutput(run.output);
  const recorded = readRecorder(run.output);
  assert.deepEqual(recorded.args, [app, ...args]);
  assert.ok(recorded.exe.toLowerCase().startsWith(run.stageRoot.toLowerCase() + path.sep), 'Electron runs from the staged copy');
  assert.ok(fs.existsSync(path.join(run.stageRoot, 'electron', 'electron.exe')));
  assert.ok(samePath(recorded.pluginRoot, app), 'staging keeps the plugin root at the development app folder');
});

test('OFMP_EXE overrides discovery and rejects a missing file', { skip }, async () => {
  const directory = launcherDirectory(tempRoot, 'override');
  const overrideApp = path.join(tempRoot, 'override-app');
  fs.mkdirSync(overrideApp, { recursive: true });
  const overrideExe = path.join(overrideApp, 'OFMP.exe');
  fs.copyFileSync(recorderExe, overrideExe);
  const run = runLauncher(directory, ['override.ofmp'], { override: overrideExe });
  assert.equal(run.status, 0);
  await waitForOutput(run.output);
  const recorded = readRecorder(run.output);
  assert.deepEqual(recorded.args, ['override.ofmp']);
  assert.ok(samePath(recorded.pluginRoot, overrideApp), 'the plugin root follows an OFMP_EXE override');

  const missing = runLauncher(directory, [], { override: path.join(tempRoot, 'missing.exe') });
  assert.equal(missing.status, 2);
});

test('cmd launcher installs missing dependencies and starts development Electron', { skip }, async () => {
  const app = path.join(tempRoot, 'bootstrap-app');
  const launcherDir = launcherDirectory(app, 'launcher');
  fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({
    name: 'ofmp',
    main: 'electron/main.cjs',
    scripts: { start: 'electron .' },
  }));
  fs.mkdirSync(path.join(app, 'electron'), { recursive: true });
  fs.writeFileSync(path.join(app, 'electron', 'main.cjs'), '');

  const fakeBin = path.join(tempRoot, 'fake-bin-success');
  fs.mkdirSync(fakeBin, { recursive: true });
  const marker = path.join(tempRoot, 'npm-install-success.txt');
  const electronDist = path.join(app, 'node_modules', 'electron', 'dist');
  fs.writeFileSync(path.join(fakeBin, 'npm.cmd'), [
    '@echo off',
    'echo %* > ' + JSON.stringify(marker),
    'if not exist ' + JSON.stringify(electronDist) + ' mkdir ' + JSON.stringify(electronDist),
    'copy /Y ' + JSON.stringify(recorderExe) + ' ' + JSON.stringify(path.join(electronDist, 'electron.exe')) + ' >nul',
    'exit /b 0',
  ].join('\r\n'));

  const args = ['auto.ofmp'];
  const run = runLauncher(launcherDir, args, { pathPrefix: fakeBin });
  assert.equal(run.status, 0);
  await waitForOutput(run.output);
  assert.match(fs.readFileSync(marker, 'utf8'), /install/);
  const recorded = readRecorder(run.output);
  assert.deepEqual(recorded.args, [app, ...args]);
  assert.ok(samePath(recorded.pluginRoot, app), 'the plugin root points at the application folder');
});

test('cmd launcher reports npm install failure with exit code 4', { skip }, () => {
  const app = path.join(tempRoot, 'bootstrap-fail-app');
  const launcherDir = launcherDirectory(app, 'launcher');
  fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({
    name: 'ofmp',
    main: 'electron/main.cjs',
  }));
  fs.mkdirSync(path.join(app, 'electron'), { recursive: true });
  fs.writeFileSync(path.join(app, 'electron', 'main.cjs'), '');

  const fakeBin = path.join(tempRoot, 'fake-bin-failure');
  fs.mkdirSync(fakeBin, { recursive: true });
  const marker = path.join(tempRoot, 'npm-install-failure.txt');
  fs.writeFileSync(path.join(fakeBin, 'npm.cmd'), [
    '@echo off',
    'echo %* > ' + JSON.stringify(marker),
    'exit /b 7',
  ].join('\r\n'));

  const run = runLauncher(launcherDir, [], { pathPrefix: fakeBin });
  assert.equal(run.status, 4);
  assert.ok(fs.existsSync(marker), 'npm install was attempted');
});

test('cmd launcher exits with code 2 when no OFMP target exists', { skip }, () => {
  const directory = launcherDirectory(tempRoot, 'empty');
  const run = runLauncher(directory, []);
  assert.equal(run.status, 2);
  assert.ok(fs.existsSync(run.output) === false, 'no target program was started');
});

test('cmd launcher detects a low-integrity target and stages it automatically', { skip }, async (t) => {
  const app = launcherDirectory(tempRoot, 'low-auto-package');
  fs.mkdirSync(path.join(app, 'resources'), { recursive: true });
  fs.writeFileSync(path.join(app, 'resources', 'app.asar'), 'fake archive');
  fs.copyFileSync(recorderExe, path.join(app, 'OFMP.exe'));
  if (!hasLowIntegrityLabel(path.join(app, 'OFMP.exe'))) {
    t.skip('target files carry no low-integrity label on this host');
    return;
  }
  const run = runLauncher(app, ['auto.ofmp']);
  assert.equal(run.status, 0);
  await waitForOutput(run.output);
  const recorded = readRecorder(run.output);
  assert.deepEqual(recorded.args, ['auto.ofmp']);
  assert.ok(recorded.exe.toLowerCase().startsWith(run.stageRoot.toLowerCase() + path.sep), 'the low-integrity target runs from the staged copy');
  assert.ok(samePath(recorded.pluginRoot, app), 'the low-integrity staged copy keeps the original plugin root');
});

test('cmd launcher stages a packaged runtime and clears ELECTRON_RUN_AS_NODE', { skip }, async () => {
  const app = launcherDirectory(tempRoot, 'staged-package');
  fs.mkdirSync(path.join(app, 'resources'), { recursive: true });
  fs.writeFileSync(path.join(app, 'resources', 'app.asar'), 'fake archive');
  fs.copyFileSync(recorderExe, path.join(app, 'OFMP.exe'));
  const run = runLauncher(app, ['staged.ofmp'], {
    forceStage: true,
    env: { ELECTRON_RUN_AS_NODE: '1' },
  });
  assert.equal(run.status, 0);
  await waitForOutput(run.output);
  const recorded = readRecorder(run.output);
  assert.deepEqual(recorded.args, ['staged.ofmp']);
  assert.equal(recorded.runAsNode, null, 'ELECTRON_RUN_AS_NODE is cleared before launch');
  assert.ok(recorded.exe.toLowerCase().startsWith(run.stageRoot.toLowerCase() + path.sep), 'the packaged app runs from the staged copy');
  assert.ok(fs.existsSync(path.join(run.stageRoot, 'app', 'resources', 'app.asar')));
  assert.ok(samePath(recorded.pluginRoot, app), 'the staged app still scans Local-plugin beside the original program');
});

test('cmd launcher preserves an explicit OFMP_PLUGIN_ROOT', { skip }, async () => {
  const app = launcherDirectory(tempRoot, 'custom-plugin-root-app');
  fs.mkdirSync(path.join(app, 'resources'), { recursive: true });
  fs.writeFileSync(path.join(app, 'resources', 'app.asar'), 'fake archive');
  fs.copyFileSync(recorderExe, path.join(app, 'OFMP.exe'));
  const customRoot = path.join(tempRoot, 'custom plugin root');
  fs.mkdirSync(customRoot, { recursive: true });
  const run = runLauncher(app, [], {
    forceStage: true,
    env: { OFMP_PLUGIN_ROOT: customRoot },
  });
  assert.equal(run.status, 0);
  await waitForOutput(run.output);
  const recorded = readRecorder(run.output);
  assert.ok(samePath(recorded.pluginRoot, customRoot), 'an explicitly configured plugin root is not replaced (got ' + JSON.stringify(recorded.pluginRoot) + ')');
});