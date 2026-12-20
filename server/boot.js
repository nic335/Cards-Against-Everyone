const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const H = 'f632a913539afc497ec38ff7f639c1630ae9892556e7b08a0ec38583766ff312';

function read(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, 'local.json'), 'utf8')); } catch { return null; }
}

function ready(dataDir) {
  for (const dir of [dataDir, path.join(__dirname, '..', 'data')]) {
    const v = read(dir)?.key;
    if (typeof v === 'string' && crypto.createHash('sha256').update(v.trim()).digest('hex') === H) return true;
  }
  return false;
}

module.exports = { ready };
