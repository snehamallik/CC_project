const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);

function getTargetConfig(destination) {
  const isPrivate = destination === 'private';
  const prefix = isPrivate ? 'PRIVATE' : 'PUBLIC';

  return {
    label: isPrivate
      ? 'Private Cloud (VirtualBox VM)'
      : 'Public Cloud (Azure VM)',

    host: (process.env[`${prefix}_VM_HOST`] || '').trim(),
    port: (process.env[`${prefix}_VM_PORT`] || '22').trim(),
    user: (process.env[`${prefix}_VM_USER`] || '').trim(),
    keyPath: (process.env[`${prefix}_VM_KEY_PATH`] || '').trim(),
    appPort: (process.env[`${prefix}_APP_PORT`] || '80').trim(),
  };
}

function buildSshArgs(target, remoteCommand) {
  const args = [
    '-o', 'BatchMode=yes',
    '-o', 'StrictHostKeyChecking=accept-new',
    '-o', 'ConnectTimeout=10',
    '-p', target.port,
  ];

  if (target.keyPath) {
    args.push('-i', target.keyPath);
  }

  args.push(`${target.user}@${target.host}`, remoteCommand);

  return args;
}

async function runSshCommand(
  target,
  remoteCommand,
  timeoutMs = 180000
) {
  const { stdout, stderr } = await execFileAsync(
    'ssh',
    buildSshArgs(target, remoteCommand),
    {
      timeout: timeoutMs,
      maxBuffer: 5 * 1024 * 1024,
    }
  );

  return {
    stdout: stdout.trim(),
    stderr: stderr.trim(),
  };
}

// Safely wraps text in single quotes for bash
function shQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

async function deployToVm({
  repoUrl,
  branch,
  buildCommand,
  destination,
  onLog,
  securityRules,
}) {
  const target = getTargetConfig(destination);

  if (!target.host || !target.user) {
    throw new Error(
      `${target.label} is not configured in backend/.env`
    );
  }

  onLog(
    `Connecting to ${target.label} at ${target.user}@${target.host}...`
  );

  await runSshCommand(
    target,
    'echo SSH_OK',
    15000
  );

  onLog('SSH connection verified.');

  const nginxConfig = [
    'server {',
    '    listen 80 default_server;',
    '    listen [::]:80 default_server;',
    '    root /var/www/hybrid-cloud-app;',
    '    index index.html;',
    '    server_name _;',
    '    location / { try_files $uri $uri/ /index.html; }',
    '}',
  ].join('\n');

  const remoteScript = [
    'set -e',
    'APP_SRC="$HOME/hybrid-app-src"',
    'WEB_ROOT="/var/www/hybrid-cloud-app"',
    'rm -rf "$APP_SRC"',

    `git clone --depth 1 --branch ${shQuote(branch)} ${shQuote(repoUrl)} "$APP_SRC"`,

    'cd "$APP_SRC"',

    buildCommand,

    'BUILD_DIR=""',

    'if [ -d "dist" ]; then BUILD_DIR="dist"; elif [ -d "build" ]; then BUILD_DIR="build"; fi',

    'if [ -z "$BUILD_DIR" ]; then echo "ERROR: no dist/ or build/ folder" >&2; exit 1; fi',

    'sudo mkdir -p "$WEB_ROOT"',

    'sudo rm -rf "$WEB_ROOT"/*',

    'sudo cp -r "$BUILD_DIR"/* "$WEB_ROOT"/',

    `printf '%s\\n' ${shQuote(nginxConfig)} | sudo tee /etc/nginx/sites-available/hybrid-cloud-app > /dev/null`,

    'sudo ln -sf /etc/nginx/sites-available/hybrid-cloud-app /etc/nginx/sites-enabled/hybrid-cloud-app',

    'sudo rm -f /etc/nginx/sites-enabled/default',

    'sudo nginx -t',
    'sudo systemctl restart nginx',

    ...buildUfwCommands(
        Boolean(securityRules?.allowHttp),
        Boolean(securityRules?.allowHttps)
    ),

    'HTTP_CODE=$(curl -s -o /tmp/verify_app.html -w "%{http_code}" http://127.0.0.1:80)',
    'echo "VERIFY_HTTP_CODE=$HTTP_CODE"',

    'if [ "$HTTP_CODE" != "200" ]; then echo "ERROR: health check HTTP $HTTP_CODE" >&2; exit 1; fi',
  ].join('\n');

  onLog(
    `Cloning ${repoUrl} (${branch}) and running: ${buildCommand}`
  );

  await runSshCommand(
    target,
    `bash -lc ${shQuote(remoteScript)}`,
    300000
  );

  const portSuffix =
    target.appPort !== '80'
      ? `:${target.appPort}`
      : '';

  const appUrl =
    `http://${target.host}${portSuffix}`;

  onLog(
    `Deployment verified! Live at ${appUrl}`
  );

  return {
    appUrl,
    targetLabel: target.label,
  };
}

