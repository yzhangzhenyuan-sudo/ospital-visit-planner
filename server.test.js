const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { calculateDepartureMinutes, demoGeoJson } = require('./server');

const port = 8123;
let service;

async function request(pathname, options = {}) {
  const response = await fetch(`http://127.0.0.1:${port}${pathname}`, options);
  return { status: response.status, body: await response.json() };
}

async function waitForService() {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/status`);
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('test server did not start');
}

test.before(async () => {
  service = spawn(process.execPath, ['server.js'], {
    cwd: __dirname,
    env: { ...process.env, PORT: String(port), AMAP_WEB_KEY: '' },
    stdio: 'ignore'
  });
  await waitForService();
});

test.after(() => service?.kill());

test('departure rollover preserves the previous calendar day', () => {
  const departure = calculateDepartureMinutes('2026-12-25T00:10', 50, 30);
  assert.equal(departure.getTime(), new Date('2026-12-25T00:10').getTime() - 80 * 60_000);
});

test('demo route has a GeoJSON LineString', () => {
  const route = demoGeoJson('driving');
  assert.equal(route.type, 'Feature');
  assert.equal(route.geometry.type, 'LineString');
  assert.ok(route.geometry.coordinates.length >= 2);
});

test('API rejects a non-local browser origin', async () => {
  const result = await request('/api/amap/place/geocode?address=北京', { headers: { Origin: 'https://evil.example' } });
  assert.equal(result.status, 403);
});

test('API validates required geocode parameters', async () => {
  const result = await request('/api/amap/place/geocode');
  assert.equal(result.status, 400);
});

test('missing Web service key returns a safe fallback error', async () => {
  const result = await request('/api/amap/place/geocode?address=北京');
  assert.equal(result.status, 503);
  assert.match(result.body.message, /Key|配置/);
});

test('isochrone fallback returns a GeoJSON Polygon', async () => {
  const result = await request('/api/amap/isochrone?origin=121.4,31.2&mode=driving&minutes=30');
  assert.equal(result.status, 200);
  assert.equal(result.body.type, 'Feature');
  assert.equal(result.body.geometry.type, 'Polygon');
  assert.ok(result.body.geometry.coordinates[0].length >= 4);
});

test('isochrone rejects unsupported duration', async () => {
  const result = await request('/api/amap/isochrone?origin=121.4,31.2&mode=driving&minutes=20');
  assert.equal(result.status, 400);
});

test('personal map validates and encodes itinerary fields', async () => {
  const result = await request('/api/amap/personal-map?origin=121.4,31.2&destination=121.5,31.3&mode=transit&fromLabel=%E5%AE%B6&toLabel=%E5%8C%BB%E9%99%A2&departureAt=2026-12-25T08%3A00&checklist=%E5%8C%BB%E4%BF%9D%E5%8D%A1%2C%E8%BA%AB%E4%BB%BD%E8%AF%81');
  assert.equal(result.status, 200);
  assert.equal(result.body.mode, 'transit');
  assert.match(result.body.url, /uri\.amap\.com\/navigation/);
  assert.deepEqual(result.body.checklist, ['医保卡', '身份证']);
});
