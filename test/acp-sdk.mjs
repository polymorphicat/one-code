import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {AcpClient} from '@polymorphicat/one-code/acp';

test('One Code interoperates with the official ACP v1 SDK over stdio', {timeout:30000}, async t => {
  const events = [], choices = ['show',undefined];
  const client = new AcpClient({
    command:process.execPath,
    args:[fileURLToPath(new URL('./fixtures/acp-sdk.mjs',import.meta.url))],
    cwd:process.cwd(),clientInfo:{name:'one-code',version:'test'},
    onUpdate:({sessionId,update})=>events.push([sessionId,update.content.text]),
    onPermission:()=>choices.shift(),
  });
  t.after(()=>client.close());
  assert.equal((await client.initialize()).protocolVersion,1);
  const {sessionId} = await client.newSession();
  assert.equal((await client.prompt('hello 🌍')).stopReason,'end_turn');
  await client.loadSession('next');
  assert.equal((await client.prompt('中文')).stopReason,'end_turn');
  assert.deepEqual(events,[
    [sessionId,'hello 🌍'],[sessionId,'selected'],['next','中文'],['next','cancelled'],
  ]);
});
