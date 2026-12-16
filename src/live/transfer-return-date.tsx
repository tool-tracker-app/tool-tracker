import { useState } from 'react';
import { calendarDate } from './format';
import { Field } from './ui';

/** Both receipt screens require a deliberate choice, even when the sender has a deadline. */
export function useTransferDate(required: boolean, deadline?: string | null) {
  const [selected, select] = useState('');
  // Receipt dates are checked against the API's UTC calendar day.
  const today = new Date().toISOString().slice(0, 10);
  const overdue = !!deadline && deadline < today;
  const valid = !!selected && (selected === deadline || (selected >= today && (!deadline || selected <= deadline)));
  return { required, deadline, today, selected, select, overdue, ready: !required || valid };
}

export function TransferReturnDate({ date }: { date: ReturnType<typeof useTransferDate> }) {
  const { required, deadline, selected, select, today, overdue } = date;
  if (!required) return null;
  if (deadline && overdue) {
    return (
      <label className="transfer-overdue-date">
        <input
          type="checkbox"
          checked={selected === deadline}
          required
          onChange={(event) => select(event.target.checked ? deadline : '')}
        />
        Keep the overdue return date of {calendarDate(deadline)}. You can ask for more time after accepting.
      </label>
    );
  }
  return (
    <div className="transfer-return-date">
      <Field
        label="Return by"
        name="return_on"
        type="date"
        required
        min={today}
        max={deadline ?? undefined}
        value={selected}
        onChange={(event) => select(event.target.value)}
      />
      {deadline && (
        <button type="button" className="text-button" onClick={() => select(deadline)}>
          Keep current deadline · {calendarDate(deadline)}
        </button>
      )}
      {selected && !date.ready && (
        <p className="form-error" role="alert">
          {selected < today
            ? 'Choose today or a later date.'
            : 'Keep the current deadline or choose an earlier date. You can ask for more time after accepting.'}
        </p>
      )}
    </div>
  );
}
