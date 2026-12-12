// Загрузчик для `node --test`: импорты без расширения ('./database') ищутся как .ts.
// Типы TypeScript Node 24 убирает сам (type stripping), сборка и новые пакеты не нужны.
import { registerHooks } from 'node:module'

registerHooks({
  resolve(specifier, context, next) {
    if ((specifier.startsWith('./') || specifier.startsWith('../')) && !/\.[cm]?[jt]s$/.test(specifier)) {
      try { return next(specifier + '.ts', context) } catch { /* обычный поиск ниже */ }
    }
    return next(specifier, context)
  },
})
