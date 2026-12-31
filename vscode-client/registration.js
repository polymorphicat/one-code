// Service registration is explicit and per user. Only delete files we generated.
// A failed unregister must leave the executable in place.
const fs = require('node:fs/promises');
const os = require('node:os');
const { join, dirname, isAbsolute } = require('node:path');
const { promisify } = require('node:util');
const exec = promisify(require('node:child_process').execFile);
const label = 'com.polymorphicat.one-lsp';

function launchAgent(file) {
  const xml = file.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0"><dict>',
    '<key>Label</key><string>' + label + '</string>',
    '<key>ProgramArguments</key><array><string>' + xml + '</string><string>service</string><string>run</string></array>',
    '<key>RunAtLoad</key><false/>',
    '<key>KeepAlive</key><false/>',
    '</dict></plist>', '',
  ].join('\n');
}

function systemdUnit(file) {
  const path = file.replaceAll('\\','\\\\').replaceAll('"','\\"').replaceAll('%','%%');
  return [
    '[Unit]', 'Description=One LSP for the current user', '',
    '[Service]', 'Type=exec', 'ExecStart=:"' + path + '" service run', 'Restart=no', '',
  ].join('\n');
}

// Pass the executable as data, never interpolate a path into a script.
// The SID distinguishes accounts even when a machine has several users.
const taskScript = [
  "$ErrorActionPreference = 'Stop'",
  '$sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value',
  "$name = 'Polymorphicat.OneLSP.' + $sid",
  "$task = Get-ScheduledTask -TaskPath '\\' | Where-Object { $_.TaskName -eq $name }",
  'if ($task) {',
  '  if ($task.Actions.Count -ne 1 -or $task.Actions[0].Execute -ne $env:ONE_LSP_TARGET -or',
  "      $task.Actions[0].Arguments -ne 'service ensure') { throw 'Different task with this name' }",
  "  if ($env:ONE_LSP_OPERATION -eq 'remove') { Unregister-ScheduledTask -InputObject $task -Confirm:$false }",
  "  if ($env:ONE_LSP_OPERATION -eq 'start') { Start-ScheduledTask -InputObject $task }",
  "  return",
  '}',
  "if ($env:ONE_LSP_OPERATION -eq 'remove') { return }",
  "if ($env:ONE_LSP_OPERATION -ne 'add') { throw 'Missing One LSP task' }",
  "$action = New-ScheduledTaskAction -Execute $env:ONE_LSP_TARGET -Argument 'service ensure'",
  '$user = New-ScheduledTaskPrincipal -UserId $sid -LogonType Interactive -RunLevel Limited',
  '$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries',
  'Register-ScheduledTask -TaskName $name -Action $action -Principal $user -Settings $settings | Out-Null',
].join('\n');

