export function percentile(sortedValues, p) {
  if (sortedValues.length === 0) return null;
  const index = Math.ceil((p / 100) * sortedValues.length) - 1;
  return sortedValues[Math.min(Math.max(index, 0), sortedValues.length - 1)];
}

export function summarizeLatencies(values) {
  const numeric = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (numeric.length === 0) {
    return { count: 0, p50: null, p95: null, p99: null, min: null, max: null, avg: null };
  }
  const sum = numeric.reduce((acc, v) => acc + v, 0);
  return {
    count: numeric.length,
    p50: percentile(numeric, 50),
    p95: percentile(numeric, 95),
    p99: percentile(numeric, 99),
    min: numeric[0],
    max: numeric[numeric.length - 1],
    avg: sum / numeric.length,
  };
}
