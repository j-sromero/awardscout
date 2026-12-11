import { useStore } from '../lib/store.tsx';
import { Field } from './ui.tsx';

export function DataAgeField({ value, onChange, className }: { value: number; onChange: (hours: number) => void; className?: string }) {
  const { t } = useStore();
  const options = [...new Set([1, 6, 12, 24, 48, 72, 120, 168, 336, 720, value])].sort((a, b) => a - b);
  return <Field label={t('search.maxDataAge')} className={className}>
    <select className="input" value={value} onChange={(e) => onChange(Number(e.target.value))}>
      {options.map((hours) => <option key={hours} value={hours}>
        {t(hours < 24 || hours % 24 ? 'search.ageHours' : 'search.ageDays', { n: hours < 24 || hours % 24 ? hours : hours / 24 })}
      </option>)}
    </select>
  </Field>;
}
