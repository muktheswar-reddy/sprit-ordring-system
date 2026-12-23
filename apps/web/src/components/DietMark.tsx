export function DietMark({ type }: { type: 'VEG' | 'EGG' | 'NON_VEG' | string }) {
  const color =
    type === 'VEG'
      ? 'border-emerald-700 text-emerald-700'
      : type === 'EGG'
        ? 'border-amber-600 text-amber-600'
        : 'border-red-700 text-red-700';
  const dot =
    type === 'VEG' ? 'bg-emerald-700' : type === 'EGG' ? 'bg-amber-600' : 'bg-red-700';
  const label = type === 'VEG' ? 'Vegetarian' : type === 'EGG' ? 'Contains egg' : 'Non-vegetarian';

  return (
    <span
      title={label}
      aria-label={label}
      className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border-[1.5px] ${color}`}
    >
      <span className={`h-2 w-2 rounded-full ${dot}`} />
    </span>
  );
}
