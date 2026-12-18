// AI prices in US dollars per 1 million tokens (from Anthropic's price list, Nov 2026).
// Cache writes cost 1.25× the input price, cache reads 0.1×.
// If prices change, update these numbers.
const PRICES = {
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
  'claude-sonnet-5-5': { input: 2, output: 10 },
  'claude-opus-5-5': { input: 4, output: 20 },
};
const EUR_PER_USD = Number(process.env.EUR_PER_USD) || 0.9; // rough exchange rate

function costUsd(row) {
  const p = PRICES[row.model] || PRICES['claude-haiku-5-5'];
  return (
    ((row.input || 0) * p.input +
      (row.cacheWrite || 0) * p.input * 1.25 +
      (row.cacheRead || 0) * p.input * 0.1 +
      (row.output || 0) * p.output) /
    1e6
  );
}

module.exports = { PRICES, EUR_PER_USD, costUsd };
