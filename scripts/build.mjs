import { sourceBuildId } from './build-identity.mjs';
const buildId = sourceBuildId();
import fs from 'node:fs';
import crypto from 'node:crypto';
import { build } from 'esbuild';
// Build the fixture API and deployable Worker from the same source identity.
// A frontend-only change must not leave an older API bundle in the checkpoint.
await build({
  entryPoints: ['tests/api-entry.ts'],
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'es2022',
  outfile: 'work/test-api.mjs',
  define: { __PLAYLOGUE_BUILD_ID__: JSON.stringify(buildId) },
});
const files = [
  'shared/routing.mjs',
  'shared/default-guide.mjs',
  'shared/detonation-case.mjs',
  'client/custom-research.html',
  'client/custom-research.js',
  'client/custom-research.css',
  'shared/custom-study.mjs',
  'index.html',
  'client/bootstrap.js',
  'client/capabilities.js',
  'client/app.js',
  'client/adapter.js',
  'client/demo-adapter.js',
  'client/demo-runtime.js',
  'client/sample-study.js',
  'client/insight-views.js',
  'shared/session.mjs',
  'shared/evidence.mjs',
  'shared/candidates.mjs',
  'shared/probe-engine.mjs',
  'shared/insight-engine.mjs',
  'client/styles.css',
  'client/voice-adapter.js',
  'client/pcm-worklet.js',
];
const assets = {};
const hashes = {};
for (const file of files) {
  const body = fs.readFileSync(file, 'utf8');
  assets['/' + file] = {
    body,
    type: file.endsWith('.html')
      ? 'text/html; charset=utf-8'
      : file.endsWith('.css')
        ? 'text/css; charset=utf-8'
        : 'text/javascript; charset=utf-8',
  };
  hashes[file] = crypto.createHash('sha256').update(body).digest('hex');
}
fs.mkdirSync('work', { recursive: true });
fs.writeFileSync('work/assets.mjs', 'export default ' + JSON.stringify(assets) + ';');
await build({
  entryPoints: ['server/worker.ts'],
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'es2022',
  outfile: 'dist/server/index.js',
  define: { __PLAYLOGUE_BUILD_ID__: JSON.stringify(buildId) },
}); // A source checkout builds without private hosting metadata. Configure a deployment locally.
if (fs.existsSync('.openai/hosting.json')) {
  fs.mkdirSync('dist/.openai', { recursive: true });
  fs.copyFileSync('.openai/hosting.json', 'dist/.openai/hosting.json');
}
fs.cpSync('drizzle', 'dist/drizzle', { recursive: true });
fs.writeFileSync(
  'work/build-manifest.json',
  JSON.stringify(
    {
      generated_at: new Date().toISOString(),
      build_version: buildId,
      source_assets: hashes,
      worker_sha256: crypto
        .createHash('sha256')
        .update(fs.readFileSync('dist/server/index.js'))
        .digest('hex'),
      provider_transport: 'default_disabled_explicit_local_or_hosted_gates',
    },
    null,
    2,
  ),
);
console.log('Worker ESM, explicit asset map and generated migrations built locally.');
