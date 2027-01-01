/**
 * ============================================================================
 * GitHub Repository Release Update Service
 * ============================================================================
 * Checks `github.com/AhmedAbo-Eita/Electronics_Lab_Inventory/releases` for new
 * desktop versions, compares semver tags, and securely downloads releases.
 *
 * Security controls:
 *   - Explicit HTTPS hostname allowlist restricted to GitHub release domains
 *     for both metadata checks, downloads, and redirects (max 5 redirects).
 *   - Filename sanitization via `path.basename` + strict containment check
 *     inside the Downloads directory (prevents path traversal).
 *   - Streaming SHA-256 digest returned with each downloaded file.
 *   - `runInstaller` and `openDownloadedFile` only operate on the exact file
 *     path downloaded by this process during the current session (prevents
 *     arbitrary local executable invocation from the renderer).
 */

const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const appSettings = require('./appSettings');

const GITHUB_OWNER = 'AhmedAbo-Eita';
const GITHUB_REPO = 'Electronics_Lab_Inventory';
const MAX_REDIRECTS = 5;

const ALLOWED_GITHUB_HOSTS = new Set([
  'github.com',
  'api.github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com'
]);

/** @type {string | null} Exact resolved path of the last asset downloaded by this module. */
let lastDownloadedFilePath = null;

/**
 * Lazily retrieves Electron's `{ app, shell }` when running inside Electron so
 * headless unit tests can import and validate this service safely.
 */
function getElectron() {
  try {
    return require('electron');
  } catch {
    return {};
  }
}

/**
 * Validates that a URL uses HTTPS and targets an allowlisted GitHub host.
 *
 * @param {string} urlStr URL to validate.
 * @returns {URL} Parsed, validated URL object.
 * @throws {Error} When the URL is invalid, non-HTTPS, or off-allowlist.
 */
function validateGitHubHttpsUrl(urlStr) {
  let parsed;
  try {
    parsed = new URL(String(urlStr || ''));
  } catch {
    throw new Error('Invalid update URL.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Update URL must use HTTPS.');
  }
  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_GITHUB_HOSTS.has(host)) {
    throw new Error(`Disallowed update host: ${host}`);
  }
  return parsed;
}

/**
 * Sanitizes a release asset filename and confirms its resolved destination
 * stays strictly inside `downloadsFolder`.
 *
 * @param {string} assetName Untrusted asset filename.
 * @param {string} downloadsFolder Target Downloads directory.
 * @returns {{ fileName: string, destPath: string }}
 * @throws {Error} When the filename is invalid or attempts path traversal.
 */
function resolveSafeDownloadPath(assetName, downloadsFolder) {
  const raw = String(assetName || 'Lab_Inventory_Setup.exe');
  // Normalize Windows/POSIX separators before stripping directory components
  if (raw.includes('..') || raw.includes('/') || raw.includes('\\')) {
    throw new Error('Invalid asset filename: path traversal characters are not allowed.');
  }
  const baseName = path.basename(raw).replace(/[\x00-\x1f<>:"|?*]/g, '').trim();
  if (!baseName || baseName === '.' || baseName === '..') {
    throw new Error('Invalid asset filename.');
  }
  const resolvedDir = path.resolve(downloadsFolder);
  const resolvedDest = path.resolve(resolvedDir, baseName);
  if (!resolvedDest.startsWith(resolvedDir + path.sep)) {
    throw new Error('Resolved download path escapes the Downloads folder.');
  }
  return { fileName: baseName, destPath: resolvedDest };
}

/**
 * Performs an allowlisted HTTPS GET request with User-Agent and bounded redirects.
 *
 * @param {string} urlStr Target GitHub API URL.
 * @param {number} [redirectCount=0] Internal redirect depth counter.
 * @returns {Promise<{ statusCode: number, headers: Object, body: string }>}
 */
function httpsGet(urlStr, redirectCount = 0) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = validateGitHubHttpsUrl(urlStr);
    } catch (err) {
      return reject(err);
    }

    const options = {
      hostname: parsed.hostname,
      path: parsed.pathname + parsed.search,
      headers: {
        'User-Agent': 'Lab-Inventory-Desktop-App',
        'Accept': 'application/vnd.github.v3+json'
      }
    };

    https.get(options, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        if (redirectCount >= MAX_REDIRECTS) {
          res.resume();
          return reject(new Error('Too many redirects while contacting GitHub.'));
        }
        const nextUrl = new URL(res.headers.location, parsed).toString();
        res.resume();
        return httpsGet(nextUrl, redirectCount + 1).then(resolve).catch(reject);
      }

      let data = '';
      res.on('data', (chunk) => {
        data += chunk;
      });
      res.on('end', () => {
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          body: data
        });
      });
    }).on('error', (err) => {
      reject(err);
    });
  });
}

