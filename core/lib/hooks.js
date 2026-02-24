// hooks.js
// Production-ready WordPress-style Actions & Filters for Node.js
// Zero external dependencies - pure JavaScript

const hooks = new Map();

// Internal symbol to track current hook being executed
const CURRENT_HOOK = Symbol('currentHook');

// Debug flag (can be controlled via environment variable)
const DEBUG = process.env.DEBUG_HOOKS === 'true';

function getHook(hookName, type) {
  let hook = hooks.get(hookName);
  if (!hook) {
    hook = { type, callbacks: [], sorted: true };
    hooks.set(hookName, hook);
  }
  if (hook.type !== type) {
    throw new Error(
      `Hook "${hookName}" already exists as ${hook.type}, cannot use as ${type}`
    );
  }
  return hook;
}

function ensureSorted(hook) {
  if (!hook.sorted) {
    hook.callbacks.sort((a, b) => a.priority - b.priority);
    hook.sorted = true;
  }
}

/**
 * Add action (side-effect callback - return value is ignored)
 * @param {string} hookName
 * @param {string|symbol} namespace - unique identifier for this callback
 * @param {Function} callback
 * @param {number} [priority=10]
 * @param {number} [acceptedArgs=1]
 */
function addAction(hookName, namespace, callback, priority = 10, acceptedArgs = 1) {
  if (typeof callback !== 'function') {
    throw new TypeError('Callback must be a function');
  }

  const hook = getHook(hookName, 'action');

  // Prevent exact duplicate (same namespace + same function reference)
  if (hook.callbacks.some(c => c.namespace === namespace && c.callback === callback)) {
    if (DEBUG) {
      console.warn(`[hooks] Duplicate action ignored: ${hookName} / ${String(namespace)}`);
    }
    return;
  }

  hook.callbacks.push({ callback, priority, acceptedArgs, namespace });
  hook.sorted = false; // defer sort until needed
}

/**
 * Add filter (value-transforming callback - MUST return a value)
 * @param {string} hookName
 * @param {string|symbol} namespace
 * @param {Function} callback
 * @param {number} [priority=10]
 * @param {number} [acceptedArgs=1]
 */
function addFilter(hookName, namespace, callback, priority = 10, acceptedArgs = 1) {
  if (typeof callback !== 'function') {
    throw new TypeError('Callback must be a function');
  }

  const hook = getHook(hookName, 'filter');

  if (hook.callbacks.some(c => c.namespace === namespace && c.callback === callback)) {
    if (DEBUG) {
      console.warn(`[hooks] Duplicate filter ignored: ${hookName} / ${String(namespace)}`);
    }
    return;
  }

  hook.callbacks.push({ callback, priority, acceptedArgs, namespace });
  hook.sorted = false;
}

/**
 * Execute all actions for this hook name
 */
function doAction(hookName, ...args) {
  const hook = hooks.get(hookName);
  if (!hook || hook.type !== 'action') return;

  ensureSorted(hook);

  const previous = globalThis[CURRENT_HOOK];
  globalThis[CURRENT_HOOK] = hookName;

  try {
    for (const { callback, acceptedArgs } of hook.callbacks) {
      try {
        const sliced = acceptedArgs === 0 ? [] : args.slice(0, acceptedArgs);
        callback(...sliced);
      } catch (err) {
        console.error(`Error in action "${hookName}":`, err);
        // Actions should not break the chain
      }
    }
  } finally {
    globalThis[CURRENT_HOOK] = previous;
  }
}

/**
 * Apply filters in priority order - transforms the value
 * Every filter callback should return the (possibly modified) value
 */
function applyFilters(hookName, value, ...args) {
  const hook = hooks.get(hookName);
  if (!hook || hook.type !== 'filter') return value;

  ensureSorted(hook);

  const previous = globalThis[CURRENT_HOOK];
  globalThis[CURRENT_HOOK] = hookName;

  let current = value;

  try {
    for (const { callback, acceptedArgs } of hook.callbacks) {
      try {
        const sliced = [current, ...args.slice(0, acceptedArgs - 1)];
        const result = callback(...sliced);

        // Safety: warn if filter forgets to return a value
        if (result === undefined) {
          console.warn(
            `Filter "${hookName}" callback returned undefined - keeping previous value`
          );
        } else {
          current = result;
        }
      } catch (err) {
        console.error(`Error in filter "${hookName}":`, err);
        // Fail-safe: keep previous value
      }
    }
  } finally {
    globalThis[CURRENT_HOOK] = previous;
  }

  return current;
}

/**
 * Remove specific callback(s)
 * @returns {boolean} true if anything was removed
 */
function removeHook(hookName, namespace, callback = null) {
  const hook = hooks.get(hookName);
  if (!hook) return false;

  const beforeLength = hook.callbacks.length;

  hook.callbacks = hook.callbacks.filter(item => {
    if (callback) {
      return !(item.namespace === namespace && item.callback === callback);
    }
    return item.namespace !== namespace;
  });

  const removed = beforeLength !== hook.callbacks.length;
  if (removed) hook.sorted = false;

  if (hook.callbacks.length === 0) {
    hooks.delete(hookName);
  }

  return removed;
}

/**
 * Remove all callbacks for one hook or clear everything
 */
function removeAllHooks(hookName = null) {
  if (hookName) {
    hooks.delete(hookName);
  } else {
    hooks.clear();
  }
}

/**
 * Get name of the currently executing hook (like WP current_filter())
 */
function currentHook() {
  return globalThis[CURRENT_HOOK];
}

// Freeze the public API to prevent accidental modification
Object.freeze({
  addAction,
  addFilter,
  doAction,
  applyFilters,
  removeHook,
  removeAllHooks,
  currentHook,
});

module.exports = {
  addAction,
  addFilter,
  doAction,
  applyFilters,
  removeHook,
  removeAllHooks,
  currentHook,
};