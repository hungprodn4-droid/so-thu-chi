import React from 'react';
import { formatMoneyCommas, parseMoneyDigits } from '../lib/moneyFormat';

export { formatMoneyCommas, parseMoneyDigits };

interface MoneyInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'onChange'> {
  value: string;
  onValueChange: (digitsOnly: string) => void;
}

export const MoneyInput: React.FC<MoneyInputProps> = ({
  value,
  onValueChange,
  className = 'text-input num',
  ...rest
}) => {
  const formatted = formatMoneyCommas(value);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawDigits = e.target.value.replace(/[^\d]/g, '');
    onValueChange(rawDigits);
  };

  return (
    <input
      {...rest}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      className={className}
      value={formatted}
      onChange={handleChange}
    />
  );
};
