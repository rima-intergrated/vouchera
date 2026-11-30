import { useCallback, useEffect, useState } from 'react';
import api from '../services/api.js';

function toParams(obj) {
  const params = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== '' && v !== null && v !== undefined) params[k] = v;
  }
  return params;
}

function useFetch(path, depsKey) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { data } = await api.get(path);
      setData(data);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to load data');
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [depsKey]);

  useEffect(() => {
    load();
  }, [load]);

  return { data, loading, error, retry: load };
}

export function buildQuery(params) {
  const q = new URLSearchParams(toParams(params)).toString();
  return q ? `?${q}` : '';
}

export function useSummary({ from, to }) {
  return useFetch(`/reports/summary${buildQuery({ from, to })}`, `${from}|${to}`);
}

export function useRedemptions({ from, to, store, page, limit }) {
  return useFetch(
    `/reports/redemptions${buildQuery({ from, to, store, page, limit })}`,
    `${from}|${to}|${store}|${page}|${limit}`
  );
}

export function useAnalytics(endpoint, params) {
  return useFetch(`/reports/${endpoint}${buildQuery(params)}`, `${endpoint}|${JSON.stringify(params)}`);
}

export async function downloadCsv(endpoint, params, filename) {
  const { data } = await api.get(`/reports/${endpoint}${buildQuery({ ...params, format: 'csv' })}`, {
    responseType: 'blob',
  });
  const url = window.URL.createObjectURL(new Blob([data], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.URL.revokeObjectURL(url);
}

export function getReportRows(data) {
  if (!data) return [];

  const preferredKeys = ['items', 'rows', 'byDay', 'byCampaign', 'activityByStore'];
  for (const key of preferredKeys) {
    if (Array.isArray(data[key]) && data[key].length) return data[key];
  }

  const totals = data.totals;
  if (totals && typeof totals === 'object') {
    return Object.entries(totals).map(([key, value]) => ({ metric: key, value }));
  }

  return Object.entries(data).map(([key, value]) => ({ metric: key, value: typeof value === 'object' ? JSON.stringify(value) : value }));
}

function normaliseExportRows(rows) {
  return rows.map((row) => {
    const result = {};
    const visit = (value, prefix = '') => {
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        for (const [key, nested] of Object.entries(value)) {
          visit(nested, prefix ? `${prefix}.${key}` : key);
        }
      } else {
        const key = prefix || 'value';
        result[key] = Array.isArray(value) ? value.join(', ') : value ?? '';
      }
    };
    visit(row);
    return result;
  });
}

function saveBlob(blob, filename) {
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(url);
}

function csvEscape(value) {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export async function downloadReportExport(format, data, filenameBase) {
  const rows = normaliseExportRows(getReportRows(data));
  if (!rows.length) throw new Error('No report rows to export');

  const keys = [...new Set(rows.flatMap((row) => Object.keys(row)))];

  if (format === 'csv') {
    const csv = [keys.map(csvEscape).join(','), ...rows.map((row) => keys.map((key) => csvEscape(row[key])).join(','))].join('\r\n');
    saveBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `${filenameBase}.csv`);
    return;
  }

  if (format === 'xlsx') {
    const XLSX = await import('xlsx');
    const worksheet = XLSX.utils.json_to_sheet(rows, { header: keys });
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Report');
    const buffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
    saveBlob(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${filenameBase}.xlsx`);
    return;
  }

  if (format === 'pdf') {
    const [{ jsPDF }, autoTableModule] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
    const autoTable = autoTableModule.default;
    const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
    doc.setFontSize(14);
    doc.text(filenameBase.replace(/-/g, ' '), 40, 36);
    autoTable(doc, {
      startY: 52,
      head: [keys.map((key) => key.replaceAll('.', ' ').replace(/(^| )\w/g, (letter) => letter.toUpperCase()))],
      body: rows.map((row) => keys.map((key) => String(row[key] ?? ''))),
      styles: { fontSize: 8, cellPadding: 4 },
      headStyles: { fillColor: [11, 37, 69] },
    });
    doc.save(`${filenameBase}.pdf`);
    return;
  }

  throw new Error('Unsupported export format');
}
