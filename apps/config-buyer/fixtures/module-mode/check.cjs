const assert = require('node:assert/strict');

(async () => {
  const { value } = await import('./value.js');
  assert.equal(value, 42);
  console.log('ES module export:', value);
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
