// The settings from the environment.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readConfig } from '../src/config.ts';

test('defaults, also for settings that are there but empty', () => {
  const defaults = { PORT: 3000, HOST: '127.0.0.1', APP_URL: 'http://localhost:3000', MONGODB_URL: 'mongodb://127.0.0.1:27017/cafe' };
  assert.deepEqual({ ...readConfig({}) }, defaults);
  assert.deepEqual({ ...readConfig({ PORT: '', HOST: '', MONGODB_URL: '', APP_URL: '', MENU_KEY: '' }) }, { ...defaults, MENU_KEY: undefined });
});

test('good settings', () => {
  const env = { PORT: '65535', HOST: '0.0.0.0', MONGODB_URL: 'mongodb://db/cafe', APP_URL: 'https://cafe.example', MENU_KEY: 'k'.repeat(20) };
  assert.deepEqual({ ...readConfig({ ...env, HOME: '/x' }) }, { ...env, PORT: 65535 });
  assert.equal(readConfig({ MENU_KEY: '!~'.repeat(100) }).MENU_KEY!.length, 200);
});

test('bad settings are named, and never shown', () => {
  for (const MENU_KEY of ['k'.repeat(19), 'k'.repeat(201), `${'k'.repeat(20)} `, `${'k'.repeat(20)}é`]) {
    assert.throws(() => readConfig({ MENU_KEY }), (err: Error) => /^MENU_KEY must/.test(err.message) && !err.message.includes('kkk'));
  }
  for (const APP_URL of ['http://cafe.example', 'https://cafe.example/', 'https://cafe.example/x', 'cafe.example', 'ftp://localhost', 'https://me:s3cret@cafe.example', 'http://localhost.evil.example', 'x']) {
    assert.throws(() => readConfig({ APP_URL }), (err: Error) => /^APP_URL must/.test(err.message) && !err.message.includes('s3cret'), APP_URL);
  }
  for (const APP_URL of ['http://127.0.0.1:5000', 'http://localhost', 'https://cafe.example:8443']) assert.equal(readConfig({ APP_URL }).APP_URL, APP_URL);
  assert.throws(() => readConfig({ PORT: '65536' }), /^Error: PORT must/);
});
