function App() {
  return (
    <div>
      <h1>Hybrid Cloud Deployment Manager</h1>

      <p>
        Deploy your React application to Private Cloud or Public Cloud.
      </p>

      <h2>Deployment</h2>

      <form>
        <div>
          <label>Repository URL</label>
          <br />
          <input
            type="text"
            placeholder="https://github.com/username/repository"
          />
        </div>

        <br />

        <div>
          <label>Branch</label>
          <br />
          <input type="text" defaultValue="main" />
        </div>

        <br />

        <div>
          <label>Build Command</label>
          <br />
          <input
            type="text"
            defaultValue="npm install && npm run build"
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
              defaultChecked
            />
            Private Cloud
          </label>

          <br />

          <label>
            <input
              type="radio"
              name="destination"
              value="public"
            />
            Public Cloud
          </label>
        </div>

        <br />

        <button type="submit">
          Deploy
        </button>
      </form>
    </div>
  );
}

export default App;