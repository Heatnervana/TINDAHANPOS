'use strict';
// THROWAWAY SPIKE: record sha256 of native files that will sit outside the integrity-checked asar.
const fs = require('fs'); const path = require('path'); const crypto = require('crypto');
const root = path.join(__dirname, '..');
const files = ['node_modules/better-sqlite3/prebuilds/win32-x64.node'];
const out = {};
for (const rel of files) out[rel] = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, rel))).digest('hex');
fs.writeFileSync(path.join(root, 'src', 'native-hashes.json'), JSON.stringify(out, null, 2) + '\n');
console.log(out);
