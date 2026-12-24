const test = require('node:test'); const assert=require('node:assert/strict');
const { calculateDepartureMinutes, demoGeoJson } = require('./server');
test('departure rollover',()=>{ const d=calculateDepartureMinutes('2026-12-25T00:10',50,30); assert.equal(d.getTime(),new Date('2026-12-25T00:10').getTime()-80*60000); });
test('geojson fallback',()=>{ assert.equal(demoGeoJson('driving').geometry.type,'LineString'); });
