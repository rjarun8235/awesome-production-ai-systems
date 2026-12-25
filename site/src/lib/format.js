export const usd = (value) => {
  if (value === 0) return "$0";
  if (value < 0.01) return "<$0.01";
  if (value >= 1e7) return `$${value.toLocaleString("en-US", { notation: "compact", maximumFractionDigits: 1 })}`;
  const digits = value < 1000 ? 2 : 0;
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
};

export const tokens = (value) => Math.round(value).toLocaleString("en-US");

export const duration = (ms) => {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = ms / 1000;
  if (s < 120) return `${s.toFixed(1)} s`;
  return `${(s / 60).toFixed(1)} min`;
};

export const percent = (ratio) => {
  const value = Math.round(ratio * 100);
  return `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value)}%`;
};
