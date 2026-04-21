const js = require('@eslint/js');

const nodeGlobals = {
    require: 'readonly',
    module: 'readonly',
    exports: 'readonly',
    __dirname: 'readonly',
    __filename: 'readonly',
    process: 'readonly',
    console: 'readonly',
    Buffer: 'readonly',
    setTimeout: 'readonly',
    setInterval: 'readonly',
    clearInterval: 'readonly',
    clearTimeout: 'readonly',
    setImmediate: 'readonly',
    clearImmediate: 'readonly',
    fetch: 'readonly',
    URL: 'readonly',
    URLSearchParams: 'readonly',
};

module.exports = [
    {
        ignores: [
            'node_modules/**',
            'public/**',
            'packages/**',
            'media/**',
            'dist/**',
        ],
    },
    {
        ...js.configs.recommended,
        languageOptions: {
            ecmaVersion: 2022,
            sourceType: 'commonjs',
            globals: nodeGlobals,
        },
        rules: {
            // Critical — these catch real bugs
            'no-empty': ['error', { allowEmptyCatch: false }],
            'no-undef': 'error',

            // Warnings — style, not bugs
            'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none' }],
            'no-var': 'warn',
            'eqeqeq': ['warn', 'always', { null: 'ignore' }],
            'prefer-const': 'warn',

            // Off — too noisy for legacy codebase
            'no-prototype-builtins': 'off',
        },
    },
];
