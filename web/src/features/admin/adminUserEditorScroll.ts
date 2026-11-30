const sectionSelector = '[data-editor-section]'

export type EditorScrollPosition = {
  top: number
  section?: string
  offset: number
}

export function readEditorScroll(pane: HTMLDivElement | null): EditorScrollPosition | null {
  if (!pane?.hasAttribute('data-editor-ready')) return null
  const sections = Array.from(pane.querySelectorAll<HTMLElement>(sectionSelector))
  if (!sections.length) return null

  const top = pane.scrollTop
  if (top === 0) return { top, offset: 0 }

  const viewportTop = pane.getBoundingClientRect().top + pane.clientTop
  const section = sections.find((item) => item.getBoundingClientRect().bottom > viewportTop)
  return {
    top,
    section: section?.dataset.editorSection,
    offset: section ? viewportTop - section.getBoundingClientRect().top : 0,
  }
}

export function restoreEditorScroll(pane: HTMLDivElement, position: EditorScrollPosition) {
  const section = Array.from(pane.querySelectorAll<HTMLElement>(sectionSelector))
    .find((item) => item.dataset.editorSection === position.section)
  if (!section) {
    pane.scrollTop = position.top
    return
  }

  const bounds = section.getBoundingClientRect()
  const viewportTop = pane.getBoundingClientRect().top + pane.clientTop
  const offset = Math.min(position.offset, Math.max(0, bounds.height - 1))
  pane.scrollTop += bounds.top - viewportTop + offset
}
