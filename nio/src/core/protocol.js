// Nio action-line protocol.
// The model replies with plain text lines. A whole line that starts with
// "ACTION " carries one JSON action. Untrusted text never executes here;
// parsing only builds a queue that the engine validates before running.

export const MAX_ACTIONS = 3;
export const MAX_LINE = 4096;

export function createProtocolParser() {
  let buf = '';
  const actions = [];
  const issues = [];
  const lines = [];

  function handleLine(raw) {
    const line = raw.trim();
    if (!line) return null;

    if (line.startsWith('ACTION ')) {
      const jsonText = line.slice(7).trim();
      if (jsonText.length > MAX_LINE) {
        issues.push('action line too long');
        return null;
      }
      let obj;
      try {
        obj = JSON.parse(jsonText);
      } catch {
        issues.push('bad JSON in action');
        return null;
      }
      if (!obj || typeof obj !== 'object' || typeof obj.tool !== 'string') {
        issues.push('action needs a tool name');
        return null;
      }
      if (actions.length >= MAX_ACTIONS) {
        issues.push('too many actions (limit 3)');
        return null;
      }
      const args = obj.args && typeof obj.args === 'object' && !Array.isArray(obj.args) ? obj.args : {};
      actions.push({ tool: obj.tool, args });
      return null;
    }

    // Plain text line. Cap it so a runaway reply cannot grow without limit.
    lines.push(line.length > 500 ? line.slice(0, 500) + '…' : line);
    return line;
  }

  return {
    push(chunk) {
      buf += chunk;
      const out = [];
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx).replace(/\r$/, '');
        buf = buf.slice(idx + 1);
        const text = handleLine(line);
        if (text) out.push(text);
      }
      return out;
    },
    finish() {
      if (buf.trim()) handleLine(buf);
      buf = '';
      return { say: lines.join('\n'), actions, issues };
    },
    get actionCount() {
      return actions.length;
    },
  };
}

export function parseResponse(text) {
  const p = createProtocolParser();
  p.push(String(text ?? ''));
  return p.finish();
}
