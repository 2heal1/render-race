import type { StopCondition } from '../shared/types'

/**
 * Generates an inline script registered via CDP `Page.addScriptToEvaluateOnNewDocument`.
 * Communicates with the Electron main process via CDP `Runtime.addBinding('__renderRaceReport')`,
 * bypassing CSP restrictions and cross-origin iframe/sandbox boundaries.
 */
export function buildProbeScript(runId: string, stopCondition: StopCondition): string {
  const cfg = JSON.stringify({ runId, stopCondition })

  return `(() => {
  try {
    if (window.top !== window.self) return;
    if (location.href === 'about:blank') return;

    const CONFIG = ${cfg};
    const report = (payload) => {
      try {
        if (typeof window.__renderRaceReport === 'function') {
          window.__renderRaceReport(JSON.stringify({ runId: CONFIG.runId, ...payload }));
        }
      } catch (_) {}
    };

    const measureDomBytes = () => {
      try {
        const html = document.documentElement ? document.documentElement.outerHTML : '';
        return new TextEncoder().encode(html).length;
      } catch (_) {
        return undefined;
      }
    };

    let stopped = false;
    const triggerStop = (reason, ms) => {
      if (stopped) return;
      stopped = true;
      const exactMs = typeof ms === 'number' && Number.isFinite(ms) && ms >= 0
        ? ms
        : performance.now();
      report({
        kind: 'stop',
        reason,
        ms: Math.round(exactMs * 10) / 10,
        domOuterHtmlBytes: measureDomBytes()
      });
    };

    const emitMetric = (metric, ms) => {
      if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return;
      report({
        kind: 'metric',
        metric,
        ms: Math.round(ms * 10) / 10
      });
    };

    // 1. Navigation timing (TTFB)
    const reportNavTiming = () => {
      try {
        const nav = performance.getEntriesByType('navigation')[0];
        if (nav && nav.responseStart > 0) {
          emitMetric('ttfb', nav.responseStart);
          if (CONFIG.stopCondition.type === 'ttfb') {
            triggerStop('TTFB', nav.responseStart);
          }
        }
      } catch (_) {}
    };

    // 2. Paint Observer (FCP)
    try {
      const paintObs = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.name === 'first-contentful-paint') {
            emitMetric('fcp', entry.startTime);
            if (CONFIG.stopCondition.type === 'fcp') {
              triggerStop('FCP', entry.startTime);
            }
          }
        }
      });
      paintObs.observe({ type: 'paint', buffered: true });
    } catch (_) {}

    // 3. LCP Observer
    try {
      const lcpObs = new PerformanceObserver((list) => {
        const entries = list.getEntries();
        const last = entries[entries.length - 1];
        if (last) {
          emitMetric('lcp', last.startTime);
          if (CONFIG.stopCondition.type === 'lcp') {
            triggerStop('LCP', last.startTime);
          }
        }
      });
      lcpObs.observe({ type: 'largest-contentful-paint', buffered: true });
    } catch (_) {}

    // 4. DOMContentLoaded & Load
    document.addEventListener('DOMContentLoaded', () => {
      const now = performance.now();
      reportNavTiming();
      emitMetric('dcl', now);
      if (CONFIG.stopCondition.type === 'dcl') {
        triggerStop('DCL', now);
      }
      checkCustomCondition();
    });

    window.addEventListener('load', () => {
      const now = performance.now();
      reportNavTiming();
      emitMetric('load', now);
      report({
        kind: 'dom-size',
        domOuterHtmlBytes: measureDomBytes()
      });
      if (CONFIG.stopCondition.type === 'load') {
        triggerStop('Load', now);
      }
      checkCustomCondition();
    });

    // 5. Selector / Custom JS Expression condition
    const isElementVisible = (el) => {
      if (!el) return false;
      const style = window.getComputedStyle(el);
      if (!style) return false;
      if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) === 0) {
        return false;
      }
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };

    let customTimer = null;
    let mutationObs = null;

    const cleanupCustomWatchers = () => {
      if (mutationObs) {
        try { mutationObs.disconnect(); } catch (_) {}
        mutationObs = null;
      }
      if (customTimer) {
        clearInterval(customTimer);
        customTimer = null;
      }
    };

    const checkCustomCondition = () => {
      if (stopped) {
        cleanupCustomWatchers();
        return;
      }
      const type = CONFIG.stopCondition.type;
      if (type === 'selector') {
        const sel = (CONFIG.stopCondition.selector || '').trim();
        if (!sel) return;
        try {
          const nodes = document.querySelectorAll(sel);
          if (nodes.length > 0) {
            const needVisible = CONFIG.stopCondition.requireVisible !== false;
            const matched = needVisible
              ? Array.from(nodes).some(isElementVisible)
              : true;
            if (matched) {
              const now = performance.now();
              cleanupCustomWatchers();
              triggerStop('元素: ' + sel, now);
            }
          }
        } catch (_) {}
      } else if (type === 'expression') {
        const expr = (CONFIG.stopCondition.expression || '').trim();
        if (!expr) return;
        try {
          const fn = new Function('return Boolean(' + expr + ')');
          if (fn()) {
            const now = performance.now();
            cleanupCustomWatchers();
            triggerStop('JS 条件命中', now);
          }
        } catch (_) {}
      }
    };

    if (CONFIG.stopCondition.type === 'selector' || CONFIG.stopCondition.type === 'expression') {
      const startObserving = () => {
        if (stopped) return;
        checkCustomCondition();
        if (stopped) return;
        if (!mutationObs && document.documentElement) {
          mutationObs = new MutationObserver(() => checkCustomCondition());
          mutationObs.observe(document.documentElement, {
            childList: true,
            subtree: true,
            attributes: true
          });
        }
        if (!customTimer) {
          customTimer = setInterval(() => checkCustomCondition(), 50);
        }
      };

      if (document.documentElement) {
        startObserving();
      } else {
        const bootInterval = setInterval(() => {
          if (document.documentElement) {
            clearInterval(bootInterval);
            startObserving();
          }
        }, 16);
      }
    }

    // Immediate nav timing attempt
    setTimeout(reportNavTiming, 0);
  } catch (_) {}
})();`
}
