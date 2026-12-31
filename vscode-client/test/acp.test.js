const test = require('node:test');
const assert = require('node:assert/strict');
const {join,delimiter} = require('node:path');
const {registerAcp} = require('../acp');
const {agentEnvironment, permission, readAgents, transcript} = require('../acp-ui');
const {translator} = require('../i18n');
const {contributes} = require('../package.json');

const t = translator('en');
const agent = {name:'Preview', command:process.execPath, args:['--version']};
const disposable = {dispose() {}};

function host(test, create) {
  const callbacks = new Map();
  const clients = [], errors = [], prompts = [], notices = [], warnings = [];
  const folder = {name:'here',uri:{scheme:'file',fsPath:process.cwd()}};
  const events = {};
  const output = {value:'', show() {}, clear(){this.value='';}, append(s){this.value+=s;}, appendLine(s){this.value+=s+'\n';}};
  const workspace = {
    isTrusted:true,workspaceFolders:[folder],getWorkspaceFolder: () => folder,
    getConfiguration: () => ({inspect:() => ({globalValue:[agent],workspaceValue:[{name:'Bad',command:'unsafe'}]})}),
    onDidChangeConfiguration(callback){events.config = callback; return disposable;},
    onDidChangeWorkspaceFolders(callback){events.folders = callback; return disposable;},
  };
  const selection = {isEmpty:false,isEqual(other){return other === this;}};
  const document = {uri:{scheme:'file',fsPath:join(folder.uri.fsPath,'x.go')},version:1,
    getText(range){assert.equal(range,selection);return 'unsaved selection';}};
  const window = {
    activeTextEditor:{document,selection},
    showInputBox:async ()=>'Explain',
    showWarningMessage:async (text,options,...buttons) => {
      warnings.push({text,options,buttons});
      return buttons[0];
    },
    showInformationMessage:async text => {notices.push(text);},
    showErrorMessage:async text => {errors.push(text);},
    createOutputChannel(name){ assert.equal(name, 'One Code · ACP'); return output; },
    withProgress:async (_,callback)=>callback(null,{
      onCancellationRequested(cancel){events.cancel=cancel;return disposable;},
    }),
  };
  const commands = {registerCommand(id,fn){ callbacks.set(id,fn);return disposable; }};
  const vscode = {workspace,commands,window,ProgressLocation:{Notification:15}};
  const mock = options => {
    const client = {
      options,closed:false,closedCount:0,
      async initialize(){},
      async newSession(){this.sessionId='one';},
      async loadSession(id){this.sessionId=id;},
      async close(){this.closed=true;this.closedCount++;},
      async cancel(){},
      async prompt(text){
        prompts.push(text);
        options.onUpdate({update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Answer'}}});
        return {stopReason:'end_turn'};
      },
    };
    if (create) create(client);
    clients.push(client);
    return client;
  };
  const manager = registerAcp(vscode, {subscriptions:[]}, t, mock);
  test.after(()=>manager.dispose());
  const call = name => callbacks.get('one-lsp.acp' + name)();
  return {callbacks,call,clients,errors,notices,prompts,warnings,vscode,window,workspace,events,output,manager,document};
}

test('ACP is user configured and starts only after explicit launch in a trusted folder', async ctx => {
  const h = host(ctx);
  const registered = contributes.commands.filter(entry=>entry.command.startsWith('one-lsp.acp'));
  assert.equal(registered.length,8);
  assert.deepEqual([...h.callbacks.keys()].sort(),registered.map(entry=>entry.command).sort());
  assert.equal(h.clients.length,0);
  h.workspace.isTrusted=false;
  await h.call('Ask');
  assert.equal(h.warnings.length,0);
  h.workspace.isTrusted=true;
  h.window.showWarningMessage=async()=>undefined;
  await h.call('NewSession');
  assert.equal(h.clients.length,0);
  h.workspace.getConfiguration=()=>({inspect:()=>({workspaceValue:[agent]})});
  await h.call('Ask');
  assert.equal(h.notices[0],t('acp.missing'));
  assert.equal(h.clients.length,0);
});

test('ACP sends precisely the chosen context and closes on settings or root changes', async ctx=>{
  const h=host(ctx);
  await h.call('Ask');
  await h.call('AskSelection');
  assert.equal(h.clients.length,1);
  assert.equal(h.warnings.length,1);
  assert(h.warnings[0].options.modal);
  assert.equal(h.clients[0].options.command,process.execPath);
  assert.equal(h.clients[0].options.cwd,process.cwd());
  assert.deepEqual(h.prompts,['Explain','Explain\n\nunsaved selection']);
  assert.match(h.output.value,/Answer/);
  assert.doesNotMatch(h.output.value,/unsaved selection/);
  h.events.config({affectsConfiguration:name=>name==='one-lsp.acpAgents'});
  assert.equal(h.clients[0].closedCount,1);
  h.window.showInputBox=async()=>'previous';
  await h.call('ResumeSession');
  assert.equal(h.clients[1].sessionId,'previous');
  let copied;
  h.vscode.env = {clipboard:{writeText:async text=>{copied=text;}}};
  await h.call('CopySessionId');
  assert.equal(copied,'previous');
  assert(!h.output.value.includes('previous'));
  h.events.folders({});
  assert.equal(h.clients[1].closedCount,1);
  assert.deepEqual(h.errors,[]);
});

test('changing a selection, its document, the folder, or trust never sends stale source', async ctx=>{
  const h=host(ctx);
  await h.call('NewSession');
  h.window.showInputBox=async()=>{h.document.version++;return 'Explain';};
  await h.call('AskSelection');
  assert.equal(h.errors.at(-1),t('acp.stale'));
  h.window.showInputBox=async()=>{h.window.activeTextEditor.selection={};return 'Explain';};
  await h.call('AskSelection');
  assert.equal(h.errors.at(-1),t('acp.stale'));
  h.workspace.getWorkspaceFolder=()=>({uri:{fsPath:join(process.cwd(),'nested')}});
  await h.call('AskSelection');
  assert.equal(h.errors.at(-1),t('acp.otherFolder'));
  h.window.showInputBox=async()=>{h.workspace.isTrusted=false;return 'Explain';};
  await h.call('Ask');
  assert.deepEqual(h.prompts,[]);
});

test('closing while a dialog is open invalidates that command without interrupting its successor', async ctx=>{
  const h=host(ctx);
  let first;
  const waiting=new Promise(resolve=>{first=resolve;});
  h.window.showWarningMessage=async (_,__,allow)=>{await waiting;return allow;};
  const ask=h.call('Ask');
  await h.call('Ask');
  assert.equal(h.notices[0],t('acp.busy'));
  await h.call('Stop');
  h.window.showWarningMessage=async(_,__,allow)=>allow;
  await h.call('NewSession');
  first();
  await ask;
  assert.deepEqual(h.prompts,[]);
  assert.equal(h.clients.length,1);
  assert(!h.clients[0].closed);
  await h.manager.dispose();
  assert.equal(h.clients[0].closedCount,1);
});

test('prompt cancellation uses session/cancel, while errors never expose adapter messages',async ctx=>{
  let started;
  const ready=new Promise(resolve=>{started=resolve;});
  const h=host(ctx,client=>{
    client.prompt=()=>new Promise(resolve=>{
      started();
      client.cancel=async()=>resolve({stopReason:'cancelled'});
    });
  });
  const request=h.call('Ask');
  await ready;
  h.events.cancel();
  await request;
  assert.match(h.output.value,/cancelled/);
  const failure=async()=>{throw Object.assign(new Error('sensitive detail'),{code:-32000});};
  h.clients[0].prompt=failure;
  await h.call('Ask');
  assert.deepEqual(h.errors,[t('acp.auth')]);
  assert(!h.output.value.includes('sensitive detail'));
});

test('only a distinct allow-once can be selected, and a late approval is discarded',async ctx=>{
  const h=host(ctx);
  const ctrl=new AbortController();
  const params={toolCall:{title:'Test',locations:[{path:'file'}]},options:[
    {optionId:'always',kind:'allow_always'},{optionId:'reject',kind:'reject_once'},
  ]};
  const ask=()=>permission(h.vscode,t,agent.name,params,ctrl.signal);
  assert.equal(await ask(),'reject');
  assert.equal(h.warnings.length,0);
  params.options.push({optionId:'yes',kind:'allow_once'});
  assert.equal(await ask(),'reject');
  h.window.showWarningMessage=async (_,opts,deny,allow)=> {
    assert.equal(opts.detail,'Test\nfile');
    assert.equal(deny.isCloseAffordance,true);
    return allow;
  };
  assert.equal(await ask(),'yes');
  h.window.showWarningMessage=async (_,__,deny,allow)=>{ctrl.abort();return allow;};
  assert.equal(await ask(),undefined);
});

test('invalid commands and variable names are rejected; the adapter environment is opt-in',()=>{
  for (const setting of [
    [agent,agent], [{...agent,command:'./adapter'}], [{...agent,envKeys:['KEY=value']}],
    [{...agent,name:'a\nb'}],[{...agent,args:[3]}], [null], 'agent',
  ]) {
    assert.throws(()=>readAgents({isTrusted:true,getConfiguration:()=>({inspect:()=>({globalValue:setting})})},t));
  }
  const env=agentEnvironment(['EXPLICIT'],{
    HOME:process.cwd(),PATH:['.',process.cwd(),''].join(delimiter),EXPLICIT:'yes',
    NODE_OPTIONS:'unsafe',VSCODE_IPC_HOOK:'unsafe',PRIVATE:'secret',
  });
  assert.deepEqual({...env},{HOME:process.cwd(),PATH:process.cwd(),EXPLICIT:'yes'});
});

test('output is bounded plain text and ignores thought chunks',async ctx=>{
  const {output}=host(ctx);
  const stream=transcript(output,t);
  stream.reset('Agent','folder');
  stream.update({update:{sessionUpdate:'agent_thought_chunk',content:{type:'text',text:'private'}}});
  stream.update({update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'line\x1b\u202e'}}});
  stream.append('x'.repeat(2**20));
  stream.append('secret');
  assert.doesNotMatch(output.value,/private|secret|\x1b|\u202e/);
  assert(output.value.endsWith(t('acp.truncated')+'\n'));
  assert(output.value.length < 2**20 + 128);
});
