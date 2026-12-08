function normalizeGradeValue(raw) {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? Math.round(raw * 100) / 100 : null;
  }
  const s = String(raw || '').trim().replace(',', '.').replace('½', '.5');
  if (!s) return null;

  const slash = /^(\d{1,2})\s*\/\s*(\d{1,2})$/.exec(s);
  if (slash) {
    const a = Number(slash[1]);
    const b = Number(slash[2]);
    const mid = (a + b) / 2;
    return Number.isFinite(mid) && mid >= 0 && mid <= 10.5 ? Math.round(mid * 100) / 100 : null;
  }

  if (s.endsWith('+')) {
    const base = Number(s.slice(0, -1));
    if (Number.isFinite(base)) {
      const val = base + 0.25;
      return val >= 0 && val <= 10.5 ? Math.round(val * 100) / 100 : null;
    }
  }
  if (s.endsWith('-')) {
    const base = Number(s.slice(0, -1));
    if (Number.isFinite(base)) {
      const val = base - 0.25;
      return val >= 0 && val <= 10.5 ? Math.round(val * 100) / 100 : null;
    }
  }

  const num = Number(s);
  if (!Number.isFinite(num) || num < 0 || num > 10.5) return null;
  return Math.round(num * 100) / 100;
}

function computeWeightedAverage(grades = []) {
  let weightedSum = 0;
  let totalWeight = 0;
  let count = 0;

  for (const g of grades) {
    const val = Number(g?.value);
    const w = g?.weight !== undefined && g?.weight !== null && Number(g.weight) > 0
      ? Number(g.weight)
      : 1;
    if (!Number.isFinite(val)) continue;
    weightedSum += val * w;
    totalWeight += w;
    count += 1;
  }

  return {
    average: totalWeight > 0 ? weightedSum / totalWeight : null,
    weightedSum,
    totalWeight,
    count,
  };
}

function neededGradeForTarget({ grades = [], target = 6, nextWeight = 1 } = {}) {
  const safeTarget = Number.isFinite(Number(target)) ? Number(target) : 6;
  const safeWeight = Number.isFinite(Number(nextWeight)) && Number(nextWeight) > 0 ? Number(nextWeight) : 1;
  const stats = computeWeightedAverage(grades);

  if (stats.count === 0) {
    return {
      currentAverage: null,
      target: safeTarget,
      nextWeight: safeWeight,
      neededGrade: safeTarget,
      achievableWithOne: safeTarget <= 10,
      alreadyReached: false,
      count: 0,
    };
  }

  const neededRaw = ((safeTarget * (stats.totalWeight + safeWeight)) - stats.weightedSum) / safeWeight;
  const neededGrade = Math.round(neededRaw * 100) / 100;

  return {
    currentAverage: Math.round(stats.average * 100) / 100,
    target: safeTarget,
    nextWeight: safeWeight,
    neededGrade,
    achievableWithOne: neededGrade <= 10,
    alreadyReached: stats.average >= safeTarget,
    count: stats.count,
  };
}

module.exports = {
  normalizeGradeValue,
  computeWeightedAverage,
  neededGradeForTarget,
};
