import { defineConfig } from 'vitepress'
import { withMermaid } from 'vitepress-plugin-mermaid'
import llmstxt from 'vitepress-plugin-llms'

const rawBase = process.env.VITEPRESS_BASE
const base = rawBase
  ? rawBase.startsWith('/')
    ? rawBase.endsWith('/') ? rawBase : `${rawBase}/`
    : `/${rawBase}/`
  : '/'

const mermaidOptimizeDeps = [
  '@braintree/sanitize-url',
  'dayjs',
  'debug',
  'cytoscape-cose-bilkent',
  'cytoscape',
]

const config = withMermaid(defineConfig({
  base,
  title: 'Wukong CLI Docs',
  description: 'Wukong Code is an independent QA partner for developers. Get started with Fiery Eyes in 0.2.0 and read the 72 Transformations plan for 0.3.0.',
  lang: 'en-US',

  head: [
    ['link', { rel: 'icon', type: 'image/x-icon', href: `${base}favicon.ico` }],
    ['meta', { name: 'theme-color', content: '#0a7aff' }],
  ],

  srcExclude: ['AGENTS.md', 'superpowers/**', 'internal/**', 'business/**'],

  themeConfig: {
    nav: [
      { text: 'User Guide', link: '/user-guide' },
      { text: 'Release Notes', link: '/releases/0.2.0' },
      { text: '0.3.0 Plan', link: '/design/0.3.0-72-transformations' },
    ],
    sidebar: [
      {
        text: 'Getting Started',
        items: [
          { text: 'Documentation', link: '/' },
          { text: 'User Guide', link: '/user-guide' },
          { text: 'CLI Use and Risk Notice', link: '/CLI-USE-AND-RISK' },
          { text: 'Cross-Agent Session Resume', link: '/design/cross-agent-resume' },
        ],
      },
      {
        text: 'Releases and Operations',
        items: [
          { text: '0.2.0 Fiery Eyes (Stable)', link: '/releases/0.2.0' },
          { text: 'Release History', link: '/#earlier-releases' },
          { text: 'GitHub Releases', link: 'https://github.com/wukong-code/wukong-code/releases' },
          { text: 'Updates and Announcements', link: '/operations/updates-and-announcements' },
          { text: 'CLI Telemetry', link: '/operations/cli-telemetry' },
        ],
      },
      {
        text: 'Design and Testing',
        items: [
          { text: '0.3.0 72 Transformations (Plan)', link: '/design/0.3.0-72-transformations' },
          { text: 'Checklist and PR Gate (Preview)', link: '/design/0.3.0-pr-gate' },
          { text: 'Product Design', link: '/design/design' },
          { text: 'Architecture', link: '/tech/architecture' },
          { text: 'Verification Plan', link: '/test/verification-cli-test-plan' },
        ],
      },
    ],
    outline: [2, 3],
    search: { provider: 'local' },
    socialLinks: [
      { icon: 'github', link: 'https://github.com/wukong-code/wukong_cli' },
    ],
  },

  vite: {
    optimizeDeps: {
      include: mermaidOptimizeDeps.map((dep) => `mermaid > ${dep}`),
    },
    plugins: [llmstxt()],
  },
}))

if (config.vite?.optimizeDeps?.include) {
  config.vite.optimizeDeps.include = config.vite.optimizeDeps.include.filter(
    (dep) => !mermaidOptimizeDeps.includes(dep),
  )
}

export default config
