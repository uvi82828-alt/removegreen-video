import siteConfig from '../lib/site-config.json';

const CONSENT_KEY = 'removegreen_cookie_consent';
const GA_SCRIPT_ID = 'removegreen-ga4-script';
const CLARITY_SCRIPT_ID = 'removegreen-clarity-script';
const PLAUSIBLE_SCRIPT_ID = 'removegreen-plausible-script';
const ANALYTICS_TAGS = siteConfig.analyticsTags || {};

function hasAnalyticsConsent() {
  if (typeof window === 'undefined') return false;
  try { return ['analytics', 'all'].includes(window.localStorage.getItem(CONSENT_KEY)); } catch { return false; }
}

function appendScript(id, src, attributes = {}) {
  if (document.getElementById(id)) return;
  const script = document.createElement('script');
  script.id = id;
  script.src = src;
  Object.entries(attributes).forEach(([key, value]) => script.setAttribute(key, value));
  document.head.appendChild(script);
}

function initGa4() {
  window.dataLayer = window.dataLayer || [];
  window.gtag = window.gtag || function gtag() { window.dataLayer.push(arguments); };
  window.gtag('js', new Date());
  window.gtag('config', ANALYTICS_TAGS.ga4, { send_page_view: false, anonymize_ip: true });
  appendScript(GA_SCRIPT_ID, `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(ANALYTICS_TAGS.ga4)}`, { async: 'true' });
}

function initClarity(granted = hasAnalyticsConsent()) {
  window.clarity = window.clarity || function clarity() { (window.clarity.q = window.clarity.q || []).push(arguments); };
  appendScript(CLARITY_SCRIPT_ID, `https://www.clarity.ms/tag/${encodeURIComponent(ANALYTICS_TAGS.clarity)}`, { async: 'true' });
  window.clarity('consentv2', {
    ad_Storage: 'denied',
    analytics_Storage: granted ? 'granted' : 'denied',
  });
}

function initPlausible() {
  window.plausible = window.plausible || function plausible() { (window.plausible.q = window.plausible.q || []).push(arguments); };
  appendScript(PLAUSIBLE_SCRIPT_ID, ANALYTICS_TAGS.plausible.src, { defer: 'true', 'data-domain': ANALYTICS_TAGS.plausible.domain });
}

export function initAnalytics() {
  if (typeof window === 'undefined') return false;
  const consent = hasAnalyticsConsent();
  if (ANALYTICS_TAGS.clarity) initClarity(consent);
  if (!consent) return false;
  if (!window.__removegreenAnalyticsInitialized) {
    if (ANALYTICS_TAGS.ga4) initGa4();
    if (ANALYTICS_TAGS.plausible?.src && ANALYTICS_TAGS.plausible?.domain) initPlausible();
    window.__removegreenAnalyticsInitialized = true;
  }
  return true;
}

export function setAnalyticsConsent(value) {
  const granted = ['analytics', 'all'].includes(value);
  if (typeof window === 'undefined') return false;
  try { window.localStorage.setItem(CONSENT_KEY, value); } catch { /* best effort */ }
  if (ANALYTICS_TAGS.clarity) initClarity(granted);
  if (granted) {
    initAnalytics();
    window.requestAnimationFrame?.(() => initAnalytics());
  } else {
    if (ANALYTICS_TAGS.ga4) window[`ga-disable-${ANALYTICS_TAGS.ga4}`] = true;
    if (typeof window.clarity === 'function') window.clarity('consentv2', { ad_Storage: 'denied', analytics_Storage: 'denied' });
  }
  return granted;
}

export function trackEvent(name, params = {}) {
  if (typeof window === 'undefined' || !hasAnalyticsConsent()) return false;
  const safeParams = Object.fromEntries(Object.entries(params).filter(([key, value]) => (
    typeof key === 'string' && value !== undefined && value !== null && ['string', 'number', 'boolean'].includes(typeof value)
  )));
  const analyticsTags = window.analyticsTags;
  if (Array.isArray(analyticsTags)) {
    analyticsTags.forEach((tag) => {
      if (typeof tag === 'string' && tag) window.dispatchEvent(new CustomEvent('removegreen:analytics-tag', { detail: tag }));
    });
  }
  const path = window.location.pathname;
  const at = new Date().toISOString();
  window.__shipsiteEvents = window.__shipsiteEvents || [];
  window.__shipsiteEvents.push({ name, path, at });
  const body = JSON.stringify({ name, path, props: safeParams });
  try {
    if (navigator.sendBeacon) navigator.sendBeacon('/api/_site/events', new Blob([body], { type: 'application/json' }));
    else fetch('/api/_site/events', { method: 'POST', body, keepalive: true }).then((response) => response.body?.cancel()).catch(() => {});
  } catch { /* reporting must not interrupt the site's action */ }
  if (hasAnalyticsConsent()) {
    initAnalytics();
    if (typeof window.gtag === 'function') window.gtag('event', name, safeParams);
    if (typeof window.plausible === 'function') window.plausible(name, { props: safeParams });
    if (typeof window.clarity === 'function') { window.clarity('event', name); window.clarity('set', 'funnel_step', name); }
  }
  window.dispatchEvent(new CustomEvent('removegreen:analytics', { detail: { name, params: safeParams } }));
  return true;
}
