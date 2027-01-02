// Exercise the shipped modules directly. No editor, user profile or global service.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { createRequire } = require('node:module');
const { dirname, join, resolve } = require('node:path');
const { test } = require('node:test');
const { pathToFileURL } = require('node:url');

test('one VSIX supports local discovery, verified download, updates and shared multilingual navigation',
  { timeout: 145000 }, async t => {
    const windows = process.platform === 'win32';
    const home = fs.mkdtempSync(join(windows ? require('node:os').tmpdir() : '/tmp', 'one-vsix-'));
    process.env.LOCALAPPDATA = home;
    process.env.HOME = home;
    process.env.ONE_LSP_INDEX_CACHE = join(home, 'index');
    process.env.ONE_LSP_CACHE = join(home, 'cache');
    const binary = windows ? 'one-lsp.exe' : 'one-lsp';
    const exe = join(home, windows ? 'one-lsp' : '.local/share/one-lsp', binary);
    const run = (...args) => execFileSync(exe, args, { encoding: 'utf8', timeout: 20000 }).trim();
    const status = () => JSON.parse(run('service', 'status'));
    const connections = [];
    t.after(() => {
      for (const { rpc, reader } of connections) { rpc.dispose(); reader.destroy(); }
      try { run('service', 'stop'); } catch {}
      fs.rmSync(home, { recursive: true, force: true, maxRetries: 8 });
    });
    function unpack(vsix, name) {
      if (fs.statSync(vsix).isDirectory()) return join(resolve(vsix), 'extension');
      const dir = join(home, name);
      execFileSync('unzip', ['-q', resolve(vsix), '-d', dir]);
      return join(dir, 'extension');
    }
    const client = unpack(process.argv[2], 'client package');
    const use = createRequire(join(client, 'extension.js'));
    const { findServer, workspaceTransport } = use('./shared');
    const { enabledLanguages, suffixSources } = use('./activation');
    const { installer, installServer } = use('./download');
    const { management } = use('./management');
    const translate = use('./i18n').translator('en');
    const release = use('./server-release.json');
    const platform = process.platform + '-' + process.arch;
    const archive = process.argv[3];
    assert(archive, 'Pass a release ZIP for ' + platform);
    assert(!fs.existsSync(join(client,'bin')));
    assert.equal(release.bundle, undefined);
    // Local source builds can differ from the published bytes. Only this test
    // harness can inject a fixture pin, never configuration in a workspace.
    const manifest = structuredClone(release);
    if (process.argv[4] === '--local-build') {
      manifest.version = (await import('./server-version.mjs')).serverVersion();
      manifest.sha256[platform] = createHash('sha256').update(fs.readFileSync(archive)).digest('hex');
    }
    const commands = {};
    let custom, consent = false, policy = 'never', downloads = 0, prompts = 0;
    const fetchStream = url => {
      assert.equal(url, 'https://github.com/polymorphicat/one-lsp/releases/download/v' +
        manifest.version + '/one-lsp-' + platform + '.zip');
      downloads++;
      return fs.createReadStream(archive);
    };
    const api = {
      env: { language: 'en' }, extensions:{getExtension:assert.fail},
      ProgressLocation:{Notification:1},
      commands: { registerCommand(id, handler) { commands[id]=handler; } },
      window: {
        showErrorMessage: assert.fail,
        showInformationMessage: async (text,option) => {
          if (!option) return;
          assert.equal(option,translate('download.accept'));
          assert(text.includes(platform) && text.includes(release.version));
          prompts++;
          if (consent) return option;
        },
        showWarningMessage: async (_, opts, choice) => {
          assert.equal(opts.modal, true);
          if (consent) return choice;
        },
        withProgress: (_,work) => work({},{onCancellationRequested:()=>({dispose(){}})}),
      },
      workspace: {
        isTrusted: true,
        getConfiguration: () => ({ inspect: key => ({
          globalValue: {serverPath: custom, serverDownload:policy}[key],
        }) }),
      },
    };
    const install = installer(api, translate, (workspace,signal,options) =>
      installServer(workspace,signal,{...options,manifest,fetchStream}));
    const events = [];
    const session = {wake:async()=>{},detach:async()=>{},setRemoved:removed=>events.push(removed)};
    const service = {name:'test',unregister:async()=>events.push('unregistered')};
    management(api,translate,install,session,{service});
    const update = commands['one-lsp.updateServer'];
    const remove = commands['one-lsp.uninstallServer'];
    const languages = enabledLanguages(api.extensions, api.workspace);
    assert.equal(languages.length, 27);
    assert.equal(await findServer(api), undefined);
    assert(!fs.existsSync(exe), 'command registration should not provision an executable');
    api.workspace.isTrusted = false;
    assert.equal(await install(false),undefined);
    assert(!fs.existsSync(exe));
    assert.deepEqual(enabledLanguages(api.extensions, api.workspace), []);
    api.workspace.isTrusted = true;
    assert.equal(await install(false),undefined);
    await commands['one-lsp.installServer']();
    assert.equal(prompts,0);
    assert.equal(downloads,0);
    policy = 'ask';
    assert.equal(await install(false),undefined);
    assert.equal(prompts,1);
    assert.equal(downloads,0);
    assert(!fs.existsSync(exe));

    const bad = {...manifest,sha256:{...manifest.sha256,[platform]:'0'.repeat(64)}};
    await assert.rejects(installServer(api.workspace, undefined, {manifest:bad,fetchStream}),/SHA-256/);
    assert(!fs.existsSync(exe));
    consent = true;
    assert.deepEqual(await Promise.all([install(false),install(false)]),[exe,exe]);
    assert.equal(prompts,2);
    assert.equal(downloads,2); // One rejection above and a shared download.
    assert.equal(run('--version'), manifest.version);
    assert.equal(status().running, false);
    const external = join(home, windows ? 'external server.exe' : 'external server');
    fs.copyFileSync(exe, external);
    fs.chmodSync(external, 0o755);
    custom = external;
    assert.equal(await findServer(api),external);
    assert.equal(await install(false),external);
    custom = undefined;
    assert.equal(await install(false),exe);
    assert.equal(downloads,2);
    consent = false;
    const previous = fs.statSync(exe).ino;
    assert.equal(await findServer(api),exe);
    await commands['one-lsp.installServer']();
    await update();
    assert.equal(fs.statSync(exe).ino, previous);
    consent = true;
    custom = external;
    await update();
    assert.equal(fs.statSync(exe).ino, previous);
    custom = undefined;
    await update();
    assert.notEqual(fs.statSync(exe).ino, previous);
    assert(!status().running, 'updating an idle installation must not start it');
    const oldPID = JSON.parse(run('service','ensure')).pid;
    await update();
    assert(status().running);
    assert.notEqual(status().pid,oldPID);

    // Connect one client via each executable. Both should see the same process.
    const { createMessageConnection, StreamMessageReader, StreamMessageWriter } = use('vscode-jsonrpc/node');
    const root = join(home, 'sample');
    fs.mkdirSync(root);
    const source = join(root, 'A.kt'), target = join(root, 'B.kt');
    const text = 'package demo\nfun caller() = answer()\n';
    fs.writeFileSync(source, text);
    fs.writeFileSync(target, 'package demo\nfun answer() = 42\n');
    // Cross-file definitions in every default language. Also exercise the
    // suffix selectors with plain text in the second workspace session.
    fs.writeFileSync(join(root, 'go.mod'), 'module example.org/demo\n\ngo 1.23\n');
    const examples = [
      ['go', 'paint.go', 'package demo\nfunc Shade(n int) int { return n + 1 }',
        'brush.go', 'package demo\nfunc Paint() int { return Shade(2) }', 'Shade'],
      ['java', 'Color.java', 'package demo;\nclass Color { static int hue() { return 7; } }',
        'Brush.java', 'package demo;\nclass Brush { int paint() { return Color.hue(); } }', 'hue'],
      ['typescript', 'palette.ts', 'export function mix(n: number) { return n + 1 }',
        'draw.ts', 'import {mix} from "./palette";\nexport const tone = mix(2)', 'mix'],
      ['javascript', 'label.js', 'export function label() { return "one" }',
        'view.js', 'import {label} from "./label.js";\nconst text = label()', 'label'],
      ['python', 'pkg/helpers.py', 'def greet():\n    return "one"\n',
        'pkg/main.py', 'from .helpers import greet\nprint(greet())', 'greet'],
      ['c', 'hello.h', '#pragma once\nint hello(void);',
        'main.c', '#include "hello.h"\nint main(void){ return hello(); }', 'hello'],
      ['cpp', 'include/demo/math.hpp', 'namespace calc { inline int add(int a,int b){return a+b;} }',
        'main.cpp', '#include <demo/math.hpp>\nint main(){ return calc::add(1,2); }', 'add'],
      ['rust', 'src/tools.rs', 'pub fn ping() {}',
        'src/main.rs', 'mod tools;\nfn main(){ tools::ping(); }', 'ping'],
      ['csharp', 'Math/Tools.cs', 'namespace Demo.Core { public class Tools { public static int Add(int x) => x+1; } }',
        'Entry.cs', 'using Demo.Core;\nnamespace Other; class Entry { int Run() => Tools.Add(1); }', 'Add'],
      ['php', 'lib/api.php', '<?php namespace Demo;\nfunction greet() { return "hello"; }',
        'app.php', '<?php use function Demo\\greet;\necho greet();', 'greet'],
      ['shellscript', 'lib.sh', 'hello() { echo "$1"; }\n',
        'run.sh', '#!/bin/bash\nsource ./lib.sh\nhello world', 'hello'],
      ['scala', 'Palette.scala', 'package demo\nobject Palette { def shade(n: Int): Int = n + 1 }',
        'Paint.scala', 'package demo\nobject Paint { def draw(): Int = Palette.shade(2) }', 'shade'],
      ['zig', 'helper.zig', 'pub fn twice(x: i32) i32 { return x * 2; }',
        'caller.zig', 'const m = @import("helper.zig");\npub fn answer() i32 { return m.twice(21); }', 'twice'],
      ['lua', 'helper.lua', 'local M = {}\nfunction M.twice(x) return x * 2 end\nreturn M',
        'caller.lua', 'local m = require("helper")\nlocal answer = m.twice(21)', 'twice'],
      ['dart', 'helper.dart', 'int twice(int x) => x * 2;',
        'caller.dart', "import 'helper.dart';\nint answer() => twice(21);", 'twice'],
      ['groovy', 'helper.groovy', 'package sample\nclass Numbers { static int twice(int x) { return x * 2 } }',
        'caller.groovy', 'package sample\nclass Caller { int answer() { return Numbers.twice(21) } }', 'twice'],
      ['ruby', 'lib/ink.rb', 'module Ink\n  def self.tint(n)\n    n + 1\n  end\nend',
        'canvas.rb', "require_relative 'lib/ink'\nputs Ink.tint(2)", 'tint'],
      ['r', 'lib/ink.r', 'tone.mix <- function(n) n + 1',
        'canvas.R', "source('lib/ink.r')\nresult <- tone.mix(2)", 'tone.mix'],
      ['swift', 'Sources/Ink/Color.swift', 'public func tint(_ n: Int) -> Int { n + 1 }',
        'Sources/App/Canvas.swift', 'import Ink\nfunc paint() -> Int { Ink.tint(2) }', 'tint'],
      ['sql', 'schema.sql', 'CREATE TABLE art.hues (code INTEGER);',
        'report.sql', 'SELECT a.code FROM art.hues AS a;', 'hues'],
      ['powershell', 'lib/ink.ps1', 'function Set-Tone($n) { $n + 1 }',
        'canvas.ps1', '. "$PSScriptRoot/lib/ink.ps1"\nSet-Tone 2', 'Set-Tone'],
      ['perl', 'lib/Art/Ink.pm', 'package Art::Ink;\nsub tint { return 4; }\n1;',
        'canvas.pl', 'use Art::Ink;\nmy $v = Art::Ink::tint();', 'tint'],
      ['elixir', 'lib/ink.ex', 'defmodule Ink do\n  def tint(n), do: n + 1\nend',
        'canvas.exs', 'IO.puts(Ink.tint(2))', 'tint'],
      ['haskell', 'Ink.hs', 'module Ink where\ntint n = n + 1',
        'Main.hs', 'module Main where\nimport Ink (tint)\nmain = print (tint 2)', 'tint'],
      ['julia', 'lib/ink.jl', 'module Ink\nfunction tint(n)\n    n + 1\nend\nend',
        'canvas.jl', 'include("lib/ink.jl")\nresult = Ink.tint(2)', 'tint'],
      ['clojure', 'src/art/ink.clj', '(ns art.ink)\n(defn tint [n] (inc n))',
        'src/art/canvas.clj', '(ns art.canvas (:require [art.ink :refer [tint]]))\n(def result (tint 2))', 'tint'],
    ];
    assert.deepEqual(['kotlin', ...examples.map(row => row[0])].sort(), [...languages].sort());
    for (const [, file, declaration, from, caller] of examples) {
      for (const [path, contents] of [[file, declaration], [from, caller]]) {
        fs.mkdirSync(dirname(join(root, path)), { recursive: true });
        fs.writeFileSync(join(root, path), contents);
      }
    }
    const uri = pathToFileURL(source).href;
    async function open(executable, plainText = false) {
      const { reader, writer } = await workspaceTransport(executable, new AbortController().signal, translate)();
      const rpc = createMessageConnection(new StreamMessageReader(reader), new StreamMessageWriter(writer));
      connections.push({ rpc, reader });
      rpc.listen();
      const init = await rpc.sendRequest('initialize', {
        processId: process.pid, rootUri: pathToFileURL(root).href, capabilities: {},
        initializationOptions: { indexMode: 'onDemand', languages },
      });
      await rpc.sendNotification('initialized', {});
      await rpc.sendNotification('textDocument/didOpen', { textDocument: { uri, text, version: 1, languageId: 'kotlin' } });
      const found = await rpc.sendRequest('textDocument/definition',
        { textDocument: { uri }, position: { line: 1, character: 16 } });
      assert.deepEqual(found.map(d => [d.uri, d.range.start.line]), [[pathToFileURL(target).href, 1]]);
      for (const [id, file, declaration, from, caller, symbol] of examples) {
        const uri = pathToFileURL(join(root, from)).href;
        const languageId = plainText && Object.hasOwn(suffixSources, id) ? 'plaintext' : id;
        await rpc.sendNotification('textDocument/didOpen', { textDocument: { uri, text: caller, version: 1, languageId } });
        const prefix = caller.slice(0, caller.lastIndexOf(symbol)).split('\n');
        const position = { line: prefix.length - 1, character: prefix.at(-1).length };
        const result = await rpc.sendRequest('textDocument/definition', { textDocument: { uri }, position });
        const expected = pathToFileURL(join(root, file)).href;
        const line = declaration.slice(0, declaration.indexOf(symbol)).split('\n').length - 1;
        assert.deepEqual(result.map(d => [d.uri, d.range.start.line]), [[expected, line]], id);
      }
      return init.serverInfo.pid;
    }
    const [a, b] = await Promise.all([open(external), open(exe, true)]);
    assert.equal(a, b);
    assert.equal(status().workspaceSessions, 2);
    assert.equal(status().pid, a);
    await remove();
    assert(fs.existsSync(exe) && !events.includes('unregistered'));
    for (const {rpc,reader} of connections.splice(0)) { rpc.dispose(); reader.destroy(); }
    for (let i=0; i<50 && status().workspaceSessions; i++) await new Promise(resolve => setTimeout(resolve,60));
    await remove();
    assert.deepEqual(events.slice(-2),['unregistered',true]);
    assert(!fs.existsSync(exe));
    assert(fs.existsSync(external));
    custom = external;
    assert.equal(await install(false),external);
    assert(!fs.existsSync(exe));
    custom = undefined;
    const previousDownloads = downloads;
    await commands['one-lsp.installServer']();
    assert.equal(downloads,previousDownloads + 1);
    assert.equal(prompts,2);
    assert(fs.existsSync(exe));
    assert.equal(status().running,false);
  });
