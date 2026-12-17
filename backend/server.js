require('dotenv').config();
const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const {
  deployToVm,
  getTargetConfig,
  getVmFirewallStatus,
  applyVmFirewallRules,
  cleanupAllVms
} = require('./deployer');

const app = express();
const PORT = process.env.PORT || 5000;

app.use(cors());
app.use(express.json());

// In-memory store (fine for a college demo)
const deployments = new Map();

app.get('/api/health', (req, res) => {
  const priv = getTargetConfig('private');
  const pub = getTargetConfig('public');

  res.json({
    status: 'ok',
    targets: {
      private: {
        configured: Boolean(priv.host && priv.user),
        host: priv.host || null
      },
      public: {
        configured: Boolean(pub.host && pub.user),
        host: pub.host || null
      },
    },
  });
});

app.get('/api/deployments', (req, res) => {
  const list = [...deployments.values()].sort(
    (a, b) => new Date(b.createdAt) - new Date(a.createdAt)
  );

  res.json(list);
});

app.get('/api/deployments/:id', (req, res) => {
  const record = deployments.get(req.params.id);

  if (!record) {
    return res.status(404).json({
      error: 'Deployment not found'
    });
  }

  res.json(record);
});

app.post('/api/deployments', (req, res) => {
  const {
    repoUrl,
    branch = 'main',
    buildCommand = 'npm install && npm run build',
    destination = 'private',
    securityRules = {
        allowHttp: true,
        allowHttps: false
    },
} = req.body || {};

  if (!repoUrl || !/^https?:\/\/.+/.test(repoUrl.trim())) {
    return res.status(400).json({
      error: 'Provide a valid repository URL (https://...).'
    });
  }

  if (!['private', 'public'].includes(destination)) {
    return res.status(400).json({
      error: 'Destination must be "private" or "public".'
    });
  }

  const id = crypto.randomUUID().slice(0, 8);

  const record = {
    id,
    repoUrl: repoUrl.trim(),
    branch: (branch || 'main').trim(),
    buildCommand: (
      buildCommand || 'npm install && npm run build'
    ).trim(),
    destination,
    securityRules,
    status: 'deployment_in_progress',
    message: 'Starting deployment...',
    logs: [
      `[${new Date().toLocaleTimeString()}] Deployment ${id} queued.`
    ],
    appUrl: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  deployments.set(id, record);

  const appendLog = (msg) => {
    record.logs.push(
      `[${new Date().toLocaleTimeString()}] ${msg}`
    );

    record.message = msg;
    record.updatedAt = new Date().toISOString();
  };

  // Runs in the background; the frontend polls for progress
  deployToVm({
    ...record,
    onLog: appendLog
  })
    .then((result) => {
      record.status = 'deployed';
      record.appUrl = result.appUrl;
      record.message =
        `Successfully deployed to ${result.targetLabel}`;
      record.updatedAt = new Date().toISOString();
    })
    .catch((err) => {
      record.status = 'failed';
      record.message = err.message || 'Deployment failed';

      appendLog(`ERROR: ${record.message}`);
    });

  res.status(202).json(record);
});

app.get('/api/firewall/status', async (req, res) => {
  const destination =
    req.query.destination === 'public'
      ? 'public'
      : 'private';

  try {
    res.json({
      destination,
      ...(await getVmFirewallStatus(destination))
    });
  } catch (err) {
    res.status(500).json({
      destination,
      configured: false,
      error: err.message
    });
  }
});

app.post('/api/firewall/apply', async (req, res) => {
  const destination =
    req.body?.destination === 'public'
      ? 'public'
      : 'private';

  try {
    const status = await applyVmFirewallRules(
      destination,
      {
        allowHttp: Boolean(req.body?.allowHttp),
        allowHttps: Boolean(req.body?.allowHttps),
      }
    );

    res.json(status);
  } catch (err) {
    res.status(500).json({
      destination,
      configured: false,
      error: err.message
    });
  }
});

const server = app.listen(PORT, () =>
  console.log(`Backend running on http://localhost:${PORT}`)
);
let shuttingDown = false;
async function handleShutdown(signal) {
  if (shuttingDown) return;

  shuttingDown = true;
  console.log(`\nReceived ${signal}. Cleaning up VMs...`);
  server.close();
  await cleanupAllVms();
  process.exit(0);
}

['SIGINT', 'SIGTERM', 'SIGBREAK'].forEach((s) =>
  process.on(s, () => handleShutdown(s))
);