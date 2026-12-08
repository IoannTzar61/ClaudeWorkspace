import { defineEventHandler } from 'h3'
import { requireUser } from '../utils/auth'
import { listSkills } from '../utils/skills'

/** Навыки для подсказок после «/» в поле ввода. Команды панели браузер знает сам. */
export default defineEventHandler((event) => {
  requireUser(event)
  return { skills: listSkills() }
})