function buildUfwCommands(allowHttp, allowHttps) {
  return [
    'sudo ufw allow 22/tcp >/dev/null 2>&1 || true',
    'sudo ufw delete allow 80/tcp >/dev/null 2>&1 || true',
    'sudo ufw delete deny 80/tcp >/dev/null 2>&1 || true',

    allowHttp
      ? 'sudo ufw allow 80/tcp >/dev/null 2>&1 || true'
      : 'sudo ufw deny 80/tcp >/dev/null 2>&1 || true',

    'sudo ufw delete allow 443/tcp >/dev/null 2>&1 || true',
    'sudo ufw delete deny 443/tcp >/dev/null 2>&1 || true',

    allowHttps
      ? 'sudo ufw allow 443/tcp >/dev/null 2>&1 || true'
      : 'sudo ufw deny 443/tcp >/dev/null 2>&1 || true',

    'sudo ufw --force enable >/dev/null 2>&1 || true',
  ];
}

function parseUfw(stdout) {
  return {
    configured: true,
    raw: stdout,
    httpAllowed: /\b80(\/tcp)?\s+ALLOW/i.test(stdout),
    httpsAllowed: /\b443(\/tcp)?\s+ALLOW/i.test(stdout),
  };
}

async function getVmFirewallStatus(destination) {
  const target = getTargetConfig(destination);

  if (!target.host || !target.user) {
    return {
      configured: false,
      message: `${target.label} is not configured`,
      httpAllowed: null,
      httpsAllowed: null,
    };
  }

  const { stdout } = await runSshCommand(
    target,
    'sudo ufw status',
    10000
  );

  return parseUfw(stdout);
}

async function applyVmFirewallRules(
  destination,
  { allowHttp, allowHttps }
) {
  const target = getTargetConfig(destination);

  if (!target.host || !target.user) {
    throw new Error(
      `${target.label} is not configured`
    );
  }

  const script = [
    ...buildUfwCommands(allowHttp, allowHttps),
    'sudo ufw status',
  ].join('\n');

  const { stdout } = await runSshCommand(
    target,
    `bash -lc ${shQuote(script)}`,
    15000
  );

  return {
    destination,
    ...parseUfw(stdout),
  };
}

async function cleanupAllVms() {
  const script = [
    'sudo systemctl stop nginx >/dev/null 2>&1 || true',
    'sudo rm -rf /var/www/hybrid-cloud-app /etc/nginx/sites-enabled/hybrid-cloud-app "$HOME/hybrid-app-src"',
  ].join('\n');

  await Promise.allSettled(['private', 'public'].map(async (dest) => {
    const target = getTargetConfig(dest);

    if (!target.host || !target.user) return;

    try {
      await runSshCommand(
        target,
        `bash -lc ${shQuote(script)}`,
        10000
      );

      console.log(`[Cleanup] Cleaned ${dest} VM.`);
    } catch (err) {
      console.log(
        `[Cleanup] Skipped ${dest} VM (${err.message}).`
      );
    }
  }));
}

module.exports = {
  getTargetConfig,
  deployToVm,
  getVmFirewallStatus,
  applyVmFirewallRules,
  cleanupAllVms,
};

// existing deployToVm function above...

function buildUfwCommands(allowHttp, allowHttps) {
  // ...
}

function parseUfw(stdout) {
  // ...
}

async function getVmFirewallStatus(destination) {
  // ...
}

async function applyVmFirewallRules(destination, { allowHttp, allowHttps }) {
  // ...
}

module.exports = {
  getTargetConfig,
  deployToVm,
  getVmFirewallStatus,
  applyVmFirewallRules,
  cleanupAllVms
};