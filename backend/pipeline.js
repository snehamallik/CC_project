const { execFile } = require('child_process');
const { promisify } = require('util');
const fs = require('fs');
const path = require('path');

const execFileAsync = promisify(execFile);

async function runCommand(command, args, options = {}) {
  const { stdout, stderr } = await execFileAsync(command, args, {
    ...options,
    maxBuffer: 10 * 1024 * 1024,
  });

  return {
    stdout: stdout.trim(),
    stderr: stderr.trim(),
  };
}

async function runCiPipeline({
  repoUrl,
  branch = 'main',
  buildCommand = 'npm install && npm run build',
  onLog = () => {},
}) {
  onLog('CI started.');
  onLog(`Repository: ${repoUrl}`);
  onLog(`Branch: ${branch}`);

  const timestamp = Date.now();
  const workDir = path.resolve(`.pipeline-work-${timestamp}`);
  const artifactPath = path.resolve(`hybrid-cloud-artifact-${timestamp}.tar.gz`);

  try {
    // -------------------------
    // CI: Clone repository
    // -------------------------
    onLog('Cloning repository...');

    await runCommand('git', [
      'clone',
      '--depth',
      '1',
      '--branch',
      branch,
      repoUrl,
      workDir,
    ]);

    onLog('Repository cloned successfully.');

    // -------------------------
    // CI: Install + Build
    // -------------------------
    onLog(`Running build command: ${buildCommand}`);

    const result = await runCommand(
      process.platform === 'win32' ? 'cmd.exe' : 'bash',
      process.platform === 'win32'
        ? ['/c', `cd /d "${workDir}" && ${buildCommand}`]
        : ['-lc', `cd "${workDir}" && ${buildCommand}`],
      {
        timeout: 300000,
      }
    );

    if (result.stdout) {
      result.stdout
        .split('\n')
        .filter(Boolean)
        .forEach((line) => onLog(`[CI] ${line}`));
    }

    if (result.stderr) {
      result.stderr
        .split('\n')
        .filter(Boolean)
        .forEach((line) => onLog(`[CI] ${line}`));
    }

    // -------------------------
    // CI: Find build directory
    // -------------------------
    let buildDir = null;

    if (fs.existsSync(path.join(workDir, 'dist'))) {
      buildDir = path.join(workDir, 'dist');
    } else if (fs.existsSync(path.join(workDir, 'build'))) {
      buildDir = path.join(workDir, 'build');
    }

    if (!buildDir) {
      throw new Error(
        'CI completed but no dist/ or build/ folder was found.'
      );
    }

    onLog(`Build folder found: ${buildDir}`);

    // -------------------------
    // CI: Create deployment artifact
    // -------------------------
    onLog('Creating deployment artifact...');

    await runCommand(
      'tar.exe',
      [
        '-czf',
        artifactPath,
        '-C',
        buildDir,
        '.',
      ],
      {
        timeout: 120000,
      }
    );

    if (!fs.existsSync(artifactPath)) {
      throw new Error('Failed to create deployment artifact.');
    }

    const artifactSize = fs.statSync(artifactPath).size;

    onLog(
      `Deployment artifact created successfully (${artifactSize} bytes).`
    );

    onLog('CI pipeline completed successfully.');

    return {
      success: true,
      workDir,
      buildDir,
      artifactPath,
    };
  } catch (err) {
    onLog(`CI failed: ${err.message}`);

    throw new Error(`CI pipeline failed: ${err.message}`);
  }
}

function cleanupCiWorkspace(workDir, artifactPath) {
  for (const target of [workDir, artifactPath]) {
    if (!target) continue;

    try {
      fs.rmSync(target, {
        recursive: true,
        force: true,
      });
    } catch (err) {
      console.log(
        `[CI Cleanup] Could not remove ${target}: ${err.message}`
      );
    }
  }
}

module.exports = {
  runCiPipeline,
  cleanupCiWorkspace,
};