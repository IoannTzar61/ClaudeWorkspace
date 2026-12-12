export default defineNuxtConfig({
  ssr: false,
  compatibilityDate: '2026-11-27',
  devtools: { enabled: false },
  app: {
    head: {
      htmlAttrs: { lang: 'ru' },
      title: 'Claude Workspace',
      meta: [
        { name: 'description', content: 'Личное рабочее пространство Claude.' },
        { name: 'robots', content: 'noindex, nofollow' },
        { name: 'author', content: 'Scan&Fix — safrnd.ru' },
      ],
      // Значок вкладки — тот же знак, что в логотипе (встроен, без отдельного файла).
      link: [{
        rel: 'icon',
        type: 'image/svg+xml',
        href: 'data:image/svg+xml,' + encodeURIComponent(
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" fill="none">'
          + '<rect width="48" height="48" rx="12" fill="#00223d"/>'
          + '<path d="M35.2 13.2C31.3 8.9 25.3 7.3 19.6 9.2 11.8 11.8 7.7 20.3 10.3 28.1c2.5 7.4 10.4 11.5 17.9 9.4 3.1-.9 5.7-2.7 7.6-5.2" stroke="#fff" stroke-width="5.6" stroke-linecap="round"/>'
          + '<path d="M17.4 20.6c.9 4.2 1.9 6.1 3 6.1 1.4 0 1.8-4.6 3.1-4.6s1.7 4.6 3.1 4.6c1.1 0 2-1.9 2.9-6.1" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>'
          + '<circle cx="38.6" cy="22.6" r="3.4" fill="#486cef"/></svg>',
        ),
      }],
      // Тема применяется до загрузки приложения, чтобы страница не мигала светлой.
      script: [{
        innerHTML: "try{var p=JSON.parse(localStorage.getItem('cw-prefs')||'{}'),t=p.theme||'classic',d=document.documentElement;"
          + "if(t==='system')t=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'classic';"
          + "if(t!=='classic')d.dataset.theme=t;if(p.fontSize&&p.fontSize!=='normal')d.dataset.font=p.fontSize;if(p.compact)d.dataset.compact='1'}catch(e){}",
      }],
    },
  },
  // Nuxt 4.7 сам передаёт Vite устаревшую опцию css.devSourcemap (предупреждение при каждой сборке).
  // Убираем её: в production карты исходников всё равно выключены.
  hooks: {
    'vite:extendConfig'(config) {
      if (config.css && 'devSourcemap' in config.css) delete (config.css as { devSourcemap?: boolean }).devSourcemap
    },
  },
  nitro: {
    preset: 'node-server',
    externals: {
      external: ['@anthropic-ai/claude-agent-sdk', '@node-rs/argon2'],
    },
  },
  routeRules: {
    '/**': {
      headers: {
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
      },
    },
    '/api/**': {
      headers: { 'Cache-Control': 'no-store' },
    },
  },
})
