import type { FlagDefinitionInput } from './types';

/**
 * Experimental feature flags.
 *
 * To add one, append an entry and gate runtime behavior through the scoped
 * resolver available on `WukongCore`, `Session`, or `Agent`:
 *   { id: 'my_feature', title: 'My feature', description: '...', env: 'WUKONG_CODE_EXPERIMENTAL_MY_FEATURE', default: false, surface: 'both' }
 *
 * Keep the `as const satisfies` — it derives the literal `FlagId` union that gives `enabled()`
 * autocomplete and typo-checking. `env` must start with 'WUKONG_CODE_EXPERIMENTAL_', be unique, and
 * not equal the master switch 'WUKONG_CODE_EXPERIMENTAL_FLAG'; `id` must not be 'flag'.
 */
export const FLAG_DEFINITIONS = [
  {
    id: 'explore',
    title: '72 Transformations',
    description: 'Explore approved local web flows and replay frozen browser cases.',
    env: 'WUKONG_CODE_EXPERIMENTAL_EXPLORE',
    default: false,
    surface: 'core',
  },
  {
    id: 'micro_compaction',
    title: 'Micro compaction',
    description: 'Trim older large tool results from context while keeping recent conversation intact.',
    env: 'WUKONG_CODE_EXPERIMENTAL_MICRO_COMPACTION',
    default: true,
    surface: 'core',
  },
  {
    id: 'role_profiles',
    title: 'Role profiles',
    description: 'Transform the active agent with built-in or custom role instructions.',
    env: 'WUKONG_CODE_EXPERIMENTAL_ROLE_PROFILES',
    default: false,
    surface: 'both',
  },
  {
    id: 'pr_gate',
    title: 'Pull request gate',
    description: 'Review a committed pull request range in CI.',
    env: 'WUKONG_CODE_EXPERIMENTAL_PR_GATE',
    default: false,
    surface: 'core',
  },
  {
    id: 'acceptance',
    title: 'Required evidence',
    description: 'Bind checklist requirements to current check results.',
    env: 'WUKONG_CODE_EXPERIMENTAL_ACCEPTANCE',
    default: false,
    surface: 'core',
  },
] as const satisfies readonly FlagDefinitionInput[];

/** Literal union of registered flag ids. */
export type FlagId = (typeof FLAG_DEFINITIONS)[number]['id'];
