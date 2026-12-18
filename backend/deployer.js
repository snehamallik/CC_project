const { execFile } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);


// =========================================================
// GET VM CONFIGURATION
// =========================================================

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

    appPort: (process.env[`${prefix}_APP_PORT`] || '80').trim()
  };
}


// =========================================================
// BUILD SSH COMMAND
// =========================================================

function buildSshArgs(target, remoteCommand) {
  const args = [
    '-o',
    'BatchMode=yes',

    '-o',
    'StrictHostKeyChecking=accept-new',

    '-o',
    'ConnectTimeout=10',

    '-p',
    target.port
  ];

  if (target.keyPath) {
    args.push('-i', target.keyPath);
  }

  args.push(
    `${target.user}@${target.host}`,
    remoteCommand
  );

  return args;
}


// =========================================================
// RUN SSH COMMAND
// =========================================================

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
      maxBuffer: 5 * 1024 * 1024
    }
  );

  return {
    stdout: stdout.trim(),
    stderr: stderr.trim()
  };
}


// =========================================================
// SHELL QUOTE
// =========================================================

function shQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}


// =========================================================
// UFW FIREWALL COMMANDS
// =========================================================

function buildUfwCommands(allowHttp, allowHttps) {
  return [
    // Always allow SSH
    'sudo ufw allow 22/tcp >/dev/null 2>&1 || true',

    // HTTP
    'sudo ufw delete allow 80/tcp >/dev/null 2>&1 || true',
    'sudo ufw delete deny 80/tcp >/dev/null 2>&1 || true',

    allowHttp
      ? 'sudo ufw allow 80/tcp >/dev/null 2>&1 || true'
      : 'sudo ufw deny 80/tcp >/dev/null 2>&1 || true',

    // HTTPS
    'sudo ufw delete allow 443/tcp >/dev/null 2>&1 || true',
    'sudo ufw delete deny 443/tcp >/dev/null 2>&1 || true',

    allowHttps
      ? 'sudo ufw allow 443/tcp >/dev/null 2>&1 || true'
      : 'sudo ufw deny 443/tcp >/dev/null 2>&1 || true',

    // Enable firewall
    'sudo ufw --force enable >/dev/null 2>&1 || true'
  ];
}


// =========================================================
// PARSE UFW STATUS
// =========================================================

function parseUfw(stdout) {
  return {
    configured: true,

    raw: stdout,

    httpAllowed: /\b80(\/tcp)?\s+ALLOW/i.test(stdout),

    httpsAllowed: /\b443(\/tcp)?\s+ALLOW/i.test(stdout)
  };
}


// =========================================================
// GET FIREWALL STATUS
// =========================================================

async function getVmFirewallStatus(destination) {
  const target = getTargetConfig(destination);

  if (!target.host || !target.user) {
    return {
      configured: false,
      message: `${target.label} is not configured`,
      httpAllowed: null,
      httpsAllowed: null
    };
  }

  const { stdout } = await runSshCommand(
    target,
    'sudo ufw status',
    10000
  );

  return parseUfw(stdout);
}


// =========================================================
// APPLY FIREWALL RULES
// =========================================================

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
    ...buildUfwCommands(
      allowHttp,
      allowHttps
    ),

    'sudo ufw status'
  ].join('\n');

  const { stdout } = await runSshCommand(
    target,
    `bash -lc ${shQuote(script)}`,
    15000
  );

  return {
    destination,
    ...parseUfw(stdout)
  };
}


// =========================================================
// DEPLOY REACT APPLICATION
// =========================================================

