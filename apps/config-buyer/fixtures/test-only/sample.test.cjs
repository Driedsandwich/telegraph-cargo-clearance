const { test } = require('node:test');

test.only('focused', () => console.log('body: focused'));
test('ordinary', () => console.log('body: ordinary'));
