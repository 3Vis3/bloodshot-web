// Only store edits. The server owns the revision, source and list of renders.
export const snapshot = ({ cuts, mute, name }) => JSON.stringify({ cuts, mute, name })

export class EditHistory {
  constructor(project) {
    this.entries = [{ edit: snapshot(project), selected: 0 }]
    this.index = 0
  }
  get canUndo() {
    return this.index > 0
  }
  get canRedo() {
    return this.index < this.entries.length - 1
  }
  select(index) {
    this.entries[this.index].selected = index
  }
  record(project, selected) {
    const edit = snapshot(project)
    if (this.entries[this.index].edit === edit) return
    this.entries.splice(this.index + 1, Infinity, { edit, selected })
    if (this.entries.length > 101) this.entries.shift()
    this.index = this.entries.length - 1
  }
  move(step) {
    const entry = this.entries[this.index + step]
    if (!entry) return
    this.index += step
    return { project: JSON.parse(entry.edit), selected: entry.selected }
  }
}

export function split(cuts, index, frame) {
  const [start, end] = cuts[index]
  if (!Number.isInteger(frame) || frame <= start || frame >= end || cuts.length >= 256) return false
  cuts.splice(index, 1, [start, frame], [frame, end])
  return true
}
