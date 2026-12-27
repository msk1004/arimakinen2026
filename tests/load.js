// テスト共通：data/ を読み込む（Node用）
const fs = require('fs'), path = require('path');
const C = require('../js/core.js');
const root = path.join(__dirname, '..');
const rd = f => fs.readFileSync(path.join(root, f), 'utf8');

function load() {
  const plans = JSON.parse(rd('data/plans.json'));
  const odds = JSON.parse(rd('data/odds.json'));
  const horses = JSON.parse(rd('data/horses.json'));
  const feas = JSON.parse(rd('data/feasibility.json'));
  const sources = JSON.parse(rd('data/sources.json'));
  const O = C.buildOutcomes(C.parseCSV(rd('data/outcomes.csv')));
  return { plans, odds, horses, feas, sources, O, ticketsCsv: C.parseCSV(rd('data/tickets.csv')), root, rd };
}
module.exports = { load, C, root, rd };
