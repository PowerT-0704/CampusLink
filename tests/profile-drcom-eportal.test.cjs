'use strict';

// NingMeng123 — declarative ePortal profiles never carry runtime credentials.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  builtinProfile, builtinProfiles, defaultProfile, DEFAULT_PORTAL_DISCOVERY_URL,
  parseProfile, validateProfile, publicProfile, exportProfileJson, profileParameters,
} = require('../electron/profiles.cjs');
const { CampusService } = require('../electron/service.cjs');
const { formerBuiltinProfiles } = require('./fixtures/former-builtin-profiles.cjs');

const jdztcProfile = formerBuiltinProfiles.find(profile => profile.id === 'builtin-jdztc');
const jdztcExample = require('./fixtures/jdztc-campus.example.json');

test('Jingdezhen Ceramic University exports an importable profile without runtime device or account data', () => {
  assert.equal(builtinProfiles.some(profile => profile.id === jdztcProfile.id), false);
  assert.equal(jdztcProfile.homepage, 'http://172.29.0.2/a79.htm');
  assert.equal(jdztcProfile.protocol, 'drcom-eportal');
  assert.equal(jdztcProfile.author, 'NingMeng123');
  assert.deepEqual(profileParameters(jdztcProfile), { operator: 'telecom' });
  assert.deepEqual(jdztcProfile.drcomEportal, { variant: 'portal-v4', apiPort: 801 });
  for (const operator of ['telecom', 'cmcc', 'unicom', 'xyw', 'raw']) assert.deepEqual(profileParameters(jdztcProfile, { operator }), { operator });
  assert.deepEqual(jdztcProfile.fields[0].options.map(option => option.value), ['telecom', 'cmcc', 'unicom', 'xyw', 'raw']);
  assert.deepEqual(publicProfile(jdztcProfile).portalDiscovery, { url: DEFAULT_PORTAL_DISCOVERY_URL });
  const runtime = {
    ...jdztcProfile,
    discoveredEntry: 'http://172.29.0.2/a79.htm?userip=10.1.2.3',
    username: 'local-student', password: 'local-secret', parameters: { operator: 'unknown' },
  };
  const text = exportProfileJson(runtime);
  const copy = parseProfile(text);
  assert.equal(copy.id, 'jdztc-copy');
  assert.deepEqual(copy, { ...jdztcProfile, id: 'jdztc-copy' });
  assert.deepEqual(parseProfile(JSON.stringify(jdztcExample)), { ...jdztcProfile, id: 'jdztc-campus' });
  for (const value of ['local-student', 'local-secret', '10.1.2.3', 'discoveredEntry', 'unknown']) assert.equal(text.includes(value), false);
});

test('Dr.COM ePortal definitions reject arbitrary requests, protocol mixing and unsafe entry points', () => {
  const base = parseProfile(exportProfileJson(jdztcProfile));
  for (const change of [
    p => { p.operations = {}; },
    p => { p.ruijie = {}; },
    p => { p.script = 'process.exit()'; },
    p => { p.homepage = 'file:///C:/test.htm'; },
    p => { p.homepage = 'http://student:secret@172.29.0.2/a79.htm'; },
    p => { p.portalDiscovery = { url: 'javascript:alert(1)' }; },
    p => { p.portalDiscovery.script = 'run()'; },
  ]) {
    const profile = structuredClone(base); change(profile);
    assert.throws(() => validateProfile(profile), undefined, change.toString());
  }
  for (const operator of ['unverified', '-1']) assert.throws(() => profileParameters(base, { operator }), /可选范围/);
  assert.throws(() => parseProfile(JSON.stringify(jdztcProfile)), /builtin-/);
});