async function deployToVm({
  repoUrl,
  branch,
  buildCommand,
  destination,
  securityRules,
  onLog
}) {
  const target = getTargetConfig(destination);

  // -------------------------------------------------------
  // Check VM configuration
  // -------------------------------------------------------

  if (!target.host || !target.user) {
    throw new Error(
      `${target.label} is not configured in backend/.env`
    );
  }

  // -------------------------------------------------------
  // Check SSH connection
  // -------------------------------------------------------

  onLog(
    `Connecting to ${target.label} at ${target.user}@${target.host}...`
  );

  await runSshCommand(
    target,
    'echo SSH_OK',
    15000
  );

  onLog('SSH connection verified.');


  // -------------------------------------------------------
  // NGINX CONFIGURATION
  // -------------------------------------------------------

  const nginxConfig = [
    'server {',

    '    listen 80 default_server;',

    '    listen [::]:80 default_server;',

    '    root /var/www/hybrid-cloud-app;',

    '    index index.html;',

    '    server_name _;',

    '    location / {',

    '        try_files $uri $uri/ /index.html;',

    '    }',

    '}'
  ].join('\n');


  // -------------------------------------------------------
  // REMOTE DEPLOYMENT SCRIPT
  // -------------------------------------------------------

  const remoteScript = [
    'set -e',

    // Application source directory
    'APP_SRC="$HOME/hybrid-app-src"',

    // Nginx web directory
    'WEB_ROOT="/var/www/hybrid-cloud-app"',

    // Remove previous source
    'rm -rf "$APP_SRC"',

    // Clone repository
    `git clone --depth 1 --branch ${shQuote(branch)} ${shQuote(repoUrl)} "$APP_SRC"`,

    // Enter application
    'cd "$APP_SRC"',

    // Build application
    buildCommand,

    // Detect build folder
    'BUILD_DIR=""',

    'if [ -d "dist" ]; then BUILD_DIR="dist"; fi',

    'if [ -d "build" ]; then BUILD_DIR="build"; fi',

    // Check build folder
    'if [ -z "$BUILD_DIR" ]; then echo "ERROR: no dist/ or build/ folder" >&2; exit 1; fi',

    // Prepare Nginx web directory
    'sudo mkdir -p "$WEB_ROOT"',

    // Remove old application
    'sudo rm -rf "$WEB_ROOT"/*',

    // Copy new application
    'sudo cp -r "$BUILD_DIR"/* "$WEB_ROOT"/',

    // Create Nginx configuration
    `printf '%s\\n' ${shQuote(nginxConfig)} | sudo tee /etc/nginx/sites-available/hybrid-cloud-app > /dev/null`,

    // Enable configuration
    'sudo ln -sf /etc/nginx/sites-available/hybrid-cloud-app /etc/nginx/sites-enabled/hybrid-cloud-app',

    // Remove default configuration
    'sudo rm -f /etc/nginx/sites-enabled/default',

    // Test Nginx configuration
    'sudo nginx -t',

    // Restart Nginx
    'sudo systemctl restart nginx',

    // ---------------------------------------------------
    // APPLY FIREWALL RULES
    // ---------------------------------------------------

    ...buildUfwCommands(
      Boolean(securityRules?.allowHttp),
      Boolean(securityRules?.allowHttps)
    ),

    // ---------------------------------------------------
    // VERIFY DEPLOYMENT
    // ---------------------------------------------------

    'HTTP_CODE=$(curl -s -o /tmp/verify_app.html -w "%{http_code}" http://127.0.0.1:80)',

    'echo "VERIFY_HTTP_CODE=$HTTP_CODE"',

    'if [ "$HTTP_CODE" != "200" ]; then echo "ERROR: health check HTTP $HTTP_CODE" >&2; exit 1; fi'
  ].join('\n');


  // -------------------------------------------------------
  // LOG
  // -------------------------------------------------------

  onLog(
    `Cloning ${repoUrl} (${branch}) and running: ${buildCommand}`
  );


  // -------------------------------------------------------
  // EXECUTE DEPLOYMENT
  // -------------------------------------------------------

  await runSshCommand(
    target,
    `bash -lc ${shQuote(remoteScript)}`,
    300000
  );


  // -------------------------------------------------------
  // CREATE APPLICATION URL
  // -------------------------------------------------------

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

    targetLabel: target.label
  };
}


// =========================================================
// CLEANUP VM
// =========================================================

async function cleanupVm(destination) {
  const target = getTargetConfig(destination);

  if (!target.host || !target.user) {
    console.log(
      `[Cleanup] Skipped ${destination}: VM not configured.`
    );

    return;
  }

  const script = [
    // Stop nginx
    'sudo systemctl stop nginx >/dev/null 2>&1 || true',

    // Remove deployed website
    'sudo rm -rf /var/www/hybrid-cloud-app',

    // Remove nginx configuration
    'sudo rm -f /etc/nginx/sites-enabled/hybrid-cloud-app',

    'sudo rm -f /etc/nginx/sites-available/hybrid-cloud-app',

    // Remove cloned project
    'rm -rf "$HOME/hybrid-app-src"'
  ].join('\n');

  try {
    await runSshCommand(
      target,
      `bash -lc ${shQuote(script)}`,
      10000
    );

    console.log(
      `[Cleanup] Cleaned ${destination} VM.`
    );
  } catch (err) {
    console.log(
      `[Cleanup] Skipped ${destination} VM (${err.message}).`
    );
  }
}


// =========================================================
// CLEANUP ALL VMS
// =========================================================

async function cleanupAllVms() {
  await Promise.allSettled([
    cleanupVm('private'),
    cleanupVm('public')
  ]);

  console.log(
    '[Cleanup] VM cleanup process completed.'
  );
}


// =========================================================
// EXPORTS
// =========================================================

module.exports = {
  getTargetConfig,

  deployToVm,

  getVmFirewallStatus,

  applyVmFirewallRules,

  cleanupAllVms
};