const formato = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
});

/** Fecha de formulario en Santiago; nunca utiliza la zona del navegador. */
export function fechaLocalSantiago(iso: string): string {
  const parts = formato.formatToParts(new Date(iso));
  const p = (tipo: Intl.DateTimeFormatPartTypes) => parts.find(x => x.type === tipo)?.value ?? '';
  return `${p('year')}-${p('month')}-${p('day')}T${p('hour')}:${p('minute')}:${p('second')}`;
}

/** Cero candidatos: hora inexistente. Dos: se exige elegir el offset explícito. */
export function instantesSantiago(local: string): string[] {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(local)) return [];
  const normal = local.length === 16 ? `${local}:00` : local;
  const guess = Date.parse(`${normal}Z`);
  if (!Number.isFinite(guess) || new Date(guess).toISOString().slice(0, 19) !== normal) return [];
  // Offsets observados a ambos lados de un cambio estacional, sin catálogo fijo.
  const offsets = new Set<number>();
  for (const hours of [-36, 0, 36]) {
    const instant = guess + hours * 3600000;
    offsets.add(Date.parse(`${fechaLocalSantiago(new Date(instant).toISOString())}Z`) - instant);
  }
  return [...offsets].map(offset => new Date(guess - offset).toISOString())
    .filter(iso => fechaLocalSantiago(iso) === normal).sort();
}

export function offsetSantiago(iso: string): string {
  const minutes = (Date.parse(`${fechaLocalSantiago(iso)}Z`) - Date.parse(iso)) / 60000;
  const abs = Math.abs(minutes);
  return `UTC${minutes >= 0 ? '+' : '-'}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}
