// Типы облачных дисков (rclone). Вынесены из app.vue в 0.9.7 (шаг 1.2e) вместе с окном CloudDialog.vue.
export type CloudRemote = { name: string; type: string }
export type CloudEntry = { name: string; path: string; dir: boolean; size: number; modified: string | null; mime: string | null }
export type CloudAbout = { total: number | null; used: number | null; free: number | null } | null
export type CloudInfo = { installed: boolean; version: string | null; remotes: CloudRemote[] }
