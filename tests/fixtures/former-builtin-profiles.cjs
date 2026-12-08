'use strict';

// The removed profiles remain test fixtures for the upstream protocol adapters.
const { validateProfile } = require('../../electron/profiles.cjs');
const jdztcExample = require('./jdztc-campus.example.json');

const formerBuiltinProfiles = [
  { ...jdztcExample, id: 'builtin-jdztc' },
  ...require('./former-builtin-profiles.json'),
].map(profile => validateProfile(profile, { builtin: true }));

module.exports = { formerBuiltinProfiles };
