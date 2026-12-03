import { useEffect, useState } from 'react';

const TYPES = [
  ['bug', 'Report a Bug'],
  ['feature', 'Request a Feature'],
  ['quality', 'Video Quality Issue'],
  ['other', 'Other Feedback'],
];
const ISSUES = [
  ['background_not_fully_removed', 'Background not fully removed'],
  ['unnatural_edges', 'Subject edges look unnatural'],
  ['missing_subject_parts', 'Missing parts of the subject'],
  ['background_replacement_wrong', 'Background replacement looks wrong'],
  ['quality_decreased', 'Video quality decreased'],
  ['export_problem', 'Export problem'],
  ['other', 'Other'],
];

function authHeaders() {
  const token = typeof window !== 'undefined' ? localStorage.getItem('removegreen_token') : '';
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function postFeedback(payload) {
  const response = await fetch('/api/feedback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify({ ...payload, pageUrl: typeof window !== 'undefined' ? window.location.href : payload.pageUrl }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error?.message || 'Feedback could not be submitted.');
  return body.data;
}

export function FeedbackForm({ initialType = 'bug', context = {}, onDone }) {
  const [feedbackType, setFeedbackType] = useState(initialType);
  const [message, setMessage] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const submit = async (event) => {
    event.preventDefault();
    setError('');
    if (!message.trim()) return setError('Please enter a short message.');
    setBusy(true);
    try {
      const result = await postFeedback({ feedbackType, message, email: email || null, ...context });
      setSuccess(result?.message || 'Thanks for your feedback!');
      setMessage('');
      onDone?.(result);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Feedback could not be submitted.');
    } finally { setBusy(false); }
  };
  if (success) return <div className="feedback-success" role="status"><strong>Thanks for your feedback!</strong><p>Your feedback helps us improve RemoveGreen.video.</p></div>;
  return <form className="feedback-form" onSubmit={submit}>
    <label>Feedback Type<select value={feedbackType} onChange={(event) => setFeedbackType(event.target.value)}>{TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
    <label>Message<textarea value={message} maxLength={4000} rows={5} onChange={(event) => setMessage(event.target.value)} placeholder="Tell us what happened or what you would like to see next." required /></label>
    <label>Optional Email<input type="email" value={email} maxLength={320} onChange={(event) => setEmail(event.target.value)} placeholder="Only if you would like a reply" /></label>
    <input className="feedback-honeypot" tabIndex="-1" autoComplete="off" aria-hidden="true" />
    {error && <p className="feedback-error" role="alert">{error}</p>}
    <button className="primary-button" type="submit" disabled={busy}>{busy ? 'Sending…' : 'Send Feedback'}</button>
  </form>;
}

export function FeedbackWidget() {
  const [enabled, setEnabled] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => { fetch('/api/feedback/config', { cache: 'no-store' }).then((response) => response.json()).then((body) => setEnabled(body.data?.enabled === true)).catch(() => {}); }, []);
  if (!enabled) return null;
  return <>
    <button className="feedback-fab" type="button" onClick={() => setOpen(true)} aria-label="Open feedback form"><span className="feedback-fab-icon" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><path d="M5 5.5h14a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 19 16.5h-7.4L7 19.8v-3.3H5A1.5 1.5 0 0 1 3.5 15V7A1.5 1.5 0 0 1 5 5.5Z"/><path d="M7.5 9.5h9M7.5 12.5h6"/></svg></span><span>Feedback</span></button>
    {open && <div className="feedback-modal-backdrop" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) setOpen(false); }}><section className="feedback-modal" role="dialog" aria-modal="true" aria-labelledby="feedback-modal-title"><div className="feedback-modal-head"><div><span className="eyebrow">YOUR VOICE</span><h2 id="feedback-modal-title">Help improve RemoveGreen</h2></div><button className="dialog-close" type="button" aria-label="Close feedback form" onClick={() => setOpen(false)}>×</button></div><p>Tell us about a problem, an idea, or your experience with the video result.</p><FeedbackForm onDone={() => {}} /></section></div>}
  </>;
}

