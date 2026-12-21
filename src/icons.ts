import type { UnitTypeId } from './engine/types'

export const ICONS: Record<UnitTypeId, string> = {
  tanker: '<path d="M2 7h12v9H2z"/><path d="M15 10h3.5l3.5 3.5V16h-7z"/><circle cx="6" cy="17.5" r="2.2"/><circle cx="17.5" cy="17.5" r="2.2"/>',
  light: '<path d="M2 12h9v4H2z"/><path d="M12 8h5l3 4h2v4H12z"/><circle cx="6" cy="17.5" r="2.2"/><circle cx="17.5" cy="17.5" r="2.2"/>',
  dozer: '<path d="M7 6h7v6H7z"/><path d="M4 12h12v3H4z"/><rect x="3" y="15.5" width="14" height="4" rx="2"/><path d="M19 9h2.2v11H19z"/><path d="M16 13h3v2h-3z"/>',
  crew: '<circle cx="8" cy="6.5" r="2.8"/><path d="M3.5 20v-5.5a4.5 4.5 0 0 1 9 0V20z"/><circle cx="17" cy="8" r="2.3"/><path d="M13.8 20v-4.8a3.2 3.2 0 0 1 6.4 0V20z"/>',
  heli: '<rect x="2" y="4" width="18" height="1.8"/><rect x="10.1" y="5" width="1.8" height="4"/><path d="M5 9h8a5 5 0 0 1 5 5v0.5a2.5 2.5 0 0 1-2.5 2.5H9a4 4 0 0 1-4-4z"/><rect x="17" y="11.2" width="5.5" height="1.8"/><rect x="5" y="19" width="13" height="1.6"/>',
  boat: '<path d="M2 13h20l-3.5 6h-13z"/><path d="M8 12V7h6l3.5 5z"/><rect x="10" y="3" width="1.8" height="4"/>',
}

export const unitNumber = (name: string) => name.match(/(\d+)\s*$/)?.[1] ?? ''
