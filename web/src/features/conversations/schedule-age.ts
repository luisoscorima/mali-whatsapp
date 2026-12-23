/**
 * Aviso si el alumno no tiene la edad del horario el día que empieza («9 a 12 años - Básico», «16 a mayores»). null: cumple o no se sabe.
 * Misma regla que MALI ONE (`packages/shared/src/educacion-leads.ts`).
 */
export function scheduleAgeWarning(name: string | null | undefined, birthDate: string | null | undefined,
  schedule: string | null | undefined, startsOn: string): string | null {
  const range = schedule?.match(/^\s*(\d+)(?:\s*años)?\s*a\s*(\d+|mayores)/i)
  if (!range || !birthDate) return null
  const birthday = startsOn.slice(5, 10) >= birthDate.slice(5, 10)
  const age = Number(startsOn.slice(0, 4)) - Number(birthDate.slice(0, 4)) - (birthday ? 0 : 1)
  if (age >= Number(range[1]) && !(age > Number(range[2]))) return null
  return `${name?.trim() || 'El alumno'} tendrá ${age} años al empezar y el horario es de ${range[1]} a ${range[2].toLowerCase()}${/\d/.test(range[2]) ? ' años' : ''}. Revisa que el alumno y el horario sean los correctos.`
}
