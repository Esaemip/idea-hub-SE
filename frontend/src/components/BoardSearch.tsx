import { SearchIcon } from './Icons'

export function BoardSearch({ value, onChange }: { value: string; onChange: (text: string) => void }) {
  return <label className="sidebar-board-search">
    <SearchIcon />
    <input type="search" aria-label="보드 검색" placeholder="보드 이름으로 검색" value={value}
      onChange={event => onChange(event.target.value)}
      onKeyDown={event => { if (event.key === 'Escape') onChange('') }} />
  </label>
}
