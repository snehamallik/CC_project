import { useEffect, useState } from 'react';

const API_BASE_URL = 'http://localhost:5000';

function App() {
  const [repoUrl, setRepoUrl] = useState('');
  const [branch, setBranch] = useState('main');
  const [buildCommand, setBuildCommand] = useState(
    'npm install && npm run build'
  );
  const [destination, setDestination] = useState('private');

  const [allowHttp, setAllowHttp] = useState(true);
  const [allowHttps, setAllowHttps] = useState(false);

  const [deployment, setDeployment] = useState(null);
  const [deployments, setDeployments] = useState([]);

  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [isDeploying, setIsDeploying] = useState(false);

  const [privateFirewall, setPrivateFirewall] = useState(null);
  const [publicFirewall, setPublicFirewall] = useState(null);

  const [firewallMessage, setFirewallMessage] = useState('');
  const [firewallError, setFirewallError] = useState('');
  const [applyingFirewall, setApplyingFirewall] = useState(false);

  // ------------------------------------------
  // Deployment History
  // ------------------------------------------

  async function loadDeployments() {
    try {
      const response = await fetch(
        `${API_BASE_URL}/api/deployments`
      );

      if (!response.ok) {
        throw new Error('Unable to load deployment history.');
      }

      const data = await response.json();
      setDeployments(data);
    } catch (err) {
      console.error(err);
    }
  }

  // ------------------------------------------
  // Firewall Status
  // ------------------------------------------

  async function loadFirewallStatus(destination) {
    try {
      const response = await fetch(
        `${API_BASE_URL}/api/firewall/status?destination=${destination}`
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          data.error || 'Unable to load firewall status.'
        );
      }

      if (destination === 'private') {
        setPrivateFirewall(data);
      } else {
        setPublicFirewall(data);
      }
    } catch (err) {
      console.error(
        `Firewall status error (${destination}):`,
        err
      );
    }
  }

  // ------------------------------------------
  // Initial Page Load
  // ------------------------------------------

  useEffect(() => {
    loadDeployments();

    loadFirewallStatus('private');
    loadFirewallStatus('public');
  }, []);

  // ------------------------------------------
  // Deployment Polling
  // ------------------------------------------

  useEffect(() => {
    if (!deployment?.id) {
      return;
    }

    if (
      deployment.status === 'deployed' ||
      deployment.status === 'failed'
    ) {
      return;
    }

    const interval = setInterval(async () => {
      try {
        const response = await fetch(
          `${API_BASE_URL}/api/deployments/${deployment.id}`
        );

        if (!response.ok) {
          throw new Error(
            'Unable to get deployment status.'
          );
        }

        const data = await response.json();

        setDeployment(data);
        setStatus(data.message || '');

        if (
          data.status === 'deployed' ||
          data.status === 'failed'
        ) {
          setIsDeploying(false);
          clearInterval(interval);
          loadDeployments();
        }
      } catch (err) {
        setError(err.message);
        setIsDeploying(false);
      }
    }, 2000);

    return () => clearInterval(interval);
  }, [deployment?.id, deployment?.status]);

  // ------------------------------------------
  // Start Deployment
  // ------------------------------------------

  async function handleDeploy(event) {
    event.preventDefault();

    setStatus('Starting deployment...');
    setError('');
    setDeployment(null);
    setIsDeploying(true);

    try {
      const response = await fetch(
        `${API_BASE_URL}/api/deployments`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            repoUrl,
            branch,
            buildCommand,
            destination,
            securityRules: {
              allowHttp,
              allowHttps,
            },
          }),
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          data.error || 'Deployment request failed.'
        );
      }

      setDeployment(data);
      setStatus(data.message || 'Deployment started.');

      loadDeployments();
    } catch (err) {
      setError(err.message);
      setStatus('');
      setIsDeploying(false);
    }
  }

  // ------------------------------------------
  // Apply Firewall Rules
  // ------------------------------------------

  async function applyFirewall(destination, http, https) {
    setFirewallMessage('');
    setFirewallError('');
    setApplyingFirewall(true);

    try {
      const response = await fetch(
        `${API_BASE_URL}/api/firewall/apply`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            destination,
            allowHttp: http,
            allowHttps: https,
          }),
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          data.error || 'Unable to apply firewall rules.'
        );
      }

      if (destination === 'private') {
        setPrivateFirewall(data);
      } else {
        setPublicFirewall(data);
      }

      setFirewallMessage(
        `${destination === 'private' ? 'Private' : 'Public'} Cloud firewall updated successfully.`
      );
    } catch (err) {
      setFirewallError(err.message);
    } finally {
      setApplyingFirewall(false);
    }
  }

  // ------------------------------------------
  // Status Text
  // ------------------------------------------

  function getStatusText(currentStatus) {
    switch (currentStatus) {
      case 'deployment_in_progress':
        return 'Deployment in progress';

      case 'deployed':
        return 'Deployment successful';

      case 'failed':
        return 'Deployment failed';

      default:
        return currentStatus || 'Unknown';
    }
  }

  // ------------------------------------------
  // Firewall Component
  // ------------------------------------------

  function FirewallPanel({
    title,
    destination,
    firewall,
  }) {
    const httpAllowed = firewall?.httpAllowed ?? false;
    const httpsAllowed = firewall?.httpsAllowed ?? false;

    return (
      <div>
        <h3>{title}</h3>

        {!firewall ? (
          <p>Loading firewall status...</p>
        ) : firewall.configured === false ? (
          <p>
            {firewall.message ||
              'This cloud target is not configured.'}
          </p>
        ) : (
          <>
            <p>
              HTTP:{' '}
              {httpAllowed ? 'Allowed' : 'Blocked'}
            </p>

            <p>
              HTTPS:{' '}
              {httpsAllowed ? 'Allowed' : 'Blocked'}
            </p>

            <button
              type="button"
              disabled={applyingFirewall}
              onClick={() =>
                applyFirewall(
                  destination,
                  !httpAllowed,
                  httpsAllowed
                )
              }
            >
              {applyingFirewall
                ? 'Updating...'
                : httpAllowed
                ? 'Block HTTP'
                : 'Allow HTTP'}
            </button>

            {' '}

            <button
              type="button"
              disabled={applyingFirewall}
              onClick={() =>
                applyFirewall(
                  destination,
                  httpAllowed,
                  !httpsAllowed
                )
              }
            >
              {applyingFirewall
                ? 'Updating...'
                : httpsAllowed
                ? 'Block HTTPS'
                : 'Allow HTTPS'}
            </button>
          </>
        )}
      </div>
    );
  }

  return (
    <div>
      <h1>Hybrid Cloud Deployment Manager</h1>

      <p>
        Deploy your React application to Private Cloud
        or Public Cloud.
      </p>

      <hr />

      {/* ---------------------------------- */}
      {/* Deployment Form */}
      {/* ---------------------------------- */}

      <h2>Deployment</h2>

      <form onSubmit={handleDeploy}>
        <div>
          <label>Repository URL</label>
          <br />

          <input
            type="text"
            value={repoUrl}
            onChange={(event) =>
              setRepoUrl(event.target.value)
            }
            placeholder="https://github.com/username/repository"
            required
          />
        </div>

        <br />

        <div>
          <label>Branch</label>
          <br />

          <input
            type="text"
            value={branch}
            onChange={(event) =>
              setBranch(event.target.value)
            }
            required
          />
        </div>

        <br />

        <div>
          <label>Build Command</label>
          <br />

          <input
            type="text"
            value={buildCommand}
            onChange={(event) =>
              setBuildCommand(event.target.value)
            }
            required
          />
        </div>

        <br />

        <div>
          <label>Destination</label>
          <br />

          <label>
            <input
              type="radio"
              name="destination"
              value="private"
              checked={destination === 'private'}
              onChange={(event) =>
                setDestination(event.target.value)
              }
            />
            Private Cloud
          </label>

          <br />

          <label>
            <input
              type="radio"
              name="destination"
              value="public"
              checked={destination === 'public'}
              onChange={(event) =>
                setDestination(event.target.value)
              }
            />
            Public Cloud
          </label>
        </div>

        <br />

        <div>
          <label>Firewall Rules for Deployment</label>
          <br />

          <label>
            <input
              type="checkbox"
              checked={allowHttp}
              onChange={(event) =>
                setAllowHttp(event.target.checked)
              }
            />
            Allow HTTP
          </label>

          <br />

          <label>
            <input
              type="checkbox"
              checked={allowHttps}
              onChange={(event) =>
                setAllowHttps(event.target.checked)
              }
            />
            Allow HTTPS
          </label>
        </div>

        <br />

        <button
          type="submit"
          disabled={isDeploying}
        >
          {isDeploying
            ? 'Deploying...'
            : 'Deploy'}
        </button>
      </form>

      <br />

      {status && (
        <div>
          <strong>Status:</strong> {status}
        </div>
      )}

      {error && (
        <div>
          <strong>Error:</strong> {error}
        </div>
      )}

      {/* ---------------------------------- */}
      {/* Firewall Management */}
      {/* ---------------------------------- */}

      <hr />

      <h2>Firewall Management</h2>

      <FirewallPanel
        title="Private Cloud"
        destination="private"
        firewall={privateFirewall}
      />

      <hr />

      <FirewallPanel
        title="Public Cloud"
        destination="public"
        firewall={publicFirewall}
      />

      {firewallMessage && (
        <p>
          <strong>{firewallMessage}</strong>
        </p>
      )}

      {firewallError && (
        <p>
          <strong>Error:</strong> {firewallError}
        </p>
      )}

      {/* ---------------------------------- */}
      {/* Current Deployment */}
      {/* ---------------------------------- */}

      {deployment && (
        <div>
          <hr />

          <h2>Current Deployment</h2>

          <p>
            <strong>ID:</strong> {deployment.id}
          </p>

          <p>
            <strong>Repository:</strong>{' '}
            {deployment.repoUrl}
          </p>

          <p>
            <strong>Branch:</strong>{' '}
            {deployment.branch}
          </p>

          <p>
            <strong>Destination:</strong>{' '}
            {deployment.destination}
          </p>

          <p>
            <strong>Status:</strong>{' '}
            {getStatusText(deployment.status)}
          </p>

          {deployment.appUrl && (
            <p>
              <strong>Live Application:</strong>{' '}
              <a
                href={deployment.appUrl}
                target="_blank"
                rel="noreferrer"
              >
                {deployment.appUrl}
              </a>
            </p>
          )}

          <h3>Deployment Logs</h3>

          <div>
            {deployment.logs &&
              deployment.logs.map((log, index) => (
                <div key={index}>
                  {log}
                </div>
              ))}
          </div>
        </div>
      )}

      {/* ---------------------------------- */}
      {/* Deployment History */}
      {/* ---------------------------------- */}

      <div>
        <hr />

        <h2>Deployment History</h2>

        {deployments.length === 0 ? (
          <p>No deployments yet.</p>
        ) : (
          deployments.map((item) => (
            <div key={item.id}>
              <p>
                <strong>ID:</strong> {item.id}
              </p>

              <p>
                <strong>Repository:</strong>{' '}
                {item.repoUrl}
              </p>

              <p>
                <strong>Destination:</strong>{' '}
                {item.destination}
              </p>

              <p>
                <strong>Status:</strong>{' '}
                {getStatusText(item.status)}
              </p>

              {item.appUrl && (
                <p>
                  <a
                    href={item.appUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open Application
                  </a>
                </p>
              )}

              <hr />
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export default App;