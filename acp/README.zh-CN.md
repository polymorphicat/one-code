# 用 One Code 接入 ACP 智能体

One Code 是 ACP v1 客户端。它按需启动你选择的适配器，使用标准输入输出通信。One LSP 负责语言服务。建立 ACP 会话不会自动把编辑器、LSP 查询接口或 MCP 工具开放给智能体。

## 安装和配置

以 macOS 上的 Codex 为例，先用对应命令行工具登录，再安装适配器并获取绝对路径。

```sh
npm install -g @agentclientprotocol/codex-acp@2.18.0
command -v codex-acp
```

要用 Claude Code，可运行 `npm install -g @agentclientprotocol/claude-agent-acp@0.120.1` 和 `command -v claude-agent-acp`。在 VS Code 的用户设置 JSON 中填入实际路径，删除不用的项。仓库中的工作区设置不会生效。

```json
{
  "one-lsp.acpAgents": [
    {"name": "Codex", "command": "/opt/homebrew/bin/codex-acp"},
    {"name": "Claude Code", "command": "/opt/homebrew/bin/claude-agent-acp"}
  ]
}
```

Windows 请指定可直接运行的程序。对于 JS 适配器，可把 `command` 设为 `node.exe` 的绝对路径，将 JS 入口的绝对路径放在 `args` 数组里。客户端不会通过 shell 执行 `.cmd`。如需传入其他环境变量，只在 `envKeys` 数组中填写变量名，在启动 VS Code 前配置变量值。设置文件中不要填写密钥。

## 使用

- 打开受信任的工程，运行 **One Code: 向 ACP 智能体提问**。确认适配器路径和工作目录，然后输入问题。普通提问只附带问题本身。
- 在 **输出 → One Code · ACP** 查看流式文本、计划和工具状态。只有明确执行 **把选中代码发给 ACP 智能体提问** 才会把选区一起发送，包括未保存的内容。如果选区或文档已变化，则取消发送。
- 一个窗口保留一个会话。可取消当前请求、停止进程或新建会话。适配器支持加载历史时，可以先复制会话 ID，稍后按 ID 恢复。请妥善保管 ID。更改工作区文件夹或适配器设置会关闭当前连接，适配器自己保存的历史不会随之删除。

**权限边界**　外部进程具有当前用户的系统权限，可能读写文件、执行命令或把数据发给模型提供商，并产生费用。扩展没有开放编辑器文件和终端 RPC。对适配器发来的工具授权请求，只提供单次授权选项。适配器自行执行的操作还受其自身权限策略约束，请只运行可信程序。

[Node 接口示例和测试复现](README.md)。离线回归使用官方 SDK 2.16.1。Linux x64 下实测了两个正式适配器的握手、Claude Code 建会话以及空账户下 Codex 要求认证的行为。未调用付费模型。
