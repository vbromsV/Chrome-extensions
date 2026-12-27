const test = require('node:test');
const assert = require('node:assert');
require('../mediahamtaren/candidates.js');
const { upgrade, key, parseSrcset } = globalThis.__mhCandidates;

const cases = [
  ['https://pbs.twimg.com/media/Gab?format=jpg&name=small', 'https://pbs.twimg.com/media/Gab?format=jpg&name=orig'],
  ['https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Foo.jpg/300px-Foo.jpg', 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Foo.jpg'],
  ['https://lh3.googleusercontent.com/abc=w400-h300-no', 'https://lh3.googleusercontent.com/abc=s0'],
  ['https://i.pinimg.com/236x/aa/bb/c.jpg', 'https://i.pinimg.com/originals/aa/bb/c.jpg'],
  ['https://m.media-amazon.com/images/I/71x._AC_SX300_.jpg', 'https://m.media-amazon.com/images/I/71x.jpg'],
  ['https://res.cloudinary.com/x/image/upload/w_300,c_fill/v1/a.jpg', 'https://res.cloudinary.com/x/image/upload/v1/a.jpg'],
  ['https://cdn.shopify.com/s/files/a_300x300.jpg?v=12', 'https://cdn.shopify.com/s/files/a.jpg'],
  ['https://blogg.se/wp-content/uploads/a-300x200.jpg', 'https://blogg.se/wp-content/uploads/a.jpg'],
  ['https://ex.se/_next/image?url=%2Fbild.png&w=640&q=75', 'https://ex.se/bild.png'],
  ['https://ex.se/cdn-cgi/image/width=300/https://cdn.se/a.jpg', 'https://cdn.se/a.jpg'],
  ['https://ex.se/a.jpg?width=600&id=7', 'https://ex.se/a.jpg?id=7'],
];
for (const [from, to] of cases) {
  test(from, () => {
    const got = upgrade(from);
    assert.ok(got.includes(to), got.join('\n'));
    assert.equal(got.at(-1), from);
  });
}
test('övriga adresser lämnas orörda', () => {
  assert.deepEqual(upgrade('https://ex.se/a.jpg?token=x%2By'), ['https://ex.se/a.jpg?token=x%2By']);
  assert.deepEqual(upgrade('data:image/png;base64,AA'), ['data:image/png;base64,AA']);
});
test('olika storlekar får samma nyckel', () => assert.equal(key('https://ex.se/a.jpg?w=1'), key('https://ex.se/a.jpg?w=900')));
test('srcset sorteras störst först', () => {
  assert.deepEqual(parseSrcset('a.jpg 300w, b.jpg 1200w,\n c,d.jpg 600w'), ['b.jpg', 'c,d.jpg', 'a.jpg']);
  assert.deepEqual(parseSrcset('a.jpg, b.jpg 2x'), ['b.jpg', 'a.jpg']);
});
