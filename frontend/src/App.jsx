import { useState } from 'react';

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

  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  async function handleDeploy(event) {
    event.preventDefault();

    setStatus('Starting deployment...');
    setError('');

    try {
      const response = await fetch(`${API_BASE_URL}/api/deployments`, {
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
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'Deployment request failed.');
      }

      setStatus(
        `Deployment ${data.id} started successfully.`
      );
    } catch (err) {
      setError(err.message);
      setStatus('');
    }
  }

  return (
    <div>
      <h1>Hybrid Cloud Deployment Manager</h1>

      <p>
        Deploy your React application to Private Cloud or Public Cloud.
      </p>

      <h2>Deployment</h2>

      <form onSubmit={handleDeploy}>
        <div>
          <label>Repository URL</label>
          <br />

          <input
            type="text"
            value={repoUrl}
            onChange={(event) => setRepoUrl(event.target.value)}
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
            onChange={(event) => setBranch(event.target.value)}
          />
        </div>

        <br />

        <div>
          <label>Build Command</label>
          <br />

          <input
            type="text"
            value={buildCommand}
            onChange={(event) => setBuildCommand(event.target.value)}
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
              onChange={(event) => setDestination(event.target.value)}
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
              onChange={(event) => setDestination(event.target.value)}
            />
            Public Cloud
          </label>
        </div>

        <br />

        <div>
          <label>Firewall Rules</label>
          <br />

          <label>
            <input
              type="checkbox"
              checked={allowHttp}
              onChange={(event) => setAllowHttp(event.target.checked)}
            />
            Allow HTTP
          </label>

          <br />

          <label>
            <input
              type="checkbox"
              checked={allowHttps}
              onChange={(event) => setAllowHttps(event.target.checked)}
            />
            Allow HTTPS
          </label>
        </div>

        <br />

        <button type="submit">
          Deploy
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
    </div>
  );
}

export default App;