import { useState } from 'react';
import { calendarDate } from './format';
import { Field } from './ui';

/** A new holder picks their own date. They can also explicitly keep an overdue one. */
export function useTransferDate(required: boolean, deadline?: string | null) {
  const [selected, select] = useState('');
  // Receipt dates are checked against the API's UTC calendar day.
  const today = new Date().toISOString().slice(0, 10);
  const valid = !!selected && (selected === deadline || selected >= today);
  return { required, deadline, today, selected, select, ready: !required || valid };
}

export function TransferReturnDate({ date }: { date: ReturnType<typeof useTransferDate> }) {
  const { required, deadline, selected, select, today } = date;
  if (!required) return null;
  return (
    <div className="transfer-return-date">
      <Field
        label="Return by"
        name="return_on"
        type="date"
        required
        min={deadline && deadline < today && selected === deadline ? deadline : today}
        value={selected}
        onChange={(event) => select(event.target.value)}
      />
      {deadline && (
        <>
          <span>You can choose a later date without approval.</span>
          <button type="button" className="text-button" onClick={() => select(deadline)}>
            {deadline < today ? 'Keep overdue date' : 'Keep current deadline'} · {calendarDate(deadline)}
          </button>
        </>
      )}
      {selected && !date.ready && (
        <p className="form-error" role="alert">
          Choose today or a later date.
        </p>
      )}
    </div>
  );
}
