import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_DIR = path.resolve(__dirname, '..');
const ROOT_DIR = path.resolve(FRONTEND_DIR, '..');

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

describe('EAS & App Store Build Configuration (Section 2.5)', () => {
  it('frontend/eas.json defines development, preview, and production profiles with channels and submit config', () => {
    const eas = readJson(path.join(FRONTEND_DIR, 'eas.json'));

    assert.equal(eas.cli.appVersionSource, 'remote');

    assert.equal(eas.build.development.developmentClient, true);
    assert.equal(eas.build.development.distribution, 'internal');
    assert.equal(eas.build.development.channel, 'development');

    assert.equal(eas.build.preview.distribution, 'internal');
    assert.equal(eas.build.preview.channel, 'preview');
    assert.equal(eas.build.preview.android.buildType, 'apk');

    assert.equal(eas.build.production.distribution, 'store');
    assert.equal(eas.build.production.channel, 'production');
    assert.equal(eas.build.production.autoIncrement, true);
    assert.equal(eas.build.production.android.buildType, 'app-bundle');

    assert.ok(eas.submit && eas.submit.production, 'submit.production must be defined');
    assert.equal(eas.submit.production.android.track, 'internal');
    assert.ok('ios' in eas.submit.production, 'submit.production.ios must be defined');
  });

  it('frontend/app.json configures bundleIdentifier, runtimeVersion, and EAS updates URL', () => {
    const appConfig = readJson(path.join(FRONTEND_DIR, 'app.json'));
    const expo = appConfig.expo;
    const projectId = expo.extra?.eas?.projectId;

    assert.ok(projectId, 'extra.eas.projectId must be set');
    assert.equal(expo.ios.bundleIdentifier, 'ai.lifelens.app');
    assert.equal(expo.android.package, 'ai.lifelens.app');

    assert.deepEqual(expo.runtimeVersion, { policy: 'appVersion' });
    assert.equal(expo.updates.enabled, true);
    assert.equal(expo.updates.checkAutomatically, 'ON_LOAD');
    assert.equal(expo.updates.fallbackToCacheTimeout, 0);
    assert.equal(expo.updates.url, `https://u.expo.dev/${projectId}`);
  });

  it('frontend/package.json includes expo-updates', () => {
    const pkg = readJson(path.join(FRONTEND_DIR, 'package.json'));
    assert.ok(pkg.dependencies['expo-updates'], 'expo-updates must be installed in dependencies');
  });

  it('Android native manifest and strings.xml enable expo-updates with matching project URL and runtime version', () => {
    const appConfig = readJson(path.join(FRONTEND_DIR, 'app.json'));
    const projectId = appConfig.expo.extra.eas.projectId;

    const manifest = fs.readFileSync(
      path.join(FRONTEND_DIR, 'android/app/src/main/AndroidManifest.xml'),
      'utf8'
    );
    assert.match(
      manifest,
      /<meta-data android:name="expo\.modules\.updates\.ENABLED" android:value="true"\s*\/>/
    );
    assert.match(
      manifest,
      new RegExp(
        `<meta-data android:name="expo\\.modules\\.updates\\.EXPO_UPDATE_URL" android:value="https://u\\.expo\\.dev/${projectId}"\\s*/>`
      )
    );
    assert.match(
      manifest,
      /<meta-data android:name="expo\.modules\.updates\.EXPO_RUNTIME_VERSION" android:value="@string\/expo_runtime_version"\s*\/>/
    );

    const stringsXml = fs.readFileSync(
      path.join(FRONTEND_DIR, 'android/app/src/main/res/values/strings.xml'),
      'utf8'
    );
    assert.match(
      stringsXml,
      /<string name="expo_runtime_version" translatable="false">1\.0\.0<\/string>/
    );
  });

  it('.github/workflows/build.yml defines test -> build -> submit pipeline and OTA update job', () => {
    const workflow = fs.readFileSync(
      path.join(ROOT_DIR, '.github/workflows/build.yml'),
      'utf8'
    );

    assert.match(workflow, /backend-ci:/);
    assert.match(workflow, /frontend-ci:/);
    assert.match(workflow, /eas-build:/);
    assert.match(workflow, /needs:\s*\[backend-ci,\s*frontend-ci\]/);
    assert.match(workflow, /eas-submit:/);
    assert.match(workflow, /needs:\s*\[eas-build\]/);
    assert.match(workflow, /eas-update:/);
    assert.match(workflow, /eas build --platform/);
    assert.match(workflow, /eas submit --platform/);
    assert.match(workflow, /eas update --channel/);
  });

  it('.gitignore excludes production keystores and signing credentials', () => {
    const gitignore = fs.readFileSync(path.join(ROOT_DIR, '.gitignore'), 'utf8');
    for (const pattern of ['*.jks', '*.keystore', '*.p8', '*.p12', 'credentials.json']) {
      assert.ok(gitignore.includes(pattern), `.gitignore must exclude ${pattern}`);
    }
  });
});
