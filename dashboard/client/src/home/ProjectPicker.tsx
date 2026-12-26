import type { HomeResponse } from '../../../shared/home'
import { PAGE_LABEL } from './homeText'

export interface ProjectPickerProps {
  projects: HomeResponse['projects']
  selected: string | null
  onSelect: (name: string) => void
}

export default function ProjectPicker({ projects, selected, onSelect }: ProjectPickerProps) {
  return (
    <section aria-label={PAGE_LABEL.projects}>
      <h2 className="home-h">{PAGE_LABEL.projects}</h2>
      <div className="home-projects">
        {projects.map((p) => (
          <button key={p.name} type="button" className="home-project" data-zero={p.open === 0} aria-pressed={selected === p.name} onClick={() => onSelect(p.name)}>
            <span className="home-project-name">{p.name}</span>
            <span className="home-project-num">{p.open}</span>
          </button>
        ))}
      </div>
    </section>
  )
}
