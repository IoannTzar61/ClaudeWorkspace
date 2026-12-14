// Окно ввода названия (переименовать чат, новая группа, переименовать группу).
// save(name) сохраняет; если бросает ошибку, окно остаётся открытым и показывает её.
export type NamePrompt = {
  title: string
  label: string
  hint: string
  initial: string
  /** Предел в символах (кодовых точках) после trim. */
  limit: number
  /** maxlength поля ввода — с запасом, чтобы показать понятную ошибку, а не обрезать. */
  maxlength: number
  submitLabel: string
  badRequestText: string
  failText: string
  save: (name: string) => Promise<void>
}
