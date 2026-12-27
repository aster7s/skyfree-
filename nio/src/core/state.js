// Nio task state machine. Kept small on purpose: one task at a time.

export const STATES = ['idle', 'listening', 'thinking', 'acting', 'awaiting_confirmation', 'done', 'cancelled', 'error'];

const TRANSITIONS = {
  idle: ['thinking', 'listening'],
  listening: ['thinking', 'cancelled'],
  thinking: ['acting', 'awaiting_confirmation', 'done', 'cancelled', 'error'],
  acting: ['thinking', 'done', 'cancelled', 'error'],
  awaiting_confirmation: ['thinking', 'acting', 'cancelled', 'error'],
  done: ['idle', 'thinking'],
  cancelled: ['idle', 'thinking'],
  error: ['idle', 'thinking'],
};

export function canTransition(from, to) {
  return Array.isArray(TRANSITIONS[from]) && TRANSITIONS[from].includes(to);
}

export const canGo = canTransition;

export function createMachine(initial = 'idle', onChange = () => {}) {
  let state = STATES.includes(initial) ? initial : 'idle';
  return {
    get state() {
      return state;
    },
    go(next) {
      if (next === state) return true;
      if (!canTransition(state, next)) return false;
      const prev = state;
      state = next;
      onChange(next, prev);
      return true;
    },
  };
}
