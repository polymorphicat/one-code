const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const { join } = require('node:path');
const { translator } = require('../i18n');
const { userService } = require('../registration');
const { management } = require('../management');
const { binary, serviceDirectory, notices } = require('../runtime');

async function home(t) {
  const dir = await fs.mkdtemp(join(os.tmpdir(),'one-lsp actions-'));
  const name = process.platform === 'win32' ? 'LOCALAPPDATA' : 'HOME';
  const prev = process.env[name];
  process.env[name] = dir;
  t.after(async () => {
    if (prev === undefined) delete process.env[name];
    else process.env[name] = prev;
    await fs.rm(dir,{recursive:true,force:true});
  });
  return dir;
}

test('service managers only manage per-user jobs and leave unrelated files alone', async t => {
  const root = await home(t);
  const file = join(root,'user & 30%','one-lsp');
  const calls = [];
  let loaded = false;
  const run = async (tool,args) => {
    calls.push([tool,...args]);
    if (args[0] === 'print' && !loaded) throw Object.assign(Error('not loaded'),{code:113});
    if (args[0] === 'bootstrap') loaded = true;
  };
  const linux = userService(file,{platform:'linux',run,home:root,env:{}});
  const path = join(root,'.config/systemd/user/com.polymorphicat.one-lsp.service');
  await linux.unregister();
  assert.equal(calls.length,0);
  await linux.register();
  const unit = await fs.readFile(path,'utf8');
  assert.match(unit,/30%%.*" service run/);
  assert.match(unit,/Restart=no/);
  assert(!unit.includes('WantedBy'));
  assert(await linux.registered());
  assert(!calls.some(c=>c.includes('start')));
  await linux.start();
  await linux.register();
  await linux.unregister();
  assert(calls.every(([tool,scope]) => tool==='/usr/bin/systemctl' && scope==='--user'));
  assert(calls.some(c=>c.includes('start')));
  assert(!calls.some(c=>c.includes('enable')));
  assert(!await linux.registered());
  await assert.rejects(fs.access(path),{code:'ENOENT'});
  await fs.writeFile(path,'different job');
  await assert.rejects(linux.register(),/different/);
  await assert.rejects(linux.unregister(),/different/);
  assert.equal(await fs.readFile(path,'utf8'),'different job');
  calls.length = 0;
  const mac = userService(file,{platform:'darwin',run,home:root,uid:501});
  await mac.register();
  const plist = calls.find(c=>c[1]==='bootstrap')[3];
  const xml = await fs.readFile(plist,'utf8');
  assert.match(xml,/user &amp; 30%/);
  assert.match(xml,/KeepAlive<\/key><false/);
  assert.match(xml,/RunAtLoad<\/key><false/);
  assert(!calls.some(c=>c.includes('kickstart')));
  await mac.start();
  assert(calls.some(c=>c.includes('kickstart')));
  await mac.register();
  assert.equal(calls.filter(c=>c[1]==='bootstrap').length,1);
  await mac.unregister();
  assert.deepEqual(calls.at(-1),['/bin/launchctl','bootout','gui/501/com.polymorphicat.one-lsp']);
  await assert.rejects(fs.access(plist),{code:'ENOENT'});
});

test('registration failure rolls back a new unit, unregister failure preserves it', async t => {
  const root = await home(t);
  const file = join(root,'one-lsp');
  let failure = 'daemon-reload';
  const service = userService(file,{platform:'linux',home:root,env:{},run:async (_,args) => {
    if (args.includes(failure)) throw Error('manager unavailable');
  }});
  const path = join(root,'.config/systemd/user/com.polymorphicat.one-lsp.service');
  await assert.rejects(service.register(),/unavailable/);
  await assert.rejects(fs.access(path),{code:'ENOENT'});
  failure = '';
  await service.register();
  failure = 'daemon-reload';
  await assert.rejects(service.unregister(),/unavailable/);
  await fs.access(path);
});

test('Windows registers a triggerless limited task with the path outside the script', async t => {
  const root = await home(t);
  const calls = [];
  const file = join(root, "a $b's one-lsp.exe");
  const task = userService(file, {platform:'win32', env:{SystemRoot:'C:\\Windows'},
    run:async (tool,args,opts) => calls.push({tool,args,env:opts.env})});
  await task.register();
  assert(await task.registered());
  await task.start();
  await task.unregister();
  assert(!await task.registered());
  assert.deepEqual(calls.map(c=>c.env.ONE_LSP_OPERATION), ['add','start','remove']);
  for (const c of calls) {
    assert.equal(c.env.ONE_LSP_TARGET,file);
    assert(!c.args.join(' ').includes(file));
    assert.doesNotMatch(c.args.at(-1),/-AtLogOn|-Trigger/);
    assert.match(c.args.at(-1),/Start-ScheduledTask/);
    assert.match(c.args.at(-1),/-LogonType Interactive -RunLevel Limited/);
    assert.match(c.args.at(-1),/Unregister-ScheduledTask/);
    assert.match(c.args.at(-1),/service ensure/);
  }
});

async function fixture(ctx) {
  const dir = await home(ctx);
  const file = join(serviceDirectory(),binary);
  const other = join(dir,'other app',binary);
  const calls = [];
  const commands = {};
  const state = {consent:true, config:undefined, sessions:0, unregisterError:false};
  const vscode = {
    commands:{registerCommand:(id,fn) => {commands[id.split('.')[1]]=fn;}},
    ConfigurationTarget:{Global:1},
    workspace:{isTrusted:true,getConfiguration:()=>({
      inspect:()=>({globalValue:state.config}),
      update:async(key,value,scope)=>{assert.equal(key,'serverPath');assert.equal(scope,1);state.config=value;},
    })},
    window:{
      showOpenDialog:async()=>[{fsPath:other}],
      showWarningMessage:async(_,opts,choice)=>{ assert.equal(opts.modal,true); return state.consent ? choice : undefined; },
      showInformationMessage:()=>{}, showErrorMessage:msg=>calls.push(msg),
    },
  };
  const install = async explicit => {
    assert(explicit);
    calls.push('install');
    await fs.mkdir(serviceDirectory(),{recursive:true});
    await fs.writeFile(file,'program',{mode:0o755});
    await fs.writeFile(join(serviceDirectory(),notices),'notices');
    return file;
  };
  const service = {name:'test',register:async()=>calls.push('register'),unregister:async()=>{
    calls.push('unregister');
    if(state.unregisterError) throw Error('unavailable');
  }};
  const session = {setRemoved:value=>{state.removed=value;},wake:async()=>calls.push('wake'),detach:async()=>calls.push('detach'),switchTo:async p=>calls.push(p)};
  management(vscode,translator('en'),install,session,{service,inspect:async p=>{
    await fs.access(p);
    return {running:true,workspaceSessions:state.sessions,snapshotSessions:0};
  },control:async(_,args)=>calls.push(args[1])});
  return {commands,calls,file,other,state,vscode};
}

test('download, register separately or together, and remove only the default server', async t => {
  const {commands,calls,file,other,state,vscode} = await fixture(t);
  vscode.workspace.isTrusted = false;
  for (const action of Object.values(commands)) await action();
  vscode.workspace.isTrusted = true;
  await commands.registerServer();
  assert.deepEqual(calls,[]);
  await commands.installServer();
  assert.deepEqual(calls,['install','wake']);
  await commands.registerServer();
  assert.equal(calls.filter(c=>c==='install').length,1);
  await commands.unregisterServer();
  await fs.access(file);
  await commands.installAndRegisterServer();
  assert.deepEqual(calls.slice(-3),['install','register','wake']);
  await fs.mkdir(join(other,'..'));
  await fs.writeFile(other,'external');
  state.consent = false;
  await commands.selectServer();
  assert.equal(state.config,undefined);
  await commands.uninstallServer();
  await fs.access(file);
  state.consent = true;
  await commands.selectServer();
  assert.equal(state.config,other);
  assert.equal(calls.at(-1),other);
  const cache = join(serviceDirectory(),'cache');
  await fs.writeFile(cache,'preserve');
  await commands.uninstallServer();
  assert.deepEqual(calls.slice(-3),['detach','unregister','stop']);
  assert.equal(state.removed,true);
  assert.equal(await fs.readFile(other,'utf8'),'external');
  assert.equal(await fs.readFile(cache,'utf8'),'preserve');
  assert.equal(state.config,other);
  await assert.rejects(fs.access(file),{code:'ENOENT'});
  await assert.rejects(fs.access(join(serviceDirectory(),notices)),{code:'ENOENT'});
  await commands.installServer();
  assert.equal(state.removed,false);
});

test('connected clients and failed unregistration protect the installation', async t => {
  const {commands,calls,file,state} = await fixture(t);
  await commands.installAndRegisterServer();
  state.sessions = 1;
  await commands.uninstallServer();
  await fs.access(file);
  assert(!calls.includes('unregister'));
  state.sessions = 0;
  state.unregisterError = true;
  await commands.uninstallServer();
  await fs.access(file);
  assert(!calls.includes('stop'));
  assert.equal(state.removed,false);
  assert.match(calls.at(-1),/unavailable/);
});

test('manual launch agents and user units must directly start the same default executable', async t => {
  const root = await home(t);
  const file = join(root,'.local/share/one-lsp/one-lsp');
  const dir = join(root,'.config/systemd/user');
  await fs.mkdir(dir,{recursive:true});
  const unit = join(dir,'my-one-lsp.service');
  await fs.writeFile(unit,'[Service]\nExecStart=%h/.local/share/one-lsp/one-lsp service run\n');
  await fs.writeFile(join(dir,'other-one-lsp.service'),'ExecStart=/other/program service run\n');
  const calls = [];
  const run = async (_,args) => {
    calls.push(args);
    return {stdout:JSON.stringify({Label:'local.one-lsp', ProgramArguments:[file,'service','ensure']})};
  };
  const options = {home:root,env:{},run,uid:501};
  await userService(file,{...options,platform:'linux'}).unregister();
  assert.deepEqual(calls,[['--user','disable','--now','my-one-lsp.service'],['--user','daemon-reload']]);
  await fs.access(unit);
  calls.length = 0;
  const plist = join(root,'Library/LaunchAgents/local.one-lsp.plist');
  await fs.mkdir(join(plist,'..'),{recursive:true});
  await fs.writeFile(plist,'binary plist');
  await userService(file,{...options,platform:'darwin'}).unregister();
  assert.deepEqual(calls.slice(1),[['disable','gui/501/local.one-lsp'],['print','gui/501/local.one-lsp'],['bootout','gui/501/local.one-lsp']]);
  await fs.access(plist);
});

test('registration is passive until demand and active services bypass manager startup', async t => {
  const {ensureService} = require('../shared');
  await home(t);
  const file = join(serviceDirectory(),binary);
  let registered = false;
  let running = false;
  const calls = [];
  const service = {
    registered: async () => registered,
    start: async () => {calls.push('start');running=true;},
  };
  const command = async cmd => { calls.push(cmd);return JSON.stringify({running}); };
  const ensure = (path=file) => ensureService(path,new AbortController().signal,service,command);
  await ensure();
  assert.deepEqual(calls.splice(0),['ensure']);
  registered = true;
  await ensure('external');
  assert.deepEqual(calls.splice(0),['ensure']);
  await ensure();
  assert.deepEqual(calls.splice(0),['status','start','status','ensure']);
  await ensure();
  assert.deepEqual(calls,['status','ensure']);
});
