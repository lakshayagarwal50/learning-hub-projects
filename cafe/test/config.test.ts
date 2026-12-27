// The settings from the environment.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { readConfig } from '../src/config.ts';

process.chdir(os.tmpdir()); // wherever the café is started from: its folders are its own

test('defaults, also for settings that are there but empty', () => {
  const defaults = { PORT: 3000, HOST: '127.0.0.1', APP_URL: 'http://localhost:3000', MONGODB_URL: 'mongodb://127.0.0.1:27017/cafe', TIME_ZONE: 'Asia/Kolkata', PHOTOS_FOLDER: path.resolve(import.meta.dirname, '../photos') };
  assert.deepEqual({ ...readConfig({}) }, defaults);
  assert.deepEqual({ ...readConfig({ PORT: '', HOST: '', MONGODB_URL: '', APP_URL: '', TIME_ZONE: '', PHOTOS_FOLDER: '' }) }, defaults);
});

test('good settings', () => {
  const env = { PORT: '65535', HOST: '0.0.0.0', MONGODB_URL: 'mongodb://db/cafe', APP_URL: 'https://cafe.example', TIME_ZONE: 'Europe/Berlin', PHOTOS_FOLDER: '/srv/photos' };
  assert.deepEqual({ ...readConfig({ ...env, HOME: '/x' }) }, { ...env, PORT: 65535 });
});

test('bad settings are named, and never shown', () => {
  for (const APP_URL of ['http://cafe.example', 'https://cafe.example/', 'https://cafe.example/x', 'cafe.example', 'ftp://localhost', 'https://me:s3cret@cafe.example', 'http://localhost.evil.example', 'x']) {
    assert.throws(() => readConfig({ APP_URL }), (err: Error) => /^APP_URL must/.test(err.message) && !err.message.includes('s3cret'), APP_URL);
  }
  for (const APP_URL of ['http://127.0.0.1:5000', 'http://localhost', 'https://cafe.example:8443']) assert.equal(readConfig({ APP_URL }).APP_URL, APP_URL);
  for (const TIME_ZONE of ['India', 'Asia/Delhi', '+05:30', 'x']) assert.throws(() => readConfig({ TIME_ZONE }), /^Error: TIME_ZONE must/, TIME_ZONE);
  for (const TIME_ZONE of ['UTC', 'Asia/Kolkata', 'Asia/Calcutta', 'America/New_York', 'Asia/Kathmandu']) assert.equal(readConfig({ TIME_ZONE }).TIME_ZONE, TIME_ZONE);
  assert.throws(() => readConfig({ PORT: '65536' }), /^Error: PORT must/);
});

test('the example file works as it is, and says the same as the defaults', () => {
  const example = parseEnv(readFileSync(new URL('../.env.example', import.meta.url), 'utf8')) as Record<string, string>;
  assert.deepEqual(readConfig(example), readConfig({}));
  assert.equal(example.TIME_ZONE, 'Asia/Kolkata');
});
