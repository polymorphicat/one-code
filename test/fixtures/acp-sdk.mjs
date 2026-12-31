// Interoperability check against the stable ACP v1 schema in the official SDK.
// No account, model, network connection or workspace access is needed.
import {agent, ndJsonStream} from '@agentclientprotocol/sdk';
import {Readable, Writable} from 'node:stream';
import assert from 'node:assert/strict';

let current;
const app = agent()
  .onRequest('initialize', ({params}) => {
    assert.equal(params.protocolVersion, 1);
    assert.equal(params.clientCapabilities.terminal, false);
    assert.equal(params.clientCapabilities.fs.writeTextFile, false);
    return {protocolVersion:1,agentCapabilities:{loadSession:true},authMethods:[]};
  })
  .onRequest('session/new', ({params}) => {
    assert.deepEqual(params.mcpServers, []);
    current = 'offline';
    return {sessionId:current};
  })
  .onRequest('session/load', ({params}) => {
    current = params.sessionId;
    return {};
  })
  .onRequest('session/prompt', async ({client,params}) => {
    assert.equal(params.sessionId, current);
    const message = text => client.notify('session/update', {
      sessionId: current, update: {sessionUpdate:'agent_message_chunk',content:{type:'text',text}},
    });
    await message(params.prompt[0].text);
    const result = await client.request('session/request_permission', {
      sessionId:current,toolCall:{toolCallId:'preview',title:'Show preview',kind:'read'},
      options:[{kind:'allow_once',optionId:'show',name:'Show once'}],
    });
    await message(result.outcome.outcome);
    return {stopReason:'end_turn'};
  });
const pipe = ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin));
const connection = app.connect(pipe);
await connection.closed;
