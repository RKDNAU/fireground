export interface Place {
  name: string
  label: string
  lat: number
  lng: number
}

export async function searchPlaces(query: string): Promise<Place[]> {
  const res = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&q=${encodeURIComponent(query)}`, {
    headers: { Accept: 'application/json' },
  })
  if (!res.ok) throw new Error(`Place search returned ${res.status}`)
  const rows = (await res.json()) as { display_name: string; name?: string; lat: string; lon: string }[]
  return rows.map((r) => ({ name: r.name || r.display_name.split(',')[0], label: r.display_name, lat: Number(r.lat), lng: Number(r.lon) }))
}