test('v4 API settings constrain the port, variant and declared operator values without changing legacy definitions', () => {
  const base = parseProfile(exportProfileJson(jdztcProfile));
  for (const drcomEportal of [
    null, [], {}, { variant: 'portal-v4' }, { apiPort: 801 },
    { variant: 'unknown', apiPort: 801 }, { variant: 'portal-v4', apiPort: '801' },
    { variant: 'portal-v4', apiPort: 0 }, { variant: 'portal-v4', apiPort: 65536 },
    { variant: 'portal-v4', apiPort: 801.5 },
    { variant: 'portal-v4', apiPort: 801, apiUrl: 'https://other.invalid/login' },
  ]) {
    assert.throws(() => validateProfile({ ...base, drcomEportal }), undefined, JSON.stringify(drcomEportal));
  }
  for (const apiPort of [1, 80, 801, 65535]) assert.equal(validateProfile({ ...base, drcomEportal: { variant: 'portal-v4', apiPort } }).drcomEportal.apiPort, apiPort);
  for (const change of [
    p => { p.fields[0].options[0].value = 'unverified'; },
    p => { p.fields[0].default = 'unverified'; delete p.fields[0].options; },
    p => { p.fields[0].default = '-1'; delete p.fields[0].options; },
    p => { delete p.fields[0].default; delete p.fields[0].options; },
  ]) {
    const profile = structuredClone(base); change(profile);
    assert.throws(() => validateProfile(profile));
  }
  const freeInput = structuredClone(base); delete freeInput.fields[0].options;
  assert.throws(() => profileParameters(validateProfile(freeInput), { operator: 'unverified' }), /仅支持/);
  const legacy = structuredClone(base); delete legacy.drcomEportal; delete legacy.fields;
  assert.deepEqual(validateProfile(legacy), legacy);
  assert.deepEqual(profileParameters(legacy), {});
  assert.equal(Object.hasOwn(parseProfile(exportProfileJson(legacy)), 'drcomEportal'), false);
  const noOperator = structuredClone(base); delete noOperator.fields;
  assert.deepEqual(profileParameters(validateProfile(noOperator)), {});
  for (const protocol of ['http', 'ruijie', 'drcom']) assert.throws(() => validateProfile({ ...base, protocol }), /仅 Dr.COM ePortal/);
});

test('a removed built-in falls back safely while its imported copy still restores', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'campus-link-jdztc-profile-'));
  const services = [];
  const networkCalls = [];
  const create = () => {
    const service = new CampusService({
      directory,
      safeStorage: { isEncryptionAvailable: () => true, decryptString: () => 'local-secret' },
      operation: async (profile, action) => {
        networkCalls.push([profile.id, action]);
        return { online: false, message: 'local fixture' };
      },
    });
    services.push(service); return service;
  };
  t.after(() => {
    for (const service of services) service.dispose();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  const service = create();
  service.saveSettings({ profileId: builtinProfile.id, reconnectIntervalSeconds: 25 });
  assert.deepEqual(service.settings.parameters, { operator: '1' });
  service.setAppearance('classic');
  const portable = exportProfileJson(jdztcProfile);
  const copy = parseProfile(portable);
  service.importProfile(portable);
  const saved = JSON.parse(fs.readFileSync(service.file, 'utf8'));
  Object.assign(saved.settings, {
    profileId: jdztcProfile.id, username: 'local-student', parameters: { operator: 'xyw' },
    autoConnect: true, rememberPassword: true,
  });
  saved.credential = { profileId: jdztcProfile.id, username: 'local-student', encrypted: 'local-ciphertext' };
  fs.writeFileSync(service.file, JSON.stringify(saved));
  service.dispose();

  const restored = create();
  const snapshot = restored.snapshot();
  assert.equal(restored.profile(), defaultProfile);
  assert.deepEqual(snapshot.settings.parameters, {});
  assert.equal(snapshot.settings.autoConnect, false);
  assert.equal(snapshot.hasPassword, false);
  assert.equal(snapshot.settings.appearance, 'classic');
  assert.equal(snapshot.settings.reconnectIntervalSeconds, 25);
  assert.equal(snapshot.profiles.some(profile => profile.id === jdztcProfile.id), false);
  assert.equal(snapshot.profiles.find(profile => profile.id === copy.id).builtin, false);
  await restored.initialize();
  assert.deepEqual(networkCalls, [[defaultProfile.id, 'status']]);

  restored.saveSettings({ profileId: copy.id });
  const savedCopy = JSON.parse(fs.readFileSync(restored.file, 'utf8'));
  savedCopy.settings.parameters = {};
  fs.writeFileSync(restored.file, JSON.stringify(savedCopy));
  restored.dispose();

  const imported = create();
  assert.deepEqual(imported.profile(), copy);
  assert.deepEqual(imported.settings.parameters, { operator: 'telecom' });
  imported.removeProfile(copy.id);
  assert.equal(imported.settings.profileId, defaultProfile.id);
});
