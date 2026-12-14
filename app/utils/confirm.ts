// Окно подтверждения опасного действия (удаление чата, группы, агента, учётки, отключение облака).
// run() выполняет действие; если он бросает ошибку, окно остаётся открытым и показывает её.
export type ConfirmState = { title: string; text: string; confirmLabel: string; run: () => Promise<void> }
