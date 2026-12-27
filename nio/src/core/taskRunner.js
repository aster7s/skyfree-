// Skyfree task runner: the "Skydive" loop, but tree-first. Skyfree (brain) plans
// a goal, then repeats observe -> choose next action -> act -> verify until the
// goal is done, blocked, cancelled, or the step limit (default 12) is reached.
//
// It talks to a BridgeClient (hands). When no bridge is connected it falls
// back to the existing deep-link executor.
//
// Bridge contract sync:
// - Destructive actions and password-field taps need confirm=true plus a
//   one-time gesture_token from an ask_user allow response.
// - 409 paused means an ask_user hand-over is open: show the hand-over prompt,
//   wait for the user to tap Continue, then retry. Never treat it as a network
//   failure.
// - 429 step_limit means 12 actions were used: stop with
//   "Task paused: 12 steps reached".

import { bridgeErrorKind, AUTH_MESSAGE, STEP_LIMIT_MESSAGE, PAUSED_MESSAGE } from './bridge.js';

const DEFAULT_MAX_STEPS = 12;
const MAX_PAUSED_ROUNDS = 24;
const BRIDGE_ACTIONS = new Set(['tap', 'long_press', 'type', 'swipe', 'scroll', 'key', 'open_app', 'wait', 'open_url']);

function now() { return Date.now(); }

function hashText(value) {
  const s = String(value ?? '');
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return 'h' + (h >>> 0).toString(16);
}

function usefulCount(obs) {
  if (!obs || !Array.isArray(obs.elements)) return 0;
  return obs.elements.filter((e) => e && (e.text || e.desc || e.clickable || e.editable)).length;
}

function redactTree(obs) {
  if (!obs || !Array.isArray(obs.elements)) return obs;
  return {
    ...obs,
    elements: obs.elements
      .filter((e) => e && !e.password && String(e.role || '').toLowerCase() !== 'password')
      .map((e) => ({ ...e, text: e.password ? '' : e.text, desc: e.password ? '' : e.desc, password: false })),
  };
}

const DANGEROUS_WORDS = ['send', 'message', 'pay', 'delete', 'install', 'call', 'post', 'share', 'remove', 'erase'];
function isDangerous(action) {
  if (!action) return false;
  if (action.risk === 'confirm') return true;
  const tool = String(action.tool || action.action || action.type || '').toLowerCase();
  if (DANGEROUS_WORDS.some((w) => tool.includes(w))) return true;
  const text = String(action.summary || action.text || action.args && action.args.text || '').toLowerCase();
  if (DANGEROUS_WORDS.some((w) => text.includes(w) && (text.includes('send') || text.includes('pay') || text.includes('delete')))) return true;
  return false;
}

// Tapping or long-pressing a password field needs a gesture token too.
function isPasswordTarget(obs, action) {
  if (!action || (action.action !== 'tap' && action.action !== 'long_press')) return false;
  if (!action.ref || !obs || !Array.isArray(obs.elements)) return false;
  const el = obs.elements.find((e) => e && e.ref === action.ref);
  if (!el) return false;
  const role = String(el.role || '').toLowerCase();
  return el.password === true || role === 'password';
}

function needsHandover(obs, action) {
  if (action && (action.handover || action.askUser)) return true;
  if (obs && (obs.needsHandover || obs.handover || obs.login || obs.captcha)) return true;
  const text = [obs && obs.app, obs && obs.activity, (obs && obs.elements || []).map((e) => (e.text || '') + ' ' + (e.desc || '')).join(' ')].join(' ').toLowerCase();
  return /(login|sign in|2fa|two.factor|captcha|permission|allow access|payment)/.test(text);
}

