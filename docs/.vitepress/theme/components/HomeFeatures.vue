<script setup lang="ts">
import { withBase } from 'vitepress'

interface Highlight {
  icon: string
  title: string
  desc: string
}

interface Feature {
  icon: string
  title: string
  desc: string
  href: string
}

const highlights: Highlight[] = [
  {
    icon: '⚡',
    title: 'Rerun project checks',
    desc: 'Run wukong check to execute configured commands and scan the diff for risks. No model is required.',
  },
  {
    icon: '🔍',
    title: 'Get an independent review',
    desc: 'Configure a model and run wukong gate to review the change and check results in a fresh context.',
  },
  {
    icon: '🧭',
    title: 'Inspect the evidence',
    desc: 'Run wukong summary to see sanitized results, which checks ran and whether a reviewer participated.',
  },
]

const features: Feature[] = [
  {
    icon: '🧩',
    title: 'User Guide',
    desc: 'Install the stable release and check your first change.',
    href: '/user-guide',
  },
  {
    icon: '📐',
    title: 'Fiery Eyes · 0.2.0 stable',
    desc: 'See what checks, independent review and summaries can tell you.',
    href: '/releases/0.2.0',
  },
  {
    icon: '🛠️',
    title: '72 Transformations · 0.3.0 plan',
    desc: 'Read how Wukong would try different user paths, reproduce failures and verify fixes with Fiery Eyes.',
    href: '/design/0.3.0-72-transformations',
  },
  {
    icon: '✅',
    title: 'PR Gate · Developer preview',
    desc: 'Explore the checklist and pull request checks available in the source preview.',
    href: '/design/0.3.0-pr-gate',
  }
]

const highlightsTitle = 'Fiery Eyes · 0.2.0'
const highlightsLede = 'Your coding agent says the change is ready. What can you verify independently?'
const featuresTitle = 'Guides and release plans'
const featuresLede = 'Start with the stable release, then explore the roadmap and development preview.'
const ctaText = 'Learn more'
</script>

<template>
  <section class="WukongHome__section WukongHighlights">
    <h2 class="WukongHome__sectionTitle">{{ highlightsTitle }}</h2>
    <p class="WukongHome__sectionLede">{{ highlightsLede }}</p>
    <div class="WukongHighlights__grid">
      <div
        v-for="h in highlights"
        :key="h.title"
        class="WukongHighlights__card"
      >
        <div class="WukongHighlights__icon" aria-hidden="true">{{ h.icon }}</div>
        <h3 class="WukongHighlights__title">{{ h.title }}</h3>
        <p class="WukongHighlights__desc">{{ h.desc }}</p>
      </div>
    </div>
  </section>

  <section class="WukongHome__section WukongFeatures">
    <h2 class="WukongHome__sectionTitle">{{ featuresTitle }}</h2>
    <p class="WukongHome__sectionLede">{{ featuresLede }}</p>
    <div class="WukongFeatures__grid">
      <a
        v-for="f in features"
        :key="f.title"
        class="WukongFeatures__card"
        :href="withBase(f.href)"
      >
        <div class="WukongFeatures__icon" aria-hidden="true">{{ f.icon }}</div>
        <h3 class="WukongFeatures__title">{{ f.title }}</h3>
        <p class="WukongFeatures__desc">{{ f.desc }}</p>
        <span class="WukongFeatures__cta">
          {{ ctaText }}
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M6 3l5 5-5 5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </span>
      </a>
    </div>
  </section>
</template>

<style scoped>
/* === Highlights (top section: non-clickable product attributes) === */
.WukongHighlights__grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px;
}

@media (max-width: 720px) {
  .WukongHighlights__grid {
    grid-template-columns: 1fr;
  }
}

.WukongHighlights__card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  padding: 22px 22px 24px;
  border-radius: var(--wukong-radius-card);
  border: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg-soft);
}

.WukongHighlights__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: 10px;
  background: var(--wukong-brand-soft);
  font-size: 18px;
  margin-bottom: 14px;
}

.WukongHighlights__title {
  font-size: 16px;
  font-weight: 700;
  letter-spacing: -0.01em;
  margin: 0 0 6px;
  color: var(--vp-c-text-1);
}

.WukongHighlights__desc {
  font-size: 14px;
  line-height: 1.55;
  color: var(--vp-c-text-2);
  margin: 0;
}

/* === Features (bottom section: clickable extension points) === */
.WukongFeatures__grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 20px;
}

@media (max-width: 1024px) {
  .WukongFeatures__grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (max-width: 640px) {
  .WukongFeatures__grid {
    grid-template-columns: 1fr;
  }
}

.WukongFeatures__card {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  padding: 28px 24px 26px;
  border-radius: var(--wukong-radius-card);
  border: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg);
  color: var(--vp-c-text-1);
  text-decoration: none;
  transition: transform var(--wukong-transition), border-color var(--wukong-transition),
              box-shadow var(--wukong-transition), background var(--wukong-transition);
  overflow: hidden;
}

.WukongFeatures__card::before {
  content: '';
  position: absolute;
  inset: 0;
  background: var(--wukong-brand-gradient-soft);
  opacity: 0;
  transition: opacity var(--wukong-transition);
  pointer-events: none;
  border-radius: inherit;
}

.WukongFeatures__card:hover {
  transform: translateY(-3px);
  border-color: var(--vp-c-brand-1);
  box-shadow: var(--vp-shadow-3);
}
.WukongFeatures__card:hover::before {
  opacity: 1;
}

.WukongFeatures__icon {
  position: relative;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border-radius: 12px;
  background: var(--wukong-brand-soft);
  font-size: 22px;
  margin-bottom: 18px;
}

.WukongFeatures__title {
  position: relative;
  z-index: 1;
  font-size: 18px;
  font-weight: 700;
  letter-spacing: -0.015em;
  margin: 0 0 8px;
  color: var(--vp-c-text-1);
}

.WukongFeatures__desc {
  position: relative;
  z-index: 1;
  font-size: 14.5px;
  line-height: 1.6;
  color: var(--vp-c-text-2);
  margin: 0 0 20px;
}

.WukongFeatures__cta {
  position: relative;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 14px;
  font-weight: 600;
  color: var(--vp-c-brand-1);
  margin-top: auto;
  transition: transform var(--wukong-transition);
}

.WukongFeatures__card:hover .WukongFeatures__cta {
  transform: translateX(3px);
}
</style>
