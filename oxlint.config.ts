import cloudflare from '@cloudflare/oxlint-config';
import { defineConfig } from 'oxlint';

export default defineConfig({
	extends: [cloudflare],
	env: cloudflare.env,
	ignorePatterns: [...cloudflare.ignorePatterns, '.venv'],
	rules: {
		// The storage adapter recognizes in-process SurrealDB SDK class instances by identity.
		'@nkzw/no-instanceof': 'off',
		// The server reports failures to stderr and ships no logger abstraction.
		'no-console': 'off',
		// Destructuring omits fields from records immutably; the rest siblings are unused on purpose.
		'no-unused-vars': ['error', { ignoreRestSiblings: true, argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
		// TypeBox and Elysia generics cannot be named by the values that build them.
		'quality/no-chained-type-assertions': 'off',
		// Optional-field spreads keep typed literals declarative. Assignment needs type widening.
		'quality/no-conditional-empty-object-spread': 'off',
		// Annotations narrow inferred literals and name public return shapes; plain inference widens them.
		'quality/no-known-value-widening': 'off',
		// Proxy get traps read keys known only at runtime, so typed property access is impossible.
		'quality/no-reflect-get': 'off',
		// Pi settings arrive as unknown from the SDK, and no owned schema describes them.
		'quality/no-unknown-returns': 'off',
		// Record<string, unknown> is the wire and JSON boundary type; unknown forces narrowing at use.
		'quality/no-unsafe-dictionary-type': 'off',
		// bun-types types expect().rejects as void, but the assertion must be awaited.
		'typescript/await-thenable': 'off',
		// The adapter carries every use; it erases the SurrealDB driver surface at one boundary.
		'typescript/no-explicit-any': 'off',
		// JSON payloads carry no owned schema, so callers assert the shape they already validated.
		'typescript/no-unsafe-argument': 'off',
		'typescript/no-unsafe-assignment': 'off',
		'typescript/no-unsafe-call': 'off',
		'typescript/no-unsafe-member-access': 'off',
		'typescript/no-unsafe-return': 'off',
		'typescript/no-unsafe-type-assertion': 'off',
		// Helpers stay beside the test or factory that reads them; three tests reuse one name.
		'unicorn/consistent-function-scoping': 'off',
	},
	overrides: [
		{
			// The adapter erases the untyped SurrealDB driver, and scratch scripts stay outside tsconfig.
			files: ['src/storage/embedded.ts', 'experiments/**'],
			rules: {
				'typescript/no-unsafe-argument': 'off',
				'typescript/no-unsafe-assignment': 'off',
				'typescript/no-unsafe-call': 'off',
				'typescript/no-unsafe-member-access': 'off',
				'typescript/no-unsafe-return': 'off',
			},
		},
	],
});