/**
 * Normalizes a semver string for numeric comparison (e.g. "v2.1.0" -> [2, 1, 0]).
 *
 * @param {string} vStr
 * @returns {number[]}
 */
function parseSemver(vStr) {
  if (!vStr) return [0, 0, 0];
  const cleaned = String(vStr).trim().replace(/^[vV]/, '');
  const parts = cleaned.split('.').map((p) => {
    const num = parseInt(p, 10);
    return isNaN(num) ? 0 : num;
  });
  while (parts.length < 3) parts.push(0);
  return parts.slice(0, 3);
}

/**
 * Compares two semver strings: returns 1 if a > b, -1 if a < b, 0 if equal.
 *
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function compareSemver(a, b) {
  const pA = parseSemver(a);
  const pB = parseSemver(b);
  for (let i = 0; i < 3; i++) {
    if (pA[i] > pB[i]) return 1;
    if (pA[i] < pB[i]) return -1;
  }
  return 0;
}

/**
 * Checks GitHub repository releases for a newer version than the running app.
 *
 * @param {Object} [options]
 * @param {boolean} [options.simulate] If true, returns a demo release payload for UI testing.
 * @returns {Promise<Object>}
 */
async function checkForUpdates(options = {}) {
  const { app } = getElectron();
  const currentVersion = app ? app.getVersion() : '2.2.0';
  const nowIso = new Date().toISOString();
  appSettings.saveSettings({ lastUpdateCheck: nowIso });

  if (options.simulate) {
    return {
      ok: true,
      hasUpdate: true,
      currentVersion,
      latestVersion: '2.2.1',
      releaseName: 'Lab Inventory v2.2.1 (Demo Release)',
      releaseNotes: "### What's New in v2.2.1\n- Performance enhancements and automated database sync updates\n- Interactive duplicate MPN resolution with multi-location storage\n- Windows Setup installer prioritization in auto-updater",
      publishedAt: nowIso,
      htmlUrl: `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases`,
      downloadUrl: `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/download/v2.2.1/Lab_Inventory_Setup_2.2.1.exe`,
      assetName: 'Lab_Inventory_Setup_2.2.1.exe',
      assetSize: '82.5 MB',
      isSimulated: true
    };
  }

  try {
    const apiUrl = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases`;
    const res = await httpsGet(apiUrl);

    if (res.statusCode === 404 || res.statusCode === 403) {
      return {
        ok: true,
        hasUpdate: false,
        noReleases: true,
        currentVersion,
        message: 'No official releases found on GitHub repository yet. You are on the current build (v' + currentVersion + ').',
        htmlUrl: `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}`
      };
    }

    if (res.statusCode !== 200) {
      return {
        ok: false,
        currentVersion,
        error: `GitHub API responded with HTTP ${res.statusCode}.`
      };
    }

    const releases = JSON.parse(res.body);
    if (!Array.isArray(releases) || releases.length === 0) {
      return {
        ok: true,
        hasUpdate: false,
        noReleases: true,
        currentVersion,
        message: 'No published releases in this repository yet. You are using the latest version (v' + currentVersion + ').',
        htmlUrl: `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}`
      };
    }

    const validReleases = releases.filter((r) => !r.draft);
    if (validReleases.length === 0) {
      return {
        ok: true,
        hasUpdate: false,
        currentVersion,
        message: 'No public release available yet.'
      };
    }

    const latest = validReleases[0];
    const latestTag = latest.tag_name || latest.name || '';
    const cleanLatest = latestTag.replace(/^[vV]/, '');
    const cleanCurrent = String(currentVersion || '2.2.0').replace(/^[vV]/, '');
    const cmp = compareSemver(cleanLatest, cleanCurrent);
    const hasUpdate = cmp > 0;
    const isAhead = cmp < 0;
    const isMatching = cmp === 0;

    let assetName = '';
    let downloadUrl = '';
    let assetSize = '';
    let installerAsset = null;
    let portableAsset = null;

    if (Array.isArray(latest.assets) && latest.assets.length > 0) {
      installerAsset = latest.assets.find((a) => {
        if (!a.name || !a.name.toLowerCase().endsWith('.exe')) return false;
        const lower = a.name.toLowerCase();
        return (lower.includes('setup') || lower.includes('installer') || lower.includes('install')) && !lower.includes('portable');
      });

      portableAsset = latest.assets.find((a) => {
        if (!a.name || !a.name.toLowerCase().endsWith('.exe')) return false;
        return a.name.toLowerCase().includes('portable');
      });

      if (!installerAsset) {
        installerAsset = latest.assets.find((a) => {
          if (!a.name || !a.name.toLowerCase().endsWith('.exe')) return false;
          return !a.name.toLowerCase().includes('portable');
        });
      }

      const targetAsset = installerAsset || latest.assets.find((a) => a.name && a.name.toLowerCase().endsWith('.exe')) || latest.assets[0];

      if (targetAsset) {
        assetName = targetAsset.name;
        downloadUrl = targetAsset.browser_download_url;
        assetSize = (targetAsset.size / (1024 * 1024)).toFixed(1) + ' MB';
      }
    }

    return {
      ok: true,
      hasUpdate,
      isAhead,
      isMatching,
      currentVersion: cleanCurrent,
      latestVersion: cleanLatest,
      releaseName: latest.name || latestTag,
      releaseNotes: latest.body || 'No release notes provided.',
      publishedAt: latest.published_at,
      htmlUrl: latest.html_url || `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases`,
      downloadUrl: downloadUrl || latest.html_url,
      assetName: assetName || `Lab_Inventory_Setup_${cleanLatest}.exe`,
      assetSize,
      installerAsset: installerAsset ? {
        name: installerAsset.name,
        downloadUrl: installerAsset.browser_download_url,
        size: (installerAsset.size / (1024 * 1024)).toFixed(1) + ' MB'
      } : null,
      portableAsset: portableAsset ? {
        name: portableAsset.name,
        downloadUrl: portableAsset.browser_download_url,
        size: (portableAsset.size / (1024 * 1024)).toFixed(1) + ' MB'
      } : null
    };
  } catch (err) {
    return {
      ok: false,
      currentVersion,
      error: `Failed to check for updates: ${err.message}`
    };
  }
}

/**
 * Downloads an allowlisted GitHub release asset to the user's Downloads folder,
 * tracking progress and computing a SHA-256 integrity hash.
 *
 * @param {Object} params
 * @param {string} params.downloadUrl HTTPS GitHub release URL.
 * @param {string} params.assetName Target filename (sanitized against traversal).
 * @param {(progress: { percent: number, transferred: number, total: number }) => void} [onProgress]
 * @returns {Promise<{ ok: boolean, filePath?: string, fileName?: string, sha256?: string, error?: string }>}
 */
function downloadReleaseAsset({ downloadUrl, assetName } = {}, onProgress) {
  return new Promise((resolve) => {
    if (!downloadUrl) {
      return resolve({ ok: false, error: 'Download URL is missing.' });
    }

    try {
      validateGitHubHttpsUrl(downloadUrl);
    } catch (err) {
      return resolve({ ok: false, error: err.message });
    }

    const { app } = getElectron();
    const downloadsFolder = app ? app.getPath('downloads') : path.join(process.cwd(), 'downloads');
    let safeTarget;
    try {
      safeTarget = resolveSafeDownloadPath(assetName, downloadsFolder);
    } catch (err) {
      return resolve({ ok: false, error: err.message });
    }

    if (!fs.existsSync(downloadsFolder)) {
      try {
        fs.mkdirSync(downloadsFolder, { recursive: true });
      } catch (err) {
        return resolve({ ok: false, error: `Could not create Downloads directory: ${err.message}` });
      }
    }

    const { fileName, destPath } = safeTarget;

    function startDownload(targetUrl, redirectCount = 0) {
      let parsed;
      try {
        parsed = validateGitHubHttpsUrl(targetUrl);
      } catch (err) {
        return resolve({ ok: false, error: err.message });
      }

      const options = {
        hostname: parsed.hostname,
        path: parsed.pathname + parsed.search,
        headers: {
          'User-Agent': 'Lab-Inventory-Desktop-App'
        }
      };

      https.get(options, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          if (redirectCount >= MAX_REDIRECTS) {
            return resolve({ ok: false, error: 'Too many redirects while downloading update.' });
          }
          const nextUrl = new URL(res.headers.location, parsed).toString();
          return startDownload(nextUrl, redirectCount + 1);
        }

        if (res.statusCode !== 200) {
          res.resume();
          return resolve({ ok: false, error: `Download failed with HTTP ${res.statusCode}` });
        }

        const fileStream = fs.createWriteStream(destPath);
        const hash = crypto.createHash('sha256');
        const totalBytes = parseInt(res.headers['content-length'] || '0', 10);
        let transferredBytes = 0;

        res.on('data', (chunk) => {
          transferredBytes += chunk.length;
          hash.update(chunk);
          fileStream.write(chunk);
          if (totalBytes > 0 && typeof onProgress === 'function') {
            const percent = Math.min(100, Math.round((transferredBytes / totalBytes) * 100));
            onProgress({ percent, transferred: transferredBytes, total: totalBytes });
          }
        });

        res.on('end', () => {
          fileStream.end(() => {
            const sha256 = hash.digest('hex');
            // Record the exact verified download location for `runInstaller`
            lastDownloadedFilePath = destPath;
            if (typeof onProgress === 'function') {
              onProgress({ percent: 100, transferred: transferredBytes, total: totalBytes });
            }
            resolve({ ok: true, filePath: destPath, fileName, sha256 });
          });
        });

        res.on('error', (err) => {
          fileStream.close();
          fs.unlink(destPath, () => {});
          resolve({ ok: false, error: err.message });
        });
      }).on('error', (err) => {
        resolve({ ok: false, error: err.message });
      });
    }

    startDownload(downloadUrl, 0);
  });
}

/**
 * Verifies that a caller-supplied path matches the exact asset downloaded by
 * `downloadReleaseAsset` during this session.
 *
 * @param {string} filePath
 * @returns {boolean}
 */
function isApprovedDownloadPath(filePath) {
  if (!lastDownloadedFilePath || !filePath || typeof filePath !== 'string') {
    return false;
  }
  return path.resolve(filePath) === path.resolve(lastDownloadedFilePath);
}

/**
 * Reveals the recently downloaded update asset in File Explorer.
 * Rejects arbitrary paths that were not downloaded by `downloadReleaseAsset`.
 *
 * @param {string} filePath
 * @returns {{ ok: boolean, error?: string }}
 */
function openDownloadedFile(filePath) {
  if (!isApprovedDownloadPath(filePath)) {
    return { ok: false, error: 'Blocked: Only files downloaded by the built-in updater can be opened.' };
  }
  if (!fs.existsSync(lastDownloadedFilePath)) {
    return { ok: false, error: 'File not found on disk.' };
  }
  const { shell } = getElectron();
  try {
    shell.showItemInFolder(lastDownloadedFilePath);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/**
 * Launches the recently downloaded installer executable.
 * Rejects arbitrary paths supplied by the renderer process.
 *
 * @param {string} filePath
 * @returns {Promise<{ ok: boolean, error?: string }>}
 */
async function runInstaller(filePath) {
  if (!isApprovedDownloadPath(filePath)) {
    return { ok: false, error: 'Blocked: Only the installer downloaded by the built-in updater can be executed.' };
  }
  if (!fs.existsSync(lastDownloadedFilePath)) {
    return { ok: false, error: 'Installer file not found on disk.' };
  }
  const { shell } = getElectron();
  try {
    const errorMsg = await shell.openPath(lastDownloadedFilePath);
    if (errorMsg) {
      return { ok: false, error: errorMsg };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

module.exports = {
  checkForUpdates,
  downloadReleaseAsset,
  openDownloadedFile,
  runInstaller,
  validateGitHubHttpsUrl,
  resolveSafeDownloadPath
};