function handoverReason(obs, action) {
  const t = [obs && obs.app, (obs && obs.elements || []).map((e) => (e.text || '') + ' ' + (e.desc || '')).join(' ')].join(' ').toLowerCase();
  if (/2fa|two.factor/.test(t)) return '2fa';
  if (/captcha/.test(t)) return 'captcha';
  if (/payment|pay/.test(t)) return 'payment';
  if (/permission|allow access/.test(t)) return 'permission';
  if (action && action.reason) return action.reason;
  return 'login';
}

function parsePlan(plannerResult) {
  if (Array.isArray(plannerResult)) return plannerResult;
  if (!plannerResult || typeof plannerResult !== 'object') return [];
  if (Array.isArray(plannerResult.actions)) return plannerResult.actions;
  if (Array.isArray(plannerResult.steps)) return plannerResult.steps;
  if (Array.isArray(plannerResult.plan)) return plannerResult.plan;
  return [];
}

function errorText(err) { return err && err.message ? err.message : String(err); }

function isPaused(res) { return bridgeErrorKind(res) === 'paused'; }
function isStepLimit(res) { return bridgeErrorKind(res) === 'step_limit'; }
function isConfirmRequired(res) { return bridgeErrorKind(res) === 'confirm_required'; }
function isTokenError(res) { return bridgeErrorKind(res) === 'token'; }