export function ResultFeedback({ toolName, jobId, pageUrl }) {
  const [rating, setRating] = useState(null);
  const [issueCategory, setIssueCategory] = useState('');
  const [message, setMessage] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const submit = async (nextRating) => {
    setError(''); setRating(nextRating);
    if (nextRating === 'good') {
      try { await postFeedback({ feedbackType: 'quality', rating: 'good', message: 'Result rated Good', toolName, jobId, pageUrl }); setSent(true); } catch (submitError) { setError(submitError instanceof Error ? submitError.message : 'Could not save rating.'); }
    }
  };
  const submitIssue = async (event) => {
    event.preventDefault();
    try { await postFeedback({ feedbackType: 'quality', rating: 'needs_improvement', issueCategory, message: message || issueCategory || 'Needs improvement', toolName, jobId, pageUrl }); setSent(true); } catch (submitError) { setError(submitError instanceof Error ? submitError.message : 'Could not save feedback.'); }
  };
  if (sent) return <section className="result-feedback feedback-success" role="status"><strong>Thanks for your feedback!</strong><p>Your feedback helps us improve RemoveGreen.video.</p></section>;
  return <section className="result-feedback" aria-labelledby="result-feedback-title"><span className="eyebrow">RESULT FEEDBACK</span><h3 id="result-feedback-title">How was the result?</h3><div className="result-rating-actions"><button type="button" className={rating === 'good' ? 'selected' : ''} onClick={() => submit('good')}>👍 Good</button><button type="button" className={rating === 'needs_improvement' ? 'selected' : ''} onClick={() => setRating('needs_improvement')}>👎 Needs Improvement</button></div>{rating === 'needs_improvement' && <form onSubmit={submitIssue}><label>What should improve?<select value={issueCategory} onChange={(event) => setIssueCategory(event.target.value)} required><option value="">Choose an issue</option>{ISSUES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><label>Additional details <span className="muted">(optional)</span><textarea rows={3} maxLength={4000} value={message} onChange={(event) => setMessage(event.target.value)} placeholder="Add context if it would help us investigate." /></label><button className="primary-button" type="submit">Send Feedback</button></form>}{error && <p className="feedback-error" role="alert">{error}</p>}</section>;
}

export function FeedbackPage() { return <><section className="page-hero"><span className="eyebrow">FEEDBACK</span><h1>Help improve RemoveGreen</h1><p>Tell us how RemoveGreen worked for your video and what should improve next.</p></section><section className="feedback-page-section"><div className="feedback-page-copy"><span className="eyebrow">YOUR EXPERIENCE</span><h2>Every note helps us build a better video workflow.</h2><p>You can send feedback anonymously. An email address is optional and is only used if you would like a reply.</p></div><FeedbackForm initialType="other" /></section></>; }

export function AdminFeedbackPage() {
  const [state, setState] = useState({ loading: true, error: '', data: null });
  const [filter, setFilter] = useState({ type: '', tool: '', status: '' });
  const load = () => { setState((current) => ({ ...current, loading: true, error: '' })); const query = new URLSearchParams(Object.entries(filter).filter(([, value]) => value)); fetch(`/api/admin/feedback?${query}`, { headers: authHeaders(), cache: 'no-store' }).then(async (response) => { const body = await response.json(); if (!response.ok) throw new Error(body.error?.message || 'Could not load feedback.'); return body.data; }).then((data) => setState({ loading: false, error: '', data })).catch((error) => setState({ loading: false, error: error.message || 'Could not load feedback.', data: null })); };
  useEffect(load, [filter.type, filter.tool, filter.status]);
  const updateStatus = (id, status) => fetch(`/api/admin/feedback/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify({ status }) }).then(() => load()).catch(() => {});
  if (state.loading && !state.data) return <section className="page-hero"><span className="eyebrow">ADMIN / FEEDBACK</span><h1>Loading feedback…</h1></section>;
  if (state.error) return <section className="page-hero"><span className="eyebrow">ADMIN / FEEDBACK</span><h1>Feedback unavailable</h1><p>{state.error}</p></section>;
  const data = state.data || { rows: [], issueStats: [], featureStats: [] };
  return <><section className="page-hero admin-feedback-hero"><span className="eyebrow">ADMIN / FEEDBACK</span><h1>Understand what users need next.</h1><p>Review quality issues, feature requests, and workflow feedback without exposing private media.</p></section><section className="admin-feedback-section"><div className="admin-feedback-toolbar"><select aria-label="Filter by feedback type" value={filter.type} onChange={(event) => setFilter({ ...filter, type: event.target.value })}><option value="">All types</option>{TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><select aria-label="Filter by status" value={filter.status} onChange={(event) => setFilter({ ...filter, status: event.target.value })}><option value="">All statuses</option>{['new','reviewing','planned','resolved'].map((value) => <option key={value} value={value}>{value}</option>)}</select><input aria-label="Filter by tool" placeholder="Tool name" value={filter.tool} onChange={(event) => setFilter({ ...filter, tool: event.target.value })} /></div><div className="feedback-stats-grid"><article><span className="eyebrow">QUALITY ISSUES</span>{data.issueStats.length ? data.issueStats.map((item) => <p key={item.category}><span>{item.category}</span><strong>{item.count}</strong></p>) : <p className="muted">No issue categories yet.</p>}</article><article><span className="eyebrow">FEATURE REQUESTS</span>{data.featureStats.length ? data.featureStats.map((item) => <p key={item.message}><span>{item.message}</span><strong>{item.count}</strong></p>) : <p className="muted">No feature requests yet.</p>}</article></div><div className="feedback-table-wrap"><table className="feedback-table"><thead><tr><th>Type</th><th>Message</th><th>Tool / Job</th><th>Created</th><th>Status</th></tr></thead><tbody>{data.rows.map((row) => <tr key={row.id}><td>{row.feedback_type}</td><td><strong>{row.rating || ''}</strong><br />{row.message}<small>{row.issue_category || ''}</small></td><td>{row.tool_name || '—'}<br /><small>{row.job_id || 'No Job ID'}</small></td><td>{new Date(row.created_at).toLocaleString()}</td><td><select value={row.status} onChange={(event) => updateStatus(row.id, event.target.value)} aria-label={`Status for ${row.id}`}>{['new','reviewing','planned','resolved'].map((value) => <option key={value} value={value}>{value}</option>)}</select></td></tr>)}</tbody></table>{!data.rows.length && <p className="muted">No feedback matches this filter.</p>}</div></section></>;
}
