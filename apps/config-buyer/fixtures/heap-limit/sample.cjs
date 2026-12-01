const assert = require('node:assert/strict');
const { getHeapStatistics } = require('node:v8');

const limitMiB = getHeapStatistics().heap_size_limit / 1024 ** 2;
console.log(`V8 heap limit: ${limitMiB} MiB`);
// The total includes young generations in addition to the old-space cap.
assert.ok(limitMiB >= 128 && limitMiB <= 148, 'total heap is outside the expected range');
console.log('heap limit matches 128 MiB old space');
