import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useVouchers, useLookup } from '../hooks/useVouchers.js';
import { formatMWK } from '../utils/format.js';
import { useAuth } from '../context/AuthContext.jsx';
import api from '../services/api.js';

const STATUSES = ['ACTIVE', 'PARTIALLY_REDEEMED', 'FULLY_REDEEMED', 'EXPIRED', 'CANCELLED', 'SUSPENDED', 'DRAFT'];

export default function Vouchers() {
  const { user } = useAuth();
  const canCreate = user?.role === 'ADMIN' || user?.role === 'MANAGER';
  const { campaigns, stores } = useLookup();
  const [q, setQ] = useState('');
  const [codeFrom, setCodeFrom] = useState('');
  const [codeTo, setCodeTo] = useState('');
  const [status, setStatus] = useState('');
  const [store, setStore] = useState('');
  const [campaign, setCampaign] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [applied, setApplied] = useState({});
  const [page, setPage] = useState(1);
  const [sortBy, setSortBy] = useState('createdAt');
  const [sortOrder, setSortOrder] = useState('desc');
  const [downloadingZip, setDownloadingZip] = useState(false);
  const [zipError, setZipError] = useState('');
  const [downloadingPdf, setDownloadingPdf] = useState(new Map());

  const { data, loading, error, retry } = useVouchers({ ...applied, page, limit: 20, sortBy, sortOrder });

  const sortByColumn = (column) => {
    setPage(1);
    if (sortBy === column) {
      setSortOrder((order) => order === 'asc' ? 'desc' : 'asc');
    } else {
      setSortBy(column);
      setSortOrder(column === 'createdAt' ? 'desc' : 'asc');
    }
  };

  const sortableHeader = (label, column) => {
    const active = sortBy === column;
    const direction = active ? sortOrder : null;
    return (
      <th key={column} aria-sort={direction === 'asc' ? 'ascending' : direction === 'desc' ? 'descending' : 'none'}>
        <button className="table-sort-button" type="button" onClick={() => sortByColumn(column)}>
          {label}<span aria-hidden="true">{direction === 'asc' ? ' ▲' : direction === 'desc' ? ' ▼' : ''}</span>
        </button>
      </th>
    );
  };

  const apply = (e) => {
    e.preventDefault();
    setPage(1);
    setApplied({ q, codeFrom, codeTo, status, store, campaign, from, to });
  };
  const clear = () => {
    setQ(''); setCodeFrom(''); setCodeTo(''); setStatus(''); setStore(''); setCampaign(''); setFrom(''); setTo('');
    setPage(1);
    setApplied({});
  };

  const downloadPdfsZip = async () => {
    setDownloadingZip(true);
    setZipError('');
    try {
      const params = Object.fromEntries(
        Object.entries(applied).filter(([, value]) => value !== '' && value !== null && value !== undefined)
      );
      const { data } = await api.get('/vouchers/export-pdfs.zip', {
        params,
        responseType: 'blob',
        timeout: 180000,
      });
      const url = window.URL.createObjectURL(new Blob([data], { type: 'application/zip' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'shopwise-vouchers.zip';
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
  } catch (err) {
      let message = err.response?.statusText || err.message || 'ZIP download failed.';
      const responseBody = err.response?.data;
      if (responseBody instanceof Blob) {
        try {
          const text = await responseBody.text();
          const parsed = text ? JSON.parse(text) : null;
          message = parsed?.error || parsed?.message || message;
        } catch {
          // Keep the HTTP/network message if the response isn't JSON.
        }
      } else {
        message = responseBody?.error || responseBody?.message || message;
      }
      setZipError(message);
    } finally {
      setDownloadingZip(false);
    }
  };

  const downloadPdf = async (voucherId) => {
    setDownloadingPdf((prev) => new Map(prev).set(voucherId, true));
    try {
      const { data } = await api.get(`/vouchers/${voucherId}/pdf`, {
        responseType: 'blob',
        timeout: 60000,
      });
      const url = window.URL.createObjectURL(new Blob([data], { type: 'application/pdf' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `shopwise-voucher-${voucherId}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      let message = err.response?.statusText || err.message || 'PDF download failed.';
      const responseBody = err.response?.data;
      if (responseBody instanceof Blob) {
        try {
          const text = await responseBody.text();
          const parsed = text ? JSON.parse(text) : null;
          message = parsed?.error || parsed?.message || message;
        } catch {
          // Keep the HTTP/network message if the response isn't JSON.
        }
      } else {
        message = responseBody?.error || responseBody?.message || message;
      }
      // optional: show error feedback
    } finally {
      setDownloadingPdf((prev) => {
        const next = new Map(prev);
        next.delete(voucherId);
        return next;
      });
    }
  };

  return (
    <div className="container wide">
      <div className="page-head">
        <h1>Vouchers</h1>
        {canCreate && <Link className="btn" to="/vouchers/new">Create Voucher</Link>}
      </div>
      <div className="voucher-export-row">
        <div>
          <strong>Bulk voucher download</strong>
          <p className="muted small">Download PDFs for all vouchers matching the applied filters, up to 200 cards.</p>
        </div>
        <button className="btn secondary" type="button" onClick={downloadPdfsZip} disabled={downloadingZip}>
          {downloadingZip ? 'Preparing ZIP…' : 'Download PDFs ZIP'}
        </button>
      </div>
      {zipError && <p className="error" role="alert">Could not download voucher PDFs: {zipError}</p>}

      <form className="card filters-bar" onSubmit={apply}>
        <input className="input" placeholder="Search code…" value={q} onChange={(e) => setQ(e.target.value)} />
        <input className="input" placeholder="Code from" aria-label="Starting voucher code" value={codeFrom} onChange={(e) => setCodeFrom(e.target.value.toUpperCase())} />
        <input className="input" placeholder="Code to" aria-label="Ending voucher code" value={codeTo} onChange={(e) => setCodeTo(e.target.value.toUpperCase())} />
        <select className="select" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <select className="select" value={store} onChange={(e) => setStore(e.target.value)}>
          <option value="">All stores</option>
          {stores.map((s) => <option key={s._id} value={s._id}>{s.name}</option>)}
        </select>
        <select className="select" value={campaign} onChange={(e) => setCampaign(e.target.value)}>
          <option value="">All campaigns</option>
          {campaigns.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
        </select>
        <input type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} />
        <input type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} />
        <button className="btn" type="submit">Filter</button>
        <button className="btn secondary" type="button" onClick={clear}>Clear</button>
      </form>

      {loading && <div className="card"><p className="muted">Loading vouchers…</p></div>}
      {!loading && error && (
        <div className="card error-state">
          <p className="error">Could not load vouchers: {error}</p>
          <button className="btn" onClick={retry}>Retry</button>
        </div>
      )}
      {!loading && !error && data && (
        <div className="card">
          {data.items.length === 0 ? (
            <p className="muted">No vouchers match the current filters.</p>
          ) : (
            <>
              <table className="table">
                <thead>
                  <tr>
                    {sortableHeader('Code', 'code')}
                    <th>Value</th>
                    <th>Balance</th>
                    <th>Status</th>
                    {sortableHeader('Date & Time Created', 'createdAt')}
                    {sortableHeader('Expiry Date', 'expiryDate')}
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((v) => (
                    <tr key={v._id}>
                      <td><strong>{v.code}</strong></td>
                      <td>{formatMWK(v.originalValue)}</td>
                      <td>{formatMWK(v.remainingBalance)}</td>
                      <td><span className={`badge status-${v.status}`}>{v.status}</span></td>
                      <td>{v.createdAt ? new Date(v.createdAt).toLocaleString('en-GB') : '—'}</td>
                      <td>{new Date(v.expiryDate).toLocaleDateString('en-GB')}</td>
                      <td>
                        <Link to={`/vouchers/${v._id}`}>View</Link>
                        {/* <br /> */}
                        {/* <button
                          className="btn secondary"
                          onClick={() => downloadPdf(v._id)}
                          disabled={downloadingPdf.get(v._id) || false}
                        >
                          {downloadingPdf.get(v._id) ? 'Preparing…' : 'Download PDF'}
                        </button> */}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="pagination">
                <button className="btn secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Prev</button>
                <span className="muted">Page {data.pagination.page} of {Math.max(1, data.pagination.pages)} ({data.pagination.total})</span>
                <button className="btn secondary" disabled={page >= data.pagination.pages} onClick={() => setPage((p) => p + 1)}>Next</button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