function userService(file, options = {}) {
  const {platform = process.platform, home = os.homedir(), env = process.env,
    uid = process.getuid?.(), run = exec} = options;
  if (/[\r\n\0]/.test(file)) throw Error('Invalid One LSP path');
  const invoke = (tool, args, vars = env) => run(tool, args, {
    timeout: 30000, windowsHide: true, cwd: home, env: vars,
  });
  if (platform === 'win32') {
    const powershell = join(env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const change = operation => invoke(powershell, ['-NoProfile','-NonInteractive','-Command',taskScript], {
      ...env, ONE_LSP_TARGET: file, ONE_LSP_OPERATION: operation,
    });
    // Avoid invoking PowerShell during normal starts without registration.
    const marker = join(dirname(file),'task.registered');
    return {
      name: 'Task Scheduler',
      async registered() {
        try { return (await fs.lstat(marker)).isFile(); }
        catch (err) { if (err.code === 'ENOENT') return false; throw err; }
      },
      async register() {
        await change('add');
        try { await fs.writeFile(marker, label, {flag:'wx', mode:0o600}); }
        catch (err) {
          if (err.code === 'EEXIST' && await this.registered()) return;
          await change('remove');
          throw err;
        }
      },
      async unregister() {
        await change('remove');
        await fs.rm(marker,{force:true});
      },
      start: () => change('start'),
    };
  }
  const mac = platform === 'darwin';
  if (!mac && platform !== 'linux') throw Error('Unsupported host ' + platform);
  const config = env.XDG_CONFIG_HOME && isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : join(home, '.config');
  const unit = label + '.service';
  const path = mac ? join(home, 'Library', 'LaunchAgents', label + '.plist') : join(config, 'systemd/user', unit);
  const contents = mac ? launchAgent(file) : systemdUnit(file);
  const systemctl = (...args) => invoke('/usr/bin/systemctl', ['--user',...args]);
  const launchctl = (...args) => invoke('/bin/launchctl', args);
  const domain = 'gui/' + uid;
  const job = domain + '/' + label;
  const loaded = async (id = job) => {
    try {
      await launchctl('print', id);
      return true;
    } catch (err) {
      if (err.code === 113 || err.code === 3) return false;
      throw err;
    }
  };
  async function owned() {
    try {
      if ((await fs.lstat(path)).isFile() && await fs.readFile(path,'utf8') === contents) return true;
    } catch (err) {
      if (err.code === 'ENOENT') return false;
      throw err;
    }
    throw Error('Refusing to replace a different service configuration at ' + path);
  }
  async function register() {
    const existing = await owned();
    if (!existing) {
      await fs.mkdir(dirname(path), {recursive:true,mode:0o700});
      await fs.writeFile(path, contents, {flag:'wx',mode:0o600});
    }
    try {
      if (mac) {
        if (!await loaded()) await launchctl('bootstrap', domain, path);
      } else {
        await systemctl('daemon-reload');
        // Static units are available on demand, never enabled at login.
      }
    } catch (err) {
      if (!existing && await owned()) await fs.unlink(path);
      throw err;
    }
  }
  // A user may already have a dedicated login entry from a manual install.
  // Recognize only direct invocations of the same default executable. Never
  // evaluate a shell, follow symlinks, delete custom files or edit system jobs.
  async function matchesManual(name, entry, text) {
    if (mac) {
      const {stdout} = await invoke('/usr/bin/plutil', ['-convert','json','-o','-',entry]);
      const {Label,Program,ProgramArguments: args} = JSON.parse(stdout);
      return Label + '.plist' === name && (!Program || Program === file) &&
        Array.isArray(args) && args.length === 3 && args[0] === file &&
        args[1] === 'service' && ['run','ensure'].includes(args[2]);
    }
    const commands = text.split(/\r?\n/).map(line => line.trim()).filter(line => /^ExecStart\s*=/.test(line));
    if (commands.length !== 1) return false;
    const value = commands[0].replace(/^ExecStart\s*=\s*:?/, '');
    const paths = [file, '%h/.local/share/one-lsp/one-lsp'];
    return paths.some(p => [p,'"'+p+'"'].some(exe => ['run','ensure'].some(action =>
      value === exe + ' service ' + action)));
  }
  async function registrations() {
    const dir = dirname(path);
    const jobs = [];
    const entries = await fs.readdir(dir, {withFileTypes:true}).catch(err => {
      if (err.code === 'ENOENT') return [];
      throw err;
    });
    for (const item of entries) {
      const name = item.name;
      if (!/^[a-z0-9_.-]*one[-.]?lsp[a-z0-9_.-]*$/i.test(name) || name.startsWith('-') ||
          !name.endsWith(mac ? '.plist' : '.service')) continue;
      const entry = join(dir, name);
      if (item.isFile()) {
        const text = await fs.readFile(entry,'utf8');
        const generated = entry === path && text === contents;
        if (generated || await matchesManual(name,entry,text)) {
          jobs.push({name, generated});
          continue;
        }
      }
      if (entry === path) throw Error('Refusing to remove a different service configuration at ' + path);
    }
    return jobs;
  }
  async function unregister() {
    const jobs = await registrations();
    for (const {name,generated} of jobs) {
      if (mac) {
        const id = domain + '/' + name.slice(0,-6);
        if (!generated) await launchctl('disable',id);
        if (await loaded(id)) await launchctl('bootout',id);
      } else if (!generated) {
        await systemctl('disable','--now',name);
      }
      if (generated && await owned()) await fs.unlink(path);
    }
    if (!mac && jobs.length) {
      try { await systemctl('daemon-reload'); }
      catch (err) {
        if (jobs.some(j => j.generated)) await fs.writeFile(path,contents,{flag:'wx',mode:0o600});
        throw err;
      }
    }
  }
  async function start() {
    if (!mac) return systemctl('start', unit);
    if (!await loaded()) await launchctl('bootstrap', domain, path);
    await launchctl('kickstart', job);
  }
  return {name: mac ? 'launchd' : 'systemd', register, unregister, registered: owned, start};
}

module.exports = {userService, launchAgent, systemdUnit};
