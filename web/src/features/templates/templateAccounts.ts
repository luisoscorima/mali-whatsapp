/** Cuenta de Meta del área: una plantilla sirve en todas sus líneas. */
export type TemplateAccount = {
  id: number
  label: string
  is_default: boolean
  programs: string[]
  line_count: number
}

/** Programas que no son sedes: se muestran juntos para acortar el texto. */
const GENERAL_PROGRAMS = ['General', 'Cursos de Arte', 'Extensión Profesional']

export function templateAccountLabel(account: TemplateAccount): string {
  const names = account.programs.map((program) =>
    GENERAL_PROGRAMS.includes(program) ? 'Líneas generales' : program,
  )
  return [...new Set(names)].join(' + ')
}
