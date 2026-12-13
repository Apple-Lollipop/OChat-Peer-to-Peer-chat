/* Check the final GLib tree, then undo both pinned patches in memory and
 * verify all reconstructed files against the original crate manifest. */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');

const vendor = path.resolve(__dirname, '../../vendor');
const directory = path.join(vendor, 'glib-0.18.5');
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

function metadata(name, expected) {
  const file = path.join(vendor, name);
  assert(fs.lstatSync(file).isFile(), 'Invalid verification input: ' + name);
  // Only metadata can have Windows checkout line endings. Crate files are raw bytes.
  const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  assert.equal(sha256(text), expected, 'Unexpected verification input: ' + name);
  return text;
}

const upstream = JSON.parse(metadata('glib-0.18.5-upstream-sha256.json',
  '35fa2351d1e22512d89369ae403f77bdc904173340be3d2a4dca3fbbab27d1b5')).files;
const finalHashes = {
  'src/variant_iter.rs': 'a0f5ee8acb8faa089bcdfbc9a57372609fce7654026ccef7d9a224d05a654ccc',
  'src/collections/list.rs': 'e23dd1ca864011a291104dbcb35baca101d98b049e83eee9d0a03381ce1dc1cc',
  'src/collections/slist.rs': '7d3cd457f8b2d1c56ba710525de4fbddec0628886b3ba34c2813a6e352716075',
  'src/enums.rs': '284beec75075a21ffccebd6947ba2d92c5ffcba4a2c933585e5b3081211ae718',
  'src/main_context.rs': '3ef005e199eb56e74af8b7fea9a575cec4fca8af36721bd7ade236979f34fda6',
  'src/object.rs': '8ca4267d2fd4355f49e5f820fc6b291ad0ab81757bf533a352308b7faf5cde93',
  'src/param_spec.rs': '60f2c331f3578729fe9acb4b4653f38cba1a29b01d7e0cca0bba9aaae05bd755',
  'src/subclass/types.rs': 'db093d5ca3025408ef842410e66f73075eb763029053b1dfe288b20032e66ef9',
  'src/translate.rs': 'a3d9dcbdc3399f58007e491db40ce173459b0d3ec837c731c313ffbe6d3a1cf7',
  'src/value.rs': 'b9719d1e7e0fe7d76714a42109e6766ec63f456cc08c10ecacc6ceee025ab9bc',
  'src/value_array.rs': '8509fd706cbd4f2dffb75f2001ce4365350ab16f54f555bd72d3c607381d96e5',
  'src/variant.rs': 'fe31f692d591a4c3a1270f2f19a2101fa73725cdf9bee004478639d1ec7ebd8b',
  'src/variant_type.rs': '5b0be1eab8effe786282118af55c134a681e10406b6fe5e8ba598a9a46016847',
};

const files = new Map();
function walk(folder) {
  for (const entry of fs.readdirSync(folder, {withFileTypes: true})) {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) walk(file);
    else {
      assert(entry.isFile(), 'Unexpected symlink or special file: ' + file);
      files.set(path.relative(directory, file).split(path.sep).join('/'), fs.readFileSync(file));
    }
  }
}
assert(fs.lstatSync(directory).isDirectory(), 'Invalid GLib source directory');
walk(directory);
assert.deepEqual([...files.keys()].sort(), Object.keys(upstream).sort(), 'Unexpected GLib file list');
for (const [name, bytes] of files) {
  assert.equal(sha256(bytes), finalHashes[name] ?? upstream[name], 'Vendor integrity mismatch: ' + name);
}

// The two reviewed diffs contain only single-line substitutions. Match each
// context and replacement at its specified line, with no offset or fuzzy match.
function reverse(patch, expectedChanges) {
  const lines = patch.trimEnd().split('\n');
  let changes = 0;
  let i = 0;
  while (i < lines.length) {
    const name = lines[i++].match(/^--- upstream\/(.+)$/)?.[1];
    assert(Object.hasOwn(finalHashes, name), 'Unexpected patched file: ' + name);
    assert.equal(lines[i++], '+++ patched/' + name);
    const source = files.get(name).toString('utf8').split('\n');
    while (lines[i]?.startsWith('@@')) {
      const match = lines[i++].match(/^@@ -(\d+),(\d+) \+\1,\2 @@$/);
      assert(match, 'Expected a same-length hunk in ' + name);
      const start = Number(match[1]) - 1;
      for (let at = start; at < start + Number(match[2]); at++) {
        const line = lines[i++];
        if (line === '' || line.startsWith(' ')) assert.equal(line.slice(1), source[at]);
        else {
          assert(line.startsWith('-'), 'Expected substitution in ' + name);
          assert.equal(lines[i++], '+' + source[at], 'Unexpected replacement in ' + name);
          source[at] = line.slice(1);
          changes++;
        }
      }
    }
    files.set(name, Buffer.from(source.join('\n')));
  }
  assert.equal(changes, expectedChanges);
}

reverse(metadata('glib-0.18.5-rustc-syntax.patch',
  '498641f1cbd1c0c1d6a9d1feccb5662341e164184411044ac0e56fc58a307252'), 34);
reverse(metadata('glib-0.18.5-RUSTSEC-2024-0429.patch',
  '35ec12f6b19a840109558d50175b2d8a3153254823f73b156433a00a16245e54'), 2);
for (const [name, bytes] of files) {
  assert.equal(sha256(bytes), upstream[name], 'Upstream integrity mismatch: ' + name);
}
console.log('GLib verified: ' + files.size + ' upstream files, security backport and 34 syntax fixes.');
