// Оформление: темы и настройки вида. Вынесено из app.vue в 0.9.7.
export type ThemeKey = 'system' | 'classic' | 'light' | 'dark' | 'graphite' | 'midnight' | 'forest' | 'sepia' | 'nord' | 'dracula' | 'contrast'
export type Prefs = { theme: ThemeKey; fontSize: 'small' | 'normal' | 'large'; compact: boolean }
// Цвета превью: [боковая панель, текст панели, фон, карточка, акцент]
export const themeOptions: { key: ThemeKey; label: string; note: string; swatch: [string, string, string, string, string] }[] = [
  { key: 'system', label: 'Как в системе', note: 'Классическая днём, тёмная — если на устройстве тёмный режим', swatch: ['#172020', '#eef4eb', '#141b19', '#f7f8f3', '#d8f46f'] },
  { key: 'classic', label: 'Классическая', note: 'Светлая с тёмным меню (прежняя)', swatch: ['#172020', '#eef4eb', '#f7f8f3', '#fff', '#d8f46f'] },
  { key: 'light', label: 'Светлая', note: 'Полностью светлая, для дня', swatch: ['#eef1ea', '#1c2622', '#f7f8f3', '#fff', '#2f7d4a'] },
  { key: 'dark', label: 'Тёмная', note: 'Тёмная с салатовым акцентом', swatch: ['#0f1513', '#eef4eb', '#141b19', '#1c2522', '#d8f46f'] },
  { key: 'graphite', label: 'Графит', note: 'Нейтральный серый, без оттенков', swatch: ['#151515', '#ececec', '#1c1c1c', '#262626', '#e0e0e0'] },
  { key: 'midnight', label: 'Полночь', note: 'Тёмно-синяя', swatch: ['#0b1220', '#e2e8f5', '#0f172a', '#16203a', '#60a5fa'] },
  { key: 'forest', label: 'Лес', note: 'Тёмная с зелёным', swatch: ['#0e1811', '#e6f2e3', '#132017', '#1b2a1f', '#7fd17f'] },
  { key: 'sepia', label: 'Сепия', note: 'Тёплая, мягкая для глаз', swatch: ['#3b2f22', '#f3ead6', '#f3ead6', '#fbf6ea', '#b5652b'] },
  { key: 'nord', label: 'Nord', note: 'Холодная пастельная', swatch: ['#272c36', '#eceff4', '#2e3440', '#3b4252', '#88c0d0'] },
  { key: 'dracula', label: 'Dracula', note: 'Фиолетовая', swatch: ['#1e1f29', '#f8f8f2', '#22232e', '#2b2d3a', '#bd93f9'] },
  { key: 'contrast', label: 'Контрастная', note: 'Чёрная с жёлтым, для плохого экрана или зрения', swatch: ['#000', '#fff', '#000', '#000', '#ffe600'] },
]
