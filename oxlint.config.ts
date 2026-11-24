import cloudflare from '@cloudflare/oxlint-config';
import { defineConfig } from 'oxlint';

export default defineConfig({
	extends: [cloudflare],
	env: cloudflare.env,
	ignorePatterns: [...cloudflare.ignorePatterns, '.venv'],
	rules: {
		// The storage adapter normalizes in-process SurrealDB SDK class instances by identity.
		'@nkzw/no-instanceof': 'off',
		// The server reports failures to stderr and ships no logger abstraction.
		'no-console': 'off',
		// Destructuring omits fields from records immutably; the rest siblings are unused on purpose.
		'no-unused-vars': ['error', { ignoreRestSiblings: true, argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
		// Optional-field spreads keep typed literals declarative. Assignment needs type widening.
		'quality/no-conditional-empty-object-spread': 'off',
		// TypeBox and Elysia generics cannot be named by the values that build them.
		'quality/no-chained-type-assertions': 'off',
		// Proxy get traps read keys known only at runtime, so typed property access is impossible.
		// Annotations narrow inferred literals and name public return shapes; inference loses that.
		'quality/no-known-value-widening': 'off',
		'quality/no-reflect-get': 'off',
		// Pi settings arrive as unknown from the SDK, and no owned schema describes them.
		'quality/no-unknown-returns': 'off',
		'quality/no-unsafe-dictionary-type': 'off',
		// The embedded adapter erases the SurrealDB driver surface, and every use sits in embedded.ts.
		'typescript/no-explicit-any': 'off',
		// bun-types types expect().rejects as void, but the assertion must be awaited.
		'typescript/await-thenable': 'off',
		'typescript/no-non-null-assertion': 'off',
		'typescript/no-unsafe-argument': 'off',
		'typescript/no-unsafe-assignment': 'off',
		'typescript/no-unsafe-call': 'off',
		'typescript/no-unsafe-member-access': 'off',
		'typescript/no-unsafe-return': 'off',
		'typescript/no-unsafe-type-assertion': 'off',
		// Helpers stay beside the test or factory that reads them; three tests reuse one name.
		'unicorn/consistent-function-scoping': 'off',
	},
});
