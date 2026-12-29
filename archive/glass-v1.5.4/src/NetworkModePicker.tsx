import { useId } from 'react';
import type { NetworkMode } from './types';
import guardInterval from '../../../electron/guard-interval.json';

export const intervalText = `请输入 ${guardInterval.min}–${guardInterval.max} 之间的整数秒数`;
export function parseGuardInterval(input: string) {
  const value = input.trim();
  const seconds = Number(value);
  return /^\d+$/.test(value) && Number.isInteger(seconds) && seconds >= guardInterval.min && seconds <= guardInterval.max ? seconds : null;
}

const choices = [['auto', '自动识别'], ['wired', '仅有线'], ['wireless', '仅无线']] as const;

export function NetworkModePicker({ labelledBy, value, disabled, onChange }: {
  labelledBy: string;
  value: NetworkMode;
  disabled?: boolean;
  onChange: (mode: NetworkMode) => void;
}) {
  const name = useId();
  return <div className="network-mode-picker" role="radiogroup" aria-labelledby={labelledBy}>
    {choices.map(([mode, label]) => <label key={mode}>
      <input type="radio" name={name} value={mode} checked={mode === value} disabled={disabled} onChange={() => onChange(mode)} />
      <span>{label}</span>
    </label>)}
  </div>;
}
