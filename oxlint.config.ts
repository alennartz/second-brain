import cloudflare from '@cloudflare/oxlint-config';
import { defineConfig } from 'oxlint';

export default defineConfig({
	extends: [cloudflare],
	env: cloudflare.env,
	ignorePatterns: [...cloudflare.ignorePatterns, '.venv'],
	rules: {
		'@nkzw/no-instanceof': 'off',
		'import/no-namespace': 'off',
		// The server reports failures to stderr and ships no logger abstraction.
		'no-console': 'off',
		// Destructuring omits fields from records immutably; the rest siblings are unused on purpose.
		'no-unused-vars': ['error', { ignoreRestSiblings: true, argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
		'quality/no-array-filter-map': 'off',
		'quality/no-chained-type-assertions': 'off',
		// Optional-field spreads keep typed literals declarative. Assignment needs type widening.
		'quality/no-conditional-empty-object-spread': 'off',
		'quality/no-known-value-widening': 'off',
		'quality/no-reflect-get': 'off',
		'quality/no-unknown-returns': 'off',
		'quality/no-unsafe-dictionary-type': 'off',
		'typescript/await-thenable': 'off',
		'typescript/no-explicit-any': 'off',
		'typescript/no-non-null-assertion': 'off',
		'typescript/no-unsafe-argument': 'off',
		'typescript/no-unsafe-assignment': 'off',
		'typescript/no-unsafe-call': 'off',
		'typescript/no-unsafe-member-access': 'off',
		'typescript/no-unsafe-return': 'off',
		'typescript/no-unsafe-type-assertion': 'off',
		'typescript/require-array-sort-compare': 'off',
		'typescript/use-unknown-in-catch-callback-variable': 'off',
		// Helpers stay beside the test or factory that reads them; three tests reuse one name.
		'unicorn/consistent-function-scoping': 'off',
	},
	overrides: [
		{
			files: ['**/*.ts', '**/*.tsx', '**/*.mts', '**/*.cts'],
			rules: {
				'@typescript-eslint/no-floating-promises': 'off',
			},
		},
	],
});
