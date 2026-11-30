// Minimal CSV writer shared by report/analytics and export endpoints.
// columns: [{ key, label }]; rows: plain objects addressed by key.
export function sendCsv(res, filename, columns, rows) {
  const esc = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [columns.map((c) => esc(c.label)).join(',')];
  for (const row of rows) lines.push(columns.map((c) => esc(row[c.key])).join(','));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(`\uFEFF${lines.join('\n')}`);
}

export function wantsCsv(req) {
  return String(req.query.format || '').toLowerCase() === 'csv';
}