export function createTaskRunner(deps = {}) {
  const bridge = deps.bridge || null;
  const planner = typeof deps.planner === 'function' ? deps.planner : (typeof deps.plan === 'function' ? deps.plan : null);
  const executor = deps.executor || deps.env || null;
  const confirmFn = deps.confirm || deps.confirmFn || deps.onConfirm || null;
  const waitResume = typeof deps.waitResume === 'function' ? deps.waitResume : (typeof deps.onResume === 'function' ? deps.onResume : null);
  const onPaused = typeof deps.onPaused === 'function' ? deps.onPaused : null;
  const onStep = deps.onStep || null;
  const onAudit = deps.onAudit || null;
  const maxSteps = Number(deps.maxSteps || deps.stepLimit || DEFAULT_MAX_STEPS);
  const defaultMode = deps.mode || deps.defaultMode || 'act';
  let stopped = false;

  async function runTask(goal, opts = {}) {
    stopped = false;
    const mode = opts.mode || defaultMode || 'act';
    const isDry = mode === 'dry-run' || mode === 'dryrun' || mode === 'dry';
    const isGuide = mode === 'guide';
    const isAct = !isDry && !isGuide;
    const audit = [];
    const steps = [];
    let status = 'done';
    let blockedReason = null;
    let message = null;
    let pauseCount = 0;
    let pendingGestureToken = null;

    // Plan
    let planned = [];
    if (Array.isArray(opts.plan)) planned = opts.plan.slice();
    else if (opts.plan && Array.isArray(opts.plan.actions)) planned = opts.plan.actions.slice();
    else if (planner) {
      try { planned = parsePlan(planner(goal)); } catch { planned = []; }
    } else {
      planned = [];
    }

    // Fallback when no bridge: use deep-link executor.
    const bridgeConnected = !!(bridge && typeof bridge.connected === 'boolean' ? bridge.connected : bridge && bridge.connected);
    if (!bridgeConnected) {
      if (planned.length === 0) {
        const res = { ok: true, status: 'fallback', mode, fallback: true, dryRun: isDry, guide: isGuide, steps, audit, auditLog: audit };
        return res;
      }
      for (const action of planned) {
        const entry = { ts: now(), app: null, action: action && (action.tool || action.action || action.type) || null, ref: action && action.ref || null, textHash: hashText(action && (action.text || (action.args && action.args.text) || action.summary || '')), result: 'fallback', screenshotHash: null };
        if (isAct && executor && action && action.tool) {
          try {
            // best-effort execute via executor if normalizeAction available
            let norm = action;
            try {
              const { normalizeAction, executeAction } = await import('./actions.js');
              const n = normalizeAction(action);
              if (n.ok) {
                const r = await executeAction(n.action, executor);
                entry.result = r && r.ok ? 'ok' : 'failed';
              } else {
                entry.result = 'skipped';
              }
            } catch {
              if (typeof executor[action.tool] === 'function') {
                const r = await executor[action.tool](action.args || {});
                entry.result = r && r.ok ? 'ok' : 'failed';
              } else {
                entry.result = 'fallback';
              }
            }
          } catch (err) {
            entry.result = 'failed';
            entry.error = errorText(err);
          }
        } else if (isDry || isGuide) {
          entry.result = isDry ? 'dry-run' : 'guide';
        }
        audit.push(entry);
        steps.push(entry);
        if (onStep) try { onStep(entry, audit); } catch { /* ignore */ }
      }
      const res = { ok: true, status: 'fallback', mode, fallback: true, dryRun: isDry, guide: isGuide, steps, audit, auditLog: audit };
      return res;
    }

    // Pause handling: 409 paused while ask_user is open. Ask the UI to show the
    // hand-over prompt, wait for the user to tap Continue, then retry.
    async function handlePaused(res, ctx = {}) {
      pauseCount += 1;
      const info = {
        reason: ctx.reason || 'login',
        prompt: ctx.prompt || PAUSED_MESSAGE,
        message: PAUSED_MESSAGE,
      };
      if (onPaused) try { onPaused(info); } catch { /* ignore */ }
      if (pauseCount > MAX_PAUSED_ROUNDS) return false;
      if (waitResume) {
        try {
          const ok = await waitResume(info);
          return ok !== false;
        } catch {
          return false;
        }
      }
      // No UI hook (for example a headless run): retry until the paused loop
      // hits MAX_PAUSED_ROUNDS, then block with reason paused.
      return true;
    }

    // Ask the Bridge for a one-time gesture token (or reuse one returned by a
    // hand-over ask_user allow). One token is used for one action only.
    async function obtainGesture(action, obs) {
      if (pendingGestureToken) {
        const t = pendingGestureToken;
        pendingGestureToken = null;
        return { ok: true, token: t };
      }
      if (!bridge || typeof bridge.askUser !== 'function') return { ok: true, token: null };
      const prompt = action.prompt || `Allow this action once: ${action.action || action.tool || 'action'}${action.ref ? ' on ' + action.ref : ''}`;
      let last = null;
      for (let attempt = 0; attempt <= MAX_PAUSED_ROUNDS; attempt++) {
        let hr;
        try { hr = await bridge.askUser({ reason: action.reason || 'confirm', prompt }); } catch (err) { hr = { ok: false, error: errorText(err) }; }
        last = hr;
        if (isPaused(hr)) {
          const ok = await handlePaused(hr, { reason: 'login', prompt: PAUSED_MESSAGE });
          if (!ok) return { ok: false, paused: true, result: hr };
          continue;
        }
        if (isTokenError(hr)) return { ok: false, result: hr };
        if (!hr || hr.ok === false || hr.allowed === false || hr.done === false) return { ok: false, denied: true, result: hr };
        return { ok: true, token: hr.gesture_token || hr.gestureToken || null };
      }
      return { ok: false, paused: true, result: last };
    }

    async function actWithPause(payload) {
      let last = null;
      for (let attempt = 0; attempt <= MAX_PAUSED_ROUNDS; attempt++) {
        let r;
        try { r = await bridge.act(payload); } catch (err) { r = { ok: false, error: errorText(err) }; }
        last = r;
        if (isPaused(r)) {
          const ok = await handlePaused(r, { reason: 'login', prompt: PAUSED_MESSAGE });
          if (!ok) return r;
          continue;
        }
        return r;
      }
      return last;
    }

    // Main loop
    let since = undefined;
    let stepIndex = 0;
    for (let i = 0; i < maxSteps; i++) {
      if (stopped) { status = 'cancelled'; break; }
      if (stepIndex >= planned.length) break;
      // Observe (catch 409 paused, wait for Continue, retry).
      let obs = null;
      let pausedBlocked = false;
      for (let attempt = 0; attempt <= MAX_PAUSED_ROUNDS; attempt++) {
        try { obs = await bridge.observe(since); } catch (err) { obs = { ok: false, error: errorText(err) }; }
        if (isPaused(obs)) {
          const okResume = await handlePaused(obs, { reason: 'login', prompt: 'Hand-over is open. Finish it, then tap Continue.' });
          if (!okResume) { pausedBlocked = true; break; }
          continue;
        }
        break;
      }
      if (pausedBlocked) {
        status = 'blocked';
        blockedReason = 'paused';
        message = PAUSED_MESSAGE;
        break;
      }
      if (isTokenError(obs)) {
        status = 'blocked';
        blockedReason = 'token_required';
        message = AUTH_MESSAGE;
        break;
      }
      if (isStepLimit(obs)) {
        status = 'step_limit';
        blockedReason = 'step_limit';
        message = STEP_LIMIT_MESSAGE;
        break;
      }
      const allowlist = typeof bridge.allowlist === 'function' ? bridge.allowlist() : (bridge.appsAllowlist ? bridge.appsAllowlist() : (bridge.info && bridge.info.apps_allowlist) || []);
      const observedOk = obs && obs.ok !== false && Array.isArray(obs.elements);
      if (observedOk && obs.screen_id) since = obs.screen_id;
      if (!observedOk) {
        // FLAG_SECURE / screenshot failure -> ask user instead of guessing
        const reason = 'other';
        const prompt = 'The screen could not be read. What should I do?';
        let hr = null;
        try { hr = await bridge.askUser({ reason, prompt }); } catch { hr = { ok: false }; }
        if (!hr || hr.ok === false) { status = 'blocked'; blockedReason = 'observe_failed'; break; }
        // if user answered, continue
      } else {
        // app allowlist
        if (Array.isArray(allowlist) && allowlist.length && obs.app && !allowlist.includes(obs.app)) {
          status = 'blocked';
          blockedReason = 'app_not_allowed';
          const entry = { ts: now(), app: obs.app, action: null, ref: null, textHash: '', result: 'blocked', screenshotHash: null, reason: 'app not on allowlist' };
          audit.push(entry); steps.push(entry);
          break;
        }
      }

      const redacted = observedOk ? redactTree(obs) : obs;
      let shotHash = null;
      if (observedOk && usefulCount(redacted) < 3) {
        let shot = null;
        for (let attempt = 0; attempt <= MAX_PAUSED_ROUNDS; attempt++) {
          try { shot = await bridge.screenshot(); } catch (err) { shot = { ok: false, error: errorText(err) }; }
          if (isPaused(shot)) {
            const okResume = await handlePaused(shot, { reason: 'login', prompt: 'Hand-over is open. Finish it, then tap Continue.' });
            if (!okResume) { pausedBlocked = true; break; }
            continue;
          }
          break;
        }
        if (pausedBlocked) {
          status = 'blocked';
          blockedReason = 'paused';
          message = PAUSED_MESSAGE;
          break;
        }
        if (shot && shot.ok !== false) {
          shotHash = hashText(JSON.stringify(shot || {}));
        } else if (shot && isTokenError(shot)) {
          status = 'blocked';
          blockedReason = 'token_required';
          message = AUTH_MESSAGE;
          break;
        } else {
          // ask user instead of guessing
          let hr = null;
          try { hr = await bridge.askUser({ reason: 'other', prompt: 'The screen has too little detail. What should I do?' }); } catch { hr = { ok: false }; }
          if (!hr || hr.ok === false) { status = 'blocked'; blockedReason = 'screenshot_failed'; break; }
        }
      }

      // Choose next action
      let action = null;
      if (stepIndex < planned.length) {
        action = planned[stepIndex++];
      } else {
        // no more planned steps -> done
        break;
      }
      const isBridgeAction = !!(action && BRIDGE_ACTIONS.has(action.action));

      // Safety: hand-over
      const ho = needsHandover(obs, action);
      if (ho && isAct) {
        const reason = handoverReason(obs, action);
        const prompt = (action && action.prompt) || `Please handle ${reason} on the screen, then tap Done.`;
        let hr = null;
        for (let attempt = 0; attempt <= MAX_PAUSED_ROUNDS; attempt++) {
          try { hr = await bridge.askUser({ reason, prompt }); } catch { hr = { ok: false }; }
          if (isPaused(hr)) {
            const okResume = await handlePaused(hr, { reason, prompt });
            if (!okResume) { pausedBlocked = true; break; }
            continue;
          }
          break;
        }
        if (pausedBlocked) {
          status = 'blocked';
          blockedReason = 'paused';
          message = PAUSED_MESSAGE;
          break;
        }
        if (!hr || hr.ok === false || hr.allowed === false || hr.done === false) {
          status = 'blocked';
          blockedReason = reason;
          const entry = { ts: now(), app: obs && obs.app, action: action && (action.tool || action.action || action.type), ref: action && action.ref || null, textHash: hashText(action && (action.text || (action.args && action.args.text) || action.summary || '')), result: 'blocked', screenshotHash: shotHash, handover: reason };
          audit.push(entry); steps.push(entry);
          break;
        }
        if (hr.gesture_token || hr.gestureToken) pendingGestureToken = hr.gesture_token || hr.gestureToken;
      }

      // Confirm gate (tool actions). Bridge tap/long_press on a dangerous or
      // password element uses the gesture token flow in the act stage below.
      if (isAct && isDangerous(action) && !isBridgeAction) {
        let allowed = true;
        if (confirmFn) {
          try { allowed = await confirmFn(action); } catch { allowed = false; }
        }
        if (!allowed) {
          const entry = { ts: now(), app: obs && obs.app, action: action && (action.tool || action.action || action.type), ref: action && action.ref || null, textHash: hashText(action && (action.text || (action.args && action.args.text) || action.summary || '')), result: 'skipped', screenshotHash: shotHash, reason: 'user declined' };
          audit.push(entry); steps.push(entry);
          if (onStep) try { onStep(entry, audit); } catch { /* ignore */ }
          continue;
        }
      }

      // Act
      let resultStatus = 'ok';
      let actResult = null;
      let stepLimitHit = false;
      let pausedAfterAct = false;
      if (isDry) {
        resultStatus = 'dry-run';
      } else if (isGuide) {
        resultStatus = 'guide';
      } else if (isBridgeAction) {
        const wantsGesture = isAct && (isDangerous(action) || isPasswordTarget(obs, action));
        if (!wantsGesture) {
          actResult = await actWithPause(action);
        } else {
          const g = await obtainGesture(action, obs);
          if (!g.ok) {
            if (g.paused) {
              pausedAfterAct = true;
              actResult = g.result || { ok: false, error: PAUSED_MESSAGE };
            } else if (isTokenError(g.result)) {
              actResult = g.result;
            } else {
              actResult = { ok: false, skipped: true, message: 'User declined.' };
            }
          } else {
            const payload = { ...action, confirm: true };
            if (g.token) payload.gesture_token = g.token;
            actResult = await actWithPause(payload);
            if (isConfirmRequired(actResult)) {
              // Bridge says 403 confirm_required: show the confirm card and
              // retry once with a fresh one-time gesture token.
              let cardOk = true;
              if (confirmFn) {
                try { cardOk = await confirmFn(action); } catch { cardOk = false; }
              }
              if (!cardOk) {
                actResult = { ok: false, skipped: true, message: 'User declined.' };
              } else {
                const g2 = await obtainGesture(action, obs);
                if (!g2.ok) {
                  if (g2.paused) pausedAfterAct = true;
                  else if (isTokenError(g2.result)) actResult = g2.result;
                  else actResult = { ok: false, skipped: true, message: 'User declined.' };
                  if (g2.result && (g2.paused || isTokenError(g2.result))) actResult = g2.result;
                } else {
                  const payload2 = { ...action, confirm: true };
                  if (g2.token) payload2.gesture_token = g2.token;
                  actResult = await actWithPause(payload2);
                }
              }
            }
          }
        }
        if (isPaused(actResult)) pausedAfterAct = true;
        if (isStepLimit(actResult)) stepLimitHit = true;
        if (pausedAfterAct) resultStatus = 'blocked';
        else if (actResult && actResult.skipped) resultStatus = 'skipped';
        else if (actResult && actResult.ok === false) resultStatus = 'failed';
        else resultStatus = 'ok';
      } else if (action && action.tool && executor) {
        try {
          const { normalizeAction, executeAction } = await import('./actions.js');
          const n = normalizeAction(action);
          if (n.ok) {
            actResult = await executeAction(n.action, executor);
          } else {
            actResult = { ok: false, message: n.error };
          }
        } catch (err) {
          actResult = { ok: false, error: errorText(err) };
        }
        resultStatus = (actResult && actResult.ok === false) ? 'failed' : 'ok';
      } else if (bridge && typeof bridge.act === 'function' && action) {
        actResult = await actWithPause(action);
        if (isPaused(actResult)) { pausedAfterAct = true; resultStatus = 'blocked'; }
        else if (isStepLimit(actResult)) { stepLimitHit = true; resultStatus = 'step_limit'; }
        else resultStatus = (actResult && actResult.ok === false) ? 'failed' : 'ok';
      } else {
        actResult = { ok: true };
        resultStatus = 'ok';
      }

      const entry = {
        ts: now(),
        app: obs && obs.app ? obs.app : null,
        action: action && (action.tool || action.action || action.type) || null,
        ref: action && action.ref || null,
        textHash: hashText(action && (action.text || (action.args && action.args.text) || action.summary || '')),
        result: stepLimitHit ? 'step_limit' : resultStatus,
        screenshotHash: shotHash,
        detail: actResult && actResult.message ? actResult.message : undefined,
      };
      audit.push(entry);
      steps.push(entry);
      if (onStep) try { onStep(entry, audit); } catch { /* ignore */ }
      if (onAudit) try { onAudit(entry, audit); } catch { /* ignore */ }

      if (pausedAfterAct) {
        status = 'blocked';
        blockedReason = 'paused';
        message = PAUSED_MESSAGE;
        break;
      }
      if (stepLimitHit) {
        status = 'step_limit';
        blockedReason = 'step_limit';
        message = STEP_LIMIT_MESSAGE;
        break;
      }
    }

    const res = {
      ok: status !== 'blocked' && status !== 'cancelled' && status !== 'step_limit',
      status,
      mode,
      blockedReason,
      message: message || undefined,
      stepLimit: status === 'step_limit',
      pausedCount: pauseCount,
      dryRun: isDry,
      guide: isGuide,
      steps,
      audit,
      auditLog: audit,
      cancelled: status === 'cancelled',
      blocked: status === 'blocked',
    };
    return res;
  }

  function stop() {
    stopped = true;
    if (bridge && typeof bridge.stop === 'function') {
      try {
        const p = bridge.stop();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch { /* ignore */ }
    }
  }

  return {
    runTask,
    stop,
    maxSteps,
    get stopped() { return stopped; },
  };
}

// Functional helper
export async function runTask(goal, depsOrOpts = {}) {
  const runner = createTaskRunner(depsOrOpts && (depsOrOpts.bridge || depsOrOpts.planner || depsOrOpts.executor) ? depsOrOpts : {});
  // If deps not provided but opts has plan etc, still pass through via runTask opts
  return runner.runTask(goal, depsOrOpts || {});
}

export default createTaskRunner;
