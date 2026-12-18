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

const PORT =
  process.env.PORT || 5000;


// =========================================================
// MIDDLEWARE
// =========================================================

app.use(cors());

app.use(express.json());


// =========================================================
// DEPLOYMENT STORAGE
// =========================================================

// For college project/demo purposes.
// Data disappears when backend restarts.

const deployments = new Map();


// =========================================================
// HEALTH CHECK
// =========================================================

app.get('/api/health', (req, res) => {
  const privateTarget =
    getTargetConfig('private');

  const publicTarget =
    getTargetConfig('public');


  res.json({
    status: 'ok',

    targets: {

      private: {
        configured:
          Boolean(
            privateTarget.host &&
            privateTarget.user
          ),

        host:
          privateTarget.host || null
      },

      public: {
        configured:
          Boolean(
            publicTarget.host &&
            publicTarget.user
          ),

        host:
          publicTarget.host || null
      }

    }
  });
});


// =========================================================
// GET ALL DEPLOYMENTS
// =========================================================

app.get('/api/deployments', (req, res) => {

  const list =
    [...deployments.values()]
      .sort(
        (a, b) =>
          new Date(b.createdAt) -
          new Date(a.createdAt)
      );

  res.json(list);
});


// =========================================================
// GET SINGLE DEPLOYMENT
// =========================================================

app.get(
  '/api/deployments/:id',
  (req, res) => {

    const record =
      deployments.get(req.params.id);


    if (!record) {

      return res.status(404).json({
        error: 'Deployment not found'
      });

    }


    res.json(record);
  }
);


// =========================================================
// CREATE DEPLOYMENT
// =========================================================

app.post(
  '/api/deployments',
  (req, res) => {

    const {
      repoUrl,

      branch = 'main',

      buildCommand =
        'npm install && npm run build',

      destination = 'private',

      securityRules = {
        allowHttp: true,
        allowHttps: false
      }

    } = req.body || {};


    // -----------------------------------------------------
    // Validate repository
    // -----------------------------------------------------

    if (
      !repoUrl ||
      !/^https?:\/\/.+/.test(
        repoUrl.trim()
      )
    ) {

      return res.status(400).json({
        error:
          'Provide a valid repository URL (https://...).'
      });

    }


    // -----------------------------------------------------
    // Validate destination
    // -----------------------------------------------------

    if (
      !['private', 'public']
        .includes(destination)
    ) {

      return res.status(400).json({
        error:
          'Destination must be "private" or "public".'
      });

    }


    // -----------------------------------------------------
    // Generate deployment ID
    // -----------------------------------------------------

    const id =
      crypto.randomUUID().slice(0, 8);


    // -----------------------------------------------------
    // Deployment record
    // -----------------------------------------------------

    const record = {

      id,

      repoUrl:
        repoUrl.trim(),

      branch:
        (branch || 'main').trim(),

      buildCommand:
        (
          buildCommand ||
          'npm install && npm run build'
        ).trim(),

      destination,

      securityRules: {

        allowHttp:
          Boolean(
            securityRules?.allowHttp
          ),

        allowHttps:
          Boolean(
            securityRules?.allowHttps
          )

      },

      status:
        'deployment_in_progress',

      message:
        'Starting deployment...',

      logs: [
        `[${new Date().toLocaleTimeString()}] Deployment ${id} queued.`
      ],

      appUrl:
        null,

      createdAt:
        new Date().toISOString(),

      updatedAt:
        new Date().toISOString()
    };


    // -----------------------------------------------------
    // Save record
    // -----------------------------------------------------

    deployments.set(
      id,
      record
    );


    // -----------------------------------------------------
    // Logging function
    // -----------------------------------------------------

    const appendLog = (msg) => {

      record.logs.push(
        `[${new Date().toLocaleTimeString()}] ${msg}`
      );

      record.message =
        msg;

      record.updatedAt =
        new Date().toISOString();
    };


    // -----------------------------------------------------
    // Start deployment in background
    // -----------------------------------------------------

    deployToVm({

      repoUrl:
        record.repoUrl,

      branch:
        record.branch,

      buildCommand:
        record.buildCommand,

      destination:
        record.destination,

      securityRules:
        record.securityRules,

      onLog:
        appendLog

    })

      .then((result) => {

        record.status =
          'deployed';

        record.appUrl =
          result.appUrl;

        record.message =
          `Successfully deployed to ${result.targetLabel}`;

        record.updatedAt =
          new Date().toISOString();

      })

      .catch((err) => {

        record.status =
          'failed';

        record.message =
          err.message ||
          'Deployment failed';

        appendLog(
          `ERROR: ${record.message}`
        );

      });


    // -----------------------------------------------------
    // Immediately return deployment record
    // -----------------------------------------------------

    res.status(202).json(
      record
    );
  }
);


// =========================================================
// FIREWALL STATUS
// =========================================================

app.get(
  '/api/firewall/status',
  async (req, res) => {

    const destination =
      req.query.destination === 'public'
        ? 'public'
        : 'private';


    try {

      const status =
        await getVmFirewallStatus(
          destination
        );


      res.json({
        destination,
        ...status
      });

    } catch (err) {

      res.status(500).json({

        destination,

        configured:
          false,

        error:
          err.message

      });

    }
  }
);


// =========================================================
// APPLY FIREWALL RULES
// =========================================================

app.post(
  '/api/firewall/apply',
  async (req, res) => {

    const destination =
      req.body?.destination === 'public'
        ? 'public'
        : 'private';


    try {

      const status =
        await applyVmFirewallRules(
          destination,
          {
            allowHttp:
              Boolean(
                req.body?.allowHttp
              ),

            allowHttps:
              Boolean(
                req.body?.allowHttps
              )
          }
        );


      res.json(status);

    } catch (err) {

      res.status(500).json({

        destination,

        configured:
          false,

        error:
          err.message

      });

    }
  }
);


// =========================================================
// START SERVER
// =========================================================

const server =
  app.listen(
    PORT,
    () => {

      console.log(
        `Backend running on http://localhost:${PORT}`
      );

    }
  );


// =========================================================
// GRACEFUL SHUTDOWN
// =========================================================

let shuttingDown = false;


async function handleShutdown(signal) {

  if (shuttingDown) {
    return;
  }

  shuttingDown = true;


  console.log(
    `\nReceived ${signal}. Cleaning up VMs...`
  );


  // Stop accepting new HTTP requests
  server.close();


  try {

    await cleanupAllVms();

  } catch (err) {

    console.error(
      '[Cleanup] Error:',
      err.message
    );

  }


  console.log(
    '[Shutdown] Backend stopped.'
  );


  process.exit(0);
}


// =========================================================
// SHUTDOWN SIGNALS
// =========================================================

[
  'SIGINT',
  'SIGTERM',
  'SIGBREAK'
].forEach(
  (signal) => {

    process.on(
      signal,
      () => handleShutdown(signal)
    );

  }
);